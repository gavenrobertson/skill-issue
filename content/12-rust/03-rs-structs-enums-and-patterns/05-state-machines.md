---
title: Modeling State Machines Both Ways
summary: The same connection state machine written three ways - a C++ enum class with loose fields, a C++ std::variant with std::visit, and a Rust enum whose transitions consume the old state - plus matching on (state, event) pairs, std::mem::replace for transitions behind &mut, and typestates that make misuse a compile error.
---

State machines are where the previous lessons pay off together. They're everywhere in systems code: protocol
handlers, parsers, UI flows, retry logic. The way you represent the state decides how many bugs are even
possible.

## C++, version 1: an enum and some fields

```cpp
enum class State { Disconnected, Connecting, Connected, Failed };

struct Connection {
    State state = State::Disconnected;
    int attempt = 0;          // meaningful only while Connecting
    std::string session;      // meaningful only while Connected
    std::string error;        // meaningful only when Failed
};
```

This is the most common design, and it has a fundamental flaw: the struct can represent states that make no
sense. `state == Connected` with an empty `session`, or `state == Failed` with a stale `session` from last time.
Every function that touches it has to remember which fields go with which state, and nothing checks.

## C++, version 2: std::variant

:::compare A connection state machine
```cpp run
#include <iostream>
#include <string>
#include <variant>
#include <vector>

struct Disconnected {};
struct Connecting { int attempt; };
struct Connected { std::string session; };
struct Failed { std::string reason; };
using State = std::variant<Disconnected, Connecting, Connected, Failed>;

template <class... Fs> struct overloaded : Fs... { using Fs::operator()...; };

State on_event(const State& s, const std::string& ev) {
    return std::visit(overloaded{
        [&](const Disconnected&) -> State {
            if (ev == "connect") return Connecting{1};
            return Disconnected{};
        },
        [&](const Connecting& c) -> State {
            if (ev == "ok") return Connected{"s" + std::to_string(c.attempt)};
            if (ev == "timeout") {
                if (c.attempt == 3) return Failed{"gave up after 3 attempts"};
                return Connecting{c.attempt + 1};
            }
            return c;
        },
        [&](const Connected& c) -> State {
            if (ev == "drop") return Disconnected{};
            return c;
        },
        [&](const Failed& f) -> State {
            if (ev == "reset") return Disconnected{};
            return f;
        },
    }, s);
}

std::string show(const State& s) {
    return std::visit(overloaded{
        [](const Disconnected&) { return std::string("disconnected"); },
        [](const Connecting& c) { return "connecting (attempt " + std::to_string(c.attempt) + ")"; },
        [](const Connected& c) { return "connected " + c.session; },
        [](const Failed& f) { return "failed: " + f.reason; },
    }, s);
}

int main() {
    State s = Disconnected{};
    for (std::string ev : {"connect", "timeout", "ok", "drop", "connect", "timeout", "timeout", "timeout", "reset"}) {
        s = on_event(s, ev);
        std::cout << ev << " -> " << show(s) << '\n';
    }
}
```

```output
connect -> connecting (attempt 1)
timeout -> connecting (attempt 2)
ok -> connected s2
drop -> disconnected
connect -> connecting (attempt 1)
timeout -> connecting (attempt 2)
timeout -> connecting (attempt 3)
timeout -> failed: gave up after 3 attempts
reset -> disconnected
```

```rust run
enum State {
    Disconnected,
    Connecting { attempt: u32 },
    Connected { session: String },
    Failed { reason: String },
}

impl State {
    fn on_event(self, ev: &str) -> State {
        match (self, ev) {
            (State::Disconnected, "connect") => State::Connecting { attempt: 1 },
            (State::Connecting { attempt }, "ok") => State::Connected { session: format!("s{attempt}") },
            (State::Connecting { attempt: 3 }, "timeout") => State::Failed { reason: "gave up after 3 attempts".to_string() },
            (State::Connecting { attempt }, "timeout") => State::Connecting { attempt: attempt + 1 },
            (State::Connected { .. }, "drop") => State::Disconnected,
            (State::Failed { .. }, "reset") => State::Disconnected,
            (unchanged, _) => unchanged,
        }
    }

    fn show(&self) -> String {
        match self {
            State::Disconnected => "disconnected".to_string(),
            State::Connecting { attempt } => format!("connecting (attempt {attempt})"),
            State::Connected { session } => format!("connected {session}"),
            State::Failed { reason } => format!("failed: {reason}"),
        }
    }
}

fn main() {
    let mut s = State::Disconnected;
    for ev in ["connect", "timeout", "ok", "drop", "connect", "timeout", "timeout", "timeout", "reset"] {
        s = s.on_event(ev);
        println!("{ev} -> {}", s.show());
    }
}
```

