---
title: Headers, ABI, Versioning and Compile-Time API Checks
summary: Self-contained, minimal headers and the One Definition Rule; what an ABI is and which changes break it; inline namespaces, [[deprecated]] and feature-test macros for evolving a library; and static_assert and concepts to check API contracts and layouts at compile time.
---

## Header hygiene

A header is included into many translation units, so everything in it is paid for (compile time,
coupling, ODR risk) many times. The rules:

- **Self-contained**: a header compiles on its own. Include what *it* uses; never rely on the includer
  having included `<string>` first. A common trick: make each `.cpp` include its own header **first**.
- **Minimal**: forward-declare instead of including when you only use pointers or references
  (`class Engine;`), use `<iosfwd>` instead of `<iostream>` for stream parameters, and move heavy
  includes to the `.cpp` (pImpl takes this to the extreme).
- **Guarded**: `#pragma once` (universally supported, not standard) or classic include guards
  (`#ifndef LIB_WIDGET_H` / `#define` / `#endif`).
- **No `using namespace` at file scope** in headers: it leaks into every includer and can silently change
  overload resolution there.
- **Nothing with internal linkage you don't mean**: a `static` function or an anonymous namespace in a
  header gives every translation unit its own copy (and its own `static` variables).

### The One Definition Rule

A function or variable with external linkage must be **defined exactly once** in the whole program,
except entities marked `inline` (and templates), which may be defined in every translation unit **as
long as all definitions are identical**. That's why functions defined in headers must be `inline` (or
templates, or class members defined in the class body, which are implicitly `inline`):

```cpp
// util.h
int twice(int x) { return 2 * x; }          // BAD: two .cpp files including this -> "multiple definition"
inline int thrice(int x) { return 3 * x; }  // OK: one definition per TU, merged by the linker
inline constexpr double pi = 3.14159;       // C++17 inline variable: one object program-wide
```

