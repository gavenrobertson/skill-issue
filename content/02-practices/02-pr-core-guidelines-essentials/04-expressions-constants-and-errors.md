---
title: Expressions, Constants and Error Handling
summary: The ES, Con and E rules - always initialize, avoid narrowing and casts (and use named casts when you must), const and constexpr by default with immediately invoked lambdas, and a deliberate error-handling policy with exceptions thrown by value and caught by reference.
---

## ES: expressions and statements

The ES section is the largest in the guidelines. The rules you'll meet most often:

- **ES.5: Keep scopes small.** Declare variables where you first need them, inside the `if` or `for` when
  possible: `if (auto it = m.find(k); it != m.end())`.
- **ES.20: Always initialize an object.** An uninitialized `int` holds garbage, and reading it is
  undefined behavior.
- **ES.23: Prefer the `{}`-initializer syntax** (it rejects narrowing).
- **ES.28: Use lambdas for complex initialization, especially of `const` variables** (see below).
- **ES.45: Avoid "magic constants"; use symbolic constants.**
- **ES.46: Avoid lossy (narrowing, truncating) arithmetic conversions.**
- **ES.48: Avoid casts.** A cast says "trust me, compiler", and the compiler stops checking.
- **ES.49: If you must use a cast, use a named cast.**
- **ES.50: Don't cast away `const`.**
- **ES.71: Prefer a range-`for` to a `for`-statement when there is a choice.**
- **ES.100/ES.102: Don't mix signed and unsigned arithmetic; use signed types for arithmetic.** (Much more
  in the "Writing Safe Code" module.)

### Named casts

A C-style cast `(T)x` tries, in order, `const_cast`, `static_cast`, `static_cast` + `const_cast`,
`reinterpret_cast`, `reinterpret_cast` + `const_cast`, and silently uses the first one that compiles.
So `(int*)p` can be a harmless conversion or a type-punning disaster, and you can't tell by reading. The
named casts each do **one** thing, are easy to grep for, and are rejected when they don't fit:

| Cast | Use it for |
| --- | --- |
| `static_cast<T>(x)` | well-defined conversions: numeric types, up/down a class hierarchy you're sure of, `void*` to `T*` |
| `const_cast<T>(x)` | removing `const` to call a broken legacy API (never to modify a real const object) |
| `reinterpret_cast<T>(x)` | reinterpreting bits: pointer to integer, unrelated pointer types. Rarely correct; prefer `std::bit_cast` (C++20) for values |
| `dynamic_cast<T>(x)` | checked downcast in a polymorphic hierarchy; returns `nullptr` (or throws for references) on failure |

```cpp
double ratio = 0.75;
int a = (int)(ratio * 100);              // C-style: works, but what kind of cast is it?
int b = static_cast<int>(ratio * 100);   // says "numeric conversion, I know it truncates"
const char* text = "abc";
char* p = (char*)text;                    // compiles: silently casts away const!
// char* q = static_cast<char*>(text);   // error: static_cast can't remove const - good
```

GCC's `-Wold-style-cast` and clang-tidy's `cppcoreguidelines-pro-type-cstyle-cast` flag C-style casts.

## Con: const and constexpr everywhere sensible

- **Con.1: By default, make objects immutable.** A variable that never changes should say so: readers
  then only need to look at its initialization.
- **Con.2: By default, make member functions `const`** when they don't modify the object.
- **Con.3: By default, pass pointers and references to `const`.**
- **Con.4: Use `const` to define objects with values that do not change after construction.**
- **Con.5: Use `constexpr` for values that can be computed at compile time.**

The usual obstacle to `const` is a value that needs several statements to compute. **ES.28** answers it
with an **immediately invoked lambda expression** (IILE):

```cpp run
#include <iostream>
#include <string>

std::string describe(int temperature) {
    // const, even though choosing the value takes several branches
    const std::string level = [&] {
        if (temperature < 0) return "freezing";
        if (temperature < 15) return "cold";
        if (temperature < 25) return "mild";
        return "hot";
    }();   // <- the () calls the lambda immediately
    return level + " (" + std::to_string(temperature) + " C)";
}

int main() {
    std::cout << describe(-5) << '\n' << describe(20) << '\n';
}
```

```output
freezing (-5 C)
mild (20 C)
```

> **Note:** Don't make **data members** `const` or references by default: that disables assignment and
> moving for the whole class. Make the *member functions* const instead, and keep members private.
> Also don't `const` a local you're about to `return` or `std::move` from: `const` prevents the move.

