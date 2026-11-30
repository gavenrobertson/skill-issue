---
title: Sanitizers in Practice
summary: AddressSanitizer, LeakSanitizer, UndefinedBehaviorSanitizer, ThreadSanitizer and MemorySanitizer from a working engineer's point of view - what each one catches, how to build and run with them, which combinations work, runtime options and suppressions, and how to read their reports line by line.
---

A **sanitizer** is a compiler feature that instruments your program so that a whole class of bugs is
detected **at the moment it happens**, with a report that names the line. Without them, an out-of-bounds
write or a data race corrupts something silently and the program crashes (or, worse, gives a wrong answer)
much later, somewhere unrelated. With them, the same bug becomes a red test on the very first run.

Professional C++ teams run their test suites under sanitizers in CI on every change. This lesson is about
using them day to day; the Systems track explains how ASan works inside (shadow memory, redzones).

## The family

| Sanitizer | Flag | Finds | Typical slowdown |
| --- | --- | --- | --- |
| AddressSanitizer (ASan) | `-fsanitize=address` | heap/stack/global buffer overflows, use-after-free, double free, use-after-return/scope | ~2x, ~3x memory |
| LeakSanitizer (LSan) | on with ASan on Linux; `-fsanitize=leak` alone | memory leaks, reported at exit | ~none until exit |
| UndefinedBehaviorSanitizer (UBSan) | `-fsanitize=undefined` | signed overflow, bad shifts, null/misaligned access, out-of-bounds array index, invalid `bool`/enum values, division by zero, missing `return` | small (~1.2x) |
| ThreadSanitizer (TSan) | `-fsanitize=thread` | data races, some deadlocks (lock-order inversions) | 5-15x, 5-10x memory |
| MemorySanitizer (MSan) | `-fsanitize=memory` (**Clang only**) | reads of uninitialized memory | ~3x |

Combinations:

- **ASan + UBSan** together is the standard "debug + sanitize" build.
- **TSan** needs its own build: it can't be combined with ASan, LSan or MSan.
- **MSan** needs its own build too, and requires that *every* piece of code in the process, including the
  C++ standard library, is built with MSan; otherwise it reports false positives. That makes it the least
  used of the five.

## Building with sanitizers

```console
$ g++ -std=c++20 -g -O1 -fno-omit-frame-pointer -fsanitize=address,undefined main.cpp -o app
$ ./app
```

- Pass the flag when **compiling and when linking** (it links the sanitizer runtime).
- `-g` gives file and line numbers in reports; `-fno-omit-frame-pointer` gives complete stack traces.
- `-O1` keeps it reasonably fast; `-O0` works too. Very high optimization can merge or remove code and make
  reports less precise.
- In CMake, a preset or an option adds the flags (lesson 1 showed an `asan` preset), and the whole project,
  tests included, is built that way.

## Reading an ASan report

Here is a function with an off-by-one bug, and what ASan prints when a test calls it:

```cpp
int sum(const std::vector<int>& v) {
    int total = 0;
    for (std::size_t i = 0; i <= v.size(); ++i)   // <= should be <
        total += v[i];
    return total;
}
```

```text
=================================================================
==48213==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x502000000024 at pc 0x55d0c4a1b2f3 bp 0x7ffd5e3c1a90 sp 0x7ffd5e3c1a88
READ of size 4 at 0x502000000024 thread T0
    #0 0x55d0c4a1b2f2 in sum(std::vector<int, std::allocator<int> > const&) /src/stats.cpp:8
    #1 0x55d0c4a1b5a7 in main /src/main.cpp:14
    #2 0x7f3a8e229d8f in __libc_start_call_main ../sysdeps/nptl/libc_start_call_main.h:58
    #3 0x7f3a8e229e3f in __libc_start_main_impl ../csu/libc-start.c:392
    #4 0x55d0c4a1b1c4 in _start (/src/build/app+0x11c4)

0x502000000024 is located 0 bytes after 20-byte region [0x502000000010,0x502000000024)
allocated by thread T0 here:
    #0 0x7f3a8e6b8357 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x55d0c4a1b9e1 in std::__new_allocator<int>::allocate(unsigned long, void const*) /usr/include/c++/13/bits/new_allocator.h:151
    #2 0x55d0c4a1b7c2 in std::vector<int, std::allocator<int> >::vector(std::initializer_list<int>, std::allocator<int> const&) /usr/include/c++/13/bits/stl_vector.h:678
    #3 0x55d0c4a1b55b in main /src/main.cpp:13

SUMMARY: AddressSanitizer: heap-buffer-overflow /src/stats.cpp:8 in sum(std::vector<int, std::allocator<int> > const&)
Shadow bytes around the buggy address:
  ...
==48213==ABORTING
```

