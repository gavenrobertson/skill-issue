---
title: Safer Types, Warnings and Hardening
summary: Make mistakes fail to compile with [[nodiscard]], enum class and strong types; turn on the warning flags that matter and decide on -Werror; harden the standard library and the binary; and where the C++ safety debate (profiles, contracts, hardened library) is heading.
---

## Let the type system say no

The cheapest bug is the one that doesn't compile. Three tools turn whole classes of mistakes into
compile errors or warnings.

### [[nodiscard]]

`[[nodiscard]]` (C++17) makes the compiler warn when a caller ignores a return value. Use it when ignoring
the result is almost certainly a bug:

- functions that report **errors** or **success** (`bool try_push(...)`, `std::error_code`, a `Status`);
- functions with **no side effects**, whose only point is the result (`empty()`, `size()`, `parse()`);
- functions that **acquire resources** (`make_connection()`, `allocate()`).

```cpp
[[nodiscard]] bool try_push(int value);
[[nodiscard("check whether the file was opened")]] std::optional<File> open(std::string_view path);  // C++20 reason
struct [[nodiscard]] Status { int code; };   // on a type: every function returning Status is nodiscard

queue.try_push(42);               // warning: ignoring return value ... declared with attribute 'nodiscard'
(void)queue.try_push(42);         // deliberately discarded: says so
```

The standard library marks functions like `std::vector::empty()` as nodiscard, which catches the classic
`v.empty();` written when `v.clear();` was meant.

Related attributes worth knowing: `[[maybe_unused]]` (silence unused warnings deliberately),
`[[fallthrough]]` (an intentional fall-through in a `switch`), `[[deprecated("use X")]]`, `[[noreturn]]`.

### enum class

Plain `enum`s convert implicitly to `int` and leak their enumerator names into the surrounding scope.
**Enum.3: Prefer class enums over "plain" enums.** A scoped enum is its own type:

```cpp
enum Color { red, green };          // plain: red is an int-ish constant in the enclosing scope
enum class Level { info, warn };    // scoped: Level::info, no implicit conversion
enum class Port : std::uint16_t { http = 80, https = 443 };   // explicit underlying type

void log(Level level, const std::string& msg);
log(Level::warn, "disk almost full");   // OK
log(1, "disk almost full");             // error: no conversion from int to Level
int n = static_cast<int>(Level::warn);  // conversion only when you ask (std::to_underlying in C++23)
```

### Strong types and no bool parameters

The same idea generalizes. A function `transfer(int from, int to, int cents)` accepts its arguments in any
order. Wrapping each meaning in its own type (`AccountId`, `Cents`) makes a swapped call a compile error.
The "Idioms & Design Patterns" module in the Expert track builds a full strong-typedef template; for
day-to-day code, a small `struct` with an `explicit` constructor already gets most of the benefit.

Boolean parameters are the most common unnamed-meaning parameters: `render(true, false)` is unreadable
and easy to swap. Replace them with enums: `render(Shadows::on, Antialias::off)`.

## Warnings: the free static analyzer

Compiler warnings find real bugs for free. The default warning set is tiny, so professional builds turn
on much more:

| Flag | What it catches |
| --- | --- |
| `-Wall` | the common set: uninitialized use, `-Wparentheses`, `-Wsign-compare`, `-Wreturn-type`, unused variables, misleading indentation, ... |
| `-Wextra` | more: unused parameters, missing initializers, comparisons that are always true, ... |
| `-Wpedantic` | non-standard extensions (variable-length arrays, `__int128` in some contexts, ...) |
| `-Wconversion` | implicit conversions that may lose data |
| `-Wsign-conversion` | implicit signed/unsigned conversions (noisy) |
| `-Wshadow` | a variable hiding another (`count` hiding the member `count`) |
| `-Wnon-virtual-dtor` | a class with virtual functions but a non-virtual destructor |
| `-Wold-style-cast` | C-style casts |
| `-Woverloaded-virtual` | a derived function hiding a base class virtual |
| `-Wnull-dereference` | paths that dereference null (with optimization) |
| `-Wimplicit-fallthrough` | a `case` falling into the next without `[[fallthrough]]` |
| `-Wdouble-promotion` | `float` silently promoted to `double` |
| `-Wformat=2` | `printf`-style format string problems |

