---
title: Standards, Testing and Choosing an RTOS
summary: The coding standards (MISRA C++, AUTOSAR C++14, JSF AV C++) and functional-safety standards (IEC 61508, ISO 26262, DO-178C) that shape embedded C++, how firmware is tested on the host, on hardware and with fault injection, what MC/DC coverage means, and how to choose between FreeRTOS, Zephyr, ThreadX, bare metal and Linux with PREEMPT_RT.
---

Much embedded C++ is written for products where a bug can hurt someone: brakes, insulin pumps, flight controls,
industrial robots. Those products are developed under **functional-safety standards**, and their code under
**coding standards** that restrict the language. Even outside regulated industries, these documents are a
distilled list of ways firmware has failed, and worth knowing.

## Coding standards for C++

| Standard | Notes |
| --- | --- |
| **MISRA C++:2023** | The current MISRA guidelines for C++, targeting **C++17**. It incorporates much of AUTOSAR C++14 and replaces MISRA C++:2008 (which targeted C++03). |
| **AUTOSAR C++14** | Guidelines published by the AUTOSAR consortium for C++14 in automotive software; largely folded into MISRA C++:2023. |
| **JSF AV C++** | Lockheed Martin's 2005 rules for the F-35 program: an influential early subset of C++ for safety-critical use. |
| **CERT C++** | SEI CERT's rules focused on security (undefined behaviour, input handling). |

The themes repeat across all of them, and they match what this track has taught:

- **no dynamic memory after initialization** (JSF AV Rule 206 forbids free-store allocation and deallocation
  after initialization): fragmentation and allocation failure are unanalysable;
- **no recursion** (JSF AV Rule 119): stack depth must be bounded and computable;
- **exceptions are restricted or forbidden** (JSF AV Rule 208 forbids them): unwinding has hard-to-bound timing
  and code size;
- **no undefined or implementation-defined behaviour** that you rely on: signed overflow, uninitialized reads,
  unchecked conversions between integer widths;
- bounded loops, a single point of exit in some rule sets, and explicit handling of every `switch` case and
  every error return.

Compliance is checked with static analysis tools and documented **deviations**: a rule may be broken where it is
justified, recorded and reviewed.

## Functional safety

Safety standards do not tell you how to write a function; they define a **process**: identify hazards, decide how
much risk reduction each safety function needs, then apply development, verification and documentation rigour in
proportion.

| Standard | Domain | Integrity levels (lowest to highest) |
| --- | --- | --- |
| IEC 61508 | general / industrial, the parent standard | SIL 1, 2, 3, 4 |
| ISO 26262 | road vehicles | QM (no safety requirement), ASIL A, B, C, D |
| DO-178C | airborne software | DAL E (no effect) to DAL A (catastrophic) |
| IEC 62304 | medical device software | software safety class A, B, C |
| EN 50128 (now EN 50716) | railway software | SIL 0 to 4 |

In ISO 26262, a hazard's **ASIL** comes from three ratings: **Severity** (S0 to S3), **Exposure** (how often the
driving situation occurs, E0 to E4) and **Controllability** (can a typical driver avoid harm, C0 to C3). Any rating
of 0 means QM; otherwise the standard's table works out to a simple rule: with `S + E + C` equal to 10 the result
is ASIL D, 9 is C, 8 is B, 7 is A, and 6 or less is QM.

Higher levels demand more: requirements traceability from hazard to code to test, independent reviews, tool
qualification, and stronger **structural coverage**. DO-178C, for example, requires statement coverage at DAL C,
adds decision coverage at DAL B, and requires **MC/DC** at DAL A.

## Testing firmware

A layered approach catches different bugs at different costs:

1. **Host unit tests**: drivers and logic compiled for the PC with the hardware replaced by fakes (the simulated
   register blocks of earlier lessons). Fast, run in CI on every commit; this is where most logic bugs die.
2. **Simulation and emulation**: QEMU, Renode, or vendor simulators run the real target binary with modelled
   peripherals.
3. **Hardware-in-the-loop (HIL)**: the real board, with its inputs driven and outputs measured by a test rig that
   simulates the plant (motor, vehicle, sensors).
4. **Fault injection**: deliberately break things (stuck sensors, corrupted messages, brown-outs, flipped RAM bits)
   and check that the system detects the fault and reaches its safe state. A safety mechanism that was never seen
   to trigger is a hope, not a mechanism.
5. **Static analysis and coverage**: MISRA checkers, stack and timing analysis, and coverage measurement against
   the required criterion.

### Coverage criteria

