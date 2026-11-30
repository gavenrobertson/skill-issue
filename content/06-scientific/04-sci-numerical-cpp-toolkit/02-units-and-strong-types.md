---
title: Units and Dimensional Analysis with Strong Types
summary: Stopping unit mix-ups at compile time - strong types for physical quantities, user-defined literals, a Quantity template that tracks mass, length and time exponents so that the compiler checks dimensional analysis, affine quantities like temperature, and the zero-overhead guarantee.
---

## A 327-million-dollar `double`

In 1999 NASA lost the Mars Climate Orbiter because one piece of software produced thruster impulses in
pound-force seconds and another read them as newton seconds. Both sides passed a plain floating-point number.
In C++ a `double` carries no unit, so `double distance = speed + time;` compiles happily.

The fix is to make units part of the **type**, so that the compiler does the dimensional analysis for you, at
zero run-time cost.

## Strong types

The simplest version wraps each quantity in its own struct:

```cpp run
#include <format>
#include <iostream>

struct Meters { double value; };
struct Seconds { double value; };
struct MetersPerSecond { double value; };

constexpr Meters operator+(Meters a, Meters b) { return {a.value + b.value}; }
constexpr MetersPerSecond operator/(Meters d, Seconds t) { return {d.value / t.value}; }

// user-defined literals: 100.0_m, 9.58_s
constexpr Meters operator""_m(long double v) { return {static_cast<double>(v)}; }
constexpr Seconds operator""_s(long double v) { return {static_cast<double>(v)}; }

int main() {
    const Meters track = 60.0_m + 40.0_m;
    const MetersPerSecond speed = track / 9.58_s;
    std::cout << std::format("{:.3f} m/s\n", speed.value);
    // Meters wrong = track + 9.58_s;     // error: no operator+(Meters, Seconds)
}
```

```output
10.438 m/s
```

- Aggregate initialization `Meters{5.0}` is explicit: a raw `double` doesn't silently become `Meters`.
- **User-defined literals** (`operator""_m`) make constants readable. For floating-point literals the parameter
  must be `long double` (or `const char*`); for integer literals like `100_m`, `unsigned long long`. Suffixes that
  don't start with `_` are reserved for the standard library (which defines `1s`, `5min`, `2i`, ...).
- Everything is `constexpr` and a struct of one `double` is passed in a register: the optimizer produces exactly
  the same machine code as with raw doubles.

The weakness: every combination of units needs its own operator. Speed times time, force times distance,
acceleration times mass... that doesn't scale.

## Dimensional analysis in the type system

Physical dimensions form a group: every quantity has the dimension `M^a L^b T^c` (mass, length, time, plus
current, temperature, amount and luminous intensity in the full SI system). Multiplying quantities **adds** the
exponents, dividing **subtracts** them, and adding requires them to be **equal**. Put the exponents into template
parameters and the compiler does the bookkeeping:

```cpp
template <int M, int L, int T>
struct Quantity {
    double value;
};

template <int M, int L, int T>
constexpr Quantity<M, L, T> operator+(Quantity<M, L, T> a, Quantity<M, L, T> b) { return {a.value + b.value}; }

template <int M1, int L1, int T1, int M2, int L2, int T2>
constexpr Quantity<M1 + M2, L1 + L2, T1 + T2> operator*(Quantity<M1, L1, T1> a, Quantity<M2, L2, T2> b) {
    return {a.value * b.value};
}

template <int M1, int L1, int T1, int M2, int L2, int T2>
constexpr Quantity<M1 - M2, L1 - L2, T1 - T2> operator/(Quantity<M1, L1, T1> a, Quantity<M2, L2, T2> b) {
    return {a.value / b.value};
}

using Mass = Quantity<1, 0, 0>;
using Length = Quantity<0, 1, 0>;
using Time = Quantity<0, 0, 1>;
using Velocity = Quantity<0, 1, -1>;
using Acceleration = Quantity<0, 1, -2>;
using Force = Quantity<1, 1, -2>;        // newton = kg m / s^2
using Energy = Quantity<1, 2, -2>;       // joule = N m
```

Now `Force f = m * a;` compiles only if `m * a` really has the dimensions of a force, and an equation with
inconsistent units is a compile-time error:

```cpp compile-error
template <int M, int L, int T>
struct Quantity { double value; };

template <int M, int L, int T>
constexpr Quantity<M, L, T> operator+(Quantity<M, L, T> a, Quantity<M, L, T> b) { return {a.value + b.value}; }

using Length = Quantity<0, 1, 0>;
using Time = Quantity<0, 0, 1>;

int main() {
    Length d{100};
    Time t{9.58};
    auto nonsense = d + t;      // error: no match for operator+ (Quantity<0,1,0> and Quantity<0,0,1>)
}
```

Dimensionless quantities (`Quantity<0, 0, 0>`) can convert to `double` with an extra conversion operator, so that
`std::sin(angle)` or `std::exp(rate * time)` work; that's also a check (the argument of `exp` *must* be
dimensionless).

> **Note:** Production libraries do much more: rational exponents, unit **scales** (km versus m, with
> conversions computed at compile time), quantity kinds (energy versus torque, both `N m`), and readable error
> messages. **mp-units** (being standardized for a future C++) and **Boost.Units** are the main options, and
> `std::chrono` applies the same idea to time: `std::chrono::seconds` and `milliseconds` are distinct types
> with exact conversions.

## Affine quantities: temperature

Some quantities have an arbitrary zero. 20 degrees Celsius plus 30 degrees Celsius is not 50 degrees Celsius of
anything meaningful, but "20 degrees plus a *difference* of 30 degrees" is 50 degrees. Such **affine** quantities
need two types: a *point* (a temperature) and a *vector* (a temperature difference):

| Operation | Result |
| --- | --- |
| point - point | difference |
| point + difference | point |
| difference + difference | difference |
| difference * scalar | difference |
| point + point | **error** |

Positions and displacements, and `std::chrono::time_point` versus `duration`, follow the same rules. Converting
temperatures also differs: a *temperature* in Fahrenheit is `C * 9/5 + 32`, but a *difference* is just `C * 9/5`.

:::quiz
With `Quantity<M, L, T>` as in the lesson, what is the type of `Force{1} * Length{2} / Time{4}`?

- [ ] `Quantity<1, 1, -2>`
- [ ] `Quantity<1, 2, -2>`
- [x] `Quantity<1, 2, -3>` (power, watts)
- [ ] It doesn't compile.

Force is `<1, 1, -2>`; times length gives `<1, 2, -2>` (energy); divided by time gives `<1, 2, -3>`, the dimension
of power.
:::

:::quiz
Which user-defined literal declaration is valid for a floating-point literal like `2.5_km`?

- [ ] `Meters operator""_km(double v);`
- [x] `Meters operator""_km(long double v);`
- [ ] `Meters operator""km(long double v);`
- [ ] `Meters operator""_km(float v);`

A literal operator for floating-point literals takes a `long double` (or the raw `const char*`). Suffixes without a
leading underscore are reserved for the standard library.
:::

:::exercise Strong types for speed {easy}
Define strong types `Meters`, `Seconds` and `MetersPerSecond` (structs holding a `double`), an
`operator/(Meters, Seconds)` that returns `MetersPerSecond`, and an `operator+` for `Meters`. Also define a
function `MetersPerSecond to_mps(double kmh)`.

**Input:** lines `d1 d2 t` (two distances in meters and a time in seconds) until the input ends.
**Output:** the speed `(d1 + d2) / t` in m/s and in km/h (multiply by 3.6), as `V m/s = W km/h` with both values
formatted `{:.3f}`.

```cpp starter
#include <format>
#include <iostream>

int main() {
    double d1, d2, t;
    while (std::cin >> d1 >> d2 >> t) {
    }
}
```

```cpp solution
#include <format>
#include <iostream>

struct Meters { double value; };
struct Seconds { double value; };
struct MetersPerSecond { double value; };

constexpr Meters operator+(Meters a, Meters b) { return {a.value + b.value}; }
constexpr MetersPerSecond operator/(Meters d, Seconds t) { return {d.value / t.value}; }
constexpr double to_kmh(MetersPerSecond v) { return v.value * 3.6; }

int main() {
    double d1, d2, t;
    while (std::cin >> d1 >> d2 >> t) {
        const MetersPerSecond v = (Meters{d1} + Meters{d2}) / Seconds{t};
        std::cout << std::format("{:.3f} m/s = {:.3f} km/h\n", v.value, to_kmh(v));
    }
}
```

```hint
`struct Meters { double value; };` and `Meters{d1}` to construct one. Free operator functions take the structs by
value.
```