Violating "all definitions identical" (say, two headers defining different `struct Point` in the same
namespace, or a macro that changes an inline function's body between files) is **undefined behavior
with no diagnostic required**: the linker keeps one definition at random. Namespaces for your library
and consistent build flags are the defence.

## ABI: the contract between compiled binaries

The **API** is what source code sees: names, signatures, semantics. The **ABI** (application binary
interface) is what *compiled* code relies on: object sizes and layouts, member offsets, the order of
virtual functions in the vtable, calling conventions, symbol names (name mangling), and the code of
inline functions already inlined into callers.

If your library ships as a binary (a shared library, a plugin interface), changing the ABI without
recompiling every client means clients and library disagree about memory layout. That's not a compile
error; it's corrupted data and crashes.

| Change | API compatible? | ABI compatible? |
| --- | --- | --- |
| add a new non-virtual member function | yes | yes |
| add a new free function or class | yes | yes |
| add/remove/reorder **data members** | maybe | **no** (size and offsets change) |
| add a **virtual** function, or reorder virtuals | maybe | **no** (vtable layout changes) |
| change a parameter type (`int` to `long`) | maybe | **no** (mangled name changes) |
| change the body of an **inline** function or template | yes | **no** in practice (old copies are inlined into clients) |
| change a default argument | yes | old callers keep using the old default |
| change an enum's underlying values | maybe | **no** |

Techniques for ABI stability: **pImpl** (layout hidden behind one pointer), keeping implementation out of
headers, `extern "C"` interfaces (C has a simple, stable ABI), versioned symbols via **inline
namespaces**, and **static checks** on layouts (below). The standard library itself is extremely
reluctant to break ABI, which is why some known-suboptimal designs (such as `std::regex`'s performance
or `std::unordered_map`'s node layout) can't be fixed in place.

## Versioning with inline namespaces

An **inline namespace**'s members are also members of the enclosing namespace. That lets a library
version its symbols while users keep writing unversioned names:

```cpp run
#include <cmath>
#include <iostream>

namespace geo {
namespace v1 {                                    // old version, kept for compatibility
struct Point { double x, y; };
inline double distance(Point a, Point b) {        // Manhattan distance (the old behavior)
    return std::abs(a.x - b.x) + std::abs(a.y - b.y);
}
}

inline namespace v2 {                             // the current version: what geo:: means
struct Point { double x, y; };
inline double distance(Point a, Point b) {        // Euclidean distance
    return std::hypot(a.x - b.x, a.y - b.y);
}
}
}

int main() {
    geo::Point a{0, 0}, b{3, 4};                  // geo::Point is geo::v2::Point
    std::cout << geo::distance(a, b) << '\n';
    std::cout << geo::v1::distance({0, 0}, {3, 4}) << '\n';
}
```

```output
5
7
```

`geo::v2::Point` and `geo::v1::Point` are **different types with different mangled names**
(`geo::v2::distance(...)` in symbols). Code compiled against v1 keeps linking to v1's symbols, and
mixing the two by accident is a link or type error rather than silent corruption. libstdc++ uses this
(`std::__cxx11::basic_string`) to change `std::string`'s layout without breaking old binaries.

## Deprecation

`[[deprecated("reason")]]` marks an API as scheduled for removal: uses still compile but produce a
warning naming the replacement. It works on functions, classes, enums, enumerators, variables, aliases
and namespaces:

```cpp run warns
#include <iostream>

[[deprecated("use area(Size) instead")]] int area(int w, int h) { return w * h; }

struct Size { int w, h; };
int area(Size s) { return s.w * s.h; }

int main() {
    std::cout << area(2, 3) << '\n';             // warning: 'int area(int, int)' is deprecated: use area(Size) instead
    std::cout << area(Size{2, 3}) << '\n';
}
```

```output
6
6
```

A typical policy with **semantic versioning** (MAJOR.MINOR.PATCH): deprecate in a minor release, remove
in the next major release, never break API or ABI in a patch release.

## Feature-test macros

To adopt newer features without breaking older compilers, test for them. `__has_include(<header>)`
checks that a header exists; library feature macros such as `__cpp_lib_expected` (defined by the
library headers or `<version>`) say whether the feature is actually usable in the current language
mode:

```cpp run
#include <iostream>
#include <version>
#if __has_include(<expected>)
#include <expected>
#endif

int main() {
#if defined(__cpp_lib_expected)
    std::cout << "using std::expected\n";
#else
    std::cout << "using our own Result type\n";
#endif
    std::cout << "__cplusplus = " << __cplusplus << '\n';
}
```

```output
using our own Result type
__cplusplus = 202002
```

With `-std=c++20`, GCC 14 has an `<expected>` header but doesn't enable its contents, so test the
feature macro, not just the header. Language features have macros too: `__cpp_concepts`,
`__cpp_impl_coroutine`, `__cpp_deducing_this`.

## Compile-time API checks

Two kinds of checks belong in a library:

**1. Checks on your own types**, so an accidental layout or capability change fails the build instead
of breaking users:

```cpp
struct WireHeader {                      // sent over the network: layout is part of the protocol
    std::uint32_t length;
    std::uint16_t type;
    std::uint8_t flags;
    std::uint8_t version;
};
static_assert(sizeof(WireHeader) == 8, "WireHeader is part of the wire protocol");
static_assert(offsetof(WireHeader, type) == 4);
static_assert(std::is_trivially_copyable_v<WireHeader>, "must be memcpy-able");
static_assert(std::is_nothrow_move_constructible_v<Widget>, "Widget must stay cheap to put in vectors");
```

**2. Checks on types users give you**, so misuse fails **at the user's call** with a readable message
rather than deep inside your implementation. Concepts express the requirement in the interface;
`static_assert` with a message explains requirements concepts can't (or explains them better):

```cpp compile-error
#include <concepts>
#include <string>
#include <type_traits>

template <class T>
concept Serializer = requires(const T& s, const std::string& text) {
    { s.name() } -> std::convertible_to<std::string>;
    { s.encode(text) } -> std::same_as<std::string>;
};

template <Serializer S>
void register_serializer(const S&) {
    static_assert(std::is_nothrow_move_constructible_v<S>, "serializers are stored in a vector; make moves noexcept");
}

struct Json {
    std::string name() const { return "json"; }
    std::string encode(const std::string& t) const { return "{" + t + "}"; }
};
struct Broken {
    std::string name() const { return "broken"; }   // no encode()
};

int main() {
    register_serializer(Json{});     // fine
    register_serializer(Broken{});   // error: ... constraints not satisfied ... the required expression 's.encode(text)' is invalid
}
```

The error points at the call with `Broken` and names the missing expression, instead of failing on some
line inside `register_serializer` that happens to call `encode`.

:::quiz
A shared library adds a new `private` data member to a class exposed in its public header and ships
an update without changing the header's API. Clients are **not** recompiled. What happens?

- [ ] Nothing: private members aren't part of the interface.
- [ ] The dynamic linker refuses to load the library.
- [x] Undefined behavior: old clients allocate and access objects with the old size and offsets.
- [ ] Clients automatically see the new member as zero.

Private members still determine `sizeof` and member offsets, which are compiled into client code
(stack allocations, inline accessors). That's an ABI break; pImpl exists to prevent it.
:::

:::quiz
What does `inline namespace v2 { void f(); }` inside `namespace lib` achieve? (select all that apply)

- [x] `lib::f()` refers to `lib::v2::f()`.
- [x] The symbol's mangled name contains `v2`, so binaries built against another version don't silently link to it.
- [ ] It makes `f` an inline function.
- [ ] It prevents users from calling `lib::v2::f()` explicitly.

Inline namespaces make their members visible in the enclosing namespace while keeping the versioned
name in the type system and in symbol names. They have nothing to do with inline functions.
:::

:::exercise Versioned API with inline namespaces {easy}
A library's `text::slug(std::string_view)` changed behavior. Write both versions in `namespace text`:

- `text::v1::slug`: lower-cases letters and replaces each space with `-` (other characters unchanged),
- `text::v2::slug` (the **inline** namespace, so it's what `text::slug` means): lower-cases letters,
  keeps letters and digits, turns every run of other characters into a single `-`, and strips `-` at
  both ends.

**Input:** lines of text. **Output:** for each line, `v1: ...` and `v2: ...`, the second obtained by
calling the unversioned `text::slug`.

```cpp starter
#include <cctype>
#include <iostream>
#include <string>
#include <string_view>

namespace text {
// TODO: v1 and inline v2
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "v1: " << line << '\n';
        std::cout << "v2: " << line << '\n';
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>
#include <string_view>

namespace text {
namespace v1 {
inline std::string slug(std::string_view s) {
    std::string out;
    for (char c : s) {
        if (c == ' ') out += '-';
        else out += static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    }
    return out;
}
}

inline namespace v2 {
inline std::string slug(std::string_view s) {
    std::string out;
    bool pending_dash = false;
    for (char c : s) {
        unsigned char u = static_cast<unsigned char>(c);
        if (std::isalnum(u)) {
            if (pending_dash && !out.empty()) out += '-';
            pending_dash = false;
            out += static_cast<char>(std::tolower(u));
        } else {
            pending_dash = true;
        }
    }
    return out;
}
}
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "v1: " << text::v1::slug(line) << '\n';
        std::cout << "v2: " << text::slug(line) << '\n';
    }
}
```

```hint
`namespace text { namespace v1 { ... } inline namespace v2 { ... } }`. Only one inline namespace per
enclosing namespace can be "the current version", or unqualified calls become ambiguous.
```

```hint
For v2, remember that a separator is *pending* when you skip a non-alphanumeric character, and emit
the `-` only when the next letter or digit arrives (and only if something was already written).
```

```stdin
Hello World
  C++ 20: Ranges & Views!  
```

```expected
v1: hello-world
v2: hello-world
v1: --c++-20:-ranges-&-views!--
v2: c-20-ranges-views
```

```stdin
already-a-slug
!!!
```

```expected hidden
v1: already-a-slug
v2: already-a-slug
v1: !!!
v2: 
```

```checks
must inline\s+namespace\s+v2 :: Make v2 the inline namespace.
must namespace\s+v1 :: Keep v1 as a regular nested namespace.
must text::slug\s*\( :: Call the unversioned text::slug for v2.
```
:::

:::exercise A concept-checked codec registry {medium}
Define a concept `Codec` for types `C` that provide:

- `static constexpr std::string_view name` (any expression `C::name` convertible to `std::string_view`),
- `std::string encode(std::string_view) const` and `std::string decode(std::string_view) const`.

Write `template <Codec C> void add_codec(C codec)` that also `static_assert`s that `C` is nothrow move
constructible (with a message), and stores the codec type-erased (for example as two `std::function`s)
in a registry keyed by name. Implement two codecs:

- `Reverse` (`name = "reverse"`): reverses the text (decode is the same),
- `Caesar` (`name = "caesar"`, member `int shift`): shifts lowercase letters forward by `shift` (wrapping
  `z` to `a`) on encode and backward on decode; other characters unchanged. Register it with shift `3`.

**Input:** lines `encode NAME TEXT` or `decode NAME TEXT` (`TEXT` is one word). **Output:** the result,
or `unknown codec NAME`.

```cpp starter
#include <concepts>
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <string_view>
#include <type_traits>

int main() {
    std::string op, name, text;
    while (std::cin >> op >> name >> text) {
        std::cout << "unknown codec " << name << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <concepts>
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>

template <class C>
concept Codec = requires(const C& c, std::string_view s) {
    { C::name } -> std::convertible_to<std::string_view>;
    { c.encode(s) } -> std::same_as<std::string>;
    { c.decode(s) } -> std::same_as<std::string>;
};

struct Entry {
    std::function<std::string(std::string_view)> encode, decode;
};
std::map<std::string, Entry, std::less<>> registry;

template <Codec C>
void add_codec(C codec) {
    static_assert(std::is_nothrow_move_constructible_v<C>, "codecs must be nothrow move constructible");
    registry[std::string(C::name)] = Entry{
        [codec](std::string_view s) { return codec.encode(s); },
        [codec](std::string_view s) { return codec.decode(s); },
    };
}

struct Reverse {
    static constexpr std::string_view name = "reverse";
    std::string encode(std::string_view s) const { return std::string(s.rbegin(), s.rend()); }
    std::string decode(std::string_view s) const { return encode(s); }
};

struct Caesar {
    static constexpr std::string_view name = "caesar";
    int shift = 0;
    std::string apply(std::string_view s, int k) const {
        std::string out(s);
        for (char& c : out)
            if (c >= 'a' && c <= 'z') c = static_cast<char>('a' + ((c - 'a' + k) % 26 + 26) % 26);
        return out;
    }
    std::string encode(std::string_view s) const { return apply(s, shift); }
    std::string decode(std::string_view s) const { return apply(s, -shift); }
};

static_assert(Codec<Reverse> && Codec<Caesar>);

int main() {
    add_codec(Reverse{});
    add_codec(Caesar{3});
    std::string op, name, text;
    while (std::cin >> op >> name >> text) {
        auto it = registry.find(name);
        if (it == registry.end()) {
            std::cout << "unknown codec " << name << '\n';
            continue;
        }
        std::cout << (op == "encode" ? it->second.encode(text) : it->second.decode(text)) << '\n';
    }
}
```

```hint
A requires-expression can check a static member: `{ C::name } -> std::convertible_to<std::string_view>;`
and member calls on a `const C&` parameter: `{ c.encode(s) } -> std::same_as<std::string>;`.
```

```hint
Type erasure with lambdas: capture the codec by value in two lambdas and store them in
`std::function<std::string(std::string_view)>` members of a map entry.
```

```stdin
encode reverse hello
encode caesar xyzzy
decode caesar abccb
decode rot13 hi
```

```expected
olleh
abccb
xyzzy
unknown codec rot13
```

```stdin
decode reverse a
encode caesar Hello-World
```

```expected hidden
a
Hhoor-Wruog
```

```checks
must concept\s+Codec :: Define the Codec concept.
must template\s*<\s*Codec\s+\w+\s*> :: Constrain add_codec with the concept.
must static_assert\s*\(\s*std::is_nothrow_move_constructible_v :: static_assert the move requirement.
```
:::

:::exercise Freeze the wire layout {medium}
`PacketHeader` is sent over the network as raw bytes, so its layout is part of the protocol. With its
current member order the compiler inserts padding and it is 12 bytes; the protocol says it is **8**:
`length` (4 bytes) at offset 0, `type` (2 bytes) at offset 4, `flags` (1 byte) at offset 6, `version`
(1 byte) at offset 7.

Reorder the members to match, and add `static_assert`s for `sizeof == 8`, each member's `offsetof`,
and `std::is_trivially_copyable_v`. `main` (given) fills a header from input, copies it into a byte array
with `std::memcpy`, and prints the size and bytes.

**Input:** `length type flags version`. **Output:** `size S` and the bytes in hex (little-endian
machine), as printed by `main`.

```cpp starter
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <type_traits>

struct PacketHeader {
    std::uint8_t flags;
    std::uint32_t length;
    std::uint8_t version;
    std::uint16_t type;
};

int main() {
    unsigned length, type, flags, version;
    std::cin >> length >> type >> flags >> version;
    PacketHeader h{};
    h.length = length;
    h.type = static_cast<std::uint16_t>(type);
    h.flags = static_cast<std::uint8_t>(flags);
    h.version = static_cast<std::uint8_t>(version);
    unsigned char bytes[sizeof(PacketHeader)];
    std::memcpy(bytes, &h, sizeof h);
    std::cout << "size " << sizeof(PacketHeader) << '\n';
    for (std::size_t i = 0; i < sizeof bytes; ++i) std::printf("%02x%s", bytes[i], i + 1 < sizeof bytes ? " " : "\n");
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <type_traits>

struct PacketHeader {
    std::uint32_t length;
    std::uint16_t type;
    std::uint8_t flags;
    std::uint8_t version;
};

static_assert(sizeof(PacketHeader) == 8, "PacketHeader is part of the wire protocol");
static_assert(offsetof(PacketHeader, length) == 0);
static_assert(offsetof(PacketHeader, type) == 4);
static_assert(offsetof(PacketHeader, flags) == 6);
static_assert(offsetof(PacketHeader, version) == 7);
static_assert(std::is_trivially_copyable_v<PacketHeader>, "headers are memcpy'd");

int main() {
    unsigned length, type, flags, version;
    std::cin >> length >> type >> flags >> version;
    PacketHeader h{};
    h.length = length;
    h.type = static_cast<std::uint16_t>(type);
    h.flags = static_cast<std::uint8_t>(flags);
    h.version = static_cast<std::uint8_t>(version);
    unsigned char bytes[sizeof(PacketHeader)];
    std::memcpy(bytes, &h, sizeof h);
    std::cout << "size " << sizeof(PacketHeader) << '\n';
    for (std::size_t i = 0; i < sizeof bytes; ++i) std::printf("%02x%s", bytes[i], i + 1 < sizeof bytes ? " " : "\n");
}
```

```hint
Members are laid out in declaration order, each aligned to its own alignment. Ordering them from the
largest alignment to the smallest (4, 2, 1, 1) leaves no holes.
```

```hint
`offsetof(PacketHeader, type)` (from `<cstddef>`) is a constant expression, so it can go straight into
`static_assert`.
```

```stdin
258 7 1 2
```

```expected
size 8
02 01 00 00 07 00 01 02
```

```stdin
4294967295 65535 255 255
```

```expected hidden
size 8
ff ff ff ff ff ff ff ff
```

```stdin
0 0 0 0
```

```expected hidden
size 8
00 00 00 00 00 00 00 00
```

```checks
must static_assert\s*\(\s*sizeof\s*\(\s*PacketHeader\s*\)\s*==\s*8 :: static_assert the size.
must offsetof\s*\(\s*PacketHeader\s*,\s*type\s*\) :: static_assert the offset of type.
must is_trivially_copyable_v :: static_assert trivial copyability.
```
:::
