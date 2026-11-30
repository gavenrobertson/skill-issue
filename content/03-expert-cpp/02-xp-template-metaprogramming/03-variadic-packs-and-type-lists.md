---
title: Variadic Packs, Index Sequences and Type Lists
summary: Pack expansion as patterns, evaluation order traps, indexing into packs, std::index_sequence and tuple iteration, compile-time loops, and type lists with algorithms like contains, transform and filter.
---

## Expansion is a pattern

Foundations covered parameter packs and fold expressions. The expert view: `...` after an expression or
type is a **pattern** that is stamped out once per pack element, and the pattern can be as large as you
like. Where the `...` goes decides what gets repeated:

| You write | It expands to (for `args = a, b, c`) |
| --- | --- |
| `f(args...)` | `f(a, b, c)` |
| `f(g(args)...)` | `f(g(a), g(b), g(c))` |
| `f(g(args...))` | `f(g(a, b, c))` |
| `f(g(args, 10)...)` | `f(g(a, 10), g(b, 10), g(c, 10))` |
| `f(h(args) + args...)` | `f(h(a) + a, h(b) + b, h(c) + c)` |
| `std::forward<Ts>(args)...` | one cast per element: the type pack and value pack expand **in lockstep** |
| `std::tuple<std::vector<Ts>...>` | `std::tuple<std::vector<A>, std::vector<B>, std::vector<C>>` |
| `struct X : Base<Ts>... {}` | inherits from `Base<A>`, `Base<B>`, `Base<C>` |
| `using Base<Ts>::operator()...;` | brings every base's `operator()` into scope (C++17) |
| `[...xs = std::move(args)] {}` | a lambda capturing each argument by move (C++20) |

When a pattern mentions **two** packs, they expand together and must have the same length:
`std::pair<Ts, Us>...` pairs them up element by element, and a length mismatch is a compile error.

### Order of evaluation

`f(g(args)...)` produces function arguments, and the order in which function arguments are evaluated is
**unspecified**. If `g` has side effects (printing, reading input, incrementing a counter), the order can
differ between compilers. Two expansions are guaranteed left to right:

- a **braced initializer list**: `std::vector<int>{g(args)...}`, `int dummy[] = {(g(args), 0)...};`
- a **comma fold**: `(g(args), ...);`

```cpp run
#include <iostream>
#include <string>
#include <vector>

int counter = 0;
int tick(const std::string& name) {
    std::cout << name << "=" << counter << ' ';
    return counter++;
}

template <typename... Ts>
std::vector<int> ordered(const Ts&... names) {
    return std::vector<int>{tick(names)...};   // braced: left to right, guaranteed
}

template <typename... Ts>
void each(const Ts&... names) {
    (tick(names), ...);                        // comma fold: left to right, guaranteed
    std::cout << '\n';
}

int main() {
    auto v = ordered(std::string("a"), std::string("b"), std::string("c"));
    std::cout << "| sum " << v[0] + v[1] + v[2] << '\n';
    each(std::string("x"), std::string("y"));
}
```

```output
a=0 b=1 c=2 | sum 3
x=3 y=4
```

## Indexing into a pack

C++26 adds direct pack indexing, `Ts...[I]` and `args...[I]`. In C++20 you go through a tuple:

- the `I`-th **type**: `std::tuple_element_t<I, std::tuple<Ts...>>`;
- the `I`-th **value**: `std::get<I>(std::forward_as_tuple(args...))`. `forward_as_tuple` builds a tuple
  of **references** (`T&` for lvalues, `T&&` for rvalues), so nothing is copied and the result keeps the
  argument's category.

```cpp
template <std::size_t I, typename... Ts>
decltype(auto) nth(Ts&&... args) {
    return std::get<I>(std::forward_as_tuple(std::forward<Ts>(args)...));
}

int x = 1;
nth<0>(x, 2.5) = 7;   // nth returns int&: x is now 7
```

## `std::index_sequence`: a pack of indices