For `if (a && (b || c))`:

- **statement coverage**: every statement ran;
- **decision (branch) coverage**: the `if` was both true and false;
- **MC/DC** (modified condition/decision coverage): additionally, **each condition** was shown to **independently
  affect** the outcome: for each of `a`, `b`, `c` there are two tests that differ only in that condition and
  produce different decisions. For `n` conditions this typically needs about `n + 1` tests instead of `2^n`.

```cpp run
#include <iostream>

bool decision(bool a, bool b, bool c) { return a && (b || c); }

int main() {
    // A minimal MC/DC set for a && (b || c): 4 tests for 3 conditions.
    const bool tests[4][3] = {{1, 1, 0}, {0, 1, 0}, {1, 0, 0}, {1, 0, 1}};
    for (const auto& t : tests)
        std::cout << t[0] << t[1] << t[2] << " -> " << decision(t[0], t[1], t[2]) << '\n';
    // a: 110 vs 010   b: 110 vs 100   c: 101 vs 100
}
```

```output
110 -> 1
010 -> 0
100 -> 0
101 -> 1
```

## Choosing an RTOS (or not)

| Option | Character |
| --- | --- |
| **Bare metal** (super loop + interrupts) | Smallest and simplest; fine until several activities with different deadlines compete. |
| **FreeRTOS** | Small kernel (tasks, queues, semaphores, timers), MIT licence, stewarded by AWS; ported to almost every MCU. Networking, file systems and the rest come from separate libraries. A safety-certified derivative, SAFERTOS, is sold by WITTENSTEIN. |
| **Zephyr** | A Linux Foundation project, Apache-2.0 licence; a full platform: kernel plus drivers, networking, Bluetooth, USB, file systems, MCUboot integration, configured with **devicetree** and **Kconfig**. Bigger learning curve, much more included. |
| **Eclipse ThreadX** | Formerly Azure RTOS (originally Express Logic's ThreadX); contributed by Microsoft to the Eclipse Foundation and now MIT-licensed, with a history of safety certifications. |
| **Commercial RTOSes** (for example QNX, VxWorks, INTEGRITY, embOS) | Vendor support, certification packages and long-term maintenance, for a licence fee. |
| **Linux with PREEMPT_RT** | The real-time patches were merged into mainline Linux in 6.12 (2024). Good soft and firm real-time on application processors with an MMU and much more memory; not a replacement for an MCU RTOS for microsecond-level hard deadlines. |

Questions that decide it: RAM and flash budget; which chips and boards are supported out of the box; whether you
need a network stack, Bluetooth or USB; the licence; whether you need a **certified** kernel (certification
evidence is expensive to produce yourself); the team's experience; and the vendor's or community's track record
for maintenance and security fixes over the product's lifetime, which can be ten years or more.

A common architecture today splits the work: a Linux application processor for the user interface, networking and
updates, and a small MCU running an RTOS for the hard real-time control loop, talking over UART, SPI or shared
memory.

:::quiz
A hazard is rated S2 (severe injuries), E4 (high probability of exposure), C3 (difficult to control). What ASIL
does it get?

- [ ] ASIL B
- [x] ASIL C
- [ ] ASIL D
- [ ] QM

2 + 4 + 3 = 9, which maps to ASIL C. ASIL D requires S3, E4 and C3.
:::

:::quiz
Why do safety-oriented C++ rule sets typically forbid recursion?

- [ ] Recursive functions cannot be inlined
- [x] The maximum stack depth must be bounded and computable, and recursion makes it depend on runtime data
- [ ] Recursion is undefined behaviour in C++
- [ ] Compilers cannot optimize recursive code

Stack usage analysis (as in the stack lesson) needs an acyclic call graph.
:::

:::exercise ASIL determination {easy}
Compute the ASIL for a list of hazards using the ISO 26262 rating rule.

**Input:** lines `HAZARD S E C` where `S` is `S0`..`S3`, `E` is `E0`..`E4`, `C` is `C0`..`C3` (HAZARD is one word).

**Rule:** if any rating is 0, the result is `QM`. Otherwise with `n = S + E + C`: 10 is `ASIL D`, 9 `ASIL C`,
8 `ASIL B`, 7 `ASIL A`, anything lower `QM`.

**Output:** `HAZARD: RESULT` for each line, then `highest: RESULT` over all hazards (order QM < A < B < C < D).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string h, s, e, c;
    while (std::cin >> h >> s >> e >> c) std::cout << h << ": QM\n";
    std::cout << "highest: QM\n";
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    const char* names[] = {"QM", "ASIL A", "ASIL B", "ASIL C", "ASIL D"};
    std::string h, s, e, c;
    int highest = 0;
    while (std::cin >> h >> s >> e >> c) {
        int sv = s[1] - '0', ev = e[1] - '0', cv = c[1] - '0';
        int level = 0;
        if (sv > 0 && ev > 0 && cv > 0) {
            int n = sv + ev + cv;
            level = n >= 7 ? n - 6 : 0;
        }
        if (level > highest) highest = level;
        std::cout << h << ": " << names[level] << '\n';
    }
    std::cout << "highest: " << names[highest] << '\n';
}
```

```hint
`n - 6` maps 7, 8, 9, 10 to 1, 2, 3, 4: an index into `{"QM", "ASIL A", "ASIL B", "ASIL C", "ASIL D"}`.
```

```stdin
unintended_acceleration S3 E4 C3
loss_of_cabin_light S1 E4 C1
wrong_speed_display S2 E4 C2
airbag_no_deploy S3 E3 C3
```

```expected
unintended_acceleration: ASIL D
loss_of_cabin_light: QM
wrong_speed_display: ASIL B
airbag_no_deploy: ASIL C
highest: ASIL D
```

```stdin
seat_heater_overheat S2 E3 C2
window_pinch S2 E3 C3
trunk_opens_while_driving S0 E2 C3
wipers_stop_in_rain S2 E3 C1
```

```expected
seat_heater_overheat: ASIL A
window_pinch: ASIL B
trunk_opens_while_driving: QM
wipers_stop_in_rain: QM
highest: ASIL B
```
:::

:::exercise MC/DC checker {medium}
Check whether a set of tests achieves MC/DC for a boolean decision.

**Input:** `decision EXPR` where EXPR uses single lowercase letters as conditions, `!`, `&&`, `||` and parentheses
(precedence: `!` binds tightest, then `&&`, then `||`; spaces may appear anywhere). Then lines `test BITS`: one
`0`/`1` per distinct condition, in **alphabetical** order of the condition letters.

**Output:**

1. For each test, `tK: BITS -> 0|1` (tests numbered from 1).
2. For each condition in alphabetical order: `X: independence shown by tI/tJ` using the pair with the smallest `I`,
   then the smallest `J > I`, such that the two tests differ **only** in `X` and give different outcomes;
   or `X: not shown`.
3. `decision coverage: yes|no` (both outcomes observed) and `MC/DC: yes|no` (every condition shown).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "decision coverage: no\nMC/DC: no\n";
}
```