Read it top-down, and you rarely need more than the first 20 lines:

1. **The kind**: `heap-buffer-overflow`. Others you'll meet: `heap-use-after-free`, `stack-buffer-overflow`,
   `global-buffer-overflow`, `stack-use-after-return`, `stack-use-after-scope`, `attempting double-free`,
   `SEGV on unknown address` (a wild or null pointer).
2. **The access**: `READ of size 4`: reading one `int`. A `WRITE` is usually more urgent: it was corrupting
   memory.
3. **Where it happened**: the first stack. Frame `#0` is the innermost; skip frames inside the standard
   library or sanitizer runtime (paths under `/usr/include`, `../../../../src/libsanitizer`, `../sysdeps`)
   and find the **first frame in your code**: `stats.cpp:8`.
4. **The memory**: "0 bytes after 20-byte region": one element past the end of a 5-`int` buffer, the classic
   off-by-one.
5. **Its history**: where it was allocated (and for use-after-free, where it was **freed**). Again, look for
   your own frames: the vector was created at `main.cpp:13`.

A use-after-free adds a "freed by" stack between the access and the allocation:

```text
==51007==ERROR: AddressSanitizer: heap-use-after-free on address 0x503000000040 at pc 0x5611d0b4c35e bp 0x7ffc8a3e1f60 sp 0x7ffc8a3e1f58
READ of size 8 at 0x503000000040 thread T0
    #0 0x5611d0b4c35d in Session::name() const /src/session.cpp:22
    #1 0x5611d0b4c8a4 in Server::broadcast(std::string const&) /src/server.cpp:41
    #2 0x5611d0b4d0e1 in main /src/main.cpp:30

0x503000000040 is located 16 bytes inside of 48-byte region [0x503000000030,0x503000000060)
freed by thread T0 here:
    #0 0x7f9c1e8b9a2d in operator delete(void*, unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:164
    #1 0x5611d0b4cb17 in Server::disconnect(int) /src/server.cpp:58
    #2 0x5611d0b4d0c9 in main /src/main.cpp:29

previously allocated by thread T0 here:
    #0 0x7f9c1e8b8357 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x5611d0b4c9f3 in Server::accept(int) /src/server.cpp:35
    #2 0x5611d0b4d0a2 in main /src/main.cpp:27

SUMMARY: AddressSanitizer: heap-use-after-free /src/session.cpp:22 in Session::name() const
```

The story writes itself: `accept` created a session, `disconnect` deleted it, and `broadcast` still had a
pointer to it. The fix is about **ownership** (who keeps the `Session` alive), not about line 22.

### LeakSanitizer

At exit, LSan lists memory that is no longer reachable:

```text
==5120==ERROR: LeakSanitizer: detected memory leaks

Direct leak of 64 byte(s) in 1 object(s) allocated from:
    #0 0x7f2b9c8b8357 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x55e3a7f0b1d6 in make_buffer(unsigned long) /src/buffer.cpp:4
    #2 0x55e3a7f0b4a1 in main /src/main.cpp:9

Indirect leak of 32 byte(s) in 2 object(s) allocated from:
    #0 0x7f2b9c8b8357 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x55e3a7f0b25c in Buffer::add_chunk() /src/buffer.cpp:11

SUMMARY: AddressSanitizer: 96 byte(s) leaked in 3 allocation(s).
```