Many tasks need the indices `0, 1, ..., N-1` as a pack, so a pattern can use them: iterating a tuple,
reversing it, zipping two of them. `std::index_sequence<I...>` (in `<utility>`) is an empty type that
carries such a pack, `std::make_index_sequence<N>` produces `std::index_sequence<0, ..., N-1>`, and
`std::index_sequence_for<Ts...>` is `make_index_sequence<sizeof...(Ts)>`.

The idiom: pass an `index_sequence` object to a helper whose template parameters **deduce** the pack. In
C++20 the helper can be a lambda with an explicit template parameter list, called on the spot:

```cpp run
#include <cstddef>
#include <iostream>
#include <string>
#include <tuple>
#include <utility>

// Classic helper function: deduces I... from the index_sequence argument.
template <typename Tuple, std::size_t... I>
void print_impl(const Tuple& t, std::index_sequence<I...>) {
    ((std::cout << (I == 0 ? "" : ", ") << std::get<I>(t)), ...);
    std::cout << '\n';
}

template <typename... Ts>
void print(const std::tuple<Ts...>& t) {
    print_impl(t, std::index_sequence_for<Ts...>{});
}

template <typename... Ts>
auto reversed(const std::tuple<Ts...>& t) {
    constexpr std::size_t N = sizeof...(Ts);
    return [&]<std::size_t... I>(std::index_sequence<I...>) {    // C++20 template lambda
        return std::make_tuple(std::get<N - 1 - I>(t)...);
    }(std::make_index_sequence<N>{});
}

template <typename F, typename... Ts>
auto transform(const std::tuple<Ts...>& t, F f) {
    return std::apply([&](const auto&... xs) { return std::make_tuple(f(xs)...); }, t);
}

int main() {
    std::tuple<int, std::string, double> t{1, "two", 3.5};
    print(t);
    print(reversed(t));
    print(transform(t, [](const auto& x) { return sizeof(x); }));
}
```

```output
1, two, 3.5
3.5, two, 1
4, 32, 8
```

`std::apply(f, tuple)` calls `f` with the tuple's elements as arguments, which is the simplest way to
"unpack" a tuple when you don't need the indices themselves. (The `32` is `sizeof(std::string)` in
libstdc++; it differs between standard libraries.)

### A compile-time `for` loop

The same trick gives you a loop whose counter is a **constant expression** in each iteration, usable as a
template argument. Pass each index wrapped in `std::integral_constant`, whose value is part of its type:

```cpp run
#include <array>
#include <cstddef>
#include <iostream>
#include <type_traits>
#include <utility>

template <std::size_t N, typename F>
void static_for(F&& f) {
    [&]<std::size_t... I>(std::index_sequence<I...>) {
        (f(std::integral_constant<std::size_t, I>{}), ...);
    }(std::make_index_sequence<N>{});
}

int main() {
    std::array<int, 4> a{10, 20, 30, 40};
    static_for<4>([&](auto i) {
        // decltype(i)::value is a constant expression, so std::get<i> works (i converts to size_t).
        std::cout << "a[" << i << "] = " << std::get<i>(a) << '\n';
    });
}
```

```output
a[0] = 10
a[1] = 20
a[2] = 30
a[3] = 40
```

## Type lists

A **type list** is an empty class template whose only job is to hold a pack of types, so it can be named,
passed around and pattern-matched:

```cpp
template <typename... Ts> struct type_list {};
```

Algorithms on it are metafunctions. Each one unpacks the list with a partial specialization and builds a
result, often with a fold or a pack expansion instead of recursion:

```cpp run
#include <cstddef>
#include <iostream>
#include <string>
#include <tuple>
#include <type_traits>

template <typename... Ts> struct type_list {};

// size
template <typename L> struct size;
template <typename... Ts> struct size<type_list<Ts...>> : std::integral_constant<std::size_t, sizeof...(Ts)> {};

// contains: a fold over ||
template <typename L, typename T> struct contains;
template <typename... Ts, typename T>
struct contains<type_list<Ts...>, T> : std::bool_constant<(std::is_same_v<T, Ts> || ...)> {};

// push_front
template <typename L, typename T> struct push_front;
template <typename... Ts, typename T> struct push_front<type_list<Ts...>, T> { using type = type_list<T, Ts...>; };

// transform: apply a metafunction (a template template parameter) to every element
template <typename L, template <typename> class F> struct transform;
template <typename... Ts, template <typename> class F>
struct transform<type_list<Ts...>, F> { using type = type_list<typename F<Ts>::type...>; };

// concat of any number of lists, then filter = concat of "either <T> or <>" for each element
template <typename... Ls> struct concat { using type = type_list<>; };
template <typename... Ts> struct concat<type_list<Ts...>> { using type = type_list<Ts...>; };
template <typename... As, typename... Bs, typename... Rest>
struct concat<type_list<As...>, type_list<Bs...>, Rest...> : concat<type_list<As..., Bs...>, Rest...> {};

template <typename L, template <typename> class Pred> struct filter;
template <typename... Ts, template <typename> class Pred>
struct filter<type_list<Ts...>, Pred>
    : concat<std::conditional_t<Pred<Ts>::value, type_list<Ts>, type_list<>>...> {};

// rename_list: turn type_list<Ts...> into any other variadic template, e.g. std::tuple<Ts...>
template <typename L, template <typename...> class To> struct rename_list;
template <typename... Ts, template <typename...> class To> struct rename_list<type_list<Ts...>, To> { using type = To<Ts...>; };

using L = type_list<int, double, std::string, char>;
static_assert(size<L>::value == 4);
static_assert(contains<L, std::string>::value && !contains<L, float>::value);
static_assert(std::is_same_v<push_front<L, bool>::type, type_list<bool, int, double, std::string, char>>);
static_assert(std::is_same_v<transform<type_list<int, char>, std::add_pointer>::type, type_list<int*, char*>>);
static_assert(std::is_same_v<filter<L, std::is_arithmetic>::type, type_list<int, double, char>>);

int main() {
    using Tuple = rename_list<filter<L, std::is_arithmetic>::type, std::tuple>::type;   // std::tuple<int, double, char>
    Tuple t{1, 2.5, 'z'};
    std::cout << std::tuple_size_v<Tuple> << ' ' << std::get<2>(t) << '\n';
}
```

```output
3 z
```

`filter` is worth studying: instead of recursing element by element, it maps every element to a list of
zero or one types and concatenates them all at once. Thinking "map, then flatten" leads to shallow
instantiation depth and fast compiles. For real projects, Boost.Mp11 provides all of these algorithms
(`mp_size`, `mp_contains`, `mp_transform`, `mp_filter`, `mp_rename`, ...), but writing them once is the
best way to learn to read such code.

:::quiz
`template <class... Ts> void f(Ts... xs) { g(h(xs)...); }` is called as `f(1, 2, 3)`, and `h` prints its
argument. What does the program print?

- [ ] always `123`
- [ ] always `321`
- [x] the order of the three prints is unspecified
- [ ] nothing: `h(xs)...` calls `h` once with all three values

`g(h(xs)...)` expands to `g(h(1), h(2), h(3))`: three function arguments, whose evaluation order is
unspecified (GCC often evaluates them right to left, Clang left to right). Use a braced list or a comma
fold when order matters.
:::

:::quiz
What is `std::tuple_size_v<decltype(std::forward_as_tuple(a, 2, std::move(s)))>` and what are the element
types, given `int a; std::string s;`?

- [ ] 3 elements: `int, int, std::string`
- [x] 3 elements: `int&, int&&, std::string&&`
- [ ] 3 elements: `int&, const int&, std::string&`
- [ ] 2 elements, because `2` is a temporary

`forward_as_tuple` keeps each argument's value category as a reference type: lvalues become `T&`, rvalues
(including the temporary `2`) become `T&&`. That's what makes it a zero-copy way to index into a pack,
but don't store such a tuple beyond the full-expression if it references temporaries.
:::

:::exercise Pick an argument {easy}
Write two variadic function templates that **perfectly forward** a chosen argument:

- `template <std::size_t I, typename... Ts> decltype(auto) nth(Ts&&... args)` returns the `I`-th argument;
- `template <typename... Ts> decltype(auto) last(Ts&&... args)` returns the last one.

