---
title: Visitors and Variant State Machines
summary: The classic visitor and its double dispatch, the modern alternative with std::variant, std::visit and an overloaded set of lambdas, dispatching on two variants at once, and finite-state machines whose states are types carrying their own data.
---

## The problem: operations over a family of types

You have a fixed family of types (shapes, AST nodes, network messages) and a growing list of
operations on them (area, draw, serialize, validate). Putting every operation in the classes as a
virtual function bloats them and couples unrelated concerns. The **visitor** pattern moves each
operation into its own class.

## The classic visitor: double dispatch

A virtual call dispatches on **one** dynamic type: the object's. A visitor needs two: the element's
type and the operation's type. The trick, **double dispatch**, uses two virtual calls: the element's
`accept` (dispatch 1) calls back the visitor's `visit` overload for its own static type (dispatch 2):

```cpp run
#include <iostream>
#include <memory>
#include <vector>

struct Circle;
struct Rect;

struct ShapeVisitor {
    virtual ~ShapeVisitor() = default;
    virtual void visit(const Circle&) = 0;
    virtual void visit(const Rect&) = 0;
};

struct Shape {
    virtual ~Shape() = default;
    virtual void accept(ShapeVisitor& v) const = 0;
};

struct Circle : Shape {
    double r;
    explicit Circle(double radius) : r(radius) {}
    void accept(ShapeVisitor& v) const override { v.visit(*this); }   // *this is a Circle here
};

struct Rect : Shape {
    double w, h;
    Rect(double width, double height) : w(width), h(height) {}
    void accept(ShapeVisitor& v) const override { v.visit(*this); }   // *this is a Rect here
};

// Each operation is one class:
struct AreaVisitor : ShapeVisitor {
    double total = 0;
    void visit(const Circle& c) override { total += 3.0 * c.r * c.r; }   // pi ~ 3 keeps the output exact
    void visit(const Rect& r) override { total += r.w * r.h; }
};

struct DescribeVisitor : ShapeVisitor {
    void visit(const Circle& c) override { std::cout << "circle r=" << c.r << '\n'; }
    void visit(const Rect& r) override { std::cout << "rect " << r.w << 'x' << r.h << '\n'; }
};

int main() {
    std::vector<std::unique_ptr<Shape>> shapes;
    shapes.push_back(std::make_unique<Circle>(2));
    shapes.push_back(std::make_unique<Rect>(3, 4));

    DescribeVisitor describe;
    AreaVisitor area;
    for (const auto& s : shapes) {
        s->accept(describe);
        s->accept(area);
    }
    std::cout << "total area " << area.total << '\n';
}
```

```output
circle r=2
rect 3x4
total area 24
```

The trade-off is the **expression problem**: adding a new *operation* is easy (one new visitor
class), but adding a new *shape* means changing the visitor interface and every visitor. The classic
visitor fits when the set of types is stable and operations keep growing, and when types live in
different libraries behind an interface.

## The modern visitor: std::variant and std::visit

When the set of types is **closed** (known in one place), `std::variant` is usually simpler and
faster. There is no base class, no heap allocation, no `accept`: `std::visit` calls the right overload
of a callable for the alternative currently held. The idiomatic callable is an **overload set built
from lambdas**:

```cpp run
#include <iostream>
#include <string>
#include <variant>
#include <vector>

template <class... Ts>
struct overloaded : Ts... {
    using Ts::operator()...;          // bring every lambda's call operator into one overload set
};
// (C++17 also needed a deduction guide: template <class... Ts> overloaded(Ts...) -> overloaded<Ts...>;
//  C++20 deduces aggregates' template arguments without it.)

struct Circle { double r; };
struct Rect { double w, h; };
struct Triangle { double base, height; };
using Shape = std::variant<Circle, Rect, Triangle>;

double area(const Shape& s) {
    return std::visit(overloaded{
        [](const Circle& c) { return 3.0 * c.r * c.r; },
        [](const Rect& r) { return r.w * r.h; },
        [](const Triangle& t) { return t.base * t.height / 2; },
    }, s);
}

std::string name(const Shape& s) {
    return std::visit(overloaded{
        [](const Circle&) { return std::string("circle"); },
        [](const auto&) { return std::string("polygon"); },      // generic fallback for the rest
    }, s);
}

int main() {
    std::vector<Shape> shapes{Circle{2}, Rect{3, 4}, Triangle{6, 2}};
    double total = 0;
    for (const auto& s : shapes) {
        std::cout << name(s) << ' ' << area(s) << '\n';
        total += area(s);
    }
    std::cout << "total " << total << '\n';
    std::cout << "holds a Rect? " << std::boolalpha << std::holds_alternative<Rect>(shapes[1]) << '\n';
}
```

