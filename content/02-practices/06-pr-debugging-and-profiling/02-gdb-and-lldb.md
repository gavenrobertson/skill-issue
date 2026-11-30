---
title: Debuggers - gdb and lldb Essentials
summary: The debugger commands you actually use - building for debugging, running and attaching, breakpoints (conditional, temporary, ignore counts), stepping, printing and formatting values, backtraces and frames, watchpoints, threads, core dumps, and the gdb/lldb equivalents side by side.
---

Print statements answer the questions you thought of in advance. A **debugger** lets you stop the program
at any point and ask new questions: what is in this variable, who called this function, when did this field
change. On Linux the standard debugger is **gdb**; on macOS (and with Clang everywhere) it's **lldb**.
IDE debuggers (VS Code, CLion, Visual Studio, Qt Creator) are front-ends to these, so the concepts transfer
directly.

## Build for debugging

```console
$ g++ -std=c++20 -g -O0 main.cpp -o app          # -g: debug info; -O0 or -Og: code that matches the source
```

With optimization (`-O2`), the debugger still works, but variables show as `<optimized out>`, lines execute
out of order and functions vanish into their callers. Use `-Og` or a `Debug` build for stepping through
logic, and `RelWithDebInfo` (`-O2 -g`) when you need to debug the optimized program itself, for example a
crash that only happens in release builds.

## A first session

```console
$ gdb --args ./app --input orders.csv       # --args: everything after the program is its arguments
(gdb) break parse_order                      # stop when parse_order is called
Breakpoint 1 at 0x401a2c: file orders.cpp, line 31.
(gdb) run
Breakpoint 1, parse_order (line="17,widget,-3") at orders.cpp:31
31          auto fields = split(line, ',');
(gdb) next                                   # run this line, stop at the next one
32          int quantity = std::stoi(fields[2]);
(gdb) print fields
$1 = std::vector of length 3, capacity 4 = {"17", "widget", "-3"}
(gdb) next
33          if (quantity < 0) throw InvalidOrder{line};
(gdb) print quantity
$2 = -3
(gdb) backtrace
#0  parse_order (line="17,widget,-3") at orders.cpp:33
#1  0x0000000000401d7e in load_orders (path="orders.csv") at orders.cpp:58
#2  0x0000000000402190 in main (argc=3, argv=0x7fffffffe2c8) at main.cpp:12
(gdb) frame 1                                # look at the caller's variables
#1  0x0000000000401d7e in load_orders (path="orders.csv") at orders.cpp:58
58              orders.push_back(parse_order(line));
(gdb) info locals
line = "17,widget,-3"
orders = std::vector of length 41, capacity 64 = {...}
(gdb) continue
```

gdb's pretty printers show standard containers and strings readably. Pressing Enter repeats the last
command, which makes `next`, `next`, `next` quick.

## The commands you need

| Task | gdb | lldb |
| --- | --- | --- |
| start | `run` (`r`), `run ARGS` | `process launch` (`r`) |
| breakpoint at a line | `break file.cpp:42` (`b`) | `breakpoint set --file file.cpp --line 42` (`b file.cpp:42`) |
| breakpoint on a function | `break parse_order` | `breakpoint set --name parse_order` |
| conditional breakpoint | `break orders.cpp:33 if quantity < 0` | `breakpoint set -f orders.cpp -l 33 -c 'quantity < 0'` |
| one-shot breakpoint | `tbreak main` | `breakpoint set --one-shot true --name main` |
| list / delete / disable | `info breakpoints`, `delete 2`, `disable 2` | `breakpoint list`, `breakpoint delete 2`, `breakpoint disable 2` |
| next line (step over calls) | `next` (`n`) | `thread step-over` (`n`) |
| step into a call | `step` (`s`) | `thread step-in` (`s`) |
| run until this function returns | `finish` | `thread step-out` (`finish`) |
| resume | `continue` (`c`) | `process continue` (`c`) |
| print an expression | `print expr` (`p`) | `expression -- expr` (`p expr`) |
| print all locals | `info locals` | `frame variable` |
| backtrace | `backtrace` (`bt`), `bt full` | `thread backtrace` (`bt`) |
| select a frame | `frame 2`, `up`, `down` | `frame select 2`, `up`, `down` |
| watch a variable | `watch total` | `watchpoint set variable total` |
| threads | `info threads`, `thread 3`, `thread apply all bt` | `thread list`, `thread select 3`, `bt all` |

### Printing

