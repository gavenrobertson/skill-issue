---
title: State Machines for Embedded Control
summary: Why event-driven state machines are the backbone of embedded control code, from switch statements to transition tables with guards and actions, and hierarchical state machines with entry/exit actions, event bubbling, initial transitions and least-common-ancestor transitions.
---

Embedded code is mostly about **reacting**: a button is pressed, a frame arrives, a timer expires, a
sensor crosses a limit. What the right reaction is depends on what happened before: the same "button" event
starts the motor when stopped and stops it when running. Code that tracks this history with scattered boolean
flags (`isRunning && !wasFault && retry < 3`) becomes impossible to reason about. A **state machine** makes the
history explicit: one variable says which state you are in, and every reaction is a transition.

## Event-driven, run-to-completion

The standard embedded architecture (used by the QP active-object frameworks, Zephyr's SMF, and countless
in-house designs) is:

- events (button, timeout, frame received) are posted to a **queue** by ISRs and other tasks;
- a task takes one event at a time and dispatches it to the state machine;
- each dispatch **runs to completion**: the machine finishes the whole transition (exit actions, transition
  action, entry actions) before the next event is looked at.

Run-to-completion means the machine never sees an event in the middle of a transition, so no locking is needed
inside it, and every state can be tested by feeding events.

## Switch-based and table-driven

The simplest implementation is a `switch` on the state with a nested `switch` on the event:

```cpp
enum class State { Idle, Running, Fault };
enum class Event { Start, Stop, Overcurrent, Reset };

State step(State s, Event e) {
    switch (s) {
    case State::Idle:    if (e == Event::Start) { motorOn(); return State::Running; } break;
    case State::Running: if (e == Event::Stop) { motorOff(); return State::Idle; }
                         if (e == Event::Overcurrent) { motorOff(); raiseAlarm(); return State::Fault; } break;
    case State::Fault:   if (e == Event::Reset) { clearAlarm(); return State::Idle; } break;
    }
    return s;      // event ignored in this state
}
```

For larger machines a **transition table** separates the structure (data) from the mechanism (a tiny generic
engine): each row is `(state, event, guard, action, next state)`. Tables can be reviewed against a diagram
line by line, generated from a modelling tool, and checked automatically (every state reachable, no event
unhandled without intent).

```cpp run
#include <array>
#include <iostream>
#include <string_view>

enum class S { Idle, Running, Fault };
enum class E { Start, Stop, Overcurrent, Reset };
constexpr std::string_view names[] = {"Idle", "Running", "Fault"};

struct Row { S from; E event; S to; std::string_view action; };
constexpr std::array<Row, 4> table{{
    {S::Idle,    E::Start,       S::Running, "motor on"},
    {S::Running, E::Stop,        S::Idle,    "motor off"},
    {S::Running, E::Overcurrent, S::Fault,   "motor off, alarm"},
    {S::Fault,   E::Reset,       S::Idle,    "clear alarm"},
}};

S dispatch(S s, E e) {
    for (const Row& r : table)
        if (r.from == s && r.event == e) {
            std::cout << names[int(s)] << " -> " << names[int(r.to)] << " (" << r.action << ")\n";
            return r.to;
        }
    std::cout << names[int(s)] << ": event ignored\n";
    return s;
}

int main() {
    S s = S::Idle;
    for (E e : {E::Start, E::Start, E::Overcurrent, E::Start, E::Reset, E::Start})
        s = dispatch(s, e);
}
```

```output
Idle -> Running (motor on)
Running: event ignored
Running -> Fault (motor off, alarm)
Fault: event ignored
Fault -> Idle (clear alarm)
Idle -> Running (motor on)
```

## Hierarchical state machines

Flat machines explode when many states share behaviour: every state of a motor controller must react to
"emergency stop" the same way, so a flat table needs that row once per state. **Hierarchical** state machines
(Harel statecharts, standardized in UML) nest states:

- a **composite** state contains substates; being in `Accelerating` also means being in `Running` and `On`;
- an event not handled by the current state **bubbles up** to its parent, then the grandparent: "emergency
  stop" is handled once, in the top-level `On` state;