```stdin
60 40 9.58
21097.5 21097.5 7235
```

```expected
10.438 m/s = 37.578 km/h
5.832 m/s = 20.995 km/h
```

```stdin
0 0 1
1 2 0.5
```

```expected hidden
0.000 m/s = 0.000 km/h
6.000 m/s = 21.600 km/h
```

```checks
must struct\s+Meters :: Define a Meters type.
must operator\s*/ :: Define division of Meters by Seconds.
```
:::

:::exercise Dimensioned quantities {medium}
Implement `template <int M, int L, int T> struct Quantity { double value; };` with `+`, `-`, `*` and `/` as in the
lesson, the aliases `Mass`, `Length`, `Time`, `Velocity`, `Acceleration` and `Energy`, and use them for a falling
object:

- kinetic energy `0.5 * m * v^2` and potential energy `m * g * h` (with `g = 9.81 m/s^2` as an `Acceleration`), both
  of type `Energy`;
- the speed after falling the full height from rest, `v_fall = sqrt(v^2 + 2 g h)`: compute `v^2 + 2 g h` as a
  `Quantity<0, 2, -2>`, and take the square root of its value to build a `Velocity`.

Add `static_assert`s that `decltype(m * g * h)` is `Energy` and `decltype(v * v / Length{1})` is `Acceleration`.
Multiplying by the plain number `0.5` or `2` can be done on `.value` or with a scalar `operator*`.

**Input:** lines `m v h` (kg, m/s, m) until the input ends.
**Output:** `kinetic K J potential P J speed S m/s`, each value `{:.3f}`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <type_traits>

