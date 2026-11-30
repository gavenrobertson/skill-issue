---
title: Policy-Based Design, and Choosing a Polymorphism
summary: Policies as compile-time strategy objects, the policies hiding in the standard library (traits, deleters, comparators, allocators), stateful policies with [[no_unique_address]], constraining policies with concepts, and a comparison of every polymorphism technique in this module.
---

## Policies: strategies chosen at compile time

The classic **strategy pattern** passes a behavior object at run time, usually through a pointer to an
abstract interface. **Policy-based design** (popularized by Andrei Alexandrescu's *Modern C++ Design*)
passes it as a **template parameter** instead. The class, called the *host*, delegates one aspect of its
behavior to each policy:

```cpp run
#include <iostream>
#include <limits>
#include <stdexcept>

// Overflow policies: each is a type with a static function.
struct Wrap {
    static int on_overflow(long long v, int lo, int hi) {
        long long range = static_cast<long long>(hi) - lo + 1;
        return static_cast<int>(lo + (((v - lo) % range) + range) % range);
    }
};
struct Saturate {
    static int on_overflow(long long v, int lo, int hi) { return v < lo ? lo : hi; }
};
struct Throw {
    static int on_overflow(long long, int, int) { throw std::overflow_error("out of range"); }
};

template <int Lo, int Hi, class OverflowPolicy = Saturate>
class Bounded {
    int v_ = Lo;
public:
    Bounded& operator+=(int d) {
        long long n = static_cast<long long>(v_) + d;
        v_ = (n < Lo || n > Hi) ? OverflowPolicy::on_overflow(n, Lo, Hi) : static_cast<int>(n);
        return *this;
    }
    int value() const { return v_; }
};

int main() {
    Bounded<0, 359, Wrap> heading;        // compass degrees wrap around
    Bounded<0, 100> volume;               // default policy: saturate
    Bounded<0, 9, Throw> digit;
    heading += 350; heading += 20;
    volume += 90; volume += 20;
    std::cout << heading.value() << ' ' << volume.value() << '\n';
    try { digit += 12; } catch (const std::overflow_error& e) { std::cout << "digit: " << e.what() << '\n'; }
}
```

```output
10 100
digit: out of range
```

Compared with a runtime strategy, the policy's code is known at compile time, so it is **inlined**:
`Bounded<0, 100>` compiles to the same instructions as a hand-written saturating counter. A program that
never uses `Throw` contains no exception-handling code for it. The policy can also contribute **types**
and **constants**, not just functions, which a runtime strategy can't.

## Policies you already use

The standard library is full of policies, usually with good defaults so you rarely notice them:

| Template | Policy parameters |
| --- | --- |
| `std::basic_string<CharT, Traits, Alloc>` | `Traits`: how characters compare, copy and search; `Alloc`: where memory comes from |
| `std::unique_ptr<T, Deleter>` | how to release the resource (module 4) |
| `std::map<K, V, Compare, Alloc>`, `std::set<K, Compare>` | ordering and allocation |
| `std::unordered_map<K, V, Hash, KeyEqual, Alloc>` | hashing and equality |
| `std::priority_queue<T, Container, Compare>` | the underlying container and the ordering |

Changing a policy creates a new type with different behavior. The textbook example is a
**case-insensitive string**, obtained just by swapping the character traits:

```cpp run
#include <cctype>
#include <iostream>
#include <string>

struct ci_traits : std::char_traits<char> {
    static char up(char c) { return static_cast<char>(std::toupper(static_cast<unsigned char>(c))); }
    static bool eq(char a, char b) { return up(a) == up(b); }
    static bool lt(char a, char b) { return up(a) < up(b); }
    static int compare(const char* a, const char* b, std::size_t n) {
        for (std::size_t i = 0; i < n; ++i) {
            if (lt(a[i], b[i])) return -1;
            if (lt(b[i], a[i])) return 1;
        }
        return 0;
    }
    static const char* find(const char* s, std::size_t n, char c) {
        for (std::size_t i = 0; i < n; ++i)
            if (eq(s[i], c)) return s + i;
        return nullptr;
    }
};
using ci_string = std::basic_string<char, ci_traits>;

int main() {
    ci_string a = "Hello World", b = "HELLO world";
    std::cout << std::boolalpha << (a == b) << ' ' << a.find("WORLD") << ' '
              << (ci_string("apple") < ci_string("Banana")) << '\n';
    std::cout << a.c_str() << '\n';   // the characters themselves are unchanged
}
```

```output
true 6 true
Hello World
```

`ci_string` is a different type from `std::string`, so it doesn't mix with it: you can't pass one where
the other is expected, and `std::cout << a` doesn't compile (the stream operator is only defined for
the default traits). That's the main cost of policies in general: every combination is its own type.