```output
connect -> connecting (attempt 1)
timeout -> connecting (attempt 2)
ok -> connected s2
drop -> disconnected
connect -> connecting (attempt 1)
timeout -> connecting (attempt 2)
timeout -> connecting (attempt 3)
timeout -> failed: gave up after 3 attempts
reset -> disconnected
```
:::

The `std::variant` version fixes the representation problem (each state carries exactly its own data), and the
two programs have the same shape. The differences are in what the language does for you:

- **Transitions as one table.** Matching on the pair `(self, ev)` lists every transition in one place, in a form
  you can read top to bottom like a state table. Literal patterns (`attempt: 3`) handle special cases without
  nested `if`s. In C++, the logic is spread over one lambda per state.
- **Consuming the old state.** `fn on_event(self, ...)` takes the state **by value**, so the `session` or
  `reason` strings move into the new state instead of being copied, and the old state can't be used after the
  transition (`s = s.on_event(ev)` reassigns). The C++ version copies `c` and `f` when it returns them
  unchanged.
- **The catch-all is explicit.** `(unchanged, _) => unchanged` says "every other combination leaves the state as
  it is". Remove it and the compiler lists the (state, event) combinations you haven't handled.

## Transitions behind &mut self

Taking `self` by value works when the state machine is a local. When it's a field of something you only have
`&mut` access to, you can't move out of it directly, because that would leave the field empty for a moment.
`std::mem::replace` swaps in a placeholder, gives you the old value by value, and you put the new state back:

```rust run
enum Phase {
    Idle,
    Running { steps: u32 },
    Done { total: u32 },
}

struct Worker {
    name: String,
    phase: Phase,
}

impl Worker {
    fn step(&mut self) {
        let old = std::mem::replace(&mut self.phase, Phase::Idle);
        self.phase = match old {
            Phase::Idle => Phase::Running { steps: 1 },
            Phase::Running { steps: 3 } => Phase::Done { total: 3 },
            Phase::Running { steps } => Phase::Running { steps: steps + 1 },
            done @ Phase::Done { .. } => done,
        };
    }

    fn report(&self) -> String {
        let state = match &self.phase {
            Phase::Idle => "idle".to_string(),
            Phase::Running { steps } => format!("running, step {steps}"),
            Phase::Done { total } => format!("done after {total} steps"),
        };
        format!("{}: {state}", self.name)
    }
}

fn main() {
    let mut w = Worker { name: "w1".to_string(), phase: Phase::Idle };
    println!("{}", w.report());
    for _ in 0..5 {
        w.step();
        println!("{}", w.report());
    }
}
```

```output
w1: idle
w1: running, step 1
w1: running, step 2
w1: running, step 3
w1: done after 3 steps
w1: done after 3 steps
```

`done @ Phase::Done { .. } => done` binds the whole value so it can be put back unchanged. In C++ you'd just
assign to `phase` in place; the Rust version looks more ceremonial but guarantees that no code path can observe
or forget a half-updated state.

## Typestate: states as types

For APIs with a fixed sequence of steps, you can go one step further and make **each state its own type**. A
transition is a method that consumes `self` and returns the next type, so calling a method in the wrong state
isn't a run-time error, it's a compile error:

:::compare Using an object after its final transition
```cpp run
#include <iostream>
#include <string>
#include <utility>

class Request {
public:
    explicit Request(std::string url) : url_(std::move(url)) {}
    Request&& header(const std::string& h) && { headers_ += h + ";"; return std::move(*this); }
    std::string send() && {
        Request taken = std::move(*this); // hand the request off: *this is now moved-from
        return "GET " + taken.url_ + " [" + taken.headers_ + "]";
    }
private:
    std::string url_, headers_;
};

int main() {
    Request r("/api");
    std::string out = std::move(r).header("a").send();
    std::cout << out << '\n';
    std::cout << std::move(r).send() << '\n'; // compiles: sends a moved-from request
}
```