```output
circle 12
polygon 12
polygon 6
total 30
holds a Rect? true
```

The great property: **exhaustiveness is checked at compile time**. Add `Square` to the variant and every
`std::visit` that doesn't handle it stops compiling (unless it has a generic `auto` fallback, so use
those deliberately):

```cpp compile-error
#include <variant>

template <class... Ts> struct overloaded : Ts... { using Ts::operator()...; };

struct Circle { double r; };
struct Rect { double w, h; };
struct Square { double side; };
using Shape = std::variant<Circle, Rect, Square>;

double area(const Shape& s) {
    return std::visit(overloaded{
        [](const Circle& c) { return 3.0 * c.r * c.r; },
        [](const Rect& r) { return r.w * r.h; },
    }, s);   // error: no match for call to '(overloaded<...>) (const Square&)'
}

int main() { return area(Circle{1}) > 0 ? 0 : 1; }
```

| | classic visitor | `std::variant` + `std::visit` |
| --- | --- | --- |
| set of types | open (new types in other libraries) | closed (listed in the variant) |
| adding an operation | new visitor class | new function with a `visit` |
| adding a type | change every visitor | change the variant; compiler finds every `visit` to update |
| storage | usually heap, via pointers to base | inline, value semantics, no allocation |
| dispatch cost | two virtual calls | one indexed jump (often inlined) |

### Visiting two variants at once

`std::visit` accepts **several** variants and calls the overload for the **combination** of their
alternatives. That is multiple dispatch, which classic visitors can't do without a combinatorial
explosion of methods:

```cpp run
#include <iostream>
#include <variant>

template <class... Ts> struct overloaded : Ts... { using Ts::operator()...; };

struct Asteroid {};
struct Ship {};
struct Station {};
using Body = std::variant<Asteroid, Ship, Station>;

const char* collide(const Body& a, const Body& b) {
    return std::visit(overloaded{
        [](Asteroid, Asteroid) { return "rocks bounce"; },
        [](Ship, Ship) { return "ships dent"; },
        [](Ship, Station) { return "ship docks"; },
        [](Station, Ship) { return "ship docks"; },
        [](auto, auto) { return "boom"; },                 // every other pair
    }, a, b);
}

int main() {
    std::cout << collide(Ship{}, Station{}) << '\n'
              << collide(Station{}, Ship{}) << '\n'
              << collide(Asteroid{}, Ship{}) << '\n'
              << collide(Asteroid{}, Asteroid{}) << '\n';
}
```

```output
ship docks
ship docks
boom
rocks bounce
```

Overload resolution picks the **best** match, so the exact pairs win over the generic `(auto, auto)`.

## Finite-state machines with std::variant

A state machine is a closed set of states and a transition function `(state, event) -> state`. With
`std::variant` each state is its **own type carrying only the data that state needs**, so impossible
combinations (a "locked" door with no code, a "playing" track with no position) can't be represented
at all, unlike an `enum` plus a bag of member variables that are only sometimes meaningful.

```cpp run
#include <iostream>
#include <string>
#include <variant>
#include <vector>

template <class... Ts> struct overloaded : Ts... { using Ts::operator()...; };

// States
struct Closed {};
struct Open {};
struct Locked { int code; };
using Door = std::variant<Closed, Open, Locked>;

// Events
struct OpenEv {};
struct CloseEv {};
struct LockEv { int code; };
struct UnlockEv { int code; };
using Event = std::variant<OpenEv, CloseEv, LockEv, UnlockEv>;

Door next(const Door& door, const Event& ev) {
    return std::visit(overloaded{
        [](const Closed&, const OpenEv&) -> Door { return Open{}; },
        [](const Open&, const CloseEv&) -> Door { return Closed{}; },
        [](const Closed&, const LockEv& e) -> Door { return Locked{e.code}; },
        [](const Locked& l, const UnlockEv& e) -> Door {
            if (e.code == l.code) return Closed{};
            std::cout << "  wrong code\n";
            return l;
        },
        [](const auto& state, const auto&) -> Door {       // every other combination: ignore the event
            std::cout << "  ignored\n";
            return state;
        },
    }, door, ev);
}

std::string show(const Door& d) {
    return std::visit(overloaded{
        [](const Closed&) { return std::string("closed"); },
        [](const Open&) { return std::string("open"); },
        [](const Locked& l) { return "locked(" + std::to_string(l.code) + ")"; },
    }, d);
}

int main() {
    Door door = Closed{};
    std::vector<Event> script{OpenEv{}, LockEv{1}, CloseEv{}, LockEv{42}, OpenEv{}, UnlockEv{7}, UnlockEv{42}, OpenEv{}};
    for (const auto& ev : script) {
        door = next(door, ev);
        std::cout << show(door) << '\n';
    }
}
```