For lvalue arguments they must return **references**, so `nth<1>(a, b, c) = x;` assigns to `b`. Use
`std::forward_as_tuple` and `std::get`.

`main` (given) reads two ints `i j`, three words `a b c` and a double `d`, then runs commands:

| Command | Code |
| --- | --- |
| `nth K` | prints `nth<K>(i, a, d)` |
| `last` | prints `last(i, a, d)` |
| `set WORD` | `nth<1>(a, b, c) = WORD;` |
| `inc` | `++last(i, j);` |
| `show` | prints `i j a b c d` |

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>
#include <tuple>
#include <utility>

template <std::size_t I, typename T, typename... Ts>
T& nth(T& first, Ts&&...) {   // TODO: any argument, any category
    return first;
}

template <typename T, typename... Ts>
T& last(T& first, Ts&&...) {  // TODO
    return first;
}

int main() {
    int i, j;
    std::string a, b, c;
    double d;
    std::cin >> i >> j >> a >> b >> c >> d;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "nth") {
            int k;
            std::cin >> k;
            if (k == 0) std::cout << nth<0>(i, a, d) << '\n';
            else if (k == 1) std::cout << nth<1>(i, a, d) << '\n';
            else std::cout << nth<2>(i, a, d) << '\n';
        } else if (cmd == "last") {
            std::cout << last(i, a, d) << '\n';
        } else if (cmd == "set") {
            std::string w;
            std::cin >> w;
            nth<1>(a, b, c) = w;
        } else if (cmd == "inc") {
            ++last(i, j);
        } else if (cmd == "show") {
            std::cout << i << ' ' << j << ' ' << a << ' ' << b << ' ' << c << ' ' << d << '\n';
        }
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>
#include <tuple>
#include <utility>

template <std::size_t I, typename... Ts>
decltype(auto) nth(Ts&&... args) {
    static_assert(I < sizeof...(Ts), "index out of range");
    return std::get<I>(std::forward_as_tuple(std::forward<Ts>(args)...));
}

template <typename... Ts>
decltype(auto) last(Ts&&... args) {
    return nth<sizeof...(Ts) - 1>(std::forward<Ts>(args)...);
}