## E: have an error-handling policy

The E section starts with the most important rule: **E.1: Develop an error-handling strategy early in a
design.** Mixing exceptions, error codes, `errno`, `bool` returns and logging-and-continuing in one code
base is how errors get lost. The guidelines' default strategy:

- **E.2: Throw an exception to signal that a function can't perform its assigned task.**
- **E.3: Use exceptions for error handling only**, not for normal control flow.
- **E.6: Use RAII to prevent leaks** when an exception unwinds the stack.
- **E.12: Use `noexcept` when exiting a function because of a throw is impossible or unacceptable.**
- **E.14: Use purpose-designed user-defined types as exceptions** (not built-in types): `throw
  ParseError{line, "unexpected token"}`, not `throw 42` or `throw "oops"`.
- **E.15: Throw by value, catch exceptions from a hierarchy by reference.** Catching by value copies and
  **slices** a derived exception into its base.
- **E.17: Don't try to catch every exception in every function.** Catch where you can actually handle
  it, usually near a boundary (request handler, main loop, API boundary).

### The other school: no exceptions

Not every code base uses exceptions. Google's style guide famously says "We do not use C++ exceptions",
mainly because Google's huge existing code base was not exception-safe. Games, embedded systems and some
real-time systems build with `-fno-exceptions` for code size and predictability. Those code bases return
errors as values: error codes, `std::optional`, `std::expected<T, E>` (C++23) or a homemade `Result<T, E>`
or `absl::Status`. The guidelines acknowledge this (E.25-E.28: "If you can't throw exceptions...") and ask
that you still use RAII and still handle errors consistently.

The real professional rule: **pick one primary mechanism per layer and stick to it**, and translate at the
boundaries (e.g. a library that throws, wrapped by a module that returns `std::expected`).

```cpp run
#include <iostream>
#include <stdexcept>
#include <string>

struct ConfigError : std::runtime_error {
    int line;
    ConfigError(int l, const std::string& what) : std::runtime_error(what), line(l) {}
};

void load(int bad_line) {
    if (bad_line > 0) throw ConfigError{bad_line, "unknown key"};   // E.14: purpose-designed type
}

int main() {
    try {
        load(7);
    } catch (const ConfigError& e) {              // E.15: catch by (const) reference
        std::cout << "line " << e.line << ": " << e.what() << '\n';
    } catch (const std::exception& e) {
        std::cout << "error: " << e.what() << '\n';
    }
}
```

```output
line 7: unknown key
```

:::quiz
Why does ES.49 prefer `static_cast<int>(x)` to `(int)x`, even when both produce the same result?

- [ ] `static_cast` is faster.
- [x] It states which kind of conversion is intended, and refuses dangerous ones (like removing `const`).
- [x] Named casts are easy to search for in a code base.
- [ ] C-style casts are not allowed in C++20.

Both compile to the same code. The difference is in what the compiler checks and what the reader learns.
C-style casts are still legal, which is why tools and warnings exist to flag them.
:::

:::quiz
`struct NotFound : std::runtime_error { using std::runtime_error::runtime_error; };` is thrown as
`throw NotFound("user 42")`. What does this handler print?

```cpp
try { find_user(42); }
catch (std::exception e) { std::cout << e.what(); }
```

- [ ] `user 42`
- [x] A generic message like `std::exception`
- [ ] Nothing; it does not catch `NotFound`.
- [ ] It does not compile.

Catching **by value** copies the exception into a `std::exception` object: the `NotFound` part is sliced
off and `what()` returns the base class's generic text. Catch by `const std::exception&` (E.15).
:::

## Exercises

:::exercise Replace the C-style casts {easy}
This unit converter is full of C-style casts, and one of them hides a bug: a negative temperature is cast
to `unsigned`, which wraps around to a huge number before it is converted.

Replace every C-style cast with the right named cast (or with no cast at all), and fix the bug.

**Input:** a temperature in Celsius (decimal) and a distance in meters (integer).
**Output:** `F: X` (Fahrenheit, rounded down to an integer, i.e. truncated toward minus infinity with
`std::floor`), `km: Y` (the meters divided by 1000 as a decimal with three places).

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>