A **direct** leak is a block nothing points to; an **indirect** leak is only reachable from a leaked block.
Fix the direct ones and the indirect ones usually disappear with them.

## UBSan

UBSan reports are one line, `file:line:column: runtime error: what happened`:

```text
/src/hash.cpp:12:15: runtime error: signed integer overflow: 2147483600 * 31 cannot be represented in type 'int'
/src/bits.cpp:7:20: runtime error: shift exponent 40 is too large for 32-bit type 'int'
/src/grid.cpp:18:9: runtime error: index 4 out of bounds for type 'int [4]'
/src/config.cpp:30:12: runtime error: load of value 7, which is not a valid value for type 'bool'
/src/widget.cpp:44:5: runtime error: member call on null pointer of type 'Widget'
```

By default UBSan **prints and continues**, and it reports each source location only once. In tests you want
a failure instead:

```console
$ g++ ... -fsanitize=undefined -fno-sanitize-recover=all        # abort on the first error
$ UBSAN_OPTIONS=print_stacktrace=1 ./tests                       # add a stack trace to each report
```

## TSan

TSan reports a data race with **both** accesses and where the threads were created:

```text
==================
WARNING: ThreadSanitizer: data race (pid=9123)
  Write of size 4 at 0x55a8f0c3e014 by thread T2:
    #0 worker(int) /src/counter.cpp:9 (app+0x1384)
    #1 void std::__invoke_impl<void, void (*)(int), int>(std::__invoke_other, void (*&&)(int), int&&) /usr/include/c++/13/bits/invoke.h:61 (app+0x1c2e)

  Previous write of size 4 at 0x55a8f0c3e014 by thread T1:
    #0 worker(int) /src/counter.cpp:9 (app+0x1384)
    #1 void std::__invoke_impl<void, void (*)(int), int>(std::__invoke_other, void (*&&)(int), int&&) /usr/include/c++/13/bits/invoke.h:61 (app+0x1c2e)

  Location is global 'counter' of size 4 at 0x55a8f0c3e014 (app+0x4014)

  Thread T2 (tid=9126, running) created by main thread at:
    #0 pthread_create ../../../../src/libsanitizer/tsan/tsan_interceptors_posix.cpp:1022 (libtsan.so.2+0x5ac1a)
    #1 main /src/counter.cpp:15 (app+0x1452)

SUMMARY: ThreadSanitizer: data race /src/counter.cpp:9 in worker(int)
==================
```

Two threads wrote the global `counter` at `counter.cpp:9` without synchronization. TSan only sees races that
**actually happen** in the run, so it needs tests that really exercise concurrency (many iterations, several
threads), and it reports a race even if the output "looks right".

## MSan

```text
==7731==WARNING: MemorySanitizer: use-of-uninitialized-value
    #0 0x55f1d2a4e1b6 in classify(int) /src/grade.cpp:6:9
    #1 0x55f1d2a4e3c0 in main /src/grade.cpp:15:5

  Uninitialized value was created by an allocation of 'score' in the stack frame of function 'main'
    #0 0x55f1d2a4e2f0 in main /src/grade.cpp:11

SUMMARY: MemorySanitizer: use-of-uninitialized-value /src/grade.cpp:6:9 in classify(int)
```

MSan reports where an uninitialized value was **used** to make a decision (a branch, a system call, a
pointer dereference), not where it was copied around, and (with `-fsanitize-memory-track-origins`) where it
came from.

## Runtime options and suppressions

Each sanitizer reads an environment variable of `key=value` pairs separated by `:`.

| Variable | Useful options |
| --- | --- |
| `ASAN_OPTIONS` | `detect_leaks=1`, `halt_on_error=1`, `detect_stack_use_after_return=1`, `abort_on_error=1` (core dump), `log_path=asan.log` |
| `UBSAN_OPTIONS` | `print_stacktrace=1`, `halt_on_error=1`, `suppressions=ubsan.supp` |
| `TSAN_OPTIONS` | `second_deadlock_stack=1`, `history_size=7`, `suppressions=tsan.supp` |
| `LSAN_OPTIONS` | `suppressions=lsan.supp` |