int main() {
    int i, j;
    std::string a, b, c;
    double d;
    std::cin >> i >> j >> a >> b >> c >> d;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "nth") {
            int k;
            std::cin >> k;
            if (k == 0) std::cout << nth<0>(i, a, d) << '\n';
            else if (k == 1) std::cout << nth<1>(i, a, d) << '\n';
            else std::cout << nth<2>(i, a, d) << '\n';
        } else if (cmd == "last") {
            std::cout << last(i, a, d) << '\n';
        } else if (cmd == "set") {
            std::string w;
            std::cin >> w;
            nth<1>(a, b, c) = w;
        } else if (cmd == "inc") {
            ++last(i, j);
        } else if (cmd == "show") {
            std::cout << i << ' ' << j << ' ' << a << ' ' << b << ' ' << c << ' ' << d << '\n';
        }
    }
}
```

```hint
`std::forward_as_tuple(std::forward<Ts>(args)...)` is a tuple of references; `std::get<I>` on that rvalue
tuple returns the `I`-th reference with its category intact. `decltype(auto)` returns exactly that type.
```

```hint
`last` is `nth<sizeof...(Ts) - 1>`, forwarding the arguments again.
```

```stdin
5 6 x y z 2.5
nth 0
nth 1
nth 2
last
```

```expected
5
x
2.5
2.5
```

```stdin
1 2 red green blue 0.5
set bee
inc
inc
show
nth 1
```

```expected hidden
1 4 red bee blue 0.5
red
```

```checks
must forward_as_tuple :: Index into the pack with std::forward_as_tuple and std::get.
must decltype\s*\(\s*auto\s*\) :: Return decltype(auto) so references are preserved.
```
:::

:::exercise Print and reverse a tuple {medium}
Write, using `std::index_sequence` (not `std::apply`):

- `void print_tuple(const std::tuple<Ts...>& t)` that prints `(e1, e2, ...)` and a newline, with
  `std::string` elements in double quotes and `char` elements in single quotes; an empty tuple prints `()`;
- `auto reverse_tuple(const std::tuple<Ts...>& t)` returning a new tuple with the elements in reverse
  order (and reversed types).

`main` (given) reads an `int`, a word, a `double` and a `char`, and prints several tuples built from them
and their reversals.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>
#include <tuple>
#include <type_traits>
#include <utility>

template <typename... Ts>
void print_tuple(const std::tuple<Ts...>&) {
    std::cout << "()\n";
}

template <typename... Ts>
auto reverse_tuple(const std::tuple<Ts...>& t) {
    return t;
}

int main() {
    int i;
    std::string s;
    double d;
    char c;
    std::cin >> i >> s >> d >> c;
    auto t = std::make_tuple(i, s, d, c);
    print_tuple(t);
    print_tuple(reverse_tuple(t));
    print_tuple(std::make_tuple(s));
    print_tuple(reverse_tuple(std::make_tuple(c, i)));
    print_tuple(std::tuple<>{});
    print_tuple(reverse_tuple(reverse_tuple(t)));
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>
#include <tuple>
#include <type_traits>
#include <utility>

template <typename T>
void print_one(const T& x) {
    if constexpr (std::is_same_v<T, std::string>) std::cout << '"' << x << '"';
    else if constexpr (std::is_same_v<T, char>) std::cout << '\'' << x << '\'';
    else std::cout << x;
}

template <typename... Ts, std::size_t... I>
void print_impl(const std::tuple<Ts...>& t, std::index_sequence<I...>) {
    std::cout << '(';
    ((std::cout << (I == 0 ? "" : ", "), print_one(std::get<I>(t))), ...);
    std::cout << ")\n";
}

template <typename... Ts>
void print_tuple(const std::tuple<Ts...>& t) {
    print_impl(t, std::index_sequence_for<Ts...>{});
}

template <typename... Ts, std::size_t... I>
auto reverse_impl(const std::tuple<Ts...>& t, std::index_sequence<I...>) {
    constexpr std::size_t N = sizeof...(Ts);
    return std::tuple<std::tuple_element_t<N - 1 - I, std::tuple<Ts...>>...>(std::get<N - 1 - I>(t)...);
}

template <typename... Ts>
auto reverse_tuple(const std::tuple<Ts...>& t) {
    return reverse_impl(t, std::index_sequence_for<Ts...>{});
}

int main() {
    int i;
    std::string s;
    double d;
    char c;
    std::cin >> i >> s >> d >> c;
    auto t = std::make_tuple(i, s, d, c);
    print_tuple(t);
    print_tuple(reverse_tuple(t));
    print_tuple(std::make_tuple(s));
    print_tuple(reverse_tuple(std::make_tuple(c, i)));
    print_tuple(std::tuple<>{});
    print_tuple(reverse_tuple(reverse_tuple(t)));
}
```

```hint
Forward to a helper taking `std::index_sequence<I...>` and expand a comma fold over `I`. Print the
separator only when `I != 0`.
```

```hint
For the reversal, the `k`-th element of the result is element `N - 1 - k` of the input, for types
(`std::tuple_element_t<N - 1 - I, std::tuple<Ts...>>`) and values (`std::get<N - 1 - I>(t)`) alike.
`std::make_tuple(std::get<N - 1 - I>(t)...)` also works.
```

```stdin
7 word 1.5 x
```

```expected
(7, "word", 1.5, 'x')
('x', 1.5, "word", 7)
("word")
(7, 'x')
()
(7, "word", 1.5, 'x')
```

```stdin
-3 a 0 ?
```

```expected hidden
(-3, "a", 0, '?')
('?', 0, "a", -3)
("a")
(-3, '?')
()
(-3, "a", 0, '?')
```

```checks
must index_sequence :: Use std::index_sequence to get the indices as a pack.
mustnot std::apply :: Use index sequences rather than std::apply for this one.
```
:::