```cpp solution
#include <iostream>
#include <set>
#include <string>
#include <vector>

struct Parser {
    std::string s;
    std::size_t p = 0;
    const bool* val = nullptr;   // indexed by letter - 'a'
    void skip() { while (p < s.size() && s[p] == ' ') ++p; }
    bool primary() {
        skip();
        if (s[p] == '!') { ++p; return !primary(); }
        if (s[p] == '(') {
            ++p;
            bool v = orExpr();
            skip();
            ++p;   // ')'
            return v;
        }
        return val[s[p++] - 'a'];
    }
    bool andExpr() {
        bool v = primary();
        for (skip(); p + 1 < s.size() && s[p] == '&'; skip()) {
            p += 2;
            bool r = primary();
            v = v && r;
        }
        return v;
    }
    bool orExpr() {
        bool v = andExpr();
        for (skip(); p + 1 < s.size() && s[p] == '|'; skip()) {
            p += 2;
            bool r = andExpr();
            v = v || r;
        }
        return v;
    }
};

int main() {
    std::string line, expr;
    std::vector<std::string> tests;
    while (std::getline(std::cin, line)) {
        if (line.rfind("decision ", 0) == 0) expr = line.substr(9);
        else if (line.rfind("test ", 0) == 0) tests.push_back(line.substr(5));
    }
    std::set<char> condSet;
    for (char ch : expr) if (ch >= 'a' && ch <= 'z') condSet.insert(ch);
    std::vector<char> conds(condSet.begin(), condSet.end());
    std::vector<int> out;
    for (std::size_t k = 0; k < tests.size(); ++k) {
        bool val[26] = {};
        for (std::size_t i = 0; i < conds.size(); ++i) val[conds[i] - 'a'] = tests[k][i] == '1';
        Parser ps{expr, 0, val};
        out.push_back(ps.orExpr() ? 1 : 0);
        std::cout << 't' << k + 1 << ": " << tests[k] << " -> " << out.back() << '\n';
    }
    bool all = true;
    for (std::size_t c = 0; c < conds.size(); ++c) {
        bool shown = false;
        for (std::size_t i = 0; i < tests.size() && !shown; ++i)
            for (std::size_t j = i + 1; j < tests.size() && !shown; ++j) {
                bool onlyC = tests[i][c] != tests[j][c];
                for (std::size_t o = 0; o < conds.size(); ++o)
                    if (o != c && tests[i][o] != tests[j][o]) onlyC = false;
                if (onlyC && out[i] != out[j]) {
                    std::cout << conds[c] << ": independence shown by t" << i + 1 << "/t" << j + 1 << '\n';
                    shown = true;
                }
            }
        if (!shown) {
            std::cout << conds[c] << ": not shown\n";
            all = false;
        }
    }
    bool seen0 = false, seen1 = false;
    for (int o : out) (o ? seen1 : seen0) = true;
    std::cout << "decision coverage: " << (seen0 && seen1 ? "yes" : "no") << '\n';
    std::cout << "MC/DC: " << (all ? "yes" : "no") << '\n';
}
```