- states have **entry** and **exit** actions that run whenever the state is entered or left, so
  "motor enabled" lives in the entry of `Running` and is guaranteed to be undone by its exit;
- a composite state has an **initial transition** that picks a default substate when it is entered;
- a transition from source to target **exits** states up to the least common ancestor (LCA) of the two and
  **enters** states down to the target. States above the LCA are not touched.

```text
On ─────────────────────────────────────────────┐   e-stop (handled in On) -> Off
│  Idle            Running ───────────────────┐  │
│                  │  Accelerating   Cruising  │  │   transition Accelerating -> Idle:
│                  └───────────────────────────┘  │   exit Accelerating, exit Running,
└──────────────────────────────────────────────────┘   enter Idle (On stays active)
```

Hierarchy makes designs smaller and safer: a safety reaction written once at the top cannot be forgotten in
one leaf state.

:::quiz
In a hierarchical machine the current state is `Cruising` (inside `Running`, inside `On`). The event `estop`
has no transition in `Cruising` or `Running`, but `On` has `estop -> Off` (where `Off` is a top-level sibling of
`On`). Which actions run, in order?

- [x] exit Cruising, exit Running, exit On, enter Off
- [ ] exit On, enter Off
- [ ] exit Cruising, enter Off
- [ ] enter Off, then the exits

The event bubbles up to `On`, which handles it. All active states below the LCA (the root) are exited from the
innermost outwards, then `Off` is entered.
:::

:::exercise Table-driven controller with guards {medium}
Implement a generic table-driven state machine engine with wildcards, guards and a counter, and run a
transition table from the input.

**Input:**

- `initial STATE`
- rows `row FROM EVENT TO ACTION GUARD`: `FROM` is a state name or `*` (any state); `ACTION` is `none`, `inc`
  (counter += 1) or `reset` (counter = 0); `GUARD` is `always`, `count<N` or `count>=N`.
- events `event NAME`.

The counter starts at 0.

**Dispatch:** for the current state, consider first the rows whose `FROM` is exactly that state, in table order,
then the `*` rows in table order. The first row with a matching event **and** a true guard (evaluated before the
action) fires: perform its action, change state, print `EVENT: FROM -> TO (ACTION, count C)` with the counter
after the action. If no row fires, print `EVENT: ignored in STATE`.

**Output:** the lines above, then `final STATE count C`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Row {
    std::string from, event, to, action, guard;
};

bool guardTrue(const std::string& g, long count) {
    if (g == "always") return true;
    if (g.rfind("count>=", 0) == 0) return count >= std::stol(g.substr(7));
    if (g.rfind("count<", 0) == 0) return count < std::stol(g.substr(6));
    return false;
}