## Stateful policies and `[[no_unique_address]]`

Policies don't have to be stateless. A comparator can hold a locale, an allocator can point to an arena,
a logging policy can hold a stream. The host stores the policy as a member (or a base class), and
stateless policies should cost **no space**. Before C++20, that required inheriting from the policy to
trigger the empty base optimization. C++20's `[[no_unique_address]]` attribute does it for members:

```cpp run
#include <iostream>

struct Empty {};
struct WithMember { int x; Empty e; };
struct WithAttribute { int x; [[no_unique_address]] Empty e; };

int main() { std::cout << sizeof(WithMember) << ' ' << sizeof(WithAttribute) << '\n'; }
```

```output
8 4
```

A plain empty member still takes a byte (every member object needs a distinct address), padded to 4.
With the attribute, the empty member may share an address with `x`. (MSVC currently ignores the standard
attribute and needs `[[msvc::no_unique_address]]`.) This is how `std::unique_ptr<T>` with the default
deleter stays the size of a raw pointer.

## Constraining policies

A policy is an implicit interface: "a type with a static `on_overflow(long long, int, int)` returning
`int`". Without constraints, a wrong policy produces an error deep inside the host. Write a concept and
the error points at the template argument:

```cpp
template <class P>
concept OverflowPolicy = requires (long long v, int lo, int hi) {
    { P::on_overflow(v, lo, hi) } -> std::convertible_to<int>;
};

template <int Lo, int Hi, OverflowPolicy P = Saturate>
class Bounded { /* ... */ };
```

## Choosing a polymorphism

This module (and the previous one) covered every major way to write code that works with many types.
Here is how they compare:

| Technique | Set of types | Set of operations | Dispatch | Value semantics | Typical cost | Use it when |
| --- | --- | --- | --- | --- | --- | --- |
| **virtual functions** | open | closed (fixed by the base) | run time | no (pointers, slicing) | vptr, indirect call, usually a heap object | a classic framework of extensible object types; ABI-stable plugin interfaces |
| **templates + concepts** | open | open | compile time | yes | none at run time; code size and compile time | algorithms and containers; performance-critical generic code |
| **CRTP / mixins** | open | closed per base | compile time | yes | none at run time | sharing implementation between types without a runtime interface |
| **policies** | open | chosen per instance type | compile time | yes | none at run time; one type per combination | configurable components (allocation, locking, checking, ordering) |
| **type erasure** (`std::function`, custom) | open | closed (fixed by the wrapper) | run time | yes | indirect call; heap unless SBO | storing heterogeneous callables or objects by value; stable non-template APIs |
| **`std::variant`** | closed | open | run time (jump table) | yes | size of the largest alternative; no heap | a known set of alternatives (ASTs, messages, states, JSON) |
| **`std::any`** | open | none (cast back to the exact type) | run time | yes | heap unless small | passing opaque data through layers that don't use it |
| **`function_ref`** | open | one call signature | run time | non-owning reference | two pointers, no heap | callback parameters invoked only during the call |

Some rules of thumb:

- **Default to compile-time polymorphism** (templates, concepts) inside a component, and choose a
  **runtime** technique only at boundaries where you need it: heterogeneous containers, plugin
  interfaces, callbacks stored for later, code that must not be a template.
- For runtime polymorphism over a **closed** set, prefer `std::variant`; for an **open** set with value
  semantics, prefer type erasure; keep classic virtual hierarchies for when you really want reference
  semantics and an extensible framework.
- These combine well. A type-erased wrapper is built from templates and an internal virtual interface;
  `std::function` is a policy (`Compare`) to `std::sort` as well as a value type; a variant can hold
  type-erased values.

:::quiz
Why is `Bounded<0, 100, Saturate>` typically as fast as a hand-written saturating counter, while a
version taking a `const OverflowStrategy&` with a virtual `on_overflow` usually isn't?

- [ ] because templates are always faster than virtual functions
- [x] because the policy's function is known at compile time and can be inlined into `operator+=`
- [ ] because the policy version doesn't check for overflow
- [ ] because virtual functions allocate memory on every call

