---
title: The GSL in Miniature
summary: The Guidelines Support Library's ideas - span, not_null, owner, narrow_cast and narrow, Expects/Ensures and finally - what each one is for, and how small each one is when you write it yourself.
---

## What the GSL is

Some Core Guidelines need a little library support: a type that says "this pointer is never null", a
cast that says "I know this narrows", an annotation that says "this raw pointer owns". The **Guidelines
Support Library (GSL)** provides them. It's a specification with a few implementations, mainly
**Microsoft's GSL** (`#include <gsl/gsl>`, namespace `gsl`) and the single-header **gsl-lite**.

The GSL is deliberately tiny. Several of its pieces have since moved into the standard library
(`gsl::span` became `std::span` in C++20; `gsl::byte` became `std::byte`), and the rest are each a few
lines long. Writing them yourself is the best way to understand what they promise.

| GSL facility | Purpose | Guideline |
| --- | --- | --- |
| `span<T>` | a non-owning view of a contiguous range (pointer + size) | I.13, R.14 |
| `not_null<P>` | a pointer that can never be null | I.12, F.23 |
| `owner<T*>` | an annotation: this raw pointer owns its object | I.11, R.3 |
| `narrow_cast<T>(x)` | a `static_cast` that says "narrowing on purpose" | ES.46 |
| `narrow<T>(x)` | a checked conversion that throws if the value changes | ES.46 |
| `Expects(c)`, `Ensures(c)` | precondition and postcondition checks | I.6, I.8 |
| `finally(f)` | run `f` at scope exit | E.19 |
| `index` | a signed index type (`std::ptrdiff_t`) | ES.107 |
| `at(c, i)` | bounds-checked element access | SL.con.3 |

## span: say "a range of elements"

**I.13: Do not pass an array as a single pointer.** `double average(const double* p, int n)` lets the
caller pass any `n`, and the callee can't check it. A `std::span<const double>` carries the pointer and
the size **together**, and converts automatically from arrays, `std::array` and `std::vector`:

```cpp run
#include <array>
#include <iostream>
#include <numeric>
#include <span>
#include <vector>

double average(std::span<const double> values) {
    if (values.empty()) return 0.0;
    return std::accumulate(values.begin(), values.end(), 0.0) / static_cast<double>(values.size());
}

int main() {
    const double raw[] = {1.0, 2.0, 3.0};
    const std::array<double, 2> arr{10.0, 20.0};
    const std::vector<double> vec{4.0, 4.0, 4.0, 8.0};
    std::cout << average(raw) << ' ' << average(arr) << ' ' << average(vec) << '\n';
    std::cout << average(std::span(vec).first(3)) << '\n';   // sub-views without copying
}
```

```output
2 15 5
4
```

A span doesn't own anything, so it has the same lifetime rules as a pointer: it must not outlive the data.

## owner: annotate the raw pointers you can't remove yet

`owner` is nothing more than an alias:

```cpp
template <class T>
    requires std::is_pointer_v<T>
using owner = T;

owner<FILE*> f = std::fopen("data.txt", "r");   // to the compiler: just a FILE*
```

It changes nothing at run time. Its job is to tell **readers and static analyzers** which raw pointers own
their objects, in code that can't use smart pointers yet (C APIs, legacy code being modernized). A
checker can then warn when an `owner` is never deleted, or when a plain `T*` is deleted.

## narrow_cast and narrow: ES.46

Converting `long long` to `int`, or `int` to `unsigned`, can silently change the value. The GSL offers
two spellings, depending on what you know:

- `narrow_cast<T>(x)` is just `static_cast<T>(x)` with a name that says "this narrows, and that's OK
  here" (e.g. you just checked the range). It documents intent and is easy to grep.
- `narrow<T>(x)` **checks**: it converts, converts back, and throws `narrowing_error` if the value
  changed or the sign flipped.

```cpp run
#include <concepts>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <type_traits>

struct narrowing_error : std::runtime_error {
    narrowing_error() : std::runtime_error("narrowing_error") {}
};

template <std::integral T, std::integral U>
constexpr T narrow_cast(U u) noexcept {
    return static_cast<T>(u);
}

template <std::integral T, std::integral U>
constexpr T narrow(U u) {
    const T t = static_cast<T>(u);
    if (static_cast<U>(t) != u) throw narrowing_error{};          // value changed
    if constexpr (std::is_signed_v<T> != std::is_signed_v<U>) {
        if ((t < T{}) != (u < U{})) throw narrowing_error{};      // sign changed
    }
    return t;
}

int main() {
    std::cout << int{narrow<std::int8_t>(100)} << '\n';
    std::cout << int{narrow_cast<std::uint8_t>(300)} << '\n';    // 300 mod 256, on purpose
    for (long long v : {300LL, -1LL}) {
        try {
            std::cout << int{narrow<std::uint8_t>(v)} << '\n';
        } catch (const narrowing_error& e) {
            std::cout << v << ": " << e.what() << '\n';
        }
    }
}
```