int main() {
    std::vector<Row> rows;
    std::vector<std::string> events;
    std::string state, kind;
    while (std::cin >> kind) {
        if (kind == "initial") std::cin >> state;
        else if (kind == "row") {
            Row r;
            std::cin >> r.from >> r.event >> r.to >> r.action >> r.guard;
            rows.push_back(r);
        } else if (kind == "event") {
            std::string e;
            std::cin >> e;
            events.push_back(e);
        }
    }
    long count = 0;
    for (const std::string& e : events) {
        const Row* fired = nullptr;
        for (int pass = 0; pass < 2 && !fired; ++pass)
            for (const Row& r : rows) {
                bool fromMatches = pass == 0 ? r.from == state : r.from == "*";
                if (fromMatches && r.event == e && guardTrue(r.guard, count)) {
                    fired = &r;
                    break;
                }
            }
        if (!fired) {
            std::cout << e << ": ignored in " << state << '\n';
            continue;
        }
        if (fired->action == "inc") ++count;
        else if (fired->action == "reset") count = 0;
        std::cout << e << ": " << state << " -> " << fired->to << " (" << fired->action << ", count " << count << ")\n";
        state = fired->to;
    }
    std::cout << "final " << state << " count " << count << '\n';
}
```

```hint
Two passes over the table: exact-state rows first, then wildcard rows. Stop at the first row whose event matches
and whose guard holds.
```

```hint
The guard sees the counter **before** the row's action. Split a guard like `count>=3` into its operator and
number by checking which prefix it starts with (`count>=` or `count<`).
```

```stdin
initial Locked
row Locked badpin Locked inc count<2
row Locked badpin Lockout inc count>=2
row Locked goodpin Unlocked reset always
row Unlocked close Locked none always
row Lockout timeout Locked reset always
row * tamper Alarm none always
event badpin
event goodpin
event close
event badpin
event badpin
event badpin
event goodpin
event timeout
event goodpin
event tamper
```

```expected
badpin: Locked -> Locked (inc, count 1)
goodpin: Locked -> Unlocked (reset, count 0)
close: Unlocked -> Locked (none, count 0)
badpin: Locked -> Locked (inc, count 1)
badpin: Locked -> Locked (inc, count 2)
badpin: Locked -> Lockout (inc, count 3)
goodpin: ignored in Lockout
timeout: Lockout -> Locked (reset, count 0)
goodpin: Locked -> Unlocked (reset, count 0)
tamper: Unlocked -> Alarm (none, count 0)
final Alarm count 0
```

```stdin
initial A
row * go B none always
row A go C inc always
row C go A inc count>=5
event go
event go
event stop
```

```expected hidden
go: A -> C (inc, count 1)
go: C -> B (none, count 1)
stop: ignored in B
final B count 1
```
:::

:::exercise Hierarchical state machine engine {hard}
Implement a hierarchical state machine engine with entry/exit actions, event bubbling, initial transitions and
LCA-based transitions.

**Input:**

- `state NAME PARENT` or `state NAME PARENT initial CHILD`: `PARENT` is `-` for top-level states. States are
  declared before they are used as parents.
- `trans STATE EVENT TARGET`: `TARGET` is a state name, or `-` for an internal transition (handled, no state
  change, no exit/entry).
- `start STATE`, then events `event NAME`.

**Semantics:**

- **Entering** a state prints `enter NAME`; **exiting** prints `exit NAME`. After a state is entered as the
  final target of a transition (or the start), if it has an `initial` child, enter that child, and repeat.
- **Start:** enter every state from the top-level ancestor of `STATE` down to `STATE`, then follow initial
  children.
- **Event `E`:** starting from the current (innermost) state and walking up the parents, find the first state
  `H` that has a transition for `E`. If none, print `E: ignored`. If the target is `-`, print
  `E: handled in H`. Otherwise print `E: H -> T`, then let `L` be the deepest state that is a **proper** ancestor
  of both `H` and `T` (or none): exit every active state from the current state up to, but not including, `L`
  (innermost first), then enter every state from just below `L` down to `T` (outermost first), then follow
  initial children of `T`.

So a self-transition (`T == H`) exits and re-enters `H`, and a transition from a composite state to its own
substate exits and re-enters the composite.

**Output:** the lines above, then `current NAME`.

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
#include <algorithm>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct StateDef {
    std::string parent, initial;
};

std::map<std::string, StateDef> states;
std::map<std::pair<std::string, std::string>, std::string> trans;

std::vector<std::string> pathFromRoot(const std::string& s) {     // [top, ..., s]
    std::vector<std::string> p;
    for (std::string x = s; !x.empty(); x = states[x].parent) p.push_back(x);
    std::reverse(p.begin(), p.end());
    return p;
}

std::string drillDown(std::string s) {
    while (!states[s].initial.empty()) {
        s = states[s].initial;
        std::cout << "enter " << s << '\n';
    }
    return s;
}

int main() {
    std::string current, line;
    std::vector<std::string> events;
    std::string startState;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "state") {
            std::string name, parent, w, init;
            in >> name >> parent >> w >> init;
            states[name] = {parent == "-" ? "" : parent, w == "initial" ? init : ""};
        } else if (kind == "trans") {
            std::string s, e, t;
            in >> s >> e >> t;
            trans[{s, e}] = t;
        } else if (kind == "start") {
            in >> startState;
        } else if (kind == "event") {
            std::string e;
            in >> e;
            events.push_back(e);
        }
    }
    for (const std::string& s : pathFromRoot(startState)) std::cout << "enter " << s << '\n';
    current = drillDown(startState);
    for (const std::string& e : events) {
        std::string h, target;
        bool found = false;
        for (std::string x = current; !x.empty(); x = states[x].parent) {
            auto it = trans.find({x, e});
            if (it != trans.end()) {
                h = x;
                target = it->second;
                found = true;
                break;
            }
        }
        if (!found) { std::cout << e << ": ignored\n"; continue; }
        if (target == "-") { std::cout << e << ": handled in " << h << '\n'; continue; }
        std::cout << e << ": " << h << " -> " << target << '\n';
        std::vector<std::string> ph = pathFromRoot(h), pt = pathFromRoot(target);
        // Deepest proper ancestor of both: common prefix, excluding h and target themselves.
        std::size_t common = 0;
        while (common < ph.size() - 1 && common < pt.size() - 1 && ph[common] == pt[common]) ++common;
        std::string lca = common == 0 ? "" : ph[common - 1];
        for (std::string x = current; x != lca; x = states[x].parent) std::cout << "exit " << x << '\n';
        for (std::size_t i = common; i < pt.size(); ++i) std::cout << "enter " << pt[i] << '\n';
        current = drillDown(target);
    }
    std::cout << "current " << current << '\n';
}
```