The policy is part of the type, so the compiler sees the exact function being called and inlines it,
enabling further optimization. The virtual version must call through a pointer unless the compiler can
devirtualize it. (Virtual calls don't allocate, and templates aren't magically faster; the difference is
what the optimizer can see.)
:::

:::quiz
You're writing a GUI toolkit's event system. Handlers are registered at run time by user code, stored,
and called later; they're usually lambdas capturing some state. Which parameter type fits
`void on_click(??? handler)` best?

- [ ] `template <class F> void on_click(F handler)`
- [x] `std::function<void(const ClickEvent&)>` (or a move-only equivalent)
- [ ] `FunctionRef<void(const ClickEvent&)>`
- [ ] `std::variant` of all handler types

The handler is **stored** for later, so it must be owned: that rules out `function_ref` (it would dangle).
A template parameter can't be stored in a non-template container of handlers without erasing its type
anyway. The set of handler types is open, so `std::variant` doesn't fit. An owning type-erased callable
is exactly the right tool.
:::

:::exercise Overflow policies {easy}
Write `Bounded<Lo, Hi, Policy>`, an integer constrained to `[Lo, Hi]` whose behavior on overflow is a
policy. Write three policies, each with a `static int on_overflow(long long v, int lo, int hi)`:

- `Clamp`: return the nearest bound;
- `Wrap`: wrap around modulo the range size (`hi - lo + 1`), also for values below `lo`;
- `Reject`: throw `std::out_of_range`. The value must stay unchanged when the policy throws.

`Bounded` starts at `Lo` and provides `Bounded& operator+=(int)` and `int value() const`. `main` (given)
keeps `Bounded<0, 9, Clamp>`, `Bounded<0, 9, Wrap>` and `Bounded<0, 9, Reject>`, applies `add K` to all
three and prints `clamp=C wrap=W reject=R` (with `reject=!R` when it threw).

```cpp starter
#include <iostream>
#include <stdexcept>
#include <string>

struct Clamp {};
struct Wrap {};
struct Reject {};

template <int Lo, int Hi, class Policy>
class Bounded {
    int v_ = Lo;
public:
    Bounded& operator+=(int d) { v_ += d; return *this; }
    int value() const { return v_; }
};

int main() {
    Bounded<0, 9, Clamp> c;
    Bounded<0, 9, Wrap> w;
    Bounded<0, 9, Reject> r;
    std::string cmd;
    int k;
    while (std::cin >> cmd >> k) {
        c += k;
        w += k;
        bool threw = false;
        try { r += k; } catch (const std::out_of_range&) { threw = true; }
        std::cout << "clamp=" << c.value() << " wrap=" << w.value() << " reject=" << (threw ? "!" : "") << r.value() << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <stdexcept>
#include <string>

struct Clamp {
    static int on_overflow(long long v, int lo, int hi) { return v < lo ? lo : hi; }
};
struct Wrap {
    static int on_overflow(long long v, int lo, int hi) {
        long long range = static_cast<long long>(hi) - lo + 1;
        return static_cast<int>(lo + (((v - lo) % range) + range) % range);
    }
};
struct Reject {
    static int on_overflow(long long, int, int) { throw std::out_of_range("Bounded: out of range"); }
};

template <int Lo, int Hi, class Policy>
class Bounded {
    static_assert(Lo <= Hi);
    int v_ = Lo;
public:
    Bounded& operator+=(int d) {
        long long n = static_cast<long long>(v_) + d;
        v_ = (n < Lo || n > Hi) ? Policy::on_overflow(n, Lo, Hi) : static_cast<int>(n);   // assigned only if no throw
        return *this;
    }
    int value() const { return v_; }
};

int main() {
    Bounded<0, 9, Clamp> c;
    Bounded<0, 9, Wrap> w;
    Bounded<0, 9, Reject> r;
    std::string cmd;
    int k;
    while (std::cin >> cmd >> k) {
        c += k;
        w += k;
        bool threw = false;
        try { r += k; } catch (const std::out_of_range&) { threw = true; }
        std::cout << "clamp=" << c.value() << " wrap=" << w.value() << " reject=" << (threw ? "!" : "") << r.value() << '\n';
    }
}
```

```hint
Compute the new value in a `long long`, and call `Policy::on_overflow(n, Lo, Hi)` only when it's outside
the range. For `Reject`, the exception propagates out of the assignment's right-hand side before `v_` is
written.
```

```hint
For wrapping below `lo`, C++'s `%` can be negative: `((x % range) + range) % range` is always in
`[0, range)`.
```

