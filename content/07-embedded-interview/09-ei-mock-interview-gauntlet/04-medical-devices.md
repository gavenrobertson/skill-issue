---
title: "Mock: Medical Device Firmware"
summary: A 60-minute mock for a medical device firmware team - IEC 62304 safety classes, risk control, SOUP, traceability and defensive coding in the screening round, an alarm manager with priorities, latching and acknowledgement (medium), a dual-channel plausibility monitor with debounced faults (hard), and an infusion pump safety architecture with a model answer.
---

This loop is modeled on a company building therapy or monitoring devices (pumps, ventilators, patient
monitors). The coding problems look simple, but the interviewer grades how you behave around failure:
do you ask what the safe state is, do you treat every input as possibly wrong, do you make the rules
explicit enough to trace to a requirement and a test? Saying "I'd need the risk analysis to decide
that" is often the best answer.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | Mention regulated work, reviews, test rigor, or anything safety-related |
| 3-12 | Screening questions | 10 answers; be precise about what the standards require and what they don't |
| 12-27 | Coding 1 (medium) | Alarm manager: write the state table (inactive, active, paused, latched) first |
| 27-45 | Coding 2 (hard) | Plausibility monitor: list every fault and the output rule before coding |
| 45-57 | Design | Infusion pump: hazards first, then the architecture that controls them |
| 57-60 | Your questions | Ask how requirements, risk controls and tests are traced in their tools |

## Screening round

:::quiz
In IEC 62304, what do software safety classes A, B and C mean?

- [ ] A is the most critical, C the least
- [x] A: no injury or damage to health is possible; B: non-serious injury is possible; C: death or serious injury is possible
- [ ] They correspond to ASIL A, B and C
- [ ] They describe code coverage targets

The class is decided from the harm a software failure could contribute to, and it scales the process:
classes B and C need an architecture and unit verification, and class C also needs detailed design
of each unit. (This is the
classification since the 2015 amendment; the original wording was similar.)
:::

:::quiz
How can a hardware safety mechanism change a software item's safety class?

- [ ] It can't: software class depends only on the code
- [x] If a risk control measure outside the software (for example a hardware pressure relief or an independent cutoff) prevents the failure from causing that harm, the software can be classified lower
- [ ] Hardware always raises the class
- [ ] Only by testing the software more

The class reflects the harm that remains when the software fails, considering risk control measures
external to the software. That's a strong architectural lever: an independent hardware interlock can
reduce how much software must be class C.
:::

:::quiz
What is SOUP in IEC 62304?

- [ ] Software written by the regulatory team
- [x] Software of unknown provenance: an item not developed under the manufacturer's 62304 process, such as an RTOS, a library or a vendor HAL
- [ ] Software that is open source only
- [ ] A static analysis tool

SOUP is allowed, but you must identify it (name, version), state its functional and performance
requirements, evaluate its published anomaly lists, and control its risks in your architecture.
:::

:::quiz
ISO 14971 lists risk control options in a priority order. Which comes first?

- [ ] Information for safety (warnings in the manual)
- [ ] Protective measures (alarms)
- [x] Inherent safety by design (remove the hazard or reduce it by design)
- [ ] User training

Design it out first, then add protective measures in the device or the manufacturing process, and only
then rely on information for safety. An alarm is weaker than a design that can't fail that way.
:::

:::quiz
Why does medical software need traceability? (Select all that apply.)

- [x] To show every requirement is implemented and verified by tests
- [x] To show every risk control measure is implemented and its effectiveness verified
- [x] To assess the impact of a change on requirements, risks and tests
- [ ] To generate code automatically from requirements

Auditors follow the chain hazard -> risk control -> requirement -> design -> code -> test, in both
directions. Gaps in either direction are findings.
:::

:::quiz
A critical variable is stored together with its bitwise complement and checked on every read. What does this print?

```cpp
std::uint8_t x = 0x5A;
std::cout << std::hex << ~x << ' ' << +static_cast<std::uint8_t>(~x);
```