```output
open
  ignored
open
closed
locked(42)
  ignored
locked(42)
  wrong code
locked(42)
closed
open
```

The explicit `-> Door` return types matter: each lambda returns a different alternative type, and
`std::visit` requires all overloads to return the **same** type.

> **Tip:** For machines with many states, keep each transition in its own named function
> (`Door on(const Locked&, const UnlockEv&)`) and use a single generic lambda that forwards to an
> overloaded `on(...)`. The structure stays the same: the variant types *are* the diagram.

:::quiz
`std::visit(overloaded{[](int) { return 1; }, [](double) { return 2.0; }}, v)` with
`std::variant<int, double> v`. What happens?

- [ ] It returns `1` or `2.0` depending on `v`.
- [ ] It returns a `std::variant<int, double>`.
- [x] It doesn't compile: all overloads must return the same type.
- [ ] It converts both results to `double`.

`std::visit` has a single return type, so every combination must return the same type. Write
`-> double` on both lambdas (or return the same type).
:::

:::quiz
Which situations favor the classic (virtual `accept`) visitor over `std::variant` + `std::visit`?
(select all that apply)

- [x] New element types are added by plugins compiled separately.
- [ ] You want the compiler to report every operation that misses a newly added type.
- [x] Elements must be handled through a base-class interface already used across a large codebase.
- [ ] Elements are small and you want to store them by value without heap allocation.

The classic visitor works with an open hierarchy and existing interfaces. Compile-time exhaustiveness
and inline value storage are the strengths of `std::variant`.
:::

:::exercise Describe the tokens {easy}
Read whitespace-separated tokens and store each in a `std::variant<long long, double, std::string>`:
a token made only of digits (with an optional leading `-`) is a `long long`; a token that parses
completely as a number with a `.` is a `double`; anything else is a `std::string`. (A helper that does
the classification is provided.)

Then use `std::visit` with an `overloaded` set of lambdas to print, for each token, `int N`,
`double D` or `text "S"`, and finally `sum of ints: X`.

**Input:** tokens until end of input. **Output:** one line per token, then the sum line.

```cpp starter
#include <iostream>
#include <string>
#include <variant>
#include <vector>

using Token = std::variant<long long, double, std::string>;

Token classify(const std::string& s) {
    std::size_t i = (s.size() > 1 && s[0] == '-') ? 1 : 0;
    bool digits = i < s.size(), dot = false;
    for (std::size_t j = i; j < s.size(); ++j) {
        if (s[j] == '.' && !dot) dot = true;
        else if (s[j] < '0' || s[j] > '9') digits = false;
    }
    if (digits && !dot) return std::stoll(s);
    if (digits && dot && s.size() > i + 1) return std::stod(s);
    return s;
}

int main() {
    std::vector<Token> tokens;
    std::string w;
    while (std::cin >> w) tokens.push_back(classify(w));
    // TODO: print with std::visit
}
```

```cpp solution
#include <iostream>
#include <string>
#include <variant>
#include <vector>

template <class... Ts>
struct overloaded : Ts... {
    using Ts::operator()...;
};

using Token = std::variant<long long, double, std::string>;

Token classify(const std::string& s) {
    std::size_t i = (s.size() > 1 && s[0] == '-') ? 1 : 0;
    bool digits = i < s.size(), dot = false;
    for (std::size_t j = i; j < s.size(); ++j) {
        if (s[j] == '.' && !dot) dot = true;
        else if (s[j] < '0' || s[j] > '9') digits = false;
    }
    if (digits && !dot) return std::stoll(s);
    if (digits && dot && s.size() > i + 1) return std::stod(s);
    return s;
}

int main() {
    std::vector<Token> tokens;
    std::string w;
    while (std::cin >> w) tokens.push_back(classify(w));
    long long sum = 0;
    for (const Token& t : tokens) {
        std::visit(overloaded{
            [&](long long n) { std::cout << "int " << n << '\n'; sum += n; },
            [](double d) { std::cout << "double " << d << '\n'; },
            [](const std::string& s) { std::cout << "text \"" << s << "\"\n"; },
        }, t);
    }
    std::cout << "sum of ints: " << sum << '\n';
}
```