int main() {
    double celsius = 0;
    int meters = 0;
    std::cin >> celsius >> meters;
    const long fahrenheit = (long)std::floor((double)(unsigned)celsius * 9.0 / 5.0 + 32.0);
    const double km = (double)meters / 1000;
    std::cout << "F: " << fahrenheit << '\n';
    std::cout << "km: " << std::fixed << std::setprecision(3) << km << '\n';
}
```

```cpp solution
#include <cmath>
#include <iomanip>
#include <iostream>

int main() {
    double celsius = 0;
    int meters = 0;
    std::cin >> celsius >> meters;
    const long fahrenheit = static_cast<long>(std::floor(celsius * 9.0 / 5.0 + 32.0));
    const double km = static_cast<double>(meters) / 1000.0;
    std::cout << "F: " << fahrenheit << '\n';
    std::cout << "km: " << std::fixed << std::setprecision(3) << km << '\n';
}
```

```hint
`celsius` is already a `double`; the `(unsigned)` cast was never needed. Only two conversions remain:
`double` to `long` after `std::floor`, and `int` to `double` before dividing.
```

```stdin
100 1500
```

```expected
F: 212
km: 1.500
```

```stdin
-40 0
```

```expected
F: -40
km: 0.000
```

```stdin
-0.5 -2500
```

```expected hidden
F: 31
km: -2.500
```

```checks
mustnot \(\s*(unsigned|int|long|double|float|char)\s*\) :: Replace every C-style cast.
must static_cast :: Use static_cast for the remaining conversions.
```
:::

:::exercise Immutable by default {medium}
This shipping quote computes a few values with mutable variables. Somewhere below, a line meant to compute
a separate insurance fee **reuses** the `rate` variable by accident and changes the quote.

Apply Con.1/Con.4 and ES.28: make `rate`, `weight_fee` and `total` `const`, computing `rate` with an
immediately invoked lambda. The accidental modification then stops compiling: give the insurance fee its
own `const` variable.

Rates by zone: `A` 1.5, `B` 2.5, `C` 4.0 per kg; any other zone is 10.0 per kg.
Weight fee = weight × rate. Insurance is 2% of the declared value.
Total = weight fee + insurance.

**Input:** zone (one letter), weight in kg, declared value.
**Output:** `rate: R`, `insurance: I`, `total: T`, each with two decimals.

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    char zone = ' ';
    double weight = 0, value = 0;
    std::cin >> zone >> weight >> value;
    double rate;
    if (zone == 'A') rate = 1.5;
    else if (zone == 'B') rate = 2.5;
    else if (zone == 'C') rate = 4.0;
    else rate = 10.0;
    double weight_fee = weight * rate;
    rate = value * 0.02;   // insurance
    double total = weight_fee + rate;
    std::cout << std::fixed << std::setprecision(2);
    std::cout << "rate: " << rate << '\n';
    std::cout << "insurance: " << rate << '\n';
    std::cout << "total: " << total << '\n';
}
```

```cpp solution
#include <iomanip>
#include <iostream>

constexpr double kInsuranceRate = 0.02;

int main() {
    char zone = ' ';
    double weight = 0, value = 0;
    std::cin >> zone >> weight >> value;
    const double rate = [zone] {
        switch (zone) {
            case 'A': return 1.5;
            case 'B': return 2.5;
            case 'C': return 4.0;
            default: return 10.0;
        }
    }();
    const double weight_fee = weight * rate;
    const double insurance = value * kInsuranceRate;
    const double total = weight_fee + insurance;
    std::cout << std::fixed << std::setprecision(2);
    std::cout << "rate: " << rate << '\n';
    std::cout << "insurance: " << insurance << '\n';
    std::cout << "total: " << total << '\n';
}
```

```hint
`const double rate = [zone] { switch (zone) { case 'A': return 1.5; /* ... */ default: return 10.0; } }();`
Every `return` must have the same type, so write `10.0`, not `10`.
```

```stdin
A 2 100
```

```expected
rate: 1.50
insurance: 2.00
total: 5.00
```

```stdin
C 10 0
```

```expected
rate: 4.00
insurance: 0.00
total: 40.00
```

```stdin
Z 1 50
```

```expected hidden
rate: 10.00
insurance: 1.00
total: 11.00
```

```checks
must const\s+double\s+rate\s*=\s*\[ :: Initialize const double rate with an immediately invoked lambda.
must const\s+double\s+total\b :: Make total const.
must const\s+double\s+insurance\b :: Give the insurance fee its own const variable.
```
:::