- [ ] `a5 a5`
- [x] `ffffffa5 a5`
- [ ] `-5b a5`
- [ ] `5a a5`

`~x` promotes `x` to `int` first, so it flips 32 bits: `0xFFFFFFA5`. Cast back to `uint8_t` to get the
8-bit complement. In the complement check, compare `static_cast<std::uint8_t>(~copy) == value`, or the
comparison silently fails every time.
:::

:::quiz
Which are good defensive coding practices in safety-relevant firmware? (Select all that apply.)

- [x] Check every return value and handle the error path explicitly
- [x] Range-check inputs at module boundaries, including values from your own other modules
- [x] Give every `switch` on a state a `default` that goes to a safe state and logs
- [ ] Catch every error and continue silently, so the device keeps running

Silent recovery hides faults that the risk analysis assumed would be detected. Fail to a defined safe
state, alarm, and log enough to diagnose it later.
:::

:::quiz
Two identical pressure sensors from the same batch, read by the same ADC, are used as redundancy. What's the weakness?

- [ ] None: two is always enough
- [x] Common cause failures: one design flaw, batch defect, ADC fault, supply problem or software bug can fail both the same way, and they'll agree on a wrong value
- [ ] They'll disagree too often
- [ ] Redundancy isn't allowed in medical devices

Redundancy covers random failures; diversity (different sensor types, separate ADCs or MCUs, different
algorithms) also covers systematic ones. Plausibility checks against physics (rate limits, expected
ranges) catch some of what both channels miss.
:::

:::quiz
In the alarm system standard for medical electrical equipment (IEC 60601-1-8), what does a high priority alarm mean?

- [ ] The alarm is loud
- [x] Immediate operator response is required
- [ ] The alarm can never be silenced
- [ ] The device will shut down

Priorities are high, medium and low, by urgency of the operator response needed. The standard also
specifies audible and visual characteristics for each priority. Ask the team which collateral and
particular standards apply to their device.
:::

:::quiz
Does IEC 62304 require 100% MC/DC coverage for class C software?

- [ ] Yes, for class C
- [ ] Yes, for every class
- [x] No: it requires unit verification with acceptance criteria the manufacturer defines and justifies, without mandating a coverage metric
- [ ] No, it forbids coverage measurements

Many teams set their own targets (for example 100% statement and branch coverage for class C units) and
justify them. Don't claim the standard demands a number it doesn't; interviewers notice.
:::

## Coding 1 (medium): alarm manager

"Write the alarm manager for a bedside device. Alarms have priorities; some latch; the nurse can
acknowledge." Ask: does acknowledging silence the audio or remove the alarm? For how long? What does a
latching alarm do when its condition goes away? Which alarm is shown first?

:::exercise Alarm manager with latching and acknowledgement {medium}
Every input line starts with a time `T` in seconds (non-decreasing). Alarms are identified by name and
created by their first `raise`, which fixes their priority (`high`, `medium`, `low`) and whether they
latch (`1`/`0`); later raises don't change those.