A **suppressions file** silences reports you can't fix right now, typically in third-party code:

```text
# tsan.supp
race:third_party/legacy_cache/*
# lsan.supp
leak:libfontconfig.so
```

> **Warning:** A suppression is technical debt with an expiry date. Suppress *third-party* code, keep the
> list short and reviewed, and never suppress a report in your own code to make CI green.

## Sanitizers versus Valgrind

**Valgrind memcheck** finds many of the same memory errors **without recompiling** (it runs the binary on a
synthetic CPU), but at a 20-50x slowdown, and it can't see stack or global overflows the way ASan does. It's
still handy for a binary you can't rebuild. Module 6 covers Valgrind's profiling tools.

## Common mistakes

- Only running sanitizers locally, once. Run the **whole test suite** under ASan+UBSan and TSan in CI.
- Building the tests with sanitizers but linking a non-instrumented copy of your library (missed bugs) or
  forgetting the flag at link time (link errors).
- Fixing the line in frame `#0` instead of reading the free/allocation stacks and fixing the ownership bug.
- Treating a clean run as proof: sanitizers only check the code paths your tests execute.
- Leaving UBSan in "print and continue" mode, so reports scroll by in a passing CI log.

:::quiz
Which sanitizer builds can you run in the **same** binary? (Choose all that apply.)

- [x] AddressSanitizer and UndefinedBehaviorSanitizer
- [ ] AddressSanitizer and ThreadSanitizer
- [x] ThreadSanitizer and UndefinedBehaviorSanitizer
- [ ] MemorySanitizer and AddressSanitizer

ASan, TSan and MSan each need their own shadow memory scheme and runtime, so they exclude each other. UBSan
adds simple checks around operations and combines with any of them.
:::

:::quiz
An ASan report says `heap-use-after-free`, and frame `#0` of the first stack is in `Session::name()`. Where
is the bug most likely?

- [ ] In `Session::name()`: it must be reading the wrong member
- [x] In whatever code keeps using a `Session` after the code in the "freed by" stack deleted it
- [ ] In the allocator: the memory was freed too early by `operator delete`

Frame `#0` is where the dangling pointer was **used**. The cause is an ownership or lifetime bug between the
"freed by" stack and the access, so the fix is usually about who owns the object.
:::

:::exercise Which sanitizer said that? {easy}
Classify sanitizer report headers.

**Input:** lines until the end of input, each the first line of a sanitizer report (or something else).

**Output:** one line per input line, decided by the first rule that matches:

| If the line contains | Print |
| --- | --- |
| `AddressSanitizer: ` | `ASan: ` + the first word after it; if that word is `attempting`, the second word instead |
| `LeakSanitizer: ` | `LSan: ` + everything after it |
| `ThreadSanitizer: ` | `TSan: ` + everything after it, up to (not including) ` (pid=` if present |
| `MemorySanitizer: ` | `MSan: ` + the first word after it |
| `: runtime error: ` | `UBSan: KIND at LOC`, where `LOC` is everything before `: runtime error: ` and `KIND` is everything after it up to (not including) the first `:`, or to the end |
| none of these | `unknown` |

Words are separated by single spaces.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "unknown\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

// The word starting at position pos (up to the next space or the end).
std::string wordAt(const std::string& s, std::size_t pos) {
    return s.substr(pos, s.find(' ', pos) - pos);
}