```hint
`template <class... Ts> struct overloaded : Ts... { using Ts::operator()...; };` and then
`std::visit(overloaded{[&](long long n) {...}, [](double d) {...}, [](const std::string& s) {...}}, t);`
```

```stdin
42 3.5 hello -7 x1
```

```expected
int 42
double 3.5
text "hello"
int -7
text "x1"
sum of ints: 35
```

```stdin
```

```expected hidden
sum of ints: 0
```

```stdin
- -. 0 1.25 9999999999
```

```expected hidden
text "-"
text "-."
int 0
double 1.25
int 9999999999
sum of ints: 9999999999
```

```checks
must std::visit :: Print the tokens with std::visit.
must using\s+Ts::operator\(\)\.\.\. :: Build an overloaded set with using Ts::operator()...
mustnot std::get\b|holds_alternative|\.index\s*\( :: Dispatch with std::visit, not by testing the alternative.
```
:::

:::exercise A media player state machine {medium}
Model a media player as a `std::variant` state machine:

- states: `Stopped`, `Playing{std::string track; int pos;}`, `Paused{std::string track; int pos;}`,
- events (from input): `play TRACK`, `pause`, `resume`, `stop`, `tick N` (time passes).

Transitions:

| state | event | new state |
| --- | --- | --- |
| any | `play T` | `Playing{T, 0}` |
| `Playing` | `pause` | `Paused` (same track and position) |
| `Paused` | `resume` | `Playing` (same track and position) |
| `Playing` or `Paused` | `stop` | `Stopped` |
| `Playing` | `tick N` | `Playing` with `pos + N` |
| anything else | | unchanged, and print `ignored` |

After every event print the state: `stopped`, `playing TRACK at POS`, or `paused TRACK at POS`.
Write the transition with `std::visit` over the state (and the event, if you also make it a variant).

**Input:** events until end of input. **Output:** as described.

```cpp starter
#include <iostream>
#include <string>
#include <variant>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <variant>

template <class... Ts> struct overloaded : Ts... { using Ts::operator()...; };

struct Stopped {};
struct Playing { std::string track; int pos; };
struct Paused { std::string track; int pos; };
using State = std::variant<Stopped, Playing, Paused>;

struct PlayEv { std::string track; };
struct PauseEv {};
struct ResumeEv {};
struct StopEv {};
struct TickEv { int n; };
using Event = std::variant<PlayEv, PauseEv, ResumeEv, StopEv, TickEv>;

State next(const State& s, const Event& e) {
    return std::visit(overloaded{
        [](const auto&, const PlayEv& p) -> State { return Playing{p.track, 0}; },
        [](const Playing& p, const PauseEv&) -> State { return Paused{p.track, p.pos}; },
        [](const Paused& p, const ResumeEv&) -> State { return Playing{p.track, p.pos}; },
        [](const Playing&, const StopEv&) -> State { return Stopped{}; },
        [](const Paused&, const StopEv&) -> State { return Stopped{}; },
        [](const Playing& p, const TickEv& t) -> State { return Playing{p.track, p.pos + t.n}; },
        [](const auto& state, const auto&) -> State {
            std::cout << "ignored\n";
            return state;
        },
    }, s, e);
}

void show(const State& s) {
    std::visit(overloaded{
        [](const Stopped&) { std::cout << "stopped\n"; },
        [](const Playing& p) { std::cout << "playing " << p.track << " at " << p.pos << '\n'; },
        [](const Paused& p) { std::cout << "paused " << p.track << " at " << p.pos << '\n'; },
    }, s);
}

int main() {
    State state = Stopped{};
    std::string cmd;
    while (std::cin >> cmd) {
        Event ev;
        if (cmd == "play") { std::string t; std::cin >> t; ev = PlayEv{t}; }
        else if (cmd == "pause") ev = PauseEv{};
        else if (cmd == "resume") ev = ResumeEv{};
        else if (cmd == "stop") ev = StopEv{};
        else { int n; std::cin >> n; ev = TickEv{n}; }
        state = next(state, ev);
        show(state);
    }
}
```

```hint
Make the events a variant too and visit both: `std::visit(overloaded{...}, state, event)`. One lambda
`[](const auto&, const PlayEv& p) -> State` covers "any state + play".
```

```hint
Overload resolution prefers the specific `(const Playing&, const PauseEv&)` over the generic
`(const auto&, const auto&)` fallback, so the fallback only catches the combinations you didn't list.
All lambdas need `-> State`.
```

```stdin
play intro
tick 5
pause
tick 3
resume
tick 2
stop
```

```expected
playing intro at 0
playing intro at 5
paused intro at 5
ignored
paused intro at 5
playing intro at 5
playing intro at 7
stopped
```