States: **inactive**, **active** (condition present), **latched** (condition gone, but a latching
alarm the operator hasn't acknowledged). An active alarm can be **acknowledged**, which pauses its
audio for 120 seconds; at the first command with `T >= ack time + 120` it becomes unacknowledged
again if still active.

- `raise ID PRIO LATCH`: inactive -> active (unacknowledged, and it gets a new display order); latched
  -> active (unacknowledged, keeps its order); active: no change.
- `clear ID`: active -> latched if it latches and isn't acknowledged, otherwise -> inactive. Ignored in
  other states.
- `ack ID`: active -> acknowledged (pause timer restarts at `T`); latched -> inactive. Inactive or
  unknown: print `error: ID not active`.
- `status`: print `t=T`, then every active or latched alarm, highest priority first, then by display
  order (earlier first), as `ID PRIO STATE` with `STATE` = `active`, `paused` (active and acknowledged)
  or `latched`; `no alarms` if none. Then `audio: PRIO` for the highest priority among alarms that are
  latched or active and unacknowledged, or `audio: off`.

```cpp starter
#include <iostream>
#include <string>

class AlarmManager {
public:
    static constexpr long kAudioPause = 120;   // seconds an acknowledgement silences an active alarm

    void advance(long t) {}
    void raise(const std::string& id, const std::string& prio, bool latching) {}
    void clear(const std::string& id) {}
    bool ack(const std::string& id, long t) { return true; }
    void status() const {
        std::cout << "no alarms\naudio: off\n";
    }
};

int main() {
    AlarmManager m;
    long t;
    std::string cmd, id;
    while (std::cin >> t >> cmd) {
        m.advance(t);
        if (cmd == "status") {
            std::cout << "t=" << t << '\n';
            m.status();
            continue;
        }
        std::cin >> id;
        if (cmd == "raise") {
            std::string prio;
            int latch;
            std::cin >> prio >> latch;
            m.raise(id, prio, latch != 0);
        } else if (cmd == "clear") {
            m.clear(id);
        } else if (cmd == "ack") {
            if (!m.ack(id, t)) std::cout << "error: " << id << " not active\n";
        }
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

class AlarmManager {
public:
    static constexpr long kAudioPause = 120;   // seconds an acknowledgement silences an active alarm

private:
    enum class State { Inactive, Active, Latched };
    struct Alarm {
        int prio = 1;            // 3 high, 2 medium, 1 low
        bool latching = false;
        State state = State::Inactive;
        bool acked = false;
        long ackUntil = 0;
        long order = 0;          // when it last became displayed
    };
    std::map<std::string, Alarm> alarms_;
    long nextOrder_ = 0;

    static int rank(const std::string& p) { return p == "high" ? 3 : p == "medium" ? 2 : 1; }
    static const char* name(int r) { return r == 3 ? "high" : r == 2 ? "medium" : "low"; }

public:
    void advance(long t) {   // the audio pause ends after kAudioPause seconds
        for (auto& [id, a] : alarms_)
            if (a.state == State::Active && a.acked && t >= a.ackUntil) a.acked = false;
    }

    void raise(const std::string& id, const std::string& prio, bool latching) {
        auto [it, isNew] = alarms_.try_emplace(id);
        Alarm& a = it->second;
        if (isNew) {
            a.prio = rank(prio);
            a.latching = latching;
        }
        if (a.state == State::Inactive) a.order = nextOrder_++;
        if (a.state != State::Active) {
            a.state = State::Active;
            a.acked = false;
        }
    }

    void clear(const std::string& id) {
        auto it = alarms_.find(id);
        if (it == alarms_.end() || it->second.state != State::Active) return;
        Alarm& a = it->second;
        a.state = (a.latching && !a.acked) ? State::Latched : State::Inactive;
    }

    bool ack(const std::string& id, long t) {
        auto it = alarms_.find(id);
        if (it == alarms_.end() || it->second.state == State::Inactive) return false;
        Alarm& a = it->second;
        if (a.state == State::Latched) {
            a.state = State::Inactive;   // the operator has seen it: reset
        } else {
            a.acked = true;
            a.ackUntil = t + kAudioPause;
        }
        return true;
    }

    void status() const {
        std::vector<std::pair<const std::string*, const Alarm*>> shown;
        for (const auto& [id, a] : alarms_)
            if (a.state != State::Inactive) shown.push_back({&id, &a});
        std::sort(shown.begin(), shown.end(), [](const auto& x, const auto& y) {
            if (x.second->prio != y.second->prio) return x.second->prio > y.second->prio;
            return x.second->order < y.second->order;
        });
        if (shown.empty()) std::cout << "no alarms\n";
        int audio = 0;
        for (const auto& [id, a] : shown) {
            const char* st = a->state == State::Latched ? "latched" : a->acked ? "paused" : "active";
            std::cout << *id << ' ' << name(a->prio) << ' ' << st << '\n';
            if (!(a->state == State::Active && a->acked)) audio = std::max(audio, a->prio);
        }
        std::cout << "audio: " << (audio ? name(audio) : "off") << '\n';
    }
};

int main() {
    AlarmManager m;
    long t;
    std::string cmd, id;
    while (std::cin >> t >> cmd) {
        m.advance(t);
        if (cmd == "status") {
            std::cout << "t=" << t << '\n';
            m.status();
            continue;
        }
        std::cin >> id;
        if (cmd == "raise") {
            std::string prio;
            int latch;
            std::cin >> prio >> latch;
            m.raise(id, prio, latch != 0);
        } else if (cmd == "clear") {
            m.clear(id);
        } else if (cmd == "ack") {
            if (!m.ack(id, t)) std::cout << "error: " << id << " not active\n";
        }
    }
}
```

```hint
Keep per alarm: priority, latching, state, acknowledged, ack time, display order. Before every command,
expire acknowledgements whose 120 seconds are over.
```

```hint
An acknowledged alarm whose condition clears goes straight to inactive, even if it latches: the
operator has already seen it. One that wasn't acknowledged latches.
```

```stdin
0 raise OCCLUSION high 1
5 raise LOW_BATTERY low 0
6 raise AIR_IN_LINE high 1
10 status
12 ack OCCLUSION
13 status
20 clear AIR_IN_LINE
21 clear LOW_BATTERY
22 status
30 ack AIR_IN_LINE
30 ack LOW_BATTERY
132 status
140 clear OCCLUSION
141 status
```

```expected
t=10
OCCLUSION high active
AIR_IN_LINE high active
LOW_BATTERY low active
audio: high
t=13
OCCLUSION high paused
AIR_IN_LINE high active
LOW_BATTERY low active
audio: high
t=22
OCCLUSION high paused
AIR_IN_LINE high latched
audio: high
error: LOW_BATTERY not active
t=132
OCCLUSION high active
audio: high
t=141
OCCLUSION high latched
audio: high
```

```stdin
0 status
1 raise DOOR medium 1
2 raise TEMP medium 0
3 raise DOOR high 0
4 clear DOOR
5 status
6 raise DOOR low 0
7 raise TEMP medium 0
8 status
13 ack NOPE
14 ack DOOR
15 clear DOOR
16 raise DOOR medium 1
17 status
18 ack DOOR
100 ack DOOR
200 status
220 status
221 clear DOOR
222 status
222 ack DOOR
223 status
```

```expected hidden
t=0
no alarms
audio: off
t=5
DOOR medium latched
TEMP medium active
audio: medium
t=8
DOOR medium active
TEMP medium active
audio: medium
error: NOPE not active
t=17
TEMP medium active
DOOR medium active
audio: medium
t=200
TEMP medium active
DOOR medium paused
audio: medium
t=220
TEMP medium active
DOOR medium active
audio: medium
t=222
TEMP medium active
DOOR medium latched
audio: medium
t=223
TEMP medium active
audio: medium
```

```stdin
0 raise B low 1
0 raise A low 1
0 raise C medium 0
0 clear B
0 clear A
1 status
2 ack C
2 clear C
3 status
4 ack A
5 ack B
6 status
7 ack C
```

```expected hidden
t=1
C medium active
B low latched
A low latched
audio: medium
t=3
B low latched
A low latched
audio: low
t=6
no alarms
audio: off
error: C not active
```
:::

## Coding 2 (hard): dual-channel plausibility monitor

"The pressure is measured by two sensors. Write the monitor that decides which value the control loop
may use, and when to stop trusting the measurement." Ask: what if only one channel is bad? What if both
look fine but disagree? Do transient glitches count? Who resets a total failure?

:::exercise Dual-channel sensor plausibility monitor {hard}
Configuration: `config LO HI TOL STEP SETN CLEARN`. Then one sample per line, `T A B` (`-` means the
channel gave no reading), or `T reset`.

**Raw checks per sample.** Channel A is *raw-invalid* if it has no reading, is outside `[LO, HI]`, or
differs by more than `STEP` from its previous **reading** (the last value present, valid or not; there's
no step check before the first reading). Same for B. The channels *disagree* if both are raw-valid
and `|A - B| > TOL`.

**Debouncing.** Three faults, `A_FAULT` (A raw-invalid), `B_FAULT` and `DISAGREE`, are each confirmed
after the condition is present for `SETN` consecutive evaluations and cleared after it's absent for
`CLEARN` consecutive evaluations (a run is reset whenever the condition matches the current confirmed
state). `DISAGREE` is evaluated only when both channels are raw-valid; otherwise its debounce is
frozen. Print `T SET NAME` / `T CLEAR NAME` when it happens, in the order A_FAULT, B_FAULT, DISAGREE.

**Output** (one line per sample, after the events):

1. Both `A_FAULT` and `B_FAULT` confirmed: print `T FAILED` and latch: every later sample prints only
   `T FAILED` until `reset`.
2. Exactly one channel fault confirmed: `T VALUE v using-A` (or `using-B`) from the other channel, or
   `T HOLD` if that channel is raw-invalid in this sample.
3. `DISAGREE` confirmed: `T SAFE_STATE` (no value: we can't tell which channel is right).
4. Otherwise: both raw-valid: `T VALUE (A+B)/2 normal` (C++ integer division); one raw-valid: its value,
   `normal`; neither: `T HOLD`.

`T reset` clears the latch, all faults, debounce counters and previous readings, and prints `T RESET`.

```cpp starter
#include <cstdlib>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>

struct Config {
    long lo, hi, tol, step;
    int setN, clearN;
};

std::optional<long> parse(const std::string& s) {
    if (s == "-") return std::nullopt;
    return std::stol(s);
}

int main() {
    std::string line, cmd;
    std::getline(std::cin, line);
    std::istringstream first(line);
    Config c{};
    first >> cmd >> c.lo >> c.hi >> c.tol >> c.step >> c.setN >> c.clearN;
    // TODO: your monitor, constructed from c
    (void)c;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        long t;
        std::string x, y;
        if (!(in >> t >> x)) continue;
        if (x == "reset") {
            // TODO
            continue;
        }
        in >> y;
        std::optional<long> a = parse(x), b = parse(y);
        // TODO: check the sample and print
        (void)a;
        (void)b;
    }
}
```

```cpp solution
#include <cstdlib>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>

struct Config {
    long lo, hi, tol, step;
    int setN, clearN;
};

// A fault that must be present for setN samples in a row to be confirmed,
// and absent for clearN samples in a row to be cleared.
class Debounced {
    const char* name_;
    bool confirmed_ = false;
    int run_ = 0;   // consecutive samples disagreeing with the confirmed state

public:
    explicit Debounced(const char* name) : name_(name) {}
    bool confirmed() const { return confirmed_; }
    void reset() { confirmed_ = false; run_ = 0; }
    void update(long t, bool present, const Config& c) {
        if (present == confirmed_) { run_ = 0; return; }
        if (++run_ >= (present ? c.setN : c.clearN)) {
            confirmed_ = present;
            run_ = 0;
            std::cout << t << (present ? " SET " : " CLEAR ") << name_ << '\n';
        }
    }
};

class PlausibilityMonitor {
    Config c_;
    Debounced aFault_{"A_FAULT"}, bFault_{"B_FAULT"}, disagree_{"DISAGREE"};
    std::optional<long> prevA_, prevB_;
    bool failed_ = false;

    bool rawInvalid(const std::optional<long>& x, std::optional<long>& prev) const {
        bool bad = !x || *x < c_.lo || *x > c_.hi || (prev && std::labs(*x - *prev) > c_.step);
        if (x) prev = x;
        return bad;
    }

public:
    explicit PlausibilityMonitor(const Config& c) : c_(c) {}

    void reset(long t) {
        aFault_.reset();
        bFault_.reset();
        disagree_.reset();
        prevA_.reset();
        prevB_.reset();
        failed_ = false;
        std::cout << t << " RESET\n";
    }

    void sample(long t, std::optional<long> a, std::optional<long> b) {
        if (failed_) {   // latched until a deliberate reset
            std::cout << t << " FAILED\n";
            return;
        }
        const bool aBad = rawInvalid(a, prevA_);
        const bool bBad = rawInvalid(b, prevB_);
        aFault_.update(t, aBad, c_);
        bFault_.update(t, bBad, c_);
        if (!aBad && !bBad) disagree_.update(t, std::labs(*a - *b) > c_.tol, c_);   // frozen otherwise

        if (aFault_.confirmed() && bFault_.confirmed()) {
            failed_ = true;
            std::cout << t << " FAILED\n";
        } else if (aFault_.confirmed() || bFault_.confirmed()) {
            const bool useA = bFault_.confirmed();
            const bool otherBad = useA ? aBad : bBad;
            if (otherBad) std::cout << t << " HOLD\n";
            else std::cout << t << " VALUE " << (useA ? *a : *b) << (useA ? " using-A\n" : " using-B\n");
        } else if (disagree_.confirmed()) {
            std::cout << t << " SAFE_STATE\n";   // can't tell which channel is right
        } else if (!aBad && !bBad) {
            std::cout << t << " VALUE " << (*a + *b) / 2 << " normal\n";
        } else if (!aBad || !bBad) {
            std::cout << t << " VALUE " << (aBad ? *b : *a) << " normal\n";
        } else {
            std::cout << t << " HOLD\n";
        }
    }
};

std::optional<long> parse(const std::string& s) {
    if (s == "-") return std::nullopt;
    return std::stol(s);
}

int main() {
    std::string line, cmd;
    std::getline(std::cin, line);
    std::istringstream first(line);
    Config c{};
    first >> cmd >> c.lo >> c.hi >> c.tol >> c.step >> c.setN >> c.clearN;
    PlausibilityMonitor mon(c);
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        long t;
        std::string x, y;
        if (!(in >> t >> x)) continue;
        if (x == "reset") { mon.reset(t); continue; }
        in >> y;
        mon.sample(t, parse(x), parse(y));
    }
}
```

```hint
Write one small `Debounced` class (confirmed flag plus a run counter) and use it three times. That's
also how you'd make it testable and traceable: one requirement, one unit.
```

```hint
The previous reading is updated by every present value, even an out-of-range one. So a channel that
jumps back from 401 to 205 fails the step check once more: that's intended (a real sensor doesn't
teleport).
```

```stdin
config 0 300 10 50 3 2
1 100 102
2 101 104
3 - 104
4 - 105
5 - 106
6 103 107
7 104 108
8 150 108
9 151 108
10 152 109
11 110 109
12 110 110
```

```expected
1 VALUE 101 normal
2 VALUE 102 normal
3 VALUE 104 normal
4 VALUE 105 normal
5 SET A_FAULT
5 VALUE 106 using-B
6 VALUE 107 using-B
7 CLEAR A_FAULT
7 VALUE 106 normal
8 VALUE 129 normal
9 VALUE 129 normal
10 SET DISAGREE
10 SAFE_STATE
11 SAFE_STATE
12 CLEAR DISAGREE
12 VALUE 110 normal
```

```stdin
config 0 300 10 50 2 3
1 200 200
2 200 400
3 201 401
4 202 -
5 203 205
6 204 206
7 205 207
8 206 208
9 - 300
10 - 300
11 - 300
12 210 300
13 - 500
14 - -
15 100 100
16 reset
17 120 121
18 120 190
19 120 125
20 - -
21 121 -
22 - -
```

```expected hidden
1 VALUE 200 normal
2 VALUE 200 normal
3 SET B_FAULT
3 VALUE 201 using-A
4 VALUE 202 using-A
5 VALUE 203 using-A
6 VALUE 204 using-A
7 VALUE 205 using-A
8 CLEAR B_FAULT
8 VALUE 207 normal
9 HOLD
10 SET A_FAULT
10 VALUE 300 using-B
11 VALUE 300 using-B
12 VALUE 300 using-B
13 HOLD
14 SET B_FAULT
14 FAILED
15 FAILED
16 RESET
17 VALUE 120 normal
18 VALUE 120 normal
19 SET B_FAULT
19 VALUE 120 using-A
20 HOLD
21 VALUE 121 using-A
22 HOLD
```

```stdin
config -50 50 5 20 1 1
1 -3 -4
2 -3 4
3 -3 -4
4 -3 30
5 - 30
6 -3 30
7 -3 -2
8 51 -2
9 -2 -2
10 -2 -2
11 -2 -5
```

```expected hidden
1 VALUE -3 normal
2 SET DISAGREE
2 SAFE_STATE
3 CLEAR DISAGREE
3 VALUE -3 normal
4 SET B_FAULT
4 VALUE -3 using-A
5 SET A_FAULT
5 CLEAR B_FAULT
5 VALUE 30 using-B
6 CLEAR A_FAULT
6 SET DISAGREE
6 SAFE_STATE
7 SET B_FAULT
7 VALUE -3 using-A
8 SET A_FAULT
8 CLEAR B_FAULT
8 VALUE -2 using-B
9 VALUE -2 using-B
10 CLEAR A_FAULT
10 CLEAR DISAGREE
10 VALUE -2 normal
11 VALUE -3 normal
```
:::

## Design (12 minutes): an infusion pump

"Design the software architecture for a volumetric infusion pump: the nurse programs a rate and volume,
the pump delivers it, and it must detect occlusions and air in the line. Over-infusion can kill a
patient." Start with hazards, then the architecture that controls them.

### Model answer

**Hazards first:** over-infusion (runaway motor, wrong rate entered, free flow when the set is
removed), under-infusion (occlusion, motor stall, empty container), air embolism, delayed or missed
alarms, wrong drug or units. Each gets risk controls, and most of the software is class C (hedge: the
classification comes from the manufacturer's risk analysis, possibly lowered by hardware controls).

**Architecture:**

- **Control processor:** UI, drug library, delivery control (motor commands from the programmed rate),
  occlusion and air-in-line algorithms, alarm manager, logging, connectivity.
- **Independent safety processor** (a different, simpler MCU with its own clock): reads the motor
  encoder and key sensors directly, independently computes the delivered volume against the
  programmed rate, and can cut motor power through a hardware switch. Diverse from the control side,
  so one software bug can't defeat both. The two exchange heartbeats and cross-check each other.
- **Hardware interlocks:** motor power enable that needs both processors, a mechanical free-flow clamp
  that closes when the door opens, an alarm sounder the safety processor can drive alone.

**Dose control:** motor steps per mL from the set's calibration; closed-loop on encoder counts, with
plausibility (commanded vs measured steps, motor current). Rate limits from a drug library (soft limits
need confirmation, hard limits can't be overridden). Units shown everywhere and confirmed on entry.

**Detection:** downstream occlusion from a pressure sensor rising above a threshold (with time-to-alarm
depending on rate), upstream occlusion and empty container, air-in-line from an ultrasonic sensor with
bubble size accumulation, battery state of charge with enough reserve for alarms.

**Failure response:** any disagreement between controller and safety processor, a watchdog reset,
corrupt configuration or a failed self-test stops infusion and raises a high-priority alarm. After a
reset the pump never resumes infusing on its own: the nurse must confirm.

**Self-tests:** at power-up, a flash CRC, RAM test, sensor checks and alarm sounder check; at runtime,
periodic flash CRC slices, stack and timing monitoring, complement-checked critical variables.

**Process:** requirements traced to risk controls and tests; unit tests with defined coverage targets
for class C; static analysis and a coding standard; SOUP (RTOS, libraries) listed and evaluated;
verification on target and a hardware-in-the-loop rig that injects occlusions, air and sensor faults.

### Check yourself: medical details

:::quiz
Why put the pump's safety monitor on a separate, simpler processor?

- [ ] It's cheaper than one bigger processor
- [x] Independence: a software bug, hang or clock failure in the control processor can't also stop the monitor, and the simpler code is easier to verify
- [ ] Regulations require exactly two processors
- [ ] So the UI runs faster

Independence and diversity are what make the monitor a real risk control. Its job is narrow (check
delivered volume, cut motor power, sound an alarm), which keeps it small enough to verify thoroughly.
:::

:::quiz
The pump resets because of a watchdog timeout in the middle of an infusion. What should it do on restart?

- [ ] Resume the infusion automatically from where it was
- [x] Stay stopped, raise an alarm, and require the operator to review and restart
- [ ] Restart the infusion from the beginning
- [ ] Ignore it if the reset was quick

The reset means the software was in an unknown state; resuming automatically could repeat the fault or
deliver a wrong dose. Log the reset cause for later analysis.
:::

:::quiz
How is a downstream occlusion usually detected, and what makes it tricky at low rates?

- [ ] With a flow meter; it's never tricky
- [x] Line pressure rises as the pump pushes against the blockage; at low rates pressure builds slowly, so time-to-alarm can be long
- [ ] By the motor stopping immediately
- [ ] By a camera watching the drip chamber

At 1 mL/h, reaching the threshold can take a long time, and a bolus is released when the occlusion
clears. Designs lower thresholds at low rates or analyse the pressure trend, and they handle the bolus.
:::

:::quiz
Which are typical runtime self-tests in safety-relevant firmware? (Select all that apply.)

- [x] Periodic CRC of the program flash, in slices so it doesn't hurt timing
- [x] Stack overflow and task timing (deadline) monitoring
- [x] Checking critical variables against redundant copies
- [ ] Reformatting the data flash every hour

Self-tests detect latent faults before they combine with something else. They need their own failure
response, usually stopping the therapy and alarming.
:::

## Scorecard

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Safety mindset | Asked for the safe state and the hazard before designing; stops therapy on doubt | "Retry until it works" |
| Standards | Accurate about 62304 classes, SOUP and 14971, and clear about what isn't mandated | Invented requirements, or "we just test it a lot" |
| Coding 1 | Explicit state table; ack and latch interactions correct; timer expiry handled | Booleans scattered everywhere, unclear transitions |
| Coding 2 | One debounce abstraction; frozen disagreement; latch requires explicit reset | Faults cleared on the first good sample; silently averages disagreeing sensors |
| Design | Independent monitor, hardware interlocks, no auto-resume, self-tests | One processor doing everything with no checks |
| Traceability | Talks about requirements and tests linked to risk controls | Treats documentation as an afterthought |

**Follow-up questions they may ask:**

- *"You want to use an open-source RTOS in a class C device. What do you do?"* Treat it as SOUP:
  record the exact version, define what you need from it (scheduling, timing, memory), review its known
  anomalies, test it in your system, and design risk controls (the independent monitor, watchdogs,
  memory protection) so its failure can't cause harm undetected.
- *"A field complaint suggests the pump under-infused. What happens?"* The problem resolution process:
  log it, investigate with the device's event log, assess safety impact, decide on correction and
  whether other devices are affected, update the risk file, and verify the fix with regression tests.
- *"How do you debounce without delaying a real alarm too long?"* Set the debounce from the risk
  analysis: the time a hazard needs to cause harm sets the maximum detection time, and the debounce
  plus processing must fit inside it with margin.