```output
GET /api [a;]
GET  []
```

```rust compile-error
struct Request {
    url: String,
    headers: Vec<String>,
}

struct Sent {
    summary: String,
}

impl Request {
    fn new(url: &str) -> Request {
        Request { url: url.to_string(), headers: Vec::new() }
    }
    fn header(mut self, h: &str) -> Request {
        self.headers.push(h.to_string());
        self
    }
    fn send(self) -> Sent {
        Sent { summary: format!("GET {} [{}]", self.url, self.headers.join(";")) }
    }
}

fn main() {
    let r = Request::new("/api");
    let sent = r.header("a").send();
    println!("{}", sent.summary);
    let again = r.send(); // error[E0382]: use of moved value: `r`
    println!("{}", again.summary);
}
```
:::

The C++ version uses `&&`-qualified member functions to signal "this consumes the request", but `std::move(r)`
just casts, and the moved-from `r` happily sends a second, empty request. (The output shows `GET  []` because
libstdc++ leaves moved-from strings empty; nothing guarantees even that.) In Rust, `send(self)` really consumes
`r`, and there's no `send` method on `Sent` at all. Builders, file handles that must be finalized, and protocol
sessions are common uses of this **typestate** pattern.

## Which representation when?

| Situation | Rust choice |
| --- | --- |
| state changes at run time, driven by input | an `enum`, with `match (state, event)` |
| state lives inside a larger struct | an `enum` field + `std::mem::replace` (or `take` with a `Default`) |
| a fixed call sequence known at compile time | separate types per state (typestate) |
| a few flags that really are independent | a struct of `bool`s is fine; don't force an enum |

:::quiz
In `match (self, ev)` with arms `(State::Connecting { attempt: 3 }, "timeout")` followed by
`(State::Connecting { attempt }, "timeout")`, what happens if you swap the order of these two arms?

- [ ] Nothing: Rust picks the most specific pattern
- [x] The `attempt: 3` arm becomes unreachable (a warning), and the connection never fails
- [ ] It doesn't compile: the arms overlap
- [ ] The program panics on the third timeout

Arms are tried top to bottom. The general arm would match `attempt: 3` first, so the special case could never
run; rustc warns `unreachable pattern`. Put specific patterns before general ones.
:::

:::quiz
Why does `fn on_event(self, ev: &str) -> State` take `self` by value instead of `&mut self`?

- [ ] `&mut self` methods can't contain a `match`
- [x] So the old state's data (like the `session` String) can be moved into the new state without copying
- [ ] Enums can't be borrowed mutably
- [ ] To make the state `Copy`

With ownership of the old state, the transition can move its fields into the new state. With `&mut self`, you'd
need `std::mem::replace` (or clones) to get the fields out.
:::

:::exercise Traffic light {medium}
Model a traffic light as an enum and drive it with events.

```rust
enum Light {
    Red { left: u32 },
    Green { left: u32 },
    Yellow { left: u32 },
    Flashing,
}
```

It starts as `Red { left: 4 }`. Events, one per line:

- `tick`: decrease `left`; when it would reach 0, switch to the next color with its full duration: red (4) →
  green (3) → yellow (1) → red (4). Ticks do nothing while `Flashing`.
- `fault`: switch to `Flashing` from any state.
- `reset`: from `Flashing`, go to `Red { left: 4 }`; otherwise nothing happens.
- anything else is ignored.

Implement `fn next(self, event: &str) -> Light` with a single `match (self, event)`.

**Output:** after each event, `EVENT: STATE`, where STATE is `red (N left)`, `green (N left)`,
`yellow (N left)` or `flashing`.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    for ev in input.split_whitespace() {
        println!("{ev}: red (4 left)");
    }
}
```

```rust solution
use std::io::Read;

enum Light {
    Red { left: u32 },
    Green { left: u32 },
    Yellow { left: u32 },
    Flashing,
}