:::exercise Type list toolkit {medium}
Implement these metafunctions over `template <typename... Ts> struct type_list {};`:

| Metafunction | Result |
| --- | --- |
| `size_v<L>` | number of types |
| `contains_v<L, T>` | whether `T` is in `L` |
| `index_of_v<L, T>` | 0-based index of the **first** `T` in `L`, or `size_v<L>` if absent |
| `push_back_t<L, T>` | `L` with `T` appended |
| `reverse_t<L>` | `L` reversed |
| `front_t<L>` | the first type (only used on non-empty lists) |

`main` (given) has a printer that spells a list as `[int, char]`, and answers queries read from the input
about a fixed list `Fruits = type_list<int, double, char, int, bool>` and the empty list.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>
#include <type_traits>

template <typename... Ts> struct type_list {};

template <typename L> constexpr std::size_t size_v = 0;
template <typename L, typename T> constexpr bool contains_v = false;
template <typename L, typename T> constexpr std::size_t index_of_v = 0;
template <typename L, typename T> using push_back_t = L;
template <typename L> using reverse_t = L;
template <typename L> using front_t = int;

template <typename T> const char* name();
template <> const char* name<int>() { return "int"; }
template <> const char* name<double>() { return "double"; }
template <> const char* name<char>() { return "char"; }
template <> const char* name<bool>() { return "bool"; }
template <> const char* name<float>() { return "float"; }

template <typename... Ts>
std::string spell(type_list<Ts...>) {
    std::string out = "[";
    ((out += (out.size() > 1 ? ", " : ""), out += name<Ts>()), ...);
    return out + "]";
}

using Fruits = type_list<int, double, char, int, bool>;
using Empty = type_list<>;