```hint
A small recursive-descent parser does it: `or := and ('||' and)*`, `and := primary ('&&' primary)*`,
`primary := '!' primary | '(' or ')' | letter`. Evaluate the expression directly while parsing.
```

```hint
Do not use `&&`/`||` in the evaluator in a way that skips parsing the right operand: parse both sides first,
then combine. Short-circuiting the *parse* would leave the position in the wrong place.
```

```stdin
decision a && (b || c)
test 110
test 010
test 100
test 101
```

```expected
t1: 110 -> 1
t2: 010 -> 0
t3: 100 -> 0
t4: 101 -> 1
a: independence shown by t1/t2
b: independence shown by t1/t3
c: independence shown by t3/t4
decision coverage: yes
MC/DC: yes
```

```stdin
decision a||b && !c
test 000
test 100
test 010
test 011
test 111
```

```expected
t1: 000 -> 0
t2: 100 -> 1
t3: 010 -> 1
t4: 011 -> 0
t5: 111 -> 1
a: independence shown by t1/t2
b: independence shown by t1/t3
c: independence shown by t3/t4
decision coverage: yes
MC/DC: yes
```

```stdin
decision (a || b) && (c || !d)
test 1010
test 0010
test 1000
test 1001
test 1011
```

```expected hidden
t1: 1010 -> 1
t2: 0010 -> 0
t3: 1000 -> 1
t4: 1001 -> 0
t5: 1011 -> 1
a: independence shown by t1/t2
b: not shown
c: independence shown by t4/t5
d: independence shown by t3/t4
decision coverage: yes
MC/DC: no
```
:::

:::exercise Fault-injection harness for a 2-out-of-3 voter {medium}
A triple-redundant sensor feeds a voter. Run the voter against scripted faults and check that it degrades
correctly and eventually latches its safe state.

**Input:** first `config lo LO hi HI tol TOL latch K`. Then fault injections, then steps:

- `inject S stuck V FROM TO`: sensor `S` (0, 1 or 2) reads `V` at steps `FROM..TO` (inclusive).
- `inject S offset D FROM TO`: `D` is added to the reading.
- `inject S dead FROM TO`: the reading becomes `65535`.
- `step T R0 R1 R2`: step number `T` with raw readings. Apply every injection active at `T` in input order.

**Voter:** a reading is **valid** if `LO <= r <= HI`.

- 3 valid: output the median. Each sensor whose value differs from the median by more than `TOL` is **suspect**.
- 2 valid: if they differ by at most `TOL`, output their average rounded down; otherwise no output (`disagree`).
- fewer than 2 valid: no output (`no quorum`).

After `K` consecutive steps with no output the voter **latches** into the safe state for all later steps.

**Output per step:** `T: a b c -> V`, with ` (suspect S...)` appended listing suspect sensors in order, or
`T: a b c -> none (REASON)`, or, once latched, `T: a b c -> SAFE`. The step that causes the latch prints its
`none (...)` line followed by `latched safe state at T`. Finally `summary: X output, Y none, Z safe`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    while (std::cin >> w) {
    }
    std::cout << "summary: 0 output, 0 none, 0 safe\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Inject {
    int sensor;
    std::string kind;
    long value, from, to;
};

