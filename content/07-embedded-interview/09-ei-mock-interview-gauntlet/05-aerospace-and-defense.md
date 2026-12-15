---
title: "Mock: Aerospace and Defense"
summary: A 60-minute mock for an avionics or defense embedded team - DO-178C levels, MC/DC, determinism, ARINC 653 partitioning, TMR and fixed point in the screening round, a triple-redundant voter with miscompare counting and channel isolation (medium), a static major/minor frame executive with budget enforcement (hard), and a redundant sensor box design with a model answer.
---

This loop is modeled on a team writing flight control, air data, engine control or mission computer
software. The culture is the opposite of "move fast": every line is traced to a requirement, every
loop is bounded, and nothing happens at runtime that wasn't decided at design time. Interviewers want
to see that you're comfortable with that and understand *why* it exists. You won't be expected to
quote DO-178C objectives, but you should know the vocabulary.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | Mention certification, reviews, deterministic or safety-critical work |
| 3-12 | Screening questions | 10 answers; MC/DC and partitioning come up almost every time |
| 12-27 | Coding 1 (medium) | TMR voter: enumerate the agreement cases before coding |
| 27-45 | Coding 2 (hard) | Cyclic executive: static verification first, then the frame loop |
| 45-57 | Design | Redundant sensor box: channels, voting, monitoring, partitioning, BIT |
| 57-60 | Your questions | Ask about their DAL, their verification tools and how long a change takes to certify |

## Screening round

:::quiz
DO-178C assigns software levels A to E. What do they mean?

- [ ] A is the lowest assurance, E the highest
- [x] They follow the worst failure condition the software can contribute to: A catastrophic, B hazardous, C major, D minor, E no safety effect
- [ ] They are the number of redundant channels
- [ ] They describe the processor's speed grade

The level comes from the system safety assessment and decides how many objectives apply and how many must
be met with independence. Level A has the most, including MC/DC structural coverage.
:::

:::quiz
What does MC/DC (modified condition/decision coverage) require?

- [ ] Every line runs at least once
- [ ] Every decision is both true and false
- [x] Every decision takes both outcomes, every condition takes both values, and each condition is shown to independently affect the decision's outcome
- [ ] Every possible combination of conditions is tested

It sits between decision coverage and full combinational testing. For `a && b`, you need a pair of
tests that differ only in `a` and change the outcome, and the same for `b`.
:::

:::quiz
What is the minimum number of tests for MC/DC on `if (a && b && c)`?

- [ ] 3
- [x] 4
- [ ] 6
- [ ] 8

N + 1 for N conditions: `TTT` (true), then `FTT`, `TFT`, `TTF` (each false, each showing that one condition
alone flips the outcome). Full combinations would need 8; with 20 conditions that's a million, which is
why MC/DC exists.
:::

:::quiz
Which structural coverage does DO-178C ask for at each level?

- [ ] Level A: statement; level C: MC/DC
- [x] Level A: MC/DC; level B: decision coverage; level C: statement coverage; level D: none
- [ ] Every level: 100% MC/DC
- [ ] Coverage isn't part of DO-178C

Coverage analysis shows that requirements-based tests exercised the code; uncovered code must be
explained (missing tests, missing requirements, dead code to remove, or deactivated code to justify).
Level A also needs analysis that object code not traceable to the source is verified.
:::

:::quiz
Why do certified flight codebases typically forbid recursion and dynamic memory, and require bounded loops? (Select all that apply.)

- [x] Worst-case execution time must be computable and proven
- [x] Worst-case stack and memory use must be bounded and analysable
- [x] Out-of-memory and fragmentation failures can't be tested away
- [ ] Recursion doesn't compile on avionics processors

Determinism is a design property you have to demonstrate, not a hope. A polling loop on hardware gets
an iteration limit and a defined failure path.
:::

:::quiz
What does ARINC 653 partitioning provide?