```console
(gdb) print order.items.size()       # call functions (careful: they can have side effects)
(gdb) print *node                    # follow a pointer
(gdb) print node->next->value
(gdb) print/x flags                  # in hex; /d decimal, /t binary, /c char
(gdb) print buffer[0]@16             # 16 elements starting at buffer[0] (raw arrays and pointers)
(gdb) ptype order                    # show the type's definition
(gdb) display count                  # print `count` automatically at every stop
```

### Conditional breakpoints and ignore counts

A breakpoint inside a loop that runs a million times is useless unless it's **conditional**:

```console
(gdb) break orders.cpp:33 if quantity < 0 && id > 1000
(gdb) ignore 1 99                    # skip the next 99 times breakpoint 1 would have stopped
Will ignore next 99 crossings of breakpoint 1.
(gdb) info breakpoints
Num     Type           Disp Enb Address            What
1       breakpoint     keep y   0x0000000000401a2c in parse_order at orders.cpp:33
        stop only if quantity < 0 && id > 1000
        breakpoint already hit 3 times
        Will ignore next 96 crossings of breakpoint.
```

Ignore counts are handy for "it crashes on the 500th iteration": run once to count, then ignore 499.

### Watchpoints

A **watchpoint** stops when a value **changes**, no matter which line changed it. It's the tool for "who
is overwriting this field?":

```console
(gdb) watch account.balance
Hardware watchpoint 2: account.balance
(gdb) continue
Hardware watchpoint 2: account.balance

Old value = 100
New value = -50
apply_fee (acct=0x7fffffffd9b0, fee=150) at bank.cpp:77
```

`watch` uses CPU debug registers (a few at a time) and is fast. `rwatch` stops on reads, `awatch` on any
access. A watchpoint on a local variable is deleted when its function returns; `watch -l expr` (location)
watches the memory address instead.

## Crashes and core dumps

Run the crashing program under the debugger and it stops **at** the crash:

```console
(gdb) run
Program received signal SIGSEGV, Segmentation fault.
0x0000555555555189 in Node::value (this=0x0) at list.cpp:12
12          int value() const { return value_; }
(gdb) bt
#0  0x0000555555555189 in Node::value (this=0x0) at list.cpp:12
#1  0x00005555555551d4 in sum_list (head=0x55555556aeb0) at list.cpp:20
#2  0x0000555555555234 in main () at main.cpp:9
```

`this=0x0`: a member function was called through a null pointer, from `sum_list`, line 20.

When a crash happens elsewhere (a server, CI, a customer), a **core dump** is a snapshot of the process's
memory at the moment it died. Enable them, then load the dump with the **same binary** (built with `-g`, or
with its separate debug info):

```console
$ ulimit -c unlimited                 # allow core files in this shell
$ ./app
Segmentation fault (core dumped)
$ gdb ./app core                      # or, on systemd machines: coredumpctl gdb app
(gdb) bt
```

You can't step or continue in a core dump (the process is dead), but `bt`, `frame`, `print` and
`info locals` all work, which is usually enough. Ship release binaries with debug info stored separately
(`objcopy --only-keep-debug`) so production crashes can be analyzed.

## Attaching to a running process

```console
$ gdb -p 12345                        # attach to PID 12345 (it pauses while attached)
(gdb) thread apply all bt             # what is every thread doing? (great for hangs and deadlocks)
(gdb) detach
```

On many Linux systems attaching to a process you didn't start needs `sudo` or a relaxed
`/proc/sys/kernel/yama/ptrace_scope`.

## Common mistakes

- Debugging a `-O2` build without `-g` and wondering why nothing makes sense.
- Stepping line by line through a loop instead of setting a conditional breakpoint.
- Calling functions with side effects from `print` (`print v.push_back(1)` really modifies `v`).
- Loading a core dump with a different build of the binary: the addresses no longer match the code.
- Forgetting `--args` and passing the program's arguments to gdb itself.

:::quiz
A field of a long-lived object gets a wrong value at some point during a long run, and you don't know which
code writes it. Which tool fits best?

- [ ] A breakpoint on the object's constructor
- [x] A watchpoint on the field
- [ ] `bt full` at the end of the program
- [ ] A conditional breakpoint in `main`

A watchpoint stops at the exact instruction that changes the value, wherever it is, and shows the old and
new values.
:::

:::quiz
In a core dump, which of these work? (Choose all that apply.)

- [x] `bt`
- [x] `print some_variable`
- [ ] `next`
- [x] `frame 3`
- [ ] `continue`