int main() {
    std::string q;
    while (std::cin >> q) {
        std::cout << q << ": ";
        if (q == "size") std::cout << size_v<Fruits>;
        else if (q == "size-empty") std::cout << size_v<Empty>;
        else if (q == "has-char") std::cout << contains_v<Fruits, char>;
        else if (q == "has-float") std::cout << contains_v<Fruits, float>;
        else if (q == "has-empty") std::cout << contains_v<Empty, int>;
        else if (q == "index-int") std::cout << index_of_v<Fruits, int>;
        else if (q == "index-bool") std::cout << index_of_v<Fruits, bool>;
        else if (q == "index-float") std::cout << index_of_v<Fruits, float>;
        else if (q == "push") std::cout << spell(push_back_t<Fruits, float>{});
        else if (q == "push-empty") std::cout << spell(push_back_t<Empty, float>{});
        else if (q == "reverse") std::cout << spell(reverse_t<Fruits>{});
        else if (q == "reverse-empty") std::cout << spell(reverse_t<Empty>{});
        else if (q == "front") std::cout << name<front_t<reverse_t<Fruits>>>();
        std::cout << '\n';
    }
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <string>
#include <type_traits>

template <typename... Ts> struct type_list {};

template <typename L> struct size;
template <typename... Ts> struct size<type_list<Ts...>> : std::integral_constant<std::size_t, sizeof...(Ts)> {};
template <typename L> constexpr std::size_t size_v = size<L>::value;

template <typename L, typename T> struct contains;
template <typename... Ts, typename T>
struct contains<type_list<Ts...>, T> : std::bool_constant<(std::is_same_v<T, Ts> || ...)> {};
template <typename L, typename T> constexpr bool contains_v = contains<L, T>::value;

template <typename L, typename T> struct index_of;
template <typename T> struct index_of<type_list<>, T> : std::integral_constant<std::size_t, 0> {};
template <typename T, typename... Rest>
struct index_of<type_list<T, Rest...>, T> : std::integral_constant<std::size_t, 0> {};
template <typename Head, typename... Rest, typename T>
struct index_of<type_list<Head, Rest...>, T>
    : std::integral_constant<std::size_t, 1 + index_of<type_list<Rest...>, T>::value> {};
template <typename L, typename T> constexpr std::size_t index_of_v = index_of<L, T>::value;

template <typename L, typename T> struct push_back;
template <typename... Ts, typename T> struct push_back<type_list<Ts...>, T> { using type = type_list<Ts..., T>; };
template <typename L, typename T> using push_back_t = typename push_back<L, T>::type;

template <typename L> struct reverse;
template <> struct reverse<type_list<>> { using type = type_list<>; };
template <typename Head, typename... Rest>
struct reverse<type_list<Head, Rest...>> : push_back<typename reverse<type_list<Rest...>>::type, Head> {};
template <typename L> using reverse_t = typename reverse<L>::type;

template <typename L> struct front;
template <typename Head, typename... Rest> struct front<type_list<Head, Rest...>> { using type = Head; };
template <typename L> using front_t = typename front<L>::type;

template <typename T> const char* name();
template <> const char* name<int>() { return "int"; }
template <> const char* name<double>() { return "double"; }
template <> const char* name<char>() { return "char"; }
template <> const char* name<bool>() { return "bool"; }
template <> const char* name<float>() { return "float"; }

template <typename... Ts>
std::string spell(type_list<Ts...>) {
    std::string out = "[";
    ((out += (out.size() > 1 ? ", " : ""), out += name<Ts>()), ...);
    return out + "]";
}

using Fruits = type_list<int, double, char, int, bool>;
using Empty = type_list<>;

static_assert(index_of_v<Fruits, int> == 0 && index_of_v<Fruits, float> == 5);
static_assert(std::is_same_v<reverse_t<type_list<int, char>>, type_list<char, int>>);

int main() {
    std::string q;
    while (std::cin >> q) {
        std::cout << q << ": ";
        if (q == "size") std::cout << size_v<Fruits>;
        else if (q == "size-empty") std::cout << size_v<Empty>;
        else if (q == "has-char") std::cout << contains_v<Fruits, char>;
        else if (q == "has-float") std::cout << contains_v<Fruits, float>;
        else if (q == "has-empty") std::cout << contains_v<Empty, int>;
        else if (q == "index-int") std::cout << index_of_v<Fruits, int>;
        else if (q == "index-bool") std::cout << index_of_v<Fruits, bool>;
        else if (q == "index-float") std::cout << index_of_v<Fruits, float>;
        else if (q == "push") std::cout << spell(push_back_t<Fruits, float>{});
        else if (q == "push-empty") std::cout << spell(push_back_t<Empty, float>{});
        else if (q == "reverse") std::cout << spell(reverse_t<Fruits>{});
        else if (q == "reverse-empty") std::cout << spell(reverse_t<Empty>{});
        else if (q == "front") std::cout << name<front_t<reverse_t<Fruits>>>();
        std::cout << '\n';
    }
}
```

```hint
`size`, `contains` and `push_back` each need one partial specialization on `type_list<Ts...>`:
`sizeof...(Ts)`, a fold `(std::is_same_v<T, Ts> || ...)`, and `type_list<Ts..., T>`.
```

```hint
`index_of` is recursive: an empty list gives 0, a list whose head **is** `T` gives 0, and otherwise it's
`1 + index_of<rest, T>`. For an absent type this adds up to the list's size. Make the "head is T" pattern
more specialized than the general one by writing `type_list<T, Rest...>` with the same `T`.
```

```hint
`reverse<type_list<Head, Rest...>>` is `push_back<reverse<Rest...>, Head>`.
```

```stdin
size
has-char
has-float
push
reverse
```

```expected
size: 5
has-char: 1
has-float: 0
push: [int, double, char, int, bool, float]
reverse: [bool, int, char, double, int]
```

```stdin
size-empty
has-empty
index-int
index-bool
index-float
push-empty
reverse-empty
front
```

```expected hidden
size-empty: 0
has-empty: 0
index-int: 0
index-bool: 4
index-float: 5
push-empty: [float]
reverse-empty: []
front: bool
```

```checks
must type_list\s*<\s*Ts\s*\.\.\.\s*,\s*T\s*> :: push_back appends with type_list<Ts..., T>.
mustnot std::tuple :: Work on type_list directly, without converting to std::tuple.
```
:::