impl Light {
    fn next(self, event: &str) -> Light {
        match (self, event) {
            (_, "fault") => Light::Flashing,
            (Light::Flashing, "reset") => Light::Red { left: 4 },
            (Light::Red { left: 1 }, "tick") => Light::Green { left: 3 },
            (Light::Red { left }, "tick") => Light::Red { left: left - 1 },
            (Light::Green { left: 1 }, "tick") => Light::Yellow { left: 1 },
            (Light::Green { left }, "tick") => Light::Green { left: left - 1 },
            (Light::Yellow { left: 1 }, "tick") => Light::Red { left: 4 },
            (Light::Yellow { left }, "tick") => Light::Yellow { left: left - 1 },
            (same, _) => same,
        }
    }

    fn show(&self) -> String {
        match self {
            Light::Red { left } => format!("red ({left} left)"),
            Light::Green { left } => format!("green ({left} left)"),
            Light::Yellow { left } => format!("yellow ({left} left)"),
            Light::Flashing => "flashing".to_string(),
        }
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut light = Light::Red { left: 4 };
    for ev in input.split_whitespace() {
        light = light.next(ev);
        println!("{ev}: {}", light.show());
    }
}
```

```hint
Put the special cases (`left: 1`) before the general `{ left }` arms, and the catch-all `(same, _) => same` last.
```

```stdin
tick tick tick tick tick tick tick tick
```

```expected
tick: red (3 left)
tick: red (2 left)
tick: red (1 left)
tick: green (3 left)
tick: green (2 left)
tick: green (1 left)
tick: yellow (1 left)
tick: red (4 left)
```

```stdin
tick fault tick reset honk reset tick
```

```expected hidden
tick: red (3 left)
fault: flashing
tick: flashing
reset: red (4 left)
honk: red (4 left)
reset: red (4 left)
tick: red (3 left)
```

```checks
must enum\s+Light :: Model the light as an enum.
must match\s*\(\s*self\s*,\s*event\s*\) :: Write the transitions as one match on (self, event).
```
:::

:::exercise Port the vending machine {medium}
This C++ vending machine uses an `enum class` plus loose fields (`credit` is only meaningful in some states,
`item` and `change` only in another). Port it to a Rust enum whose variants carry exactly their own data:
`Idle`, `HasCredit { credit: u32 }`, `Dispensing { item: String, change: u32 }`.

```cpp
#include <iostream>
#include <sstream>
#include <string>

enum class State { Idle, HasCredit, Dispensing };

int main() {
    State state = State::Idle;
    unsigned credit = 0, change = 0;
    std::string item;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        if (cmd == "coin") {
            unsigned n; in >> n;
            if (state == State::Dispensing) { std::cout << "busy\n"; continue; }
            credit = (state == State::Idle ? 0 : credit) + n;
            state = State::HasCredit;
            std::cout << "credit " << credit << '\n';
        } else if (cmd == "select") {
            std::string what; unsigned price; in >> what >> price;
            if (state == State::Idle) std::cout << "insert coins first\n";
            else if (state == State::Dispensing) std::cout << "busy\n";
            else if (credit < price) std::cout << "need " << price - credit << " more\n";
            else { item = what; change = credit - price; state = State::Dispensing; std::cout << "dispensing " << item << '\n'; }
        } else if (cmd == "take") {
            if (state != State::Dispensing) std::cout << "nothing to take\n";
            else { std::cout << "enjoy your " << item << ", change " << change << '\n'; state = State::Idle; }
        } else if (cmd == "refund") {
            if (state != State::HasCredit) std::cout << "nothing to refund\n";
            else { std::cout << "refund " << credit << '\n'; state = State::Idle; }
        }
    }
}
```

**Input:** lines `coin N`, `select ITEM PRICE`, `take`, `refund` (all well-formed). **Output:** as in the C++.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut credit = 0;
    for line in input.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.first() == Some(&"coin") {
            credit += parts[1].parse::<u32>().unwrap();
            println!("credit {credit}");
        }
    }
}
```