A core dump is a memory snapshot of a dead process: you can inspect stacks and variables, but there is
nothing to run, so stepping and continuing are impossible.
:::

:::exercise From gdb to lldb {easy}
You know gdb, your new team uses lldb. Translate a gdb command script.

**Input:** one gdb command per line, until the end of input.

**Output:** the lldb command for each line, using this table (the first word may also be the abbreviation
in parentheses):

| gdb | lldb |
| --- | --- |
| `run` (`r`) | `process launch` |
| `break FILE:LINE` (`b`) | `breakpoint set --file FILE --line LINE` |
| `break FUNC` (`b`) | `breakpoint set --name FUNC` |
| `continue` (`c`) | `process continue` |
| `next` (`n`) | `thread step-over` |
| `step` (`s`) | `thread step-in` |
| `finish` | `thread step-out` |
| `bt` / `backtrace` | `thread backtrace` |
| `frame N` | `frame select N` |
| `info locals` | `frame variable` |
| `info breakpoints` | `breakpoint list` |
| `print EXPR` (`p`) | `expression -- EXPR` |
| `watch VAR` | `watchpoint set variable VAR` |
| `delete N` | `breakpoint delete N` |

The argument of `break` is `FILE:LINE` if it contains a `:` (split at the **last** `:`), otherwise a
function name. `EXPR` is the rest of the line after `print ` or `p ` (it may contain spaces). Lines that
match nothing in the table print `# no translation: LINE`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "# no translation: " << line << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

std::string translate(const std::string& line) {
    std::size_t sp = line.find(' ');
    std::string cmd = line.substr(0, sp);
    std::string arg = (sp == std::string::npos) ? "" : line.substr(sp + 1);

    static const std::map<std::string, std::string> noArg{
        {"run", "process launch"},     {"r", "process launch"},
        {"continue", "process continue"}, {"c", "process continue"},
        {"next", "thread step-over"},  {"n", "thread step-over"},
        {"step", "thread step-in"},    {"s", "thread step-in"},
        {"finish", "thread step-out"},
        {"bt", "thread backtrace"},    {"backtrace", "thread backtrace"},
    };
    if (arg.empty()) {
        if (auto it = noArg.find(cmd); it != noArg.end()) return it->second;
    }
    if (line == "info locals") return "frame variable";
    if (line == "info breakpoints") return "breakpoint list";
    if (!arg.empty()) {
        if (cmd == "break" || cmd == "b") {
            std::size_t colon = arg.rfind(':');
            if (colon == std::string::npos) return "breakpoint set --name " + arg;
            return "breakpoint set --file " + arg.substr(0, colon) + " --line " + arg.substr(colon + 1);
        }
        if (cmd == "frame") return "frame select " + arg;
        if (cmd == "print" || cmd == "p") return "expression -- " + arg;
        if (cmd == "watch") return "watchpoint set variable " + arg;
        if (cmd == "delete") return "breakpoint delete " + arg;
    }
    return "# no translation: " + line;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << translate(line) << '\n';
}
```

```hint
Split each line at the first space into a command and an argument (possibly empty). Commands without
arguments map through a lookup table; the others need the argument spliced into the lldb command.
```

```stdin
break orders.cpp:33
run
bt
frame 1
print fields.size()
continue
```

```expected
breakpoint set --file orders.cpp --line 33
process launch
thread backtrace
frame select 1
expression -- fields.size()
process continue
```

```stdin
b parse_order
r
n
s
finish
p *node
info locals
watch account.balance
info breakpoints
delete 2
c
info threads
```

```expected
breakpoint set --name parse_order
process launch
thread step-over
thread step-in
thread step-out
expression -- *node
frame variable
watchpoint set variable account.balance
breakpoint list
breakpoint delete 2
process continue
# no translation: info threads
```

```stdin
break src/a:b/main.cpp:7
backtrace
list
```

```expected hidden
breakpoint set --file src/a:b/main.cpp --line 7
thread backtrace
# no translation: list
```
:::

:::exercise Simulate a watchpoint {medium}
Simulate gdb hardware watchpoints over a recorded trace of assignments.

**Input:** lines until the end of input:

| Line | Meaning |
| --- | --- |
| `watch VAR` | creates a watchpoint on `VAR`; prints `Hardware watchpoint K: VAR` |
| `watch VAR if VAR OP N` | the same, with a condition on the **new** value; `OP` is `<`, `<=`, `>`, `>=`, `==` or `!=` |
| `delete K` | deletes watchpoint `K`; prints `No breakpoint number K.` if it doesn't exist |
| `FUNC:LINE VAR = VALUE` | the program assigns `VALUE` to `VAR` at line `LINE` of function `FUNC` |

Watchpoints are numbered 1, 2, 3, ... in order of creation (numbers are never reused). Every variable starts
with the value `0`, and all values are integers.

**On an assignment** the variable gets its new value. If the value **changed**, every existing watchpoint on
that variable whose condition holds for the new value (or that has no condition) triggers, in number order,
printing:

```text
Hardware watchpoint K: VAR
Old value = OLD
New value = NEW
FUNC () at line LINE
```

At the end, print `stopped N times`, where `N` is the number of assignments that triggered at least one
watchpoint.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::string line;
    int stops = 0;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "stopped " << stops << " times\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>

struct Watchpoint {
    std::string var;
    bool hasCondition = false;
    std::string op;
    long long limit = 0;

    bool conditionHolds(long long v) const {
        if (!hasCondition) return true;
        if (op == "<") return v < limit;
        if (op == "<=") return v <= limit;
        if (op == ">") return v > limit;
        if (op == ">=") return v >= limit;
        if (op == "==") return v == limit;
        return v != limit;
    }
};

int main() {
    std::map<int, Watchpoint> watchpoints;    // ordered by number
    std::map<std::string, long long> values;
    int nextNumber = 1;
    int stops = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "watch") {
            Watchpoint w;
            in >> w.var;
            std::string word, condVar;
            if (in >> word && word == "if") {
                in >> condVar >> w.op >> w.limit;
                w.hasCondition = true;
            }
            std::cout << "Hardware watchpoint " << nextNumber << ": " << w.var << '\n';
            watchpoints[nextNumber++] = w;
        } else if (first == "delete") {
            int k;
            in >> k;
            if (!watchpoints.erase(k)) std::cout << "No breakpoint number " << k << ".\n";
        } else {
            std::size_t colon = first.rfind(':');
            std::string func = first.substr(0, colon);
            std::string lineNo = first.substr(colon + 1);
            std::string var, eq;
            long long value;
            in >> var >> eq >> value;
            long long old = values[var];
            values[var] = value;
            if (old == value) continue;
            bool stopped = false;
            for (const auto& [k, w] : watchpoints) {
                if (w.var != var || !w.conditionHolds(value)) continue;
                std::cout << "Hardware watchpoint " << k << ": " << var << '\n'
                          << "Old value = " << old << '\n'
                          << "New value = " << value << '\n'
                          << func << " () at line " << lineNo << '\n';
                stopped = true;
            }
            if (stopped) ++stops;
        }
    }
    std::cout << "stopped " << stops << " times\n";
}
```