int main() {
    double m, v, h;
    while (std::cin >> m >> v >> h) {
    }
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <type_traits>

template <int M, int L, int T>
struct Quantity {
    double value;
};

template <int M, int L, int T>
constexpr Quantity<M, L, T> operator+(Quantity<M, L, T> a, Quantity<M, L, T> b) { return {a.value + b.value}; }
template <int M, int L, int T>
constexpr Quantity<M, L, T> operator-(Quantity<M, L, T> a, Quantity<M, L, T> b) { return {a.value - b.value}; }
template <int M, int L, int T>
constexpr Quantity<M, L, T> operator*(double s, Quantity<M, L, T> q) { return {s * q.value}; }

template <int M1, int L1, int T1, int M2, int L2, int T2>
constexpr Quantity<M1 + M2, L1 + L2, T1 + T2> operator*(Quantity<M1, L1, T1> a, Quantity<M2, L2, T2> b) {
    return {a.value * b.value};
}
template <int M1, int L1, int T1, int M2, int L2, int T2>
constexpr Quantity<M1 - M2, L1 - L2, T1 - T2> operator/(Quantity<M1, L1, T1> a, Quantity<M2, L2, T2> b) {
    return {a.value / b.value};
}

using Mass = Quantity<1, 0, 0>;
using Length = Quantity<0, 1, 0>;
using Time = Quantity<0, 0, 1>;
using Velocity = Quantity<0, 1, -1>;
using Acceleration = Quantity<0, 1, -2>;
using Energy = Quantity<1, 2, -2>;

constexpr Acceleration g{9.81};

int main() {
    double mm, vv, hh;
    while (std::cin >> mm >> vv >> hh) {
        const Mass m{mm};
        const Velocity v{vv};
        const Length h{hh};
        static_assert(std::is_same_v<decltype(m * g * h), Energy>);
        static_assert(std::is_same_v<decltype(v * v / Length{1}), Acceleration>);

        const Energy kinetic = 0.5 * (m * v * v);
        const Energy potential = m * g * h;
        const Quantity<0, 2, -2> v2 = v * v + 2.0 * (g * h);
        const Velocity fall{std::sqrt(v2.value)};
        std::cout << std::format("kinetic {:.3f} J potential {:.3f} J speed {:.3f} m/s\n", kinetic.value,
                                 potential.value, fall.value);
    }
}
```

```hint
A scalar multiplication `template <int M, int L, int T> Quantity<M, L, T> operator*(double, Quantity<M, L, T>)`
keeps the dimension. Template argument deduction picks the right overload for `0.5 * q` versus `q1 * q2`.
```

```hint
`std::is_same_v<decltype(expr), Energy>` checks the type of an expression without evaluating it.
```

```stdin
2 3 10
```

```expected
kinetic 9.000 J potential 196.200 J speed 14.325 m/s
```

```stdin
0.145 40 0
70 0 100
```

```expected hidden
kinetic 116.000 J potential 0.000 J speed 40.000 m/s
kinetic 0.000 J potential 68670.000 J speed 44.294 m/s
```

```checks
must template\s*<\s*int\s+M :: Track the dimensions as template parameters.
must static_assert :: Check the dimensions with static_assert.
```
:::

:::exercise Temperatures and differences {medium}
Model temperature as an **affine** quantity with two strong types: `Kelvin` (an absolute temperature, a point)
and `KelvinDelta` (a difference). Allow only the operations from the lesson's table (`Kelvin - Kelvin`,
`Kelvin + KelvinDelta`, `KelvinDelta + KelvinDelta`, `scalar * KelvinDelta`). Write conversions between Kelvin
and Celsius/Fahrenheit for **both** kinds:

| | temperature | difference |
| --- | --- | --- |
| Celsius | `K - 273.15` | `dK` |
| Fahrenheit | `K * 9/5 - 459.67` | `dK * 9/5` |

**Input:** commands until the input ends:

- `convert V U1 U2`: convert the temperature `V` from unit `U1` to unit `U2` (units `C`, `F`, `K`);
- `delta V U1 U2`: convert the temperature **difference** `V` from `U1` to `U2`;
- `mix T1 U W1 T2 W2`: the weighted mean temperature `T1 + (W2 / (W1 + W2)) * (T2 - T1)` of two
  temperatures in unit `U` (computed as point + scalar * difference), printed in unit `U`.

**Output:** one value per command, formatted `{:.2f}`, followed by a space and the output unit.

```cpp starter
#include <format>
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <format>
#include <iostream>
#include <string>

struct KelvinDelta { double value; };
struct Kelvin { double value; };

constexpr KelvinDelta operator-(Kelvin a, Kelvin b) { return {a.value - b.value}; }
constexpr Kelvin operator+(Kelvin a, KelvinDelta d) { return {a.value + d.value}; }
constexpr KelvinDelta operator+(KelvinDelta a, KelvinDelta b) { return {a.value + b.value}; }
constexpr KelvinDelta operator*(double s, KelvinDelta d) { return {s * d.value}; }

Kelvin temperature_from(double v, char unit) {
    if (unit == 'C') return {v + 273.15};
    if (unit == 'F') return {(v + 459.67) * 5 / 9};
    return {v};
}
double temperature_to(Kelvin t, char unit) {
    if (unit == 'C') return t.value - 273.15;
    if (unit == 'F') return t.value * 9 / 5 - 459.67;
    return t.value;
}
KelvinDelta delta_from(double v, char unit) { return {unit == 'F' ? v * 5 / 9 : v}; }
double delta_to(KelvinDelta d, char unit) { return unit == 'F' ? d.value * 9 / 5 : d.value; }

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "convert" || cmd == "delta") {
            double v;
            char from, to;
            std::cin >> v >> from >> to;
            const double r = cmd == "convert" ? temperature_to(temperature_from(v, from), to)
                                              : delta_to(delta_from(v, from), to);
            std::cout << std::format("{:.2f} {}\n", r, to);
        } else {
            double t1, w1, t2, w2;
            char unit;
            std::cin >> t1 >> unit >> w1 >> t2 >> w2;
            const Kelvin a = temperature_from(t1, unit), b = temperature_from(t2, unit);
            const Kelvin mixed = a + (w2 / (w1 + w2)) * (b - a);
            std::cout << std::format("{:.2f} {}\n", temperature_to(mixed, unit), unit);
        }
    }
}
```

```hint
Convert everything to `Kelvin` / `KelvinDelta` on input and back on output; all arithmetic happens in the strong
types. There is deliberately no `operator+(Kelvin, Kelvin)`.
```

```stdin
convert 100 C F
convert 98.6 F C
delta 10 C F
mix 20 C 1 80 1
```

```expected
212.00 F
37.00 C
18.00 F
50.00 C
```

```stdin
convert 0 K C
convert -40 C F
delta 18 F C
delta 5 K C
mix 50 F 3 212 1
convert 300 K F
```

```expected hidden
-273.15 C
-40.00 F
10.00 C
5.00 C
90.50 F
80.33 F
```

```checks
must struct\s+KelvinDelta|struct\s+\w*Delta|struct\s+\w*Difference :: Use a separate type for temperature differences.
```
:::