int main() {
    std::string line;
    long lo = 0, hi = 0, tol = 0, latch = 1;
    std::vector<Inject> injects;
    long outputs = 0, nones = 0, safes = 0, streak = 0;
    bool latched = false;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, w;
        if (!(in >> cmd)) continue;
        if (cmd == "config") {
            in >> w >> lo >> w >> hi >> w >> tol >> w >> latch;
        } else if (cmd == "inject") {
            Inject j{};
            in >> j.sensor >> j.kind;
            if (j.kind != "dead") in >> j.value;
            in >> j.from >> j.to;
            injects.push_back(j);
        } else if (cmd == "step") {
            long t, r[3];
            in >> t >> r[0] >> r[1] >> r[2];
            for (const Inject& j : injects) {
                if (t < j.from || t > j.to) continue;
                if (j.kind == "stuck") r[j.sensor] = j.value;
                else if (j.kind == "offset") r[j.sensor] += j.value;
                else r[j.sensor] = 65535;
            }
            std::cout << t << ": " << r[0] << ' ' << r[1] << ' ' << r[2] << " -> ";
            if (latched) {
                std::cout << "SAFE\n";
                ++safes;
                continue;
            }
            std::vector<int> valid;
            for (int i = 0; i < 3; ++i) if (r[i] >= lo && r[i] <= hi) valid.push_back(i);
            std::string reason;
            if (valid.size() == 3) {
                long s[3] = {r[0], r[1], r[2]};
                std::sort(s, s + 3);
                long med = s[1];
                std::cout << med;
                std::string sus;
                for (int i = 0; i < 3; ++i)
                    if (r[i] - med > tol || med - r[i] > tol) sus += (sus.empty() ? "" : " ") + std::to_string(i);
                if (!sus.empty()) std::cout << " (suspect " << sus << ')';
                std::cout << '\n';
            } else if (valid.size() == 2) {
                long a = r[valid[0]], b = r[valid[1]];
                if (a - b > tol || b - a > tol) reason = "disagree";
                else std::cout << (a + b) / 2 << '\n';
            } else {
                reason = "no quorum";
            }
            if (reason.empty()) {
                ++outputs;
                streak = 0;
            } else {
                std::cout << "none (" << reason << ")\n";
                ++nones;
                if (++streak >= latch) {
                    latched = true;
                    std::cout << "latched safe state at " << t << '\n';
                }
            }
        }
    }
    std::cout << "summary: " << outputs << " output, " << nones << " none, " << safes << " safe\n";
}
```

```hint
Apply the injections to a copy of the readings first, print them, and only then vote. The printed values are
what the voter saw.
```

```hint
The no-output streak resets whenever the voter produces a value; latching is permanent.
```

```stdin
config lo 0 hi 1000 tol 20 latch 2
inject 1 offset 50 3 4
inject 2 dead 5 7
inject 0 stuck 900 6 9
step 1 500 505 498
step 2 510 512 509
step 3 520 518 521
step 4 530 533 529
step 5 540 541 538
step 6 550 552 549
step 7 560 561 558
step 8 570 569 571
step 9 580 579 582
step 10 590 588 591
```

```expected
1: 500 505 498 -> 500
2: 510 512 509 -> 510
3: 520 568 521 -> 521 (suspect 1)
4: 530 583 529 -> 530 (suspect 1)
5: 540 541 65535 -> 540
6: 900 552 65535 -> none (disagree)
7: 900 561 65535 -> none (disagree)
latched safe state at 7
8: 900 569 571 -> SAFE
9: 900 579 582 -> SAFE
10: 590 588 591 -> SAFE
summary: 5 output, 2 none, 3 safe
```

```stdin
config lo 100 hi 900 tol 5 latch 3
inject 0 dead 2 2
inject 1 stuck 50 4 5
inject 2 offset -3 4 6
step 1 400 402 401
step 2 400 403 401
step 3 401 401 401
step 4 402 401 400
step 5 410 404 403
step 6 400 400 400
```

```expected
1: 400 402 401 -> 401
2: 65535 403 401 -> 402
3: 401 401 401 -> 401
4: 402 50 397 -> 399
5: 410 50 400 -> none (disagree)
6: 400 400 397 -> 400
summary: 5 output, 1 none, 0 safe
```

```stdin
config lo 0 hi 100 tol 0 latch 1
inject 2 offset 1 2 2
step 1 50 50 50
step 2 50 50 50
step 3 0 100 50
step 4 50 50 50
```

```expected hidden
1: 50 50 50 -> 50
2: 50 50 51 -> 50 (suspect 2)
3: 0 100 50 -> 50 (suspect 0 1)
4: 50 50 50 -> 50
summary: 4 output, 0 none, 0 safe
```
:::