```hint
Keep two maps: watchpoint number to watchpoint (a `std::map` iterates in number order), and variable name
to current value (`values[var]` default-constructs `0` for a variable seen for the first time).
```

```hint
Update the value even when no watchpoint triggers, and even when a condition is false: the program keeps
running, so the "old value" for the next change must be up to date.
```

```stdin
watch balance
deposit:12 balance = 100
deposit:12 balance = 100
apply_fee:77 balance = -50
audit:5 count = 3
```

```expected
Hardware watchpoint 1: balance
Hardware watchpoint 1: balance
Old value = 0
New value = 100
deposit () at line 12
Hardware watchpoint 1: balance
Old value = 100
New value = -50
apply_fee () at line 77
stopped 2 times
```

```stdin
watch total if total > 10
watch total
loop:8 total = 5
loop:8 total = 12
delete 2
loop:8 total = 20
delete 2
loop:8 total = 9
```

```expected
Hardware watchpoint 1: total
Hardware watchpoint 2: total
Hardware watchpoint 2: total
Old value = 0
New value = 5
loop () at line 8
Hardware watchpoint 1: total
Old value = 5
New value = 12
loop () at line 8
Hardware watchpoint 2: total
Old value = 5
New value = 12
loop () at line 8
Hardware watchpoint 1: total
Old value = 12
New value = 20
loop () at line 8
No breakpoint number 2.
stopped 3 times
```

```stdin
main:3 x = 0
watch x if x == 0
main:4 x = 7
main:5 x = 0
watch y if y != 0
main:6 y = -1
main:7 y = 0
```

```expected hidden
Hardware watchpoint 1: x
Hardware watchpoint 1: x
Old value = 7
New value = 0
main () at line 5
Hardware watchpoint 2: y
Hardware watchpoint 2: y
Old value = 0
New value = -1
main () at line 6
stopped 2 times
```
:::