```rust solution
use std::io::Read;

enum Machine {
    Idle,
    HasCredit { credit: u32 },
    Dispensing { item: String, change: u32 },
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut m = Machine::Idle;
    for line in input.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        m = match (m, parts.as_slice()) {
            (Machine::Dispensing { item, change }, ["coin", _] | ["select", _, _]) => {
                println!("busy");
                Machine::Dispensing { item, change }
            }
            (Machine::Idle, ["coin", n]) => {
                let credit: u32 = n.parse().unwrap();
                println!("credit {credit}");
                Machine::HasCredit { credit }
            }
            (Machine::HasCredit { credit }, ["coin", n]) => {
                let credit = credit + n.parse::<u32>().unwrap();
                println!("credit {credit}");
                Machine::HasCredit { credit }
            }
            (Machine::Idle, ["select", _, _]) => {
                println!("insert coins first");
                Machine::Idle
            }
            (Machine::HasCredit { credit }, ["select", what, price]) => {
                let price: u32 = price.parse().unwrap();
                if credit < price {
                    println!("need {} more", price - credit);
                    Machine::HasCredit { credit }
                } else {
                    println!("dispensing {what}");
                    Machine::Dispensing { item: what.to_string(), change: credit - price }
                }
            }
            (Machine::Dispensing { item, change }, ["take"]) => {
                println!("enjoy your {item}, change {change}");
                Machine::Idle
            }
            (other, ["take"]) => {
                println!("nothing to take");
                other
            }
            (Machine::HasCredit { credit }, ["refund"]) => {
                println!("refund {credit}");
                Machine::Idle
            }
            (other, ["refund"]) => {
                println!("nothing to refund");
                other
            }
            (other, _) => other,
        };
    }
}
```

```hint
`m = match (m, parts.as_slice()) { ... }` consumes the old state and produces the new one; each arm can move
`item` from the old state into the new one.
```

```hint
Patterns can combine both sides: `(Machine::Dispensing { item, change }, ["coin", _] | ["select", _, _])`
handles "busy" for two commands in one arm.
```

```stdin
select cola 150
coin 100
select cola 150
coin 100
select cola 150
coin 5
take
take
```

```expected
insert coins first
credit 100
need 50 more
credit 200
dispensing cola
busy
enjoy your cola, change 50
nothing to take
```

```stdin
refund
coin 25
coin 25
refund
coin 10
select gum 10
refund
take
```

```expected hidden
nothing to refund
credit 25
credit 50
refund 50
credit 10
dispensing gum
nothing to refund
enjoy your gum, change 0
```

```checks
must Dispensing\s*\{\s*item\s*:\s*String :: Give the Dispensing variant its own fields.
```
:::

:::exercise Code lock {hard}
Implement the controller of a door with a keypad.

**Input:** the first line is `CODE ADMIN`: the door code and the administrator code. Each further line is an
event. The door starts **locked** with 0 failed attempts.

| Event | locked (F failures) | unlocked | open | alarm |
| --- | --- | --- | --- | --- |
| `code X`, X = CODE | `unlocked`, go to unlocked | `already unlocked` | `already unlocked` | `alarm active` |
| `code X`, X ≠ CODE | F+1 failures: if 3, `ALARM` and go to alarm; else `wrong code (N left)` where N = 3 - (F+1) | `already unlocked` | `already unlocked` | `alarm active` |
| `open` | `locked` | `opened`, go to open | `already open` | `alarm active` |
| `close` | `not open` | `not open` | `closed`, go to unlocked | `alarm active` |
| `lock` | `already locked` | `locked`, go to locked (0 failures) | `close the door first` | `alarm active` |
| `reset X` | `no alarm` | `no alarm` | `no alarm` | X = ADMIN: `alarm reset`, go to locked (0 failures); else `alarm active` |

Any other line prints `unknown event`. Blank lines are ignored. After the last event print
`final: STATE`, where STATE is `locked (F failures)`, `unlocked`, `open` or `alarm`.

Model the state as an enum (`Locked { failures: u32 }`, `Unlocked`, `Open`, `Alarm`).

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let _codes = lines.next();
    for line in lines {
        println!("{line}");
    }
    println!("final: locked (0 failures)");
}
```

```rust solution
use std::io::Read;