std::string classify(const std::string& line) {
    if (auto p = line.find("AddressSanitizer: "); p != std::string::npos) {
        std::size_t start = p + 18;
        std::string kind = wordAt(line, start);
        if (kind == "attempting") kind = wordAt(line, start + kind.size() + 1);
        return "ASan: " + kind;
    }
    if (auto p = line.find("LeakSanitizer: "); p != std::string::npos) return "LSan: " + line.substr(p + 15);
    if (auto p = line.find("ThreadSanitizer: "); p != std::string::npos) {
        std::string rest = line.substr(p + 17);
        return "TSan: " + rest.substr(0, rest.find(" (pid="));
    }
    if (auto p = line.find("MemorySanitizer: "); p != std::string::npos) return "MSan: " + wordAt(line, p + 17);
    const std::string marker = ": runtime error: ";
    if (auto p = line.find(marker); p != std::string::npos) {
        std::string message = line.substr(p + marker.size());
        return "UBSan: " + message.substr(0, message.find(':')) + " at " + line.substr(0, p);
    }
    return "unknown";
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << classify(line) << '\n';
}
```

```hint
`std::string::find` returns `npos` when the text isn't there, and `substr(pos, npos - pos)` (a huge count)
simply takes the rest of the string. That makes "up to X if present" a one-liner:
`s.substr(0, s.find(X))`.
```

```stdin
==48213==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x502000000024 at pc 0x55d0c4a1b2f3 bp 0x7ffd5e3c1a90 sp 0x7ffd5e3c1a88
WARNING: ThreadSanitizer: data race (pid=9123)
/src/hash.cpp:12:15: runtime error: signed integer overflow: 2147483600 * 31 cannot be represented in type 'int'
==5120==ERROR: LeakSanitizer: detected memory leaks
```

```expected
ASan: heap-buffer-overflow
TSan: data race
UBSan: signed integer overflow at /src/hash.cpp:12:15
LSan: detected memory leaks
```

```stdin
==31337==ERROR: AddressSanitizer: attempting double-free on 0x602000000010 in thread T0:
==7731==WARNING: MemorySanitizer: use-of-uninitialized-value
WARNING: ThreadSanitizer: lock-order-inversion (potential deadlock) (pid=4242)
Segmentation fault (core dumped)
/src/widget.cpp:44:5: runtime error: member call on null pointer of type 'Widget'
```

```expected
ASan: double-free
MSan: use-of-uninitialized-value
TSan: lock-order-inversion (potential deadlock)
unknown
UBSan: member call on null pointer of type 'Widget' at /src/widget.cpp:44:5
```

```stdin
==9==ERROR: AddressSanitizer: SEGV on unknown address 0x000000000000 (pc 0x55e1 bp 0x7ffd sp 0x7ffc T0)
src/a.cpp:3:7: runtime error: execution reached the end of a value-returning function without returning a value
all tests passed
```

```expected hidden
ASan: SEGV
UBSan: execution reached the end of a value-returning function without returning a value at src/a.cpp:3:7
unknown
```
:::

:::exercise Summarize an ASan report {medium}
Turn a full AddressSanitizer report into a five-line summary a reviewer can read at a glance.

**Input:** one ASan report, line by line, until the end of input.

**Parsing rules:**
- The **header** is the line containing `ERROR: AddressSanitizer: `. The **kind** is the first word after
  that text; if it is `attempting`, the next word.
- The **access** line starts with `READ of size` or `WRITE of size`; the access is that line up to (not
  including) ` at `. It may be missing.
- A **frame** line, after optional spaces, starts with `#`. It looks like `#N ADDRESS in FUNCTION LOCATION`:
  the function is the text between ` in ` and the **last** space; the location is the text after the last
  space. Function names can contain spaces.
- A frame is a **user frame** unless its location starts with `/usr/`, `../` or `(`.
- The frames right after the header (and access line) form the **at** stack. The frames after a line
  `freed by thread ... here:` form the **freed** stack, and the frames after a line that starts with
  `allocated by thread` or `previously allocated by thread` form the **allocated** stack.
- Stop reading at the line starting with `SUMMARY:`.

**Output:** these lines, in this order, each only if that part exists in the report:

```text
bug: KIND
access: ACCESS
at: FUNCTION LOCATION
freed: FUNCTION LOCATION
allocated: FUNCTION LOCATION
```

