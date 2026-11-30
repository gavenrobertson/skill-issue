---
title: Why and How to Test
summary: What automated tests buy you, unit vs integration vs end-to-end tests, the structure of a good test (Arrange-Act-Assert, one behavior, descriptive names), and practice writing tests that catch planted bugs.
---

## Why professionals write tests

Automated tests are code that runs your code and checks the results. Teams write them because they:

- **catch regressions**: a change that breaks old behavior fails a test minutes after it's written,
  instead of in production weeks later;
- **make refactoring safe**: you can restructure code (the earlier modules' advice) and know immediately
  whether behavior changed;
- **document behavior**: a test named `rejects_negative_quantities` is an executable specification that
  can't go stale;
- **improve design**: code that is hard to test usually has hidden dependencies (globals, the clock, I/O
  deep inside logic). Making it testable makes it better.

C++ adds a specific reason: undefined behavior often doesn't crash. Tests built with sanitizers
(`-fsanitize=address,undefined`) turn silent memory errors into loud failures.

## Kinds of tests

| Kind | Tests | Speed | Typical tools |
| --- | --- | --- | --- |
| **Unit** | one function or class, in isolation | microseconds | GoogleTest, Catch2, doctest |
| **Integration** | several components together: your code plus a real database, file system, or library | milliseconds to seconds | the same frameworks, test containers |
| **End-to-end (system)** | the whole program, through its real interface (CLI, network API, GUI) | seconds to minutes | scripts, `ctest`, Python harnesses |

The classic advice is the **test pyramid** (Mike Cohn): many fast unit tests, fewer integration tests, a
handful of end-to-end tests, because lower tests are faster, more precise about *where* a bug is, and
less flaky. A competing view (the "testing trophy", popular in web development) emphasizes integration
tests, because unit tests with heavy mocking can pass while the assembled system is broken. In C++
libraries and systems code the pyramid usually fits well; for applications, make sure *something* tests
the parts working together. The exercises on this site are end-to-end tests: they run your program and
compare its output.

## Anatomy of a good unit test

### Arrange, Act, Assert

Structure each test in three visible parts:

```cpp
TEST(Cart, AppliesTenPercentDiscountFromOneHundred) {
    // Arrange: build the situation
    Cart cart;
    cart.add("keyboard", 10000, 1);   // exactly 100.00

    // Act: do the one thing being tested
    const int total = cart.total_cents();

    // Assert: check the outcome
    EXPECT_EQ(total, 9000);
}
```

(Also called **Given-When-Then** in behavior-driven development.)

### One behavior per test

A test should check one **behavior**, which may need several assertions, but not several unrelated
behaviors. When `test_cart` fails, you know little; when `removing_unknown_item_leaves_cart_unchanged`
fails, you know exactly what broke.

### Names that describe the behavior

Popular conventions:

- `MethodName_StateUnderTest_ExpectedBehavior` (Roy Osherove): `Withdraw_InsufficientFunds_Throws`
- `should_` sentences: `should_reject_negative_quantity`
- plain sentences, as Catch2 and doctest allow: `TEST_CASE("withdrawing more than the balance throws")`

### Properties of good tests (F.I.R.S.T.)

- **Fast**: milliseconds, so people run them constantly.
- **Isolated**: no test depends on another test or on run order; no shared mutable state.
- **Repeatable**: same result every run. No real clock, no unseeded randomness, no network.
- **Self-validating**: pass or fail automatically; nobody reads output to decide.
- **Timely**: written together with the code (or before it, as in TDD).

### Test behavior, not implementation

Test through the **public interface**, the same way real callers use the code. Tests that reach into
private details (or assert that a particular helper was called) break on every refactoring even when
behavior is unchanged, and teams start to resent them. Keep logic out of tests too: a test with loops and
conditionals needs its own tests.

> **Note:** **Code coverage** (the fraction of lines or branches your tests execute; `gcov`, `llvm-cov`,
> `--coverage`) is a useful flashlight for finding untested code, and a poor goal: 100% coverage with weak
> assertions catches nothing. **Mutation testing** (tools like Mull for C++) measures test quality
> directly: it plants small bugs ("mutants") in your code and checks whether your tests notice. The
> exercises below work exactly like that.

:::quiz
Which test name best follows the guidance in this lesson?

- [ ] `test1`
- [ ] `TestCart`
- [x] `Total_WithOneHundredOrMore_AppliesTenPercentDiscount`
- [ ] `CheckThatTheCartClassWorksCorrectlyInAllCases`

A good name states the scenario and the expected behavior, so a failure report explains itself.
:::

:::quiz
A test reads the current time with `std::chrono::system_clock::now()` and checks that an "expires today"
label appears. Which property does it violate?

- [ ] Fast
- [x] Repeatable
- [ ] Self-validating
- [ ] None

Its result depends on when it runs (it may fail just before midnight, or on a different time zone). Inject
the clock so the test controls "now" (lesson 3).
:::

## Exercises

These exercises turn things around: **you write the tests**. The program runs your tests against a
correct implementation and against versions with planted bugs ("mutants"). Your tests must pass on the
correct one and fail on every buggy one. The input names the implementation being tested.

:::exercise Test clamp_percent {easy}
`clamp_percent(x)` returns `x` limited to the range 0 to 100: values below 0 become 0, values above 100
become 100.

Write checks in `run_tests()` with `check_eq(actual, expected)`. Think about which inputs a buggy version
would get wrong: below the range, inside it, above it, and exactly at both ends.

**Input:** the name of the implementation (`good`, `bug1`, `bug2`, `bug3`).
**Output:** `NAME: PASS` if all your checks passed, otherwise `NAME: FAIL`.

```cpp starter
#include <iostream>
#include <string>

// ---- implementations under test (don't modify) ----
int clamp_good(int x) { return x < 0 ? 0 : (x > 100 ? 100 : x); }
int clamp_bug1(int x) { return x < 0 ? 0 : (x > 99 ? 99 : x); }
int clamp_bug2(int x) { return x < 0 ? -x : (x > 100 ? 100 : x); }
int clamp_bug3(int x) { return x > 100 ? 100 : x; }

int (*implementation)(int) = clamp_good;
int clamp_percent(int x) { return implementation(x); }

// ---- a minimal check helper ----
int failures = 0;
void check_eq(int actual, int expected) {
    if (actual != expected) ++failures;
}

// ---- your tests ----
void run_tests() {
    // example: check_eq(clamp_percent(50), 50);
}

int main() {
    std::string name;
    std::cin >> name;
    if (name == "bug1") implementation = clamp_bug1;
    else if (name == "bug2") implementation = clamp_bug2;
    else if (name == "bug3") implementation = clamp_bug3;
    run_tests();
    std::cout << name << ": " << (failures == 0 ? "PASS" : "FAIL") << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>

// ---- implementations under test (don't modify) ----
int clamp_good(int x) { return x < 0 ? 0 : (x > 100 ? 100 : x); }
int clamp_bug1(int x) { return x < 0 ? 0 : (x > 99 ? 99 : x); }
int clamp_bug2(int x) { return x < 0 ? -x : (x > 100 ? 100 : x); }
int clamp_bug3(int x) { return x > 100 ? 100 : x; }

int (*implementation)(int) = clamp_good;
int clamp_percent(int x) { return implementation(x); }

// ---- a minimal check helper ----
int failures = 0;
void check_eq(int actual, int expected) {
    if (actual != expected) ++failures;
}

// ---- your tests ----
void run_tests() {
    check_eq(clamp_percent(50), 50);     // inside the range
    check_eq(clamp_percent(0), 0);       // lower boundary
    check_eq(clamp_percent(100), 100);   // upper boundary
    check_eq(clamp_percent(-1), 0);      // just below
    check_eq(clamp_percent(-50), 0);     // far below
    check_eq(clamp_percent(101), 100);   // just above
    check_eq(clamp_percent(1000), 100);  // far above
}

int main() {
    std::string name;
    std::cin >> name;
    if (name == "bug1") implementation = clamp_bug1;
    else if (name == "bug2") implementation = clamp_bug2;
    else if (name == "bug3") implementation = clamp_bug3;
    run_tests();
    std::cout << name << ": " << (failures == 0 ? "PASS" : "FAIL") << '\n';
}
```

```hint
Test each region of the input (below, inside, above) and each boundary (`0`, `100`) plus their neighbors
(`-1`, `101`). That's where off-by-one bugs live.
```

```stdin
good
```

```expected
good: PASS
```

```stdin
bug1
```

```expected
bug1: FAIL
```

```stdin
bug2
```

```expected hidden
bug2: FAIL
```

```stdin
bug3
```

```expected hidden
bug3: FAIL
```

```checks
must (?:check_eq\s*\(\s*clamp_percent(?:(?!check_eq)[\s\S])*){5} :: Write at least five checks that call clamp_percent.
```
:::

:::exercise Test the shopping cart {medium}
Write tests for a shopping cart, one behavior per test function, each structured as Arrange-Act-Assert.
The cart's specification:

- `add(name, price_cents, quantity)` adds items; adding an existing name **increases** its quantity (the
  price stays the first one); a quantity of 0 or less is ignored;
- `remove(name)` removes an item entirely; removing an unknown name does nothing;
- `total_cents()` is the sum of `price * quantity`; if that subtotal is **10000 cents or more**, a 10%
  discount is subtracted (rounded down to whole cents: `subtotal - subtotal / 10`).

The program builds the cart from one of several implementations (selected with a global `mutant` number,
the way mutation-testing tools do it) and runs your test functions. Write at least four test functions
and call them from `run_tests()`.

**Input:** the implementation number: `0` is correct, `1` to `4` are mutants.
**Output:** `implementation N: PASS` or `implementation N: FAIL`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

// ---- code under test (don't modify) ----
int mutant = 0;

class Cart {
public:
    void add(const std::string& name, int price_cents, int quantity) {
        if (quantity <= 0 && mutant != 4) return;
        auto it = items_.find(name);
        if (it == items_.end()) {
            items_[name] = {price_cents, quantity};
        } else if (mutant == 2) {
            it->second.quantity = quantity;
        } else {
            it->second.quantity += quantity;
        }
    }
    void remove(const std::string& name) {
        if (items_.erase(name) == 0 && mutant == 3 && !items_.empty()) items_.erase(items_.begin());
    }
    int total_cents() const {
        int subtotal = 0;
        for (const auto& [name, item] : items_) subtotal += item.price * item.quantity;
        const bool discounted = mutant == 1 ? subtotal > 10000 : subtotal >= 10000;
        return discounted ? subtotal - subtotal / 10 : subtotal;
    }

private:
    struct Item {
        int price;
        int quantity;
    };
    std::map<std::string, Item> items_;
};

// ---- a minimal check helper ----
int failures = 0;
void check_eq(int actual, int expected) {
    if (actual != expected) ++failures;
}

// ---- your tests ----
void run_tests() {
}

int main() {
    std::cin >> mutant;
    run_tests();
    std::cout << "implementation " << mutant << ": " << (failures == 0 ? "PASS" : "FAIL") << '\n';
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

// ---- code under test (don't modify) ----
int mutant = 0;

class Cart {
public:
    void add(const std::string& name, int price_cents, int quantity) {
        if (quantity <= 0 && mutant != 4) return;
        auto it = items_.find(name);
        if (it == items_.end()) {
            items_[name] = {price_cents, quantity};
        } else if (mutant == 2) {
            it->second.quantity = quantity;
        } else {
            it->second.quantity += quantity;
        }
    }
    void remove(const std::string& name) {
        if (items_.erase(name) == 0 && mutant == 3 && !items_.empty()) items_.erase(items_.begin());
    }
    int total_cents() const {
        int subtotal = 0;
        for (const auto& [name, item] : items_) subtotal += item.price * item.quantity;
        const bool discounted = mutant == 1 ? subtotal > 10000 : subtotal >= 10000;
        return discounted ? subtotal - subtotal / 10 : subtotal;
    }

private:
    struct Item {
        int price;
        int quantity;
    };
    std::map<std::string, Item> items_;
};

// ---- a minimal check helper ----
int failures = 0;
void check_eq(int actual, int expected) {
    if (actual != expected) ++failures;
}

// ---- your tests ----
void total_below_threshold_has_no_discount() {
    Cart cart;
    cart.add("pen", 250, 2);
    check_eq(cart.total_cents(), 500);
}

void total_exactly_at_threshold_gets_discount() {
    Cart cart;
    cart.add("keyboard", 10000, 1);
    check_eq(cart.total_cents(), 9000);
}

void adding_same_item_twice_accumulates_quantity() {
    Cart cart;
    cart.add("pen", 100, 2);
    cart.add("pen", 100, 3);
    check_eq(cart.total_cents(), 500);
}

void removing_unknown_item_changes_nothing() {
    Cart cart;
    cart.add("pen", 100, 1);
    cart.remove("eraser");
    check_eq(cart.total_cents(), 100);
}

void removing_known_item_removes_it() {
    Cart cart;
    cart.add("pen", 100, 1);
    cart.add("ink", 300, 1);
    cart.remove("pen");
    check_eq(cart.total_cents(), 300);
}

void non_positive_quantity_is_ignored() {
    Cart cart;
    cart.add("pen", 100, 1);
    cart.add("ink", 300, 0);
    cart.add("pad", 200, -2);
    check_eq(cart.total_cents(), 100);
}

void run_tests() {
    total_below_threshold_has_no_discount();
    total_exactly_at_threshold_gets_discount();
    adding_same_item_twice_accumulates_quantity();
    removing_unknown_item_changes_nothing();
    removing_known_item_removes_it();
    non_positive_quantity_is_ignored();
}

int main() {
    std::cin >> mutant;
    run_tests();
    std::cout << "implementation " << mutant << ": " << (failures == 0 ? "PASS" : "FAIL") << '\n';
}
```

```hint
Go through the spec sentence by sentence. Each sentence is at least one test, and each "or more", "0 or
less" and "unknown" is a boundary worth its own test.
```

```hint
Start every test with a fresh `Cart cart;` (Arrange), call the one method being tested (Act), and finish
with `check_eq(cart.total_cents(), ...)` (Assert).
```

```stdin
0
```

```expected
implementation 0: PASS
```

```stdin
1
```

```expected
implementation 1: FAIL
```

```stdin
2
```

```expected hidden
implementation 2: FAIL
```

```stdin
3
```

```expected hidden
implementation 3: FAIL
```

```stdin
4
```

```expected hidden
implementation 4: FAIL
```

```checks
must (?:Cart\s+\w+\s*;(?:(?!Cart\s+\w+\s*;)[\s\S])*){4} :: Write at least four tests, each arranging its own fresh Cart.
```
:::