:::exercise Breakpoints with conditions and ignore counts {hard}
Simulate gdb breakpoints over a recorded trace of the locations a program reaches.

**Input:** commands and trace events, one per line, until the end of input:

| Line | Effect and output |
| --- | --- |
| `break LOC` | new breakpoint; prints `Breakpoint N at LOC` |
| `break LOC if VAR OP NUM` | the same, with a condition (`OP`: `<`, `<=`, `>`, `>=`, `==`, `!=`) |
| `tbreak LOC` | new temporary breakpoint; prints `Temporary breakpoint N at LOC` |
| `ignore N COUNT` | sets breakpoint `N`'s ignore count to `COUNT`; prints `Will ignore next COUNT crossings of breakpoint N.`, or `Will ignore next crossing of breakpoint N.` if `COUNT` is 1, or `Will stop next time breakpoint N is reached.` if `COUNT` is 0 |
| `disable N` / `enable N` | disables / enables breakpoint `N` (no output) |
| `info` | prints each existing breakpoint in number order: `#N LOC hits=H`, followed by ` if VAR OP NUM` if it has a condition, ` [temporary]` if temporary, ` [disabled]` if disabled |
| `hit LOC NAME=VALUE ...` | the program reaches `LOC` with these local variables (possibly none) |

Breakpoints (temporary or not) share one numbering, starting at 1. For `ignore`, `disable` and `enable`
with a number that doesn't exist, print `No breakpoint number N.` All values are integers.

**On `hit LOC`**, process every **enabled** breakpoint at `LOC` in number order:
1. If it has a condition and the variable isn't among the hit's variables, it **stops with an error**: print
   `Error in testing condition for breakpoint N:` and then `No symbol "VAR" in current context.` (the hit
   count increases).
2. Otherwise, if it has a condition that is false: nothing happens.
3. Otherwise, the hit count increases. If its ignore count is positive, it is decremented and the
   breakpoint doesn't stop. Otherwise it **stops**.

Error messages are printed as they happen. After all breakpoints at `LOC` have been processed, of the
breakpoints that stopped normally (rule 3) during this `hit`, only the lowest-numbered one prints
`Breakpoint N, LOC (NAME=VALUE, NAME=VALUE)` (with `Temporary breakpoint` for a temporary one; variables in
input order, `()` if none). Every temporary breakpoint that stopped (by either rule) is deleted after the
`hit` is processed.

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
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Condition {
    std::string var, op;
    long long limit;
    bool holds(long long v) const {
        if (op == "<") return v < limit;
        if (op == "<=") return v <= limit;
        if (op == ">") return v > limit;
        if (op == ">=") return v >= limit;
        if (op == "==") return v == limit;
        return v != limit;
    }
};

struct Breakpoint {
    std::string loc;
    std::optional<Condition> cond;
    bool temporary = false;
    bool enabled = true;
    long long ignore = 0;
    long long hits = 0;
};