```stdin
pause
resume
stop
tick 1
```

```expected hidden
ignored
stopped
ignored
stopped
ignored
stopped
ignored
stopped
```

```stdin
play a
tick 10
play b
pause
play c
```

```expected hidden
playing a at 0
playing a at 10
playing b at 0
paused b at 0
playing c at 0
```

```checks
must std::variant :: Represent the states with std::variant.
must std::visit :: Write the transitions with std::visit.
mustnot \benum\b :: Use types for the states, not an enum.
```
:::

:::exercise Collision rules {medium}
A game has three kinds of bodies, each with data: `Rock{int mass}`, `Ship{std::string name; int shield}`,
`Mine{int power}`. Resolve collisions with a `std::visit` over **two** `std::variant`s and an
`overloaded` set:

| pair (either order) | output |
| --- | --- |
| Rock, Rock | `rocks merge into MASS` (sum of masses) |
| Ship, Rock | `NAME takes MASS damage` if `mass > shield`, else `NAME deflects` |
| Ship, Mine | `NAME destroyed` if `power > shield`, else `NAME survives` |
| Ship, Ship | `NAME1 and NAME2 bump` (in the order given) |
| Mine, Mine | `mines fizzle` |
| Rock, Mine | `rock shattered` |

Write each rule once, with the other order delegating to it where needed.

**Input:** lines of two bodies, each `rock M`, `ship NAME S` or `mine P`.
**Output:** one line per collision.

```cpp starter
#include <iostream>
#include <string>
#include <variant>

int main() {
    std::string kind;
    while (std::cin >> kind) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <variant>

template <class... Ts> struct overloaded : Ts... { using Ts::operator()...; };

struct Rock { int mass; };
struct Ship { std::string name; int shield; };
struct Mine { int power; };
using Body = std::variant<Rock, Ship, Mine>;

std::string ship_rock(const Ship& s, const Rock& r) {
    return r.mass > s.shield ? s.name + " takes " + std::to_string(r.mass) + " damage" : s.name + " deflects";
}
std::string ship_mine(const Ship& s, const Mine& m) {
    return m.power > s.shield ? s.name + " destroyed" : s.name + " survives";
}

std::string collide(const Body& a, const Body& b) {
    return std::visit(overloaded{
        [](const Rock& x, const Rock& y) { return "rocks merge into " + std::to_string(x.mass + y.mass); },
        [](const Ship& s, const Rock& r) { return ship_rock(s, r); },
        [](const Rock& r, const Ship& s) { return ship_rock(s, r); },
        [](const Ship& s, const Mine& m) { return ship_mine(s, m); },
        [](const Mine& m, const Ship& s) { return ship_mine(s, m); },
        [](const Ship& x, const Ship& y) { return x.name + " and " + y.name + " bump"; },
        [](const Mine&, const Mine&) { return std::string("mines fizzle"); },
        [](const Rock&, const Mine&) { return std::string("rock shattered"); },
        [](const Mine&, const Rock&) { return std::string("rock shattered"); },
    }, a, b);
}

Body read_body(const std::string& kind) {
    if (kind == "rock") { int m; std::cin >> m; return Rock{m}; }
    if (kind == "mine") { int p; std::cin >> p; return Mine{p}; }
    std::string name;
    int shield;
    std::cin >> name >> shield;
    return Ship{name, shield};
}

int main() {
    std::string kind;
    while (std::cin >> kind) {
        Body a = read_body(kind);
        std::cin >> kind;
        Body b = read_body(kind);
        std::cout << collide(a, b) << '\n';
    }
}
```

```hint
`std::visit(f, a, b)` calls `f(alternative_of_a, alternative_of_b)`. With 3 types there are 9
combinations; every one must be covered (or caught by a generic lambda), and all must return
`std::string`.
```

```stdin
rock 5 rock 7
ship enterprise 10 rock 12
rock 3 ship enterprise 10
mine 20 ship voyager 25
```

```expected
rocks merge into 12
enterprise takes 12 damage
enterprise deflects
voyager survives
```

```stdin
ship a 1 ship b 2
mine 1 mine 2
mine 9 rock 1
ship x 0 mine 1
rock 1 mine 1
```

```expected hidden
a and b bump
mines fizzle
rock shattered
x destroyed
rock shattered
```

```stdin
ship s 10 rock 10
```

```expected hidden
s deflects
```

```checks
must std::visit\s*\([\s\S]*,\s*\w+\s*,\s*\w+\s*\) :: Visit both bodies in one std::visit call.
must std::variant :: Store bodies in a std::variant.
```
:::