For each stack, print its **first user frame**, or `?` if it has none.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <optional>
#include <string>
#include <vector>

struct Frame {
    std::string function;
    std::string location;
};

bool isUserFrame(const Frame& f) {
    for (const char* prefix : {"/usr/", "../", "("})
        if (f.location.rfind(prefix, 0) == 0) return false;
    return true;
}

std::optional<Frame> parseFrame(const std::string& line) {
    std::size_t start = line.find_first_not_of(' ');
    if (start == std::string::npos || line[start] != '#') return std::nullopt;
    std::size_t in = line.find(" in ", start);
    std::size_t last = line.rfind(' ');
    if (in == std::string::npos || last <= in + 3) return std::nullopt;
    return Frame{line.substr(in + 4, last - (in + 4)), line.substr(last + 1)};
}

struct Stack {
    std::string label;
    std::optional<Frame> firstUser;
};

int main() {
    std::string kind, access;
    std::vector<Stack> stacks;          // in order of appearance
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("SUMMARY:", 0) == 0) break;
        if (auto p = line.find("ERROR: AddressSanitizer: "); p != std::string::npos) {
            std::size_t start = p + 25;
            kind = line.substr(start, line.find(' ', start) - start);
            if (kind == "attempting") {
                start += kind.size() + 1;
                kind = line.substr(start, line.find(' ', start) - start);
            }
            stacks.push_back({"at", std::nullopt});
        } else if (line.rfind("READ of size", 0) == 0 || line.rfind("WRITE of size", 0) == 0) {
            access = line.substr(0, line.find(" at "));
        } else if (line.rfind("freed by thread", 0) == 0) {
            stacks.push_back({"freed", std::nullopt});
        } else if (line.rfind("allocated by thread", 0) == 0 || line.rfind("previously allocated by thread", 0) == 0) {
            stacks.push_back({"allocated", std::nullopt});
        } else if (auto frame = parseFrame(line); frame && !stacks.empty()) {
            if (!stacks.back().firstUser && isUserFrame(*frame)) stacks.back().firstUser = frame;
        }
    }

    if (!kind.empty()) std::cout << "bug: " << kind << '\n';
    if (!access.empty()) std::cout << "access: " << access << '\n';
    for (const char* label : {"at", "freed", "allocated"}) {
        for (const auto& s : stacks) {
            if (s.label != label) continue;
            std::cout << label << ": ";
            if (s.firstUser) std::cout << s.firstUser->function << ' ' << s.firstUser->location << '\n';
            else std::cout << "?\n";
        }
    }
}
```

```hint
Keep a "current stack" that changes when you see the header, a `freed by` line or an `allocated by` line.
Each frame line goes to the current stack, which only remembers its first user frame.
```

```hint
For the function name, find `" in "` from the left and the last space from the right
(`line.rfind(' ')`); the function is everything in between. That works even for
`sum(std::vector<int, std::allocator<int> > const&)`.
```

```stdin
=================================================================
==48213==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x502000000024 at pc 0x55d0c4a1b2f3 bp 0x7ffd5e3c1a90 sp 0x7ffd5e3c1a88
READ of size 4 at 0x502000000024 thread T0
    #0 0x55d0c4a1b2f2 in sum(std::vector<int, std::allocator<int> > const&) /src/stats.cpp:8
    #1 0x55d0c4a1b5a7 in main /src/main.cpp:14
    #2 0x7f3a8e229d8f in __libc_start_call_main ../sysdeps/nptl/libc_start_call_main.h:58
    #3 0x55d0c4a1b1c4 in _start (/src/build/app+0x11c4)

0x502000000024 is located 0 bytes after 20-byte region [0x502000000010,0x502000000024)
allocated by thread T0 here:
    #0 0x7f3a8e6b8357 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x55d0c4a1b9e1 in std::__new_allocator<int>::allocate(unsigned long, void const*) /usr/include/c++/13/bits/new_allocator.h:151
    #2 0x55d0c4a1b55b in main /src/main.cpp:13