```hint
Represent each state's chain of ancestors as a path from the root. The LCA is the last element of the common
prefix of the two paths, but only counting positions **before** the last element of each path (it must be a
proper ancestor of both).
```

```hint
Exits go from the **current** state (which may be deeper than the handling state `H`) up to the LCA. Entries
go from just below the LCA down to the target, then follow initial children.
```

```stdin
state Off -
state On - initial Idle
state Idle On
state Running On initial Accel
state Accel Running
state Cruise Running
trans Off power On
trans On estop Off
trans Idle go Running
trans Accel atspeed Cruise
trans Running stop Idle
trans Running tick -
start Off
event power
event go
event tick
event atspeed
event stop
event go
event estop
event atspeed
```

```expected
enter Off
power: Off -> On
exit Off
enter On
enter Idle
go: Idle -> Running
exit Idle
enter Running
enter Accel
tick: handled in Running
atspeed: Accel -> Cruise
exit Accel
enter Cruise
stop: Running -> Idle
exit Cruise
exit Running
enter Idle
go: Idle -> Running
exit Idle
enter Running
enter Accel
estop: On -> Off
exit Accel
exit Running
exit On
enter Off
atspeed: ignored
current Off
```

```stdin
state A - initial B
state B A initial C
state C B
state D A
trans C self C
trans B again B
trans A down C
trans C up A
start A
event self
event again
event down
event up
```

```expected
enter A
enter B
enter C
self: C -> C
exit C
enter C
again: B -> B
exit C
exit B
enter B
enter C
down: A -> C
exit C
exit B
exit A
enter A
enter B
enter C
up: C -> A
exit C
exit B
exit A
enter A
enter B
enter C
current C
```

```stdin
state Top - initial S1
state S1 Top initial S11
state S11 S1
state S2 Top initial S21
state S21 S2 initial S211
state S211 S21
trans S11 b S211
trans S1 a S1
trans S2 c S1
trans Top d S11
trans S211 h -
start S2
event h
event c
event a
event b
event d
event z
```

```expected hidden
enter Top
enter S2
enter S21
enter S211
h: handled in S211
c: S2 -> S1
exit S211
exit S21
exit S2
enter S1
enter S11
a: S1 -> S1
exit S11
exit S1
enter S1
enter S11
b: S11 -> S211
exit S11
exit S1
enter S2
enter S21
enter S211
d: Top -> S11
exit S211
exit S21
exit S2
exit Top
enter Top
enter S1
enter S11
z: ignored
current S11
```
:::