#[derive(Clone, Copy)]
enum Door {
    Locked { failures: u32 },
    Unlocked,
    Open,
    Alarm,
}

impl Door {
    fn show(self) -> String {
        match self {
            Door::Locked { failures } => format!("locked ({failures} failures)"),
            Door::Unlocked => "unlocked".to_string(),
            Door::Open => "open".to_string(),
            Door::Alarm => "alarm".to_string(),
        }
    }
}

fn handle(door: Door, words: &[&str], code: &str, admin: &str) -> (Door, String) {
    let msg = |s: &str| s.to_string();
    match (door, words) {
        (Door::Alarm, ["reset", x]) if *x == admin => (Door::Locked { failures: 0 }, msg("alarm reset")),
        (_, ["reset", _]) if !matches!(door, Door::Alarm) => (door, msg("no alarm")),
        (Door::Alarm, ["code", _] | ["open"] | ["close"] | ["lock"] | ["reset", _]) => (door, msg("alarm active")),
        (Door::Locked { .. }, ["code", x]) if *x == code => (Door::Unlocked, msg("unlocked")),
        (Door::Locked { failures }, ["code", _]) => {
            let f = failures + 1;
            if f == 3 {
                (Door::Alarm, msg("ALARM"))
            } else {
                (Door::Locked { failures: f }, format!("wrong code ({} left)", 3 - f))
            }
        }
        (Door::Unlocked | Door::Open, ["code", _]) => (door, msg("already unlocked")),
        (Door::Locked { .. }, ["open"]) => (door, msg("locked")),
        (Door::Unlocked, ["open"]) => (Door::Open, msg("opened")),
        (Door::Open, ["open"]) => (door, msg("already open")),
        (Door::Open, ["close"]) => (Door::Unlocked, msg("closed")),
        (_, ["close"]) => (door, msg("not open")),
        (Door::Locked { .. }, ["lock"]) => (door, msg("already locked")),
        (Door::Unlocked, ["lock"]) => (Door::Locked { failures: 0 }, msg("locked")),
        (Door::Open, ["lock"]) => (door, msg("close the door first")),
        _ => (door, msg("unknown event")),
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let mut lines = input.lines();
    let first: Vec<&str> = lines.next().unwrap_or("").split_whitespace().collect();
    let (code, admin) = match first.as_slice() {
        [c, a] => (*c, *a),
        _ => return,
    };
    let mut door = Door::Locked { failures: 0 };
    for line in lines {
        let words: Vec<&str> = line.split_whitespace().collect();
        if words.is_empty() {
            continue;
        }
        let (next, message) = handle(door, &words, code, admin);
        println!("{message}");
        door = next;
    }
    println!("final: {}", door.show());
}
```

```hint
Match on `(door, words)` where `words` is a `&[&str]`. Put the alarm rules first: in the alarm state, everything
but the right `reset` prints `alarm active`.
```

```hint
Guards compare the bound words with the codes: `(Door::Locked { .. }, ["code", x]) if *x == code => ...`.
```

```hint
Returning `(new_state, message)` from one function keeps `main` trivial and makes each transition one arm.
```

```stdin
1234 9999
open
code 1111
code 1234
open
lock
close
lock
```

```expected
locked
wrong code (2 left)
unlocked
opened
close the door first
closed
locked
final: locked (0 failures)
```

```stdin
42 7
code 1
code 2
code 3
code 42
open
reset 8
reset 7
code 42
```

```expected
wrong code (2 left)
wrong code (1 left)
ALARM
alarm active
alarm active
alarm active
alarm reset
unlocked
final: unlocked
```

```stdin
0000 1111
reset 1111
close
code 0000
code 0000
open
code 9
open
knock knock

code
final
close
```

```expected hidden
no alarm
not open
unlocked
already unlocked
opened
already unlocked
already open
unknown event
unknown event
unknown event
closed
final: unlocked
```

```stdin
5 6
code 4
code 5
lock
code 3
code 3
lock
```

```expected hidden
wrong code (2 left)
unlocked
locked
wrong code (2 left)
wrong code (1 left)
already locked
final: locked (2 failures)
```

```checks
must enum\s+\w+ :: Model the door state as an enum.
```
:::