SUMMARY: AddressSanitizer: heap-buffer-overflow /src/stats.cpp:8 in sum(std::vector<int, std::allocator<int> > const&)
Shadow bytes around the buggy address:
    #9 0x0 in fake /src/should_be_ignored.cpp:1
```

```expected
bug: heap-buffer-overflow
access: READ of size 4
at: sum(std::vector<int, std::allocator<int> > const&) /src/stats.cpp:8
allocated: main /src/main.cpp:13
```

```stdin
==51007==ERROR: AddressSanitizer: heap-use-after-free on address 0x503000000040 at pc 0x5611d0b4c35e bp 0x7ffc8a3e1f60 sp 0x7ffc8a3e1f58
WRITE of size 8 at 0x503000000040 thread T0
    #0 0x5611d0b4c35d in Session::rename(std::string const&) /src/session.cpp:22
    #1 0x5611d0b4c8a4 in Server::broadcast(std::string const&) /src/server.cpp:41
    #2 0x5611d0b4d0e1 in main /src/main.cpp:30

0x503000000040 is located 16 bytes inside of 48-byte region [0x503000000030,0x503000000060)
freed by thread T0 here:
    #0 0x7f9c1e8b9a2d in operator delete(void*, unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:164
    #1 0x5611d0b4cb17 in Server::disconnect(int) /src/server.cpp:58
    #2 0x5611d0b4d0c9 in main /src/main.cpp:29

previously allocated by thread T0 here:
    #0 0x7f9c1e8b8357 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x5611d0b4c9f3 in Server::accept(int) /src/server.cpp:35
    #2 0x5611d0b4d0a2 in main /src/main.cpp:27

SUMMARY: AddressSanitizer: heap-use-after-free /src/session.cpp:22 in Session::rename(std::string const&)
```

```expected
bug: heap-use-after-free
access: WRITE of size 8
at: Session::rename(std::string const&) /src/session.cpp:22
freed: Server::disconnect(int) /src/server.cpp:58
allocated: Server::accept(int) /src/server.cpp:35
```

```stdin
==31337==ERROR: AddressSanitizer: attempting double-free on 0x602000000010 in thread T0:
    #0 0x7f8d3c4b6f1d in operator delete(void*, unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:164
    #1 0x5633a1e0a2b7 in Buffer::~Buffer() /src/buffer.h:12
    #2 0x5633a1e0a3c1 in main /src/main.cpp:20

0x602000000010 is located 0 bytes inside of 4-byte region [0x602000000010,0x602000000014)
freed by thread T0 here:
    #0 0x7f8d3c4b6f1d in operator delete(void*, unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:164
    #1 0x7f8d3c4b0000 in std::default_delete<int>::operator()(int*) const /usr/include/c++/13/bits/unique_ptr.h:99

previously allocated by thread T0 here:
    #0 0x7f8d3c4b5a87 in operator new(unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:99
    #1 0x5633a1e0a26f in Buffer::Buffer(unsigned long) /src/buffer.h:8
    #2 0x5633a1e0a38b in main /src/main.cpp:17