```stdin
add 5
add 3
add 4
```

```expected
clamp=5 wrap=5 reject=5
clamp=8 wrap=8 reject=8
clamp=9 wrap=2 reject=!8
```

```stdin
add -1
add 25
add -13
add 0
```

```expected hidden
clamp=0 wrap=9 reject=!0
clamp=9 wrap=4 reject=!0
clamp=0 wrap=1 reject=!0
clamp=0 wrap=1 reject=0
```

```checks
must Policy\s*::\s*on_overflow :: Delegate overflow handling to the policy.
mustnot \bvirtual\b :: Policies are compile-time: no virtual functions.
```
:::

:::exercise Case-insensitive words {medium}
Write a character-traits policy `ci_traits` (derived from `std::char_traits<char>`, overriding `eq`,
`lt`, `compare` and `find`) and `using ci_string = std::basic_string<char, ci_traits>;`. Then use it with
standard containers, which pick up the policy automatically:

**Input:** words until `end`, then queries. **Output:**

- first `distinct: N` (the number of distinct words, ignoring case, using a `std::set<ci_string>`), then
  the distinct words in case-insensitive order, as **first spelled** in the input, on one line;
- for each query `has WORD`: `yes` or `no`;
- for each query `find TEXT IN`: the position of `TEXT` inside the word `IN`, ignoring case, or `-1`.

Print `ci_string`s with `.c_str()` (no `operator<<` exists for custom traits).

```cpp starter
#include <iostream>
#include <set>
#include <string>

int main() {
    std::string w;
    while (std::cin >> w && w != "end") {}
    std::cout << "distinct: 0\n\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <set>
#include <string>

struct ci_traits : std::char_traits<char> {
    static char up(char c) { return static_cast<char>(std::toupper(static_cast<unsigned char>(c))); }
    static bool eq(char a, char b) { return up(a) == up(b); }
    static bool lt(char a, char b) { return up(a) < up(b); }
    static int compare(const char* a, const char* b, std::size_t n) {
        for (std::size_t i = 0; i < n; ++i) {
            if (lt(a[i], b[i])) return -1;
            if (lt(b[i], a[i])) return 1;
        }
        return 0;
    }
    static const char* find(const char* s, std::size_t n, char c) {
        for (std::size_t i = 0; i < n; ++i)
            if (eq(s[i], c)) return s + i;
        return nullptr;
    }
};
using ci_string = std::basic_string<char, ci_traits>;

int main() {
    std::set<ci_string> words;
    std::string w;
    while (std::cin >> w && w != "end") words.insert(ci_string(w.c_str()));   // keeps the first spelling
    std::cout << "distinct: " << words.size() << '\n';
    bool first = true;
    for (const ci_string& s : words) {
        std::cout << (first ? "" : " ") << s.c_str();
        first = false;
    }
    std::cout << '\n';
    std::string q;
    while (std::cin >> q) {
        if (q == "has") {
            std::cin >> w;
            std::cout << (words.count(ci_string(w.c_str())) ? "yes" : "no") << '\n';
        } else if (q == "find") {
            std::string text, in;
            std::cin >> text >> in;
            auto pos = ci_string(in.c_str()).find(text.c_str());
            std::cout << (pos == ci_string::npos ? -1 : static_cast<long long>(pos)) << '\n';
        }
    }
}
```

```hint
`std::set<ci_string>` orders with `std::less<ci_string>`, which uses `operator<`, which uses
`ci_traits::compare`. So both ordering and "is this a duplicate?" ignore case, and `insert` keeps the
element that was there first.
```

```hint
Convert between the string types through `const char*`: `ci_string(w.c_str())`. They are different
types because their traits differ.
```

```stdin
Apple banana APPLE cherry Banana
end
has apple
has grape
find NAN banana
```

```expected
distinct: 3
Apple banana cherry
yes
no
2
```

```stdin
zeta Alpha alpha ALPHA beta Zeta
end
find z Pizza
find x box
find ALP alphabet
has BETA
```

```expected hidden
distinct: 3
Alpha beta zeta
2
2
0
yes
```

```checks
must char_traits\s*<\s*char\s*> :: Derive your traits from std::char_traits<char>.
must basic_string\s*<\s*char\s*,\s*ci_traits\s*> :: Define ci_string as basic_string<char, ci_traits>.
mustnot tolower\s*\(\s*\w+\s*\)\s*;|std::transform :: Let the traits policy handle case, instead of lowercasing the words.
```
:::