:::exercise Throw by value, catch by reference {medium}
An order processor throws different exception types, all derived from `OrderError`. The handler catches
`OrderError` **by value**, slicing every exception to its base, so all errors print the same generic code.
It also throws a bare string literal in one place (E.14).

Fix it: catch by `const` reference (E.15), make `code()` virtual so the right code is reported, and replace
the string literal throw with a purpose-designed `InvalidQuantity` exception (code `E-QTY`).

| Situation | Exception | `code()` |
| --- | --- | --- |
| unknown product | `UnknownProduct` | `E-PRODUCT` |
| quantity < 1 | `InvalidQuantity` | `E-QTY` |
| quantity > stock | `OutOfStock` | `E-STOCK` |

Stock: `apple` 10, `pear` 0, `plum` 5. Stock is reduced by successful orders.

**Input:** orders `product quantity` until the end of input.
**Output:** per order, `ok PRODUCT xQ` or `failed CODE: MESSAGE` where the message is the exception's
`what()`.

```cpp starter
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>

class OrderError : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
    std::string code() const { return "E-ORDER"; }
};

class UnknownProduct : public OrderError {
public:
    using OrderError::OrderError;
    std::string code() const { return "E-PRODUCT"; }
};

class OutOfStock : public OrderError {
public:
    using OrderError::OrderError;
    std::string code() const { return "E-STOCK"; }
};

std::map<std::string, int> stock = {{"apple", 10}, {"pear", 0}, {"plum", 5}};

void place_order(const std::string& product, int quantity) {
    auto it = stock.find(product);
    if (it == stock.end()) throw UnknownProduct("no such product '" + product + "'");
    if (quantity < 1) throw "quantity must be at least 1";
    if (quantity > it->second) throw OutOfStock("only " + std::to_string(it->second) + " left");
    it->second -= quantity;
}

int main() {
    std::string product;
    int quantity;
    while (std::cin >> product >> quantity) {
        try {
            place_order(product, quantity);
            std::cout << "ok " << product << " x" << quantity << '\n';
        } catch (OrderError e) {
            std::cout << "failed " << e.code() << ": " << e.what() << '\n';
        } catch (const char* message) {
            std::cout << "failed: " << message << '\n';
        }
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>

class OrderError : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
    virtual std::string code() const { return "E-ORDER"; }
};

class UnknownProduct : public OrderError {
public:
    using OrderError::OrderError;
    std::string code() const override { return "E-PRODUCT"; }
};

class InvalidQuantity : public OrderError {
public:
    using OrderError::OrderError;
    std::string code() const override { return "E-QTY"; }
};

class OutOfStock : public OrderError {
public:
    using OrderError::OrderError;
    std::string code() const override { return "E-STOCK"; }
};

std::map<std::string, int> stock = {{"apple", 10}, {"pear", 0}, {"plum", 5}};

void place_order(const std::string& product, int quantity) {
    const auto it = stock.find(product);
    if (it == stock.end()) throw UnknownProduct("no such product '" + product + "'");
    if (quantity < 1) throw InvalidQuantity("quantity must be at least 1");
    if (quantity > it->second) throw OutOfStock("only " + std::to_string(it->second) + " left");
    it->second -= quantity;
}

int main() {
    std::string product;
    int quantity;
    while (std::cin >> product >> quantity) {
        try {
            place_order(product, quantity);
            std::cout << "ok " << product << " x" << quantity << '\n';
        } catch (const OrderError& e) {
            std::cout << "failed " << e.code() << ": " << e.what() << '\n';
        }
    }
}
```

```hint
Two things together make polymorphic exceptions work: a `virtual` function, and catching by reference.
Either one alone still prints `E-ORDER`.
```

```stdin
apple 3
pear 1
kiwi 2
```

```expected
ok apple x3
failed E-STOCK: only 0 left
failed E-PRODUCT: no such product 'kiwi'
```

```stdin
plum 0
plum 5
plum 1
```

```expected
failed E-QTY: quantity must be at least 1
ok plum x5
failed E-STOCK: only 0 left
```

```stdin
apple 10
apple 1
apple -3
```

```expected hidden
ok apple x10
failed E-STOCK: only 0 left
failed E-QTY: quantity must be at least 1
```

```checks
must catch\s*\(\s*const\s+OrderError\s*& :: Catch OrderError by const reference.
mustnot throw\s+"" :: Throw a purpose-designed exception type, not a string literal.
must class\s+InvalidQuantity :: Add an InvalidQuantity exception class.
must \bvirtual\b :: Make code() virtual.
```
:::