```output
100
44
300: narrowing_error
-1: narrowing_error
```

Why the sign check? `narrow<unsigned>(-1)`: converting `-1` to `unsigned` gives `4294967295`, and
converting back gives `-1` again, so the round trip alone wouldn't notice.

## not_null: I.12

A function that takes `Widget*` must decide what to do with `nullptr`. If null is never valid, say so in
the type: `not_null<Widget*>` can only be created from a non-null pointer, so the function body never
needs to check, and a `nullptr` literal doesn't even compile.

```cpp
template <class T>
class not_null {
public:
    not_null(T p) : ptr_(p) { if (ptr_ == nullptr) std::terminate(); }   // GSL terminates
    not_null(std::nullptr_t) = delete;                                    // not_null<W*> w = nullptr; won't compile
    T get() const { return ptr_; }
    operator T() const { return ptr_; }
    decltype(auto) operator*() const { return *ptr_; }
    T operator->() const { return ptr_; }
private:
    T ptr_;
};
```

## Expects, Ensures and finally

`Expects(cond)` and `Ensures(cond)` state preconditions and postconditions in code; the GSL's versions
call `std::terminate()` when violated. They're macros so they can be compiled out or turned into
assumptions. C++26 adds real **contracts** (`pre(...)`, `post(...)`, `contract_assert`) that will replace
them.

```cpp
int pop(std::vector<int>& stack) {
    Expects(!stack.empty());           // precondition: the caller's bug if violated
    const int top = stack.back();
    stack.pop_back();
    return top;
}
```

`finally` (E.19) runs a lambda when the scope ends, however it ends. It's an ad-hoc RAII object for
one-off cleanups that don't deserve their own class, typically around C APIs:

```cpp
void* handle = legacy_open(name);
auto close_it = gsl::finally([&] { legacy_close(handle); });
// ... any return or throw from here on still closes the handle
```

Prefer a real RAII type when the same resource is used in more than one place.

:::quiz
`narrow<unsigned>(-1)` needs an explicit sign check. Why isn't the round-trip check enough?

- [ ] Because converting `-1` to `unsigned` is undefined behavior.
- [x] Because `-1` becomes `4294967295`, which converts back to `-1`, so the round trip "succeeds".
- [ ] Because the round trip throws an exception.
- [ ] It is enough; the sign check is only for floating point.

Signed/unsigned conversions between same-sized types are value-preserving round trips (they're defined
modulo 2^N), so only the sign comparison catches the change in meaning.
:::

:::quiz
What does `gsl::owner<int*> p = new int{42};` change about the program's behavior?

- [x] Nothing: `owner<T>` is an alias for `T`; it only informs readers and analysis tools.
- [ ] `p` is deleted automatically at the end of the scope.
- [ ] Copying `p` becomes a compile error.
- [ ] It makes `p` a `std::unique_ptr<int>`.

`owner` is an annotation. If you want automatic deletion, use `std::unique_ptr`; `owner` is for the raw
pointers you can't convert yet.
:::

## Exercises

:::exercise Implement narrow {easy}
Implement the checked conversion `narrow<T>(U u)` for integer types: convert with `static_cast`, and throw
`narrowing_error` if converting back gives a different value, or if the signs of the input and the result
differ. The `main` and the error type are given.

**Input:** lines `TYPE VALUE` where `TYPE` is one of `i8`, `u8`, `i16`, `u16`, `i32`, `u32` and `VALUE`
fits in a `long long`.
**Output:** per line, `ok N` with the converted value, or `narrowing error`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <type_traits>

struct narrowing_error : std::runtime_error {
    narrowing_error() : std::runtime_error("narrowing error") {}
};

template <class T, class U>
T narrow(U u) {
    return static_cast<T>(u);   // TODO: check
}