SUMMARY: AddressSanitizer: double-free ../../../../src/libsanitizer/asan/asan_new_delete.cpp:164 in operator delete(void*, unsigned long)
==31337==ABORTING
```

```expected hidden
bug: double-free
at: Buffer::~Buffer() /src/buffer.h:12
freed: ?
allocated: Buffer::Buffer(unsigned long) /src/buffer.h:8
```
:::

:::exercise Deduplicate UBSan output {medium}
A CI job ran the test suite under UBSan (in "print and continue" mode, across several processes), and the
log is full of repeated reports. Group them by source location.

**Input:** log lines until the end of input. A UBSan report is a line of the form
`PATH:LINE:COL: runtime error: MESSAGE` (find the first occurrence of `: runtime error: `; `LINE` and `COL`
are the last two `:`-separated numbers before it, and `PATH` is everything before those). Other lines are
ignored.

**Output:** one line per distinct location `(PATH, LINE, COL)`, sorted by `PATH` (as a string), then `LINE`
(as a number), then `COL` (as a number):

```text
PATH:LINE:COL xCOUNT KIND
```

where `COUNT` is how many reports had that location and `KIND` is the **first** report's message up to (not
including) its first `:` (or the whole message if there is none). Then a final line `distinct: D, total: T`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "distinct: 0, total: 0\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <tuple>

struct Group {
    int count = 0;
    std::string kind;
};

int main() {
    const std::string marker = ": runtime error: ";
    std::map<std::tuple<std::string, int, int>, Group> groups;   // sorted exactly as required
    int total = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::size_t p = line.find(marker);
        if (p == std::string::npos) continue;
        std::string loc = line.substr(0, p);
        std::size_t c2 = loc.rfind(':');
        std::size_t c1 = loc.rfind(':', c2 - 1);
        std::string path = loc.substr(0, c1);
        int lineNo = std::stoi(loc.substr(c1 + 1, c2 - c1 - 1));
        int col = std::stoi(loc.substr(c2 + 1));
        std::string message = line.substr(p + marker.size());
        Group& g = groups[{path, lineNo, col}];
        if (g.count++ == 0) g.kind = message.substr(0, message.find(':'));
        ++total;
    }
    for (const auto& [key, g] : groups) {
        const auto& [path, lineNo, col] = key;
        std::cout << path << ':' << lineNo << ':' << col << " x" << g.count << ' ' << g.kind << '\n';
    }
    std::cout << "distinct: " << groups.size() << ", total: " << total << '\n';
}
```

```hint
A `std::map` keyed by `std::tuple<std::string, int, int>` sorts by path, then line, then column, which is
exactly the required order. Parse line and column as numbers so that line 9 comes before line 10.
```

```stdin
[ RUN      ] Hash.Mixes
/src/hash.cpp:12:15: runtime error: signed integer overflow: 2147483600 * 31 cannot be represented in type 'int'
[       OK ] Hash.Mixes
/src/bits.cpp:7:20: runtime error: shift exponent 40 is too large for 32-bit type 'int'
/src/hash.cpp:12:15: runtime error: signed integer overflow: 2147483000 * 31 cannot be represented in type 'int'
/src/hash.cpp:9:3: runtime error: signed integer overflow: 2147483647 + 1 cannot be represented in type 'int'
```

```expected
/src/bits.cpp:7:20 x1 shift exponent 40 is too large for 32-bit type 'int'
/src/hash.cpp:9:3 x1 signed integer overflow
/src/hash.cpp:12:15 x2 signed integer overflow
distinct: 3, total: 4
```

```stdin
/src/grid.cpp:18:9: runtime error: index 4 out of bounds for type 'int [4]'
/src/grid.cpp:18:12: runtime error: index 5 out of bounds for type 'int [4]'
/src/grid.cpp:100:1: runtime error: execution reached the end of a value-returning function without returning a value
/src/grid.cpp:18:9: runtime error: index 7 out of bounds for type 'int [4]'
/src/app.cpp:5:5: runtime error: load of value 7, which is not a valid value for type 'bool'
```

```expected
/src/app.cpp:5:5 x1 load of value 7, which is not a valid value for type 'bool'
/src/grid.cpp:18:9 x2 index 4 out of bounds for type 'int [4]'
/src/grid.cpp:18:12 x1 index 5 out of bounds for type 'int [4]'
/src/grid.cpp:100:1 x1 execution reached the end of a value-returning function without returning a value
distinct: 4, total: 5
```

```stdin
All 12 tests passed.
```

```expected hidden
distinct: 0, total: 0
```

```stdin
C:/work/src/a.cpp:3:1: runtime error: division by zero
C:/work/src/a.cpp:3:1: runtime error: division by zero
```

```expected hidden
C:/work/src/a.cpp:3:1 x2 division by zero
distinct: 1, total: 2
```
:::