A common baseline for new code is
`-Wall -Wextra -Wpedantic -Wconversion -Wshadow -Wnon-virtual-dtor -Wold-style-cast -Woverloaded-virtual`.
Here is `-Wall` catching a real bug:

```cpp run warns
#include <iostream>

int main() {
    int retries = 3;
    if (retries = 0) {                       // meant ==; -Wparentheses warns
        std::cout << "no retries left\n";
    }
    std::cout << "retries: " << retries << '\n';
}
```

```output
retries: 0
```

### -Werror: two schools

`-Werror` turns every warning into an error, so warnings can't pile up.

- **Strict school:** `-Werror` always. Nobody can merge code with warnings; the warning count stays at zero.
- **CI school:** `-Werror` in CI and developer builds, but **not** in the build scripts you ship to users,
  because a newer compiler adds new warnings and would break their build of your unchanged code.

Most teams converge on "zero warnings, enforced in CI" plus selective `-Werror=<flag>` for warnings that
are always bugs, like `-Werror=return-type`. When you inherit a code base with thousands of warnings,
turn flags on one at a time and fix them in batches, rather than drowning the team.

## Hardening the build

Hardening means compiling so that bugs that slip through **fail safely** (abort) instead of silently
corrupting memory, which is what attackers exploit.

| Option | Effect |
| --- | --- |
| `-D_GLIBCXX_ASSERTIONS` | libstdc++ precondition checks: bounds in `operator[]`, `front()` on empty, ... |
| `-D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_FAST` | the libc++ equivalent |
| `-D_FORTIFY_SOURCE=3` (with `-O1` or higher) | checks buffer sizes in `memcpy`, `strcpy`, ... |
| `-fstack-protector-strong` | detects stack buffer overflows on return |
| `-fstack-clash-protection`, `-fcf-protection` | guard pages and control-flow integrity on x86 |
| `-ftrivial-auto-var-init=zero` | zero-initializes locals that would otherwise be uninitialized |
| `-fhardened` (GCC 14) | turns on a recommended set of the above at once |
| `-D_GLIBCXX_DEBUG` | full debug mode with checked iterators; slow and changes the ABI, tests only |

The OpenSSF "Compiler Options Hardening Guide for C and C++" is the reference most companies follow.

## The C++ safety debate, briefly

Since about 2022, governments and security agencies (the NSA, CISA and the US White House's ONCD among
them) have urged the industry to move toward **memory-safe languages**, citing studies that around 70% of
serious vulnerabilities in large C and C++ code bases are memory-safety bugs. The C++ community's
responses so far:

- **Contracts** (C++26): `pre(...)`, `post(...)` and `contract_assert(...)` on functions, with
  configurable checking (ignore, observe, enforce). They make preconditions visible to tools and checkable.
- **Hardened standard library** (C++26): standardized precondition checks for `operator[]`, `front()`,
  `span`, `optional` and more, like `_GLIBCXX_ASSERTIONS`.
- **Erroneous behavior** (C++26): reading an uninitialized local becomes a defined but diagnosable
  error instead of UB.