int main() {
    std::string type;
    long long value;
    while (std::cin >> type >> value) {
        try {
            long long result = 0;
            if (type == "i8") result = narrow<std::int8_t>(value);
            else if (type == "u8") result = narrow<std::uint8_t>(value);
            else if (type == "i16") result = narrow<std::int16_t>(value);
            else if (type == "u16") result = narrow<std::uint16_t>(value);
            else if (type == "i32") result = narrow<std::int32_t>(value);
            else result = narrow<std::uint32_t>(value);
            std::cout << "ok " << result << '\n';
        } catch (const narrowing_error& e) {
            std::cout << e.what() << '\n';
        }
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <type_traits>

struct narrowing_error : std::runtime_error {
    narrowing_error() : std::runtime_error("narrowing error") {}
};

template <class T, class U>
T narrow(U u) {
    const T t = static_cast<T>(u);
    if (static_cast<U>(t) != u) throw narrowing_error{};
    if constexpr (std::is_signed_v<T> != std::is_signed_v<U>) {
        if ((t < T{}) != (u < U{})) throw narrowing_error{};
    }
    return t;
}

int main() {
    std::string type;
    long long value;
    while (std::cin >> type >> value) {
        try {
            long long result = 0;
            if (type == "i8") result = narrow<std::int8_t>(value);
            else if (type == "u8") result = narrow<std::uint8_t>(value);
            else if (type == "i16") result = narrow<std::int16_t>(value);
            else if (type == "u16") result = narrow<std::uint16_t>(value);
            else if (type == "i32") result = narrow<std::int32_t>(value);
            else result = narrow<std::uint32_t>(value);
            std::cout << "ok " << result << '\n';
        } catch (const narrowing_error& e) {
            std::cout << e.what() << '\n';
        }
    }
}
```

```hint
`static_cast<U>(t) != u` catches values that don't fit. Add the sign check inside
`if constexpr (std::is_signed_v<T> != std::is_signed_v<U>)` (comparing `t < T{}` with `u < U{}`).
```

```stdin
i8 100
i8 200
u8 255
u8 256
```

```expected
ok 100
narrowing error
ok 255
narrowing error
```

```stdin
u8 -1
i16 -32768
u32 4294967295
```

```expected
narrowing error
ok -32768
ok 4294967295
```

```stdin
i32 2147483648
u16 0
u32 -4294967296
i8 -128
i8 -129
```

```expected hidden
narrowing error
ok 0
narrowing error
ok -128
narrowing error
```

```checks
must \bthrow\s+narrowing_error :: Throw narrowing_error when the value changes.
must is_signed_v :: Handle the signed/unsigned case.
```
:::

:::exercise A minimal not_null {medium}
Implement `template <class T> class not_null` so that a function taking `not_null<const User*>` never
has to check for null:

- a constructor from `T` that throws `std::invalid_argument("not_null: null pointer")` if the pointer is
  null (the real GSL terminates; we throw so the program can report it);
- a **deleted** constructor from `std::nullptr_t`, so `not_null<const User*> u = nullptr;` doesn't compile;
- `get()`, `operator*` and `operator->`.

The program reads users, then looks up names: `find_user` returns `nullptr` for unknown names, and the
caller wraps the result in a `not_null` before calling `greet`.

**Input:** a count `n`, then `n` lines `name age`, then names to greet until the end of input.
**Output:** per lookup, `hello NAME (AGE)` or `error: not_null: null pointer`.

```cpp starter
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

struct User {
    std::string name;
    int age = 0;
};

template <class T>
class not_null {
public:
    not_null(T p) : ptr_(p) {}
    T operator->() const { return ptr_; }

private:
    T ptr_;
};

const User* find_user(const std::vector<User>& users, const std::string& name) {
    for (const User& u : users)
        if (u.name == name) return &u;
    return nullptr;
}

void greet(not_null<const User*> user) {
    std::cout << "hello " << user->name << " (" << user->age << ")\n";
}

int main() {
    int n = 0;
    std::cin >> n;
    std::vector<User> users(static_cast<std::size_t>(n));
    for (User& u : users) std::cin >> u.name >> u.age;
    std::string name;
    while (std::cin >> name) {
        try {
            greet(not_null<const User*>(find_user(users, name)));
        } catch (const std::invalid_argument& e) {
            std::cout << "error: " << e.what() << '\n';
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

struct User {
    std::string name;
    int age = 0;
};

template <class T>
class not_null {
public:
    not_null(T p) : ptr_(p) {
        if (ptr_ == nullptr) throw std::invalid_argument("not_null: null pointer");
    }
    not_null(std::nullptr_t) = delete;

    T get() const { return ptr_; }
    decltype(auto) operator*() const { return *ptr_; }
    T operator->() const { return ptr_; }

private:
    T ptr_;
};

const User* find_user(const std::vector<User>& users, const std::string& name) {
    for (const User& u : users)
        if (u.name == name) return &u;
    return nullptr;
}

void greet(not_null<const User*> user) {
    std::cout << "hello " << user->name << " (" << (*user).age << ")\n";
}

int main() {
    int n = 0;
    std::cin >> n;
    std::vector<User> users(static_cast<std::size_t>(n));
    for (User& u : users) std::cin >> u.name >> u.age;
    std::string name;
    while (std::cin >> name) {
        try {
            greet(not_null<const User*>(find_user(users, name)));
        } catch (const std::invalid_argument& e) {
            std::cout << "error: " << e.what() << '\n';
        }
    }
}
```

```hint
The check belongs in the constructor: once a `not_null` exists, it is non-null forever, because there is
no way to change its pointer to null.
```

```hint
`not_null(std::nullptr_t) = delete;` is chosen by overload resolution for a literal `nullptr` (an exact
match), so the mistake is caught at compile time. A null pointer *variable* has type `T`, so it reaches
the checking constructor at run time.
```

```stdin
2
ada 36
alan 41
ada
grace
alan
```

```expected
hello ada (36)
error: not_null: null pointer
hello alan (41)
```

```stdin
0
nobody
```

```expected
error: not_null: null pointer
```

```stdin
1
x 0
x
x
y
```

```expected hidden
hello x (0)
hello x (0)
error: not_null: null pointer
```

```checks
must nullptr_t\s*\)\s*=\s*delete :: Delete the constructor from std::nullptr_t.
must \bthrow\s+std::invalid_argument :: Throw std::invalid_argument for a null pointer.
must \bget\s*\(\s*\)\s*const :: Provide get().
```
:::

:::exercise Clean up with finally {medium}
Implement the GSL's `final_action` and `finally`:

- `template <class F> class final_action` stores a callable and calls it in its **destructor**;
- it must not be copyable (delete the copy constructor and copy assignment; otherwise two copies would
  both run the action);
- `template <class F> final_action<F> finally(F f)` creates one (guaranteed copy elision makes returning
  it work without a copy or move constructor).

The program opens nested "steps"; each registers its cleanup with `finally`. A step named `fail` throws.
Cleanups must run in reverse order, during normal exit and during exception unwinding alike.

**Input:** step names until the end of input.
**Output:** `open NAME` for each step as it starts, `close NAME` as each one is cleaned up, and finally
`done` if no step failed, or `aborted at NAME` (the failing step) if one did. A `fail` step prints its
`open` line and its `close` line like any other.

```cpp starter
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

template <class F>
class final_action {
public:
    explicit final_action(F f) : f_(f) {}

private:
    F f_;
};

template <class F>
final_action<F> finally(F f) {
    return final_action<F>(f);
}

void run_steps(const std::vector<std::string>& steps, std::size_t i) {
    if (i == steps.size()) return;
    const std::string& name = steps[i];
    std::cout << "open " << name << '\n';
    auto cleanup = finally([&name] { std::cout << "close " << name << '\n'; });
    if (name == "fail") throw std::runtime_error(name);
    run_steps(steps, i + 1);
}

int main() {
    std::vector<std::string> steps;
    std::string s;
    while (std::cin >> s) steps.push_back(s);
    try {
        run_steps(steps, 0);
        std::cout << "done\n";
    } catch (const std::runtime_error& e) {
        std::cout << "aborted at " << e.what() << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

template <class F>
class final_action {
public:
    explicit final_action(F f) : f_(std::move(f)) {}
    final_action(const final_action&) = delete;
    final_action& operator=(const final_action&) = delete;
    ~final_action() { f_(); }

private:
    F f_;
};

template <class F>
final_action<F> finally(F f) {
    return final_action<F>(std::move(f));   // a prvalue: guaranteed copy elision
}

void run_steps(const std::vector<std::string>& steps, std::size_t i) {
    if (i == steps.size()) return;
    const std::string& name = steps[i];
    std::cout << "open " << name << '\n';
    auto cleanup = finally([&name] { std::cout << "close " << name << '\n'; });
    if (name == "fail") throw std::runtime_error(name);
    run_steps(steps, i + 1);
}

int main() {
    std::vector<std::string> steps;
    std::string s;
    while (std::cin >> s) steps.push_back(s);
    try {
        run_steps(steps, 0);
        std::cout << "done\n";
    } catch (const std::runtime_error& e) {
        std::cout << "aborted at " << e.what() << '\n';
    }
}
```

```hint
The action runs in `~final_action() { f_(); }`. Destructors of local objects run in reverse order of
construction, including while an exception propagates, which gives you the LIFO cleanup for free.
```

```hint
Returning `final_action<F>(std::move(f))` (a prvalue) from `finally` and initializing `auto cleanup = finally(...)`
needs no copy or move constructor in C++17 and later, so deleting the copy operations is fine.
```

```stdin
db cache server
```

```expected
open db
open cache
open server
close server
close cache
close db
done
```

```stdin
db fail server
```

```expected
open db
open fail
close fail
close db
aborted at fail
```

```stdin
```

```expected hidden
done
```

```checks
must ~final_action\s*\(\s*\) :: Run the action in final_action's destructor.
must final_action\s*\(\s*const\s+final_action\s*&\s*\)\s*=\s*delete :: Delete the copy constructor.
```
:::