int main() {
    std::map<int, Breakpoint> bps;
    int next = 1;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "break" || cmd == "tbreak") {
            Breakpoint b;
            in >> b.loc;
            b.temporary = (cmd == "tbreak");
            std::string word;
            if (in >> word && word == "if") {
                Condition c;
                in >> c.var >> c.op >> c.limit;
                b.cond = c;
            }
            std::cout << (b.temporary ? "Temporary breakpoint " : "Breakpoint ") << next << " at " << b.loc << '\n';
            bps[next++] = b;
        } else if (cmd == "ignore" || cmd == "disable" || cmd == "enable") {
            int n;
            in >> n;
            auto it = bps.find(n);
            if (it == bps.end()) {
                std::cout << "No breakpoint number " << n << ".\n";
                continue;
            }
            if (cmd == "ignore") {
                in >> it->second.ignore;
                if (it->second.ignore == 0) std::cout << "Will stop next time breakpoint " << n << " is reached.\n";
                else if (it->second.ignore == 1) std::cout << "Will ignore next crossing of breakpoint " << n << ".\n";
                else std::cout << "Will ignore next " << it->second.ignore << " crossings of breakpoint " << n << ".\n";
            } else {
                it->second.enabled = (cmd == "enable");
            }
        } else if (cmd == "info") {
            for (const auto& [n, b] : bps) {
                std::cout << '#' << n << ' ' << b.loc << " hits=" << b.hits;
                if (b.cond) std::cout << " if " << b.cond->var << ' ' << b.cond->op << ' ' << b.cond->limit;
                if (b.temporary) std::cout << " [temporary]";
                if (!b.enabled) std::cout << " [disabled]";
                std::cout << '\n';
            }
        } else if (cmd == "hit") {
            std::string loc, item;
            in >> loc;
            std::vector<std::pair<std::string, long long>> vars;
            while (in >> item) {
                std::size_t eq = item.find('=');
                vars.emplace_back(item.substr(0, eq), std::stoll(item.substr(eq + 1)));
            }
            auto lookup = [&](const std::string& name) -> std::optional<long long> {
                for (const auto& [k, v] : vars)
                    if (k == name) return v;
                return std::nullopt;
            };
            std::optional<int> reported;
            std::vector<int> toDelete;
            for (auto& [n, b] : bps) {
                if (!b.enabled || b.loc != loc) continue;
                if (b.cond) {
                    auto value = lookup(b.cond->var);
                    if (!value) {
                        ++b.hits;
                        std::cout << "Error in testing condition for breakpoint " << n << ":\n"
                                  << "No symbol \"" << b.cond->var << "\" in current context.\n";
                        if (b.temporary) toDelete.push_back(n);
                        continue;
                    }
                    if (!b.cond->holds(*value)) continue;
                }
                ++b.hits;
                if (b.ignore > 0) {
                    --b.ignore;
                    continue;
                }
                if (!reported) reported = n;
                if (b.temporary) toDelete.push_back(n);
            }
            if (reported) {
                std::cout << (bps[*reported].temporary ? "Temporary breakpoint " : "Breakpoint ") << *reported << ", "
                          << loc << " (";
                for (std::size_t i = 0; i < vars.size(); ++i)
                    std::cout << (i ? ", " : "") << vars[i].first << '=' << vars[i].second;
                std::cout << ")\n";
            }
            for (int n : toDelete) bps.erase(n);
        }
    }
}
```

```hint
Store breakpoints in a `std::map<int, Breakpoint>` so they're processed and listed in number order, and so
deleting temporary ones is easy. Collect the numbers to delete during a `hit` and erase them afterwards,
not while iterating.
```

```hint
The order of checks matters: the condition is evaluated first; only when it holds does the hit count go up
and the ignore count get a chance to swallow the stop.
```

```stdin
break orders.cpp:33 if quantity < 0
hit orders.cpp:33 quantity=5 id=1
hit orders.cpp:33 quantity=-3 id=2
ignore 1 2
hit orders.cpp:33 quantity=-1 id=3
hit orders.cpp:33 quantity=7 id=4
hit orders.cpp:33 quantity=-2 id=5
hit orders.cpp:33 quantity=-9 id=6
info
```

```expected
Breakpoint 1 at orders.cpp:33
Breakpoint 1, orders.cpp:33 (quantity=-3, id=2)
Will ignore next 2 crossings of breakpoint 1.
Breakpoint 1, orders.cpp:33 (quantity=-9, id=6)
#1 orders.cpp:33 hits=4 if quantity < 0
```

```stdin
tbreak main
break loop.cpp:8
break loop.cpp:8
hit main
hit main
disable 2
hit loop.cpp:8 i=0
ignore 3 0
ignore 1 4
info
```

```expected
Temporary breakpoint 1 at main
Breakpoint 2 at loop.cpp:8
Breakpoint 3 at loop.cpp:8
Temporary breakpoint 1, main ()
Breakpoint 3, loop.cpp:8 (i=0)
Will stop next time breakpoint 3 is reached.
No breakpoint number 1.
#2 loop.cpp:8 hits=0 [disabled]
#3 loop.cpp:8 hits=1
```

```stdin
break f.cpp:1 if n >= 10
tbreak f.cpp:1 if m == 1
break f.cpp:1
ignore 3 1
hit f.cpp:1 n=10
hit f.cpp:1 n=3 m=1
hit f.cpp:1 m=2
info
enable 9
```

```expected hidden
Breakpoint 1 at f.cpp:1
Temporary breakpoint 2 at f.cpp:1
Breakpoint 3 at f.cpp:1
Will ignore next crossing of breakpoint 3.
Error in testing condition for breakpoint 2:
No symbol "m" in current context.
Breakpoint 1, f.cpp:1 (n=10)
Breakpoint 3, f.cpp:1 (n=3, m=1)
Error in testing condition for breakpoint 1:
No symbol "n" in current context.
Breakpoint 3, f.cpp:1 (m=2)
#1 f.cpp:1 hits=2 if n >= 10
#3 f.cpp:1 hits=3
No breakpoint number 9.
```
:::