- **Profiles** (championed by Stroustrup): opt-in, compiler-enforced rule sets ("type safety", "bounds
  safety", "lifetime safety") that reject unsafe constructs within a file or scope. They grew out of the
  Core Guidelines' profiles section; they were not ready for C++26 and work continues.
- **Safe C++** (Sean Baxter's proposal): a Rust-like borrow checker and a safe subset. The committee chose
  to prioritize profiles instead.
- **Successor languages** experimenting outside the standard: Herb Sutter's **cppfront** ("Cpp2"),
  Google's **Carbon**, and of course interoperating with **Rust**.

What this means for your code today: the practices in this module (no raw ownership, spans, checked
arithmetic, always-initialize, warnings, sanitizers, hardened libraries) are exactly what the
standardized features and profiles will enforce. Code written this way is ready for them.

:::quiz
You add `[[nodiscard]]` to `bool Queue::try_push(int)`. What happens to existing code that calls
`queue.try_push(5);` without using the result?

- [ ] It no longer compiles.
- [x] It still compiles, with a warning (an error under `-Werror`).
- [ ] The return value is discarded at run time with an exception.
- [ ] Nothing: `[[nodiscard]]` is only documentation.

`[[nodiscard]]` produces a warning, not an error, so it can be added to existing APIs gradually. With
`-Werror` (or `-Werror=unused-result`), ignored results stop the build.
:::

:::quiz
Which statements about `-D_GLIBCXX_ASSERTIONS` are true?

- [x] It makes `v[i]` with an out-of-range `i` abort with a message instead of reading out of bounds.
- [x] It is cheap enough that some Linux distributions build all their packages with it.
- [ ] It changes the ABI, so all libraries must be rebuilt with it.
- [ ] It turns undefined behavior into exceptions you can catch.

It adds precondition checks that abort. Unlike `_GLIBCXX_DEBUG`, it doesn't change the layout of library
types, so it can be mixed freely with code built without it.
:::

## Exercises

:::exercise Scoped enums stop the mix-up {easy}
This job logger uses `int` constants for both job states and log levels. One call passes them in the
wrong order, and the compiler can't notice: they're all `int`s.

Replace both sets of constants with `enum class` types (`JobState` with `queued`, `running`, `done`, and
`LogLevel` with `info`, `warn`, `error`). The swapped call then fails to compile: fix it.

Jobs start `queued`. Events: `start` makes a job `running` and logs `info`; `finish` makes it `done` and
logs `info`; `fail` logs `error` with the job's **current** state, then sets it back to `queued`; any
other event logs `warn` with the current state.

**Input:** lines `JOB EVENT`.
**Output:** per line, `[LEVEL] JOB is STATE` with `LEVEL` one of `INFO`, `WARN`, `ERROR`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

const int QUEUED = 0, RUNNING = 1, DONE = 2;
const int INFO = 0, WARN = 1, ERROR = 2;

const char* state_name(int state) {
    switch (state) {
        case QUEUED: return "queued";
        case RUNNING: return "running";
        case DONE: return "done";
    }
    return "?";
}

const char* level_name(int level) {
    switch (level) {
        case INFO: return "INFO";
        case WARN: return "WARN";
        case ERROR: return "ERROR";
    }
    return "?";
}

void log(int level, const std::string& job, int state) {
    std::cout << '[' << level_name(level) << "] " << job << " is " << state_name(state) << '\n';
}

int main() {
    std::map<std::string, int> states;
    std::string job, event;
    while (std::cin >> job >> event) {
        auto [it, inserted] = states.try_emplace(job, QUEUED);
        int& state = it->second;
        if (event == "start") {
            state = RUNNING;
            log(INFO, job, state);
        } else if (event == "finish") {
            state = DONE;
            log(INFO, job, state);
        } else if (event == "fail") {
            log(state, job, ERROR);
            state = QUEUED;
        } else {
            log(WARN, job, state);
        }
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

enum class JobState { queued, running, done };
enum class LogLevel { info, warn, error };

const char* state_name(JobState state) {
    switch (state) {
        case JobState::queued: return "queued";
        case JobState::running: return "running";
        case JobState::done: return "done";
    }
    return "?";
}

const char* level_name(LogLevel level) {
    switch (level) {
        case LogLevel::info: return "INFO";
        case LogLevel::warn: return "WARN";
        case LogLevel::error: return "ERROR";
    }
    return "?";
}

void log(LogLevel level, const std::string& job, JobState state) {
    std::cout << '[' << level_name(level) << "] " << job << " is " << state_name(state) << '\n';
}

int main() {
    std::map<std::string, JobState> states;
    std::string job, event;
    while (std::cin >> job >> event) {
        auto [it, inserted] = states.try_emplace(job, JobState::queued);
        JobState& state = it->second;
        if (event == "start") {
            state = JobState::running;
            log(LogLevel::info, job, state);
        } else if (event == "finish") {
            state = JobState::done;
            log(LogLevel::info, job, state);
        } else if (event == "fail") {
            log(LogLevel::error, job, state);
            state = JobState::queued;
        } else {
            log(LogLevel::warn, job, state);
        }
    }
}
```

```hint
After the change, `log(state, job, ERROR)` produces "cannot convert 'JobState' to 'LogLevel'". The
compiler found the bug for you.
```

```stdin
build start
build fail
build start
build finish
```

```expected
[INFO] build is running
[ERROR] build is running
[INFO] build is running
[INFO] build is done
```

```stdin
deploy pause
deploy fail
```

```expected
[WARN] deploy is queued
[ERROR] deploy is queued
```

```stdin
a start
b fail
a fail
a resume
```

```expected hidden
[INFO] a is running
[ERROR] b is queued
[ERROR] a is running
[WARN] a is queued
```

```checks
must enum\s+class\s+JobState :: Declare enum class JobState.
must enum\s+class\s+LogLevel :: Declare enum class LogLevel.
mustnot const\s+int\s+(QUEUED|INFO) :: Remove the int constants.
```
:::

:::exercise Strong IDs {medium}
A library system identifies members and books by integers, and `describe_loan(int member, int book)`
happily accepts them in either order. The `reserve` command calls it with the arguments swapped.

Introduce two strong types, `struct MemberId` and `struct BookId`, each wrapping an `int` with an
`explicit` constructor (and a defaulted `operator<=>` so they can be map keys). Use them in the maps and in
`describe_loan`. The swapped call stops compiling: fix it.

**Input:** commands until the end of input:
`member ID NAME`, `book ID TITLE` (one word), `loan MEMBER_ID BOOK_ID`, `reserve MEMBER_ID BOOK_ID`.
**Output:** for `loan`, `NAME borrows TITLE`; for `reserve`, `NAME reserves TITLE`; if an ID is unknown,
`unknown member ID` or `unknown book ID` (checking the member first).

```cpp starter
#include <iostream>
#include <map>
#include <string>

std::map<int, std::string> members;
std::map<int, std::string> books;

std::string describe_loan(int member, int book, const std::string& verb) {
    const auto m = members.find(member);
    if (m == members.end()) return "unknown member " + std::to_string(member);
    const auto b = books.find(book);
    if (b == books.end()) return "unknown book " + std::to_string(book);
    return m->second + " " + verb + " " + b->second;
}

int main() {
    std::string command;
    while (std::cin >> command) {
        if (command == "member" || command == "book") {
            int id = 0;
            std::string name;
            std::cin >> id >> name;
            (command == "member" ? members : books)[id] = name;
        } else {
            int member = 0, book = 0;
            std::cin >> member >> book;
            if (command == "loan") std::cout << describe_loan(member, book, "borrows") << '\n';
            else std::cout << describe_loan(book, member, "reserves") << '\n';
        }
    }
}
```

```cpp solution
#include <compare>
#include <iostream>
#include <map>
#include <string>

struct MemberId {
    explicit MemberId(int v) : value(v) {}
    int value;
    auto operator<=>(const MemberId&) const = default;
};

struct BookId {
    explicit BookId(int v) : value(v) {}
    int value;
    auto operator<=>(const BookId&) const = default;
};

std::map<MemberId, std::string> members;
std::map<BookId, std::string> books;

std::string describe_loan(MemberId member, BookId book, const std::string& verb) {
    const auto m = members.find(member);
    if (m == members.end()) return "unknown member " + std::to_string(member.value);
    const auto b = books.find(book);
    if (b == books.end()) return "unknown book " + std::to_string(book.value);
    return m->second + " " + verb + " " + b->second;
}

int main() {
    std::string command;
    while (std::cin >> command) {
        if (command == "member" || command == "book") {
            int id = 0;
            std::string name;
            std::cin >> id >> name;
            if (command == "member") members[MemberId{id}] = name;
            else books[BookId{id}] = name;
        } else {
            int member = 0, book = 0;
            std::cin >> member >> book;
            const char* verb = command == "loan" ? "borrows" : "reserves";
            std::cout << describe_loan(MemberId{member}, BookId{book}, verb) << '\n';
        }
    }
}
```

```hint
`auto operator<=>(const MemberId&) const = default;` gives the struct all comparison operators, which is
what `std::map` needs for its keys.
```

```stdin
member 1 ada
member 2 alan
book 1 dune
book 2 emma
loan 1 2
reserve 2 1
```

```expected
ada borrows emma
alan reserves dune
```

```stdin
member 7 grace
book 3 ulysses
reserve 7 3
loan 3 7
```

```expected
grace reserves ulysses
unknown member 3
```

```stdin
member 1 x
book 2 y
reserve 1 1
reserve 9 2
loan 1 2
```

```expected hidden
unknown book 1
unknown member 9
x borrows y
```

```checks
must struct\s+MemberId :: Define struct MemberId.
must struct\s+BookId :: Define struct BookId.
must explicit\s+MemberId\s*\( :: Give MemberId an explicit constructor.
must explicit\s+BookId\s*\( :: Give BookId an explicit constructor.
mustnot describe_loan\s*\(\s*int :: describe_loan must take the strong types.
```
:::

:::exercise Don't ignore the result {medium}
A bounded queue's `try_push` returns `false` when the queue is full, and `try_pop` returns an empty
`std::optional` when it is empty. The caller ignores both results, so it reports items as queued even when
they were dropped.

Mark `try_push` and `try_pop` `[[nodiscard]]` (the compiler then warns about every ignored result) and
handle the results.

**Input:** the capacity, then commands `push X` and `pop` until the end of input.
**Output:** `queued X` or `dropped X` for each push; `popped X` or `empty` for each pop; finally
`size N`.

```cpp starter
#include <deque>
#include <iostream>
#include <optional>
#include <string>

class BoundedQueue {
public:
    explicit BoundedQueue(std::size_t capacity) : capacity_(capacity) {}
    bool try_push(int value) {
        if (items_.size() == capacity_) return false;
        items_.push_back(value);
        return true;
    }
    std::optional<int> try_pop() {
        if (items_.empty()) return std::nullopt;
        const int value = items_.front();
        items_.pop_front();
        return value;
    }
    std::size_t size() const { return items_.size(); }

private:
    std::size_t capacity_;
    std::deque<int> items_;
};

int main() {
    std::size_t capacity = 0;
    std::cin >> capacity;
    BoundedQueue queue(capacity);
    std::string command;
    while (std::cin >> command) {
        if (command == "push") {
            int x = 0;
            std::cin >> x;
            queue.try_push(x);
            std::cout << "queued " << x << '\n';
        } else {
            std::cout << "popped " << queue.try_pop().value_or(0) << '\n';
        }
    }
    std::cout << "size " << queue.size() << '\n';
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <optional>
#include <string>

class BoundedQueue {
public:
    explicit BoundedQueue(std::size_t capacity) : capacity_(capacity) {}
    [[nodiscard]] bool try_push(int value) {
        if (items_.size() == capacity_) return false;
        items_.push_back(value);
        return true;
    }
    [[nodiscard]] std::optional<int> try_pop() {
        if (items_.empty()) return std::nullopt;
        const int value = items_.front();
        items_.pop_front();
        return value;
    }
    [[nodiscard]] std::size_t size() const { return items_.size(); }

private:
    std::size_t capacity_;
    std::deque<int> items_;
};

int main() {
    std::size_t capacity = 0;
    std::cin >> capacity;
    BoundedQueue queue(capacity);
    std::string command;
    while (std::cin >> command) {
        if (command == "push") {
            int x = 0;
            std::cin >> x;
            if (queue.try_push(x)) std::cout << "queued " << x << '\n';
            else std::cout << "dropped " << x << '\n';
        } else if (const auto value = queue.try_pop()) {
            std::cout << "popped " << *value << '\n';
        } else {
            std::cout << "empty\n";
        }
    }
    std::cout << "size " << queue.size() << '\n';
}
```

```hint
`value_or(0)` hides the "empty" case just as effectively as ignoring the result does. Test the optional
instead: `if (const auto value = queue.try_pop()) { ... } else { ... }`.
```

```stdin
2
push 1
push 2
push 3
pop
push 4
```

```expected
queued 1
queued 2
dropped 3
popped 1
queued 4
size 2
```

```stdin
1
pop
push 0
pop
pop
```

```expected
empty
queued 0
popped 0
empty
size 0
```

```stdin
0
push 5
pop
```

```expected hidden
dropped 5
empty
size 0
```

```checks
must \[\[nodiscard\]\]\s*bool\s+try_push :: Mark try_push [[nodiscard]].
must \[\[nodiscard\]\]\s*std::optional<int>\s+try_pop :: Mark try_pop [[nodiscard]].
mustnot value_or :: Handle the empty case explicitly.
```
:::