- [ ] A faster scheduler
- [x] Space partitioning (each partition's memory protected from the others) and time partitioning (each partition gets fixed time windows in a repeating major frame)
- [ ] A network protocol between aircraft
- [ ] Encryption of partition data

Partitioning lets applications of different levels share a processor: a level D partition can't
corrupt or starve a level A partition, so each can be developed and verified to its own level.
:::

:::quiz
In triple modular redundancy (TMR) with a majority voter, what is true? (Select all that apply.)

- [x] A single faulty channel is outvoted
- [x] Two channels failing the same way (a common cause fault) defeat it
- [x] The voter itself must be simple and highly reliable, or replicated, since it's a single point of failure
- [ ] It can tell which channel is wrong when only two channels remain and they disagree

With two channels left you can detect a disagreement but not identify the bad one: the system degrades
to fail-safe (or to a dissimilar monitor deciding). That's why aircraft go dual-dual or triple-triple
for critical functions.
:::

:::quiz
What does this print? (Q15 fixed point: 16384 is 0.5.)

```cpp
std::int16_t a = 16384, b = -16384;
std::int32_t p = (std::int32_t{a} * b) >> 15;
std::cout << p;
```

- [x] `-8192`
- [ ] `-16384`
- [ ] `0`
- [ ] `-268435456`

0.5 x -0.5 = -0.25, which is -8192 in Q15. Multiply in 32 bits (Q30), then shift right by 15. Since
C++20 the shift of a negative value is defined as arithmetic.
:::

:::quiz
And this one?

```cpp
std::int16_t m = -32768;
std::int32_t q = (std::int32_t{m} * m) >> 15;
std::cout << q << ' ' << static_cast<std::int16_t>(q);
```

- [ ] `-32768 -32768`
- [x] `32768 -32768`
- [ ] `32767 32767`
- [ ] It's undefined behavior

-1.0 x -1.0 = +1.0, which Q15 can't represent: the result is 32768, and narrowing it back wraps to
-32768, which is -1.0 again: the sign flipped. Fixed-point code must saturate (clamp to 32767). Saturating
instructions exist for exactly this case (for example `SSAT` and `QADD` on a Cortex-M with the DSP
extension).
:::

:::quiz
A driver waits for a hardware ready flag. What does certified code look like?

- [ ] `while (!(STATUS & READY)) {}`
- [x] A loop with an iteration or time limit, then a defined error path that reports the fault and leaves the hardware in a known state
- [ ] A recursive retry function
- [ ] Waiting in an interrupt handler instead

An unbounded wait turns a hardware fault into a hang, and its WCET is infinite. The limit comes from
the datasheet's worst-case response time plus margin.
:::

## Coding 1 (medium): TMR voter

"Three redundant channels send the same measurement every frame. Write the voter, with miscompare
counting so a persistently bad channel is isolated." Clarify: what's the tolerance? How many
consecutive miscompares isolate a channel? What happens when a channel sends nothing? What do you output
when you can't decide?

:::exercise Triple-redundant voter with channel isolation {medium}
Input: `config TOL K`, then frames `F A B C` (integers, or `-` when a channel sends no data). Two values
*agree* if they differ by at most `TOL`. Channels start active; isolated channels are ignored forever.

For each frame:

1. Every active channel with no data gets a miscompare.
2. Vote among the active channels that sent data (in A, B, C order):
   - **3 values:** if at least two of the three pairs agree, output the median and reset the miscompare
     counts of all three. If exactly one pair agrees, the third channel gets a miscompare, the pair's
     counts reset, and the output is the pair's average. If no pair agrees: `F NO_MAJORITY`.
   - **2 values:** if they agree, output their average and reset both counts; otherwise `F DISAGREE`
     (no blame: we can't tell which is wrong).
   - **1 value:** `F VALUE v unverified`. **0 values:** `F NO_DATA`.

A miscompare increments the channel's **consecutive** count and prints `F MISCOMPARE X n`; when `n`
reaches `K`, also print `F ISOLATE X` and deactivate it. Averages use C++ integer division `(p + q) / 2`.
Results print as `F VALUE v` (after the frame's miscompare lines).

```cpp starter
#include <array>
#include <iostream>
#include <optional>
#include <string>

class TmrVoter {
    long tol_;
    int isolateAfter_;

public:
    TmrVoter(long tol, int isolateAfter) : tol_(tol), isolateAfter_(isolateAfter) {}

    // in[0..2] are channels A, B, C; std::nullopt means "no data".
    void frame(long f, const std::array<std::optional<long>, 3>& in) {
        // TODO: vote, count miscompares, isolate
        std::cout << f << " NO_DATA\n";
    }
};

std::optional<long> parse(const std::string& s) {
    if (s == "-") return std::nullopt;
    return std::stol(s);
}

int main() {
    std::string cmd;
    long tol;
    int k;
    std::cin >> cmd >> tol >> k;
    TmrVoter voter(tol, k);
    long f;
    std::string a, b, c;
    while (std::cin >> f >> a >> b >> c) voter.frame(f, {parse(a), parse(b), parse(c)});
}
```

```cpp solution
#include <array>
#include <cstdlib>
#include <iostream>
#include <optional>
#include <string>

class TmrVoter {
    long tol_;
    int isolateAfter_;
    std::array<bool, 3> active_{true, true, true};
    std::array<int, 3> miscompares_{};   // consecutive

    static char name(int ch) { return static_cast<char>('A' + ch); }
    bool agree(long x, long y) const { return std::labs(x - y) <= tol_; }

    void blame(long f, int ch) {
        ++miscompares_[ch];
        std::cout << f << " MISCOMPARE " << name(ch) << ' ' << miscompares_[ch] << '\n';
        if (miscompares_[ch] >= isolateAfter_) {
            active_[ch] = false;
            std::cout << f << " ISOLATE " << name(ch) << '\n';
        }
    }

public:
    TmrVoter(long tol, int isolateAfter) : tol_(tol), isolateAfter_(isolateAfter) {}

    void frame(long f, const std::array<std::optional<long>, 3>& in) {
        int present[3], n = 0;
        for (int ch = 0; ch < 3; ++ch) {
            if (!active_[ch]) continue;
            if (in[ch]) present[n++] = ch;
            else blame(f, ch);   // no data from an active channel counts against it
        }
        auto v = [&](int k) { return *in[present[k]]; };
        if (n == 0) {
            std::cout << f << " NO_DATA\n";
        } else if (n == 1) {
            std::cout << f << " VALUE " << v(0) << " unverified\n";
        } else if (n == 2) {
            if (agree(v(0), v(1))) {
                miscompares_[present[0]] = miscompares_[present[1]] = 0;
                std::cout << f << " VALUE " << (v(0) + v(1)) / 2 << '\n';
            } else {
                std::cout << f << " DISAGREE\n";   // two channels: no way to tell who is wrong
            }
        } else {
            const bool ab = agree(v(0), v(1)), ac = agree(v(0), v(2)), bc = agree(v(1), v(2));
            const int pairs = ab + ac + bc;
            if (pairs >= 2) {
                for (int ch : present) miscompares_[ch] = 0;
                long a = v(0), b = v(1), c = v(2);
                long median = std::max(std::min(a, b), std::min(std::max(a, b), c));
                std::cout << f << " VALUE " << median << '\n';
            } else if (pairs == 1) {
                const int out = bc ? 0 : ac ? 1 : 2;   // the channel not in the agreeing pair
                const int p = (out + 1) % 3, q = (out + 2) % 3;
                miscompares_[present[p]] = miscompares_[present[q]] = 0;
                blame(f, present[out]);
                std::cout << f << " VALUE " << (v(p) + v(q)) / 2 << '\n';
            } else {
                std::cout << f << " NO_MAJORITY\n";
            }
        }
    }
};

std::optional<long> parse(const std::string& s) {
    if (s == "-") return std::nullopt;
    return std::stol(s);
}

int main() {
    std::string cmd;
    long tol;
    int k;
    std::cin >> cmd >> tol >> k;
    TmrVoter voter(tol, k);
    long f;
    std::string a, b, c;
    while (std::cin >> f >> a >> b >> c) voter.frame(f, {parse(a), parse(b), parse(c)});
}
```

```hint
Collect the indices of the present, active channels first; the voting logic then only cares about 0,
1, 2 or 3 values. With three, compute the three pair agreements and count them.
```

```hint
Median of three without sorting: `max(min(a, b), min(max(a, b), c))`. With exactly one agreeing pair,
the outlier is the channel that isn't in it: if `bc` agrees, it's the first.
```

```stdin
config 5 3
1 100 102 101
2 100 110 104
3 100 120 101
4 101 125 102
5 102 130 103
6 103 131 104
7 104 105 103
8 104 200 300
```

```expected
1 VALUE 101
2 MISCOMPARE B 1
2 VALUE 102
3 MISCOMPARE B 2
3 VALUE 100
4 MISCOMPARE B 3
4 ISOLATE B
4 VALUE 101
5 VALUE 102
6 VALUE 103
7 VALUE 103
8 DISAGREE
```

```stdin
config 4 2
1 10 14 18
2 10 30 50
3 10 30 11
4 10 12 11
5 10 30 11
6 - 12 11
7 - 12 11
8 13 12 11
9 -7 -10 -4
10 -7 - -4
11 -7 - -40
12 5 - -
13 - - -
```

```expected hidden
1 VALUE 14
2 NO_MAJORITY
3 MISCOMPARE B 1
3 VALUE 10
4 VALUE 11
5 MISCOMPARE B 1
5 VALUE 10
6 MISCOMPARE A 1
6 VALUE 11
7 MISCOMPARE A 2
7 ISOLATE A
7 VALUE 11
8 VALUE 11
9 DISAGREE
10 MISCOMPARE B 1
10 VALUE -4 unverified
11 MISCOMPARE B 2
11 ISOLATE B
11 VALUE -40 unverified
12 MISCOMPARE C 1
12 NO_DATA
13 MISCOMPARE C 2
13 ISOLATE C
13 NO_DATA
```

```stdin
config 0 1
1 5 5 5
2 5 6 5
3 5 6 5
4 7 6 5
5 6 6 7
```

```expected hidden
1 VALUE 5
2 MISCOMPARE B 1
2 ISOLATE B
2 VALUE 5
3 VALUE 5
4 DISAGREE
5 DISAGREE
```
:::

## Coding 2 (hard): static cyclic executive

"Our partition scheduler is a static table: a major frame of minor frames, each task at a fixed rate
and offset, each with a time budget. Write the executive and the start-up check that proves the table
is feasible." Ask: is the budget enforced (yes: a task is stopped when it exhausts it)? What about time
stolen by interrupts? What happens to a task that keeps overrunning?

:::exercise Major/minor frame executive with overrun detection {hard}
Input: `minor L` (ticks per minor frame), `frames M` (minor frames per major frame), then `task NAME
PERIOD OFFSET BUDGET` lines (table order is execution order; `PERIOD` and `OFFSET` are in minor frames:
the task is due in frames where `index % PERIOD == OFFSET`), optional `cost NAME c1 c2 ...` (the task's
actual execution times, used in turn and cycled; without a cost line a task takes exactly its budget),
optional `isr F T` (interrupts steal `T` ticks at the start of absolute frame `F`; several lines for one
frame add up), and finally `run N`.

**Static check** (before running): for each task, in table order, print `error: NAME period P does not
divide M` or `error: NAME offset O >= period`. If any of those failed, stop checking. Otherwise, for each
frame index `0..M-1`, print `error: frame i overcommitted (SUM > L)` if the budgets of the tasks due in
it exceed `L`. On any error print `schedule rejected` and don't run. Otherwise print `schedule ok: X of
Y ticks budgeted` (sum of budgets over one major frame, and `M * L`).

**Run** absolute frames `0..N-1` (index `f % M`). Elapsed time starts at the frame's interrupt time.
For each due, non-disabled task in table order:

- if `elapsed + budget > L`, don't start it: `NAME=skip` (count a skip);
- otherwise take its next cost: if it exceeds the budget the task is stopped at the budget: `NAME=BUDGET!`
  (count a run and an overrun); else `NAME=COST` (a run). Elapsed time grows by the time used.
- Three **consecutive** overruns (skips don't break or extend the streak) disable the task for good.

Print one line per frame, `f=F:` then ` isr=T` if any, the task entries, and ` idle=L-elapsed`; then
`f=F disable NAME` for tasks disabled in that frame. At the end print, per task in table order, `NAME
runs=R overruns=O skips=S` plus ` disabled` if it is.

```cpp starter
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    int period = 1, offset = 0;   // in minor frames
    long budget = 0;              // ticks
    std::vector<long> costs;      // actual execution times, used in turn (cycled)
    std::size_t nextCost = 0;
    int runs = 0, overruns = 0, skips = 0, streak = 0;
    bool disabled = false;

    bool due(long frameIndex) const { return frameIndex % period == offset; }
};

// TODO: validate the schedule, then run it frame by frame.

int main() {
    std::string cmd;
    long minor = 0;
    int frames = 1;
    std::cin >> cmd >> minor >> cmd >> frames;
    std::vector<Task> tasks;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        if (!(in >> cmd)) continue;
        if (cmd == "task") {
            Task t;
            in >> t.name >> t.period >> t.offset >> t.budget;
            tasks.push_back(t);
        } else if (cmd == "cost") {
            std::string name;
            in >> name;
            std::vector<long> c;
            long x;
            while (in >> x) c.push_back(x);
            // TODO: attach c to the task called name
        } else if (cmd == "isr") {
            long f, ticks;
            in >> f >> ticks;
            // TODO
        } else if (cmd == "run") {
            long n;
            in >> n;
            // TODO: validate, then run n minor frames
        }
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    int period = 1, offset = 0;   // in minor frames
    long budget = 0;              // ticks
    std::vector<long> costs;      // actual execution times, used in turn (cycled)
    std::size_t nextCost = 0;
    int runs = 0, overruns = 0, skips = 0, streak = 0;
    bool disabled = false;

    bool due(long frameIndex) const { return frameIndex % period == offset; }
};

class CyclicExecutive {
    static constexpr int kDisableAfter = 3;   // consecutive overruns
    long minor_;
    int frames_;
    std::vector<Task> tasks_;
    std::map<long, long> isr_;    // absolute frame -> ticks stolen by interrupts

public:
    CyclicExecutive(long minor, int frames) : minor_(minor), frames_(frames) {}
    void addTask(const Task& t) { tasks_.push_back(t); }
    void setCosts(const std::string& name, const std::vector<long>& c) {
        for (Task& t : tasks_)
            if (t.name == name) t.costs = c;
    }
    void addIsr(long frame, long ticks) { isr_[frame] += ticks; }

    // Static verification before anything runs.
    bool validate() const {
        bool ok = true;
        for (const Task& t : tasks_) {
            if (frames_ % t.period != 0) {
                std::cout << "error: " << t.name << " period " << t.period << " does not divide " << frames_ << '\n';
                ok = false;
            } else if (t.offset >= t.period) {
                std::cout << "error: " << t.name << " offset " << t.offset << " >= period\n";
                ok = false;
            }
        }
        if (!ok) return false;
        long total = 0;
        for (int i = 0; i < frames_; ++i) {
            long sum = 0;
            for (const Task& t : tasks_)
                if (t.due(i)) sum += t.budget;
            total += sum;
            if (sum > minor_) {
                std::cout << "error: frame " << i << " overcommitted (" << sum << " > " << minor_ << ")\n";
                ok = false;
            }
        }
        if (ok) std::cout << "schedule ok: " << total << " of " << minor_ * frames_ << " ticks budgeted\n";
        return ok;
    }

    void run(long count) {
        for (long f = 0; f < count; ++f) {
            const long i = f % frames_;
            long elapsed = 0;
            std::ostringstream line;
            line << "f=" << f << ':';
            if (auto it = isr_.find(f); it != isr_.end()) {
                elapsed = it->second;
                line << " isr=" << elapsed;
            }
            std::vector<std::string> disabledNow;
            for (Task& t : tasks_) {
                if (t.disabled || !t.due(i)) continue;
                if (elapsed + t.budget > minor_) {   // can't guarantee it finishes: don't start it
                    ++t.skips;
                    line << ' ' << t.name << "=skip";
                    continue;
                }
                long actual = t.budget;
                if (!t.costs.empty()) actual = t.costs[t.nextCost++ % t.costs.size()];
                ++t.runs;
                if (actual > t.budget) {             // stopped by budget enforcement
                    elapsed += t.budget;
                    ++t.overruns;
                    line << ' ' << t.name << '=' << t.budget << '!';
                    if (++t.streak >= kDisableAfter) {
                        t.disabled = true;
                        disabledNow.push_back(t.name);
                    }
                } else {
                    elapsed += actual;
                    t.streak = 0;
                    line << ' ' << t.name << '=' << actual;
                }
            }
            line << " idle=" << (minor_ > elapsed ? minor_ - elapsed : 0);
            std::cout << line.str() << '\n';
            for (const auto& n : disabledNow) std::cout << "f=" << f << " disable " << n << '\n';
        }
        for (const Task& t : tasks_)
            std::cout << t.name << " runs=" << t.runs << " overruns=" << t.overruns << " skips=" << t.skips
                      << (t.disabled ? " disabled" : "") << '\n';
    }
};

int main() {
    std::string cmd;
    long minor = 0;
    int frames = 1;
    std::cin >> cmd >> minor >> cmd >> frames;
    CyclicExecutive exec(minor, frames);
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        if (!(in >> cmd)) continue;
        if (cmd == "task") {
            Task t;
            in >> t.name >> t.period >> t.offset >> t.budget;
            exec.addTask(t);
        } else if (cmd == "cost") {
            std::string name;
            in >> name;
            std::vector<long> c;
            long x;
            while (in >> x) c.push_back(x);
            exec.setCosts(name, c);
        } else if (cmd == "isr") {
            long f, ticks;
            in >> f >> ticks;
            exec.addIsr(f, ticks);
        } else if (cmd == "run") {
            long n;
            in >> n;
            if (exec.validate()) exec.run(n);
            else std::cout << "schedule rejected\n";
        }
    }
}
```

```hint
Keep a cost index per task that only advances when the task actually starts. A skipped invocation
doesn't consume a cost.
```

```hint
Notice what the static check buys you: with budgets enforced and every frame's budgets fitting in `L`,
a frame can only run out of time because of interrupt load, which is exactly what `isr` models. That's
the argument a certification reviewer wants to hear.
```

```stdin
minor 10
frames 4
task nav 1 0 3
task ctl 2 0 4
task tlm 4 1 5
task log 4 3 2
cost nav 2 3 3 2
cost ctl 4 3
cost tlm 4 6
cost log 1
run 8
```

```expected
schedule ok: 27 of 40 ticks budgeted
f=0: nav=2 ctl=4 idle=4
f=1: nav=3 tlm=4 idle=3
f=2: nav=3 ctl=3 idle=4
f=3: nav=2 log=1 idle=7
f=4: nav=2 ctl=4 idle=4
f=5: nav=3 tlm=5! idle=2
f=6: nav=3 ctl=3 idle=4
f=7: nav=2 log=1 idle=7
nav runs=8 overruns=0 skips=0
ctl runs=4 overruns=0 skips=0
tlm runs=2 overruns=1 skips=0
log runs=2 overruns=0 skips=0
```

```stdin
minor 20
frames 2
task fast 1 0 5
task ctl 1 0 6
task slow 2 1 8
cost fast 4 5 6 7 8 3
cost ctl 6
cost slow 9 9 9 2
isr 1 3
isr 2 10
isr 2 1
isr 5 2
run 9
```

```expected hidden
schedule ok: 30 of 40 ticks budgeted
f=0: fast=4 ctl=6 idle=10
f=1: isr=3 fast=5 ctl=6 slow=skip idle=6
f=2: isr=11 fast=5! ctl=skip idle=4
f=3: fast=5! ctl=6 slow=8! idle=1
f=4: fast=5! ctl=6 idle=9
f=4 disable fast
f=5: isr=2 ctl=6 slow=8! idle=4
f=6: ctl=6 idle=14
f=7: ctl=6 slow=8! idle=6
f=7 disable slow
f=8: ctl=6 idle=14
fast runs=5 overruns=3 skips=0 disabled
ctl runs=8 overruns=0 skips=1
slow runs=3 overruns=3 skips=1 disabled
```

```stdin
minor 10
frames 4
task a 1 0 4
task b 2 0 5
task c 4 0 2
task d 4 2 3
run 4
```

```expected hidden
error: frame 0 overcommitted (11 > 10)
error: frame 2 overcommitted (12 > 10)
schedule rejected
```

```stdin
minor 10
frames 6
task a 4 0 1
task b 3 3 1
run 2
```

```expected hidden
error: a period 4 does not divide 6
error: b offset 3 >= period
schedule rejected
```
:::

## Design (12 minutes): a redundant sensor fusion box

"Design the software for a box that computes airspeed, altitude and attitude from redundant sensors and
sends them to the flight control computers. Its outputs are used for flight control, so a wrong value
that isn't flagged could be catastrophic." Start with the failure condition and the redundancy
architecture, then software structure, monitoring, timing and verification.

### Model answer

**Clarifying questions:** Which failure is worse, loss of output or a wrong output that isn't flagged
(usually the second: hazardously misleading data)? Required availability (how many failures must it
survive and still output)? Update rate and latency (say 50 Hz, under 20 ms)? Which interfaces (an avionics
data bus such as ARINC 429 or an Ethernet-based network; ask)? The assigned level (likely A for this
function)?

**Architecture:** three independent channels, each with its own sensors, power supply, processor and
clock (no shared single points of failure), plus cross-channel data links so each channel sees the
others' sensor values. Each channel runs the same voting and monitoring, so each output is independently
selected. For common cause protection consider dissimilar sensors (for example inertial plus air data
consistency checks) or dissimilar hardware in one channel.

**Selection and monitoring:** mid-value select across the three channels for each parameter (robust to
one wild value without a threshold); monitors compare each source against the selected value with a
tolerance and persistence (like the coding problem); a source that fails the monitor for N frames is
isolated and stays latched out until maintenance. Also plausibility: rate limits, physical ranges,
cross-parameter checks (altitude rate against vertical acceleration). Every output carries a validity
status so consumers know when to stop trusting it.

**Software structure:** partitioned (ARINC 653-style or an equivalent): an I/O partition for sensor and
bus drivers, the fusion and monitoring partition at the highest level, and a maintenance/BIT partition
at a lower level that can't interfere. A static cyclic schedule with budgets: sensor sampling, filtering,
voting and output in a fixed order every minor frame. No dynamic memory, no recursion, bounded loops,
fixed-point or carefully analysed floating point.

**Built-in test:** power-up BIT (RAM, flash CRC, sensor self-tests, watchdog check), continuous BIT
(timing, CRCs, cross-channel comparisons, watchdog), initiated BIT for maintenance. Faults go to a
non-volatile fault log with time and context for the maintenance system.

**Verification:** requirements-based tests on target with full traceability, structural coverage to
MC/DC, WCET analysis (measurement plus a static analysis tool), stack analysis, robustness tests (sensor
dropouts, wild values, slow drift, bus errors), and fault injection on a rig with all three channels.

### Check yourself: aerospace details

:::quiz
A sensor drifts slowly, staying within the voter's tolerance of the others for a long time. What catches it?

- [ ] The TMR voter always catches drift
- [x] Mid-value selection limits its effect on the output while it's within tolerance; detecting it needs monitors like trend comparison against the selected value, cross-parameter plausibility or comparison with a dissimilar source
- [ ] Nothing can catch drift
- [ ] Increasing the tolerance

Thresholds and persistence are a trade-off: tight thresholds catch drift sooner but trip on noise and
latency differences between channels. Analysing that trade-off is part of the safety assessment.
:::

:::quiz
What's the difference between dead code and deactivated code in DO-178C terms?

- [x] Dead code exists through an error and can't be traced to a requirement, so it's removed; deactivated code is intentionally present but unused in this configuration, and must be shown to be safely unreachable
- [ ] They are the same
- [ ] Dead code is code that crashed in test
- [ ] Deactivated code is code commented out

Coverage analysis surfaces both. Deactivated code (for example a feature for another aircraft variant)
needs a mechanism that keeps it from running, and verification of that mechanism.
:::

:::quiz
Why must the inputs used to compute a TMR voter's output be identical across channels (cross-channel data exchange), not just each channel's own sampling?

- [ ] To save bus bandwidth
- [x] Channels sample at slightly different times; without exchanging and agreeing on the same set of inputs, correct channels can disagree with each other and look faulty
- [ ] Because only one channel has a clock
- [ ] It isn't needed

Asynchronous channels see different values of a changing signal. Exchanging data (and sometimes
synchronizing frames) makes healthy channels compute the same answer, so miscompares mean real faults.
:::

:::quiz
When does a tool used in the development of certified software need qualification?

- [ ] Always, including the text editor
- [x] When its output isn't verified by other means and it eliminates, reduces or automates a DO-178C process step (for example a code generator, or a coverage tool whose result is trusted)
- [ ] Never: tools aren't part of certification
- [ ] Only for compilers

Qualification guidance is in DO-330. A compiler is usually not qualified; instead the object code is
verified through testing (and, at level A, analysis of code not traceable to the source).
:::

## Scorecard

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Certification literacy | Levels, MC/DC and partitioning explained with the reason they exist | Treated process as bureaucracy, or bluffed details |
| Determinism | Bounded loops, static allocation and budgets came up without prompting | `std::vector` growth in the frame loop; unbounded waits |
| Coding 1 | Enumerated agreement cases; consecutive counts; refused to guess with two channels | Picked "A" when two channels disagreed |
| Coding 2 | Static check before running; budget enforcement; cost index advances only on runs | Let tasks overrun the frame; no rejection path |
| Design | Independence, mid-value select, latched isolation, validity flags, BIT, partitioning | One processor, no fault model |
| Communication | Precise vocabulary, stated assumptions, asked about the failure condition | Vague "redundancy makes it safe" |

**Follow-up questions they may ask:**

- *"A decision has 12 conditions and MC/DC is hard to reach. What do you do?"* Simplify the logic (split
  the decision into named sub-decisions, each with fewer conditions), make sure each condition traces
  to a requirement, and design tests from the requirements; don't add tests just to hit coverage.
- *"How do you know the WCET of a task on a processor with caches?"* Measure worst-case paths on target
  with caches in worst-case state, use a static WCET analysis tool where one supports the processor, and
  configure the hardware for predictability (lock caches or partition them, disable speculative
  features if required). Multicore interference is a known hard problem (see guidance such as CAST-32A,
  EASA AMC 20-193 and the FAA's AC 20-193); ask how they handle it.
- *"Why not just use floating point everywhere?"* Many modern avionics processors have good FPUs and
  floating point is common. The concerns are analysable: NaN and infinity handling, denormals that can
  change timing, rounding differences across compilers or flags, and equality comparisons. Fixed point
  remains common on small processors and in FPGA-adjacent code.
