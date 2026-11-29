---
title: The C++20 Iterator Concepts
summary: From legacy iterator tags to C++20 iterator concepts. What each concept requires, the associated types (iter_value_t, iter_reference_t, iter_difference_t), iterator_concept versus iterator_category, sentinels, proxy iterators, and dispatching on concepts instead of tags.
---

## Two generations of iterator categories

Foundations introduced the categories as a ladder: input, forward, bidirectional, random access,
contiguous. There are actually **two** ways the library expresses them, and an expert needs both.

**C++98 to C++17: tags.** Every iterator publishes a nested type `iterator_category` set to a tag type
(`std::forward_iterator_tag`, ...), read through `std::iterator_traits<It>::iterator_category`. The tags
form an inheritance hierarchy, so algorithms pick an implementation by **tag dispatch** (overloading on
the tag). Nothing checks that the iterator really supports what its tag promises.

**C++20: concepts.** The header `<iterator>` defines concepts that check the actual operations and their
types:

| Concept | Main extra requirements |
| --- | --- |
| `std::input_or_output_iterator<I>` | `*i`, `++i` (returning `I&`), `i++`, a signed `difference_type` |
| `std::input_iterator<I>` | readable: `std::iter_value_t<I>`, `std::iter_reference_t<I>`; `*i` works on a `const I` |
| `std::output_iterator<I, T>` | `*i = t` and `*i++ = t` |
| `std::forward_iterator<I>` | multi-pass: default constructible, copyable, `==`, `i++` returns a copy |
| `std::bidirectional_iterator<I>` | `--i`, `i--` |
| `std::random_access_iterator<I>` | `i += n`, `i + n`, `n + i`, `i - n`, `i - j`, `i[n]`, `<`, `<=`, `>`, `>=` (totally ordered) |
| `std::contiguous_iterator<I>` | `*i` is a real lvalue reference and elements are adjacent: `std::to_address(i)` works |
| `std::sentinel_for<S, I>` | `S` is semiregular and `i == s` is valid: `s` marks the end of a range starting at `i` |
| `std::sized_sentinel_for<S, I>` | `s - i` and `i - s` compute the distance in O(1) |

The ranges algorithms (`std::ranges::sort`, `std::ranges::find`, ...) and the views are all constrained
with these concepts. That's why a bad iterator now fails with a "constraints not satisfied" message
instead of an error deep inside the algorithm.

## Associated types

Generic code shouldn't reach into `It::value_type` directly (a pointer has no members). C++20 provides
uniform aliases:

| Alias | Meaning | for `std::vector<int>::iterator` |
| --- | --- | --- |
| `std::iter_value_t<I>` | the "value" type, what you'd store a copy in | `int` |
| `std::iter_reference_t<I>` | the type of `*i` | `int&` |
| `std::iter_difference_t<I>` | the distance type | `std::ptrdiff_t` |
| `std::iter_rvalue_reference_t<I>` | the type of `std::ranges::iter_move(i)` | `int&&` |

For ranges there are matching `std::ranges::range_value_t<R>`, `range_reference_t<R>`,
`range_difference_t<R>`, `iterator_t<R>` and `sentinel_t<R>`.

```cpp run
#include <iostream>
#include <iterator>
#include <list>
#include <ranges>
#include <type_traits>
#include <vector>

int main() {
    using VI = std::vector<int>::iterator;
    static_assert(std::is_same_v<std::iter_value_t<VI>, int>);
    static_assert(std::is_same_v<std::iter_reference_t<VI>, int&>);
    static_assert(std::is_same_v<std::iter_value_t<const int*>, int>);          // value_type drops const
    static_assert(std::is_same_v<std::iter_reference_t<const int*>, const int&>);

    using LR = std::list<double>;
    static_assert(std::is_same_v<std::ranges::range_value_t<LR>, double>);
    static_assert(std::is_same_v<std::ranges::iterator_t<const LR>, LR::const_iterator>);

    // A transform view's "reference" is a prvalue: there is no element object to refer to.
    std::vector<int> v{1, 2, 3};
    auto doubled = v | std::views::transform([](int x) { return x * 2; });
    static_assert(std::is_same_v<std::ranges::range_reference_t<decltype(doubled)>, int>);

    std::cout << "all associated types checked at compile time\n";
}
```

```output
all associated types checked at compile time
```

## Classifying real iterators

A small helper finds the strongest concept an iterator satisfies with `if constexpr`. Compare the
result with the legacy tag:

```cpp run
#include <deque>
#include <forward_list>
#include <iostream>
#include <iterator>
#include <list>
#include <ranges>
#include <set>
#include <string_view>
#include <type_traits>
#include <vector>

template <typename It>
constexpr std::string_view strongest() {
    if constexpr (std::contiguous_iterator<It>) return "contiguous";
    else if constexpr (std::random_access_iterator<It>) return "random_access";
    else if constexpr (std::bidirectional_iterator<It>) return "bidirectional";
    else if constexpr (std::forward_iterator<It>) return "forward";
    else if constexpr (std::input_iterator<It>) return "input";
    else if constexpr (std::input_or_output_iterator<It>) return "output only";
    else return "not an iterator";
}

template <typename It>
constexpr std::string_view legacy() {
    using Cat = typename std::iterator_traits<It>::iterator_category;
    if constexpr (std::is_same_v<Cat, std::random_access_iterator_tag>) return "random_access_tag";
    else if constexpr (std::is_same_v<Cat, std::bidirectional_iterator_tag>) return "bidirectional_tag";
    else if constexpr (std::is_same_v<Cat, std::forward_iterator_tag>) return "forward_tag";
    else if constexpr (std::is_same_v<Cat, std::input_iterator_tag>) return "input_tag";
    else return "output_tag";
}

int main() {
    auto square = [](int x) { return x * x; };
    using Iota = std::ranges::iterator_t<std::ranges::iota_view<int, int>>;
    using Trans = std::ranges::iterator_t<
        std::ranges::transform_view<std::ranges::ref_view<std::vector<int>>, decltype(square)>>;

    std::cout << "vector<int>     " << strongest<std::vector<int>::iterator>() << '\n';
    std::cout << "int*            " << strongest<int*>() << '\n';
    std::cout << "deque<int>      " << strongest<std::deque<int>::iterator>() << '\n';
    std::cout << "list<int>       " << strongest<std::list<int>::iterator>() << '\n';
    std::cout << "set<int>        " << strongest<std::set<int>::iterator>() << '\n';
    std::cout << "forward_list    " << strongest<std::forward_list<int>::iterator>() << '\n';
    std::cout << "istream_iter    " << strongest<std::istream_iterator<int>>() << '\n';
    std::cout << "back_inserter   " << strongest<std::back_insert_iterator<std::vector<int>>>() << '\n';
    std::cout << "vector<bool>    " << strongest<std::vector<bool>::iterator>() << '\n';
    std::cout << "iota_view       " << strongest<Iota>() << " / " << legacy<Iota>() << '\n';
    std::cout << "transform_view  " << strongest<Trans>() << " / " << legacy<Trans>() << '\n';
    std::cout << "int             " << strongest<int>() << '\n';
}
```

```output
vector<int>     contiguous
int*            contiguous
deque<int>      random_access
list<int>       bidirectional
set<int>        bidirectional
forward_list    forward
istream_iter    input
back_inserter   output only
vector<bool>    random_access
iota_view       random_access / input_tag
transform_view  random_access / input_tag
int             not an iterator
```

Three results deserve a closer look.

- **`deque` is not contiguous**: it stores elements in separate blocks, so you can jump but not use
  pointer arithmetic on the underlying memory.
- **`vector<bool>` is random access but not contiguous**: its `*it` returns a *proxy* object
  (`std::vector<bool>::reference`) standing for a single bit, not a `bool&`.
- **`iota_view` and `transform_view` iterators are random access in C++20 but only "input" in the legacy
  system.** The legacy forward-iterator requirements insist that `*it` returns a real reference
  (`T&`). These iterators return values (prvalues) because there is no element stored anywhere. C++20
  dropped that requirement for its concepts, so the iterator says two different things: its
  `iterator_concept` member is `std::random_access_iterator_tag` (used by the C++20 concepts), while its
  `iterator_category` is `std::input_iterator_tag` (used by old code such as `std::sort` and
  `std::distance`).

> **Pitfall:** Because of that split, passing a `transform_view` to a **legacy** algorithm can make it
> fall back to a slow path, or fail to compile: `std::sort(view.begin(), view.end())` might not accept
> it even though `std::ranges::sort` would (if the elements were assignable). Prefer `std::ranges::`
> algorithms with views.

## iterator_concept versus iterator_category

When you write an iterator (next lesson) you declare one or both:

```cpp
struct MyIterator {
    using iterator_concept  = std::random_access_iterator_tag;   // what C++20 concepts should assume
    using iterator_category = std::input_iterator_tag;           // what legacy algorithms may assume
    using value_type        = int;
    using difference_type   = std::ptrdiff_t;
    // ...
};
```

The C++20 concepts look at `iterator_concept` first, then `iterator_category`, then (for pointers) assume
random access. The tag is only a **ceiling**: the concept is still checked against the real
operations, so declaring `random_access_iterator_tag` without providing `+=` doesn't make you random
access. If you only declare `iterator_category`, it's used for both.

## Dispatching on concepts instead of tags

Old code chose an implementation with tag dispatch:

```cpp
template <typename It>
void advance_impl(It& it, int n, std::random_access_iterator_tag) { it += n; }
template <typename It>
void advance_impl(It& it, int n, std::input_iterator_tag) { while (n--) ++it; }

template <typename It>
void my_advance(It& it, int n) {
    advance_impl(it, n, typename std::iterator_traits<It>::iterator_category{});
}
```

With concepts you overload directly, and the **more constrained** overload wins automatically
(`random_access_iterator` subsumes `input_iterator`), or you branch with `if constexpr`:

```cpp run
#include <forward_list>
#include <iostream>
#include <iterator>
#include <vector>

int steps = 0;

template <std::input_iterator It>
void my_advance(It& it, std::iter_difference_t<It> n) {
    while (n-- > 0) { ++it; ++steps; }
}

template <std::random_access_iterator It>             // more constrained: preferred when it applies
void my_advance(It& it, std::iter_difference_t<It> n) {
    it += n;
    ++steps;
}

int main() {
    std::vector<int> v{10, 20, 30, 40, 50, 60};
    std::forward_list<int> fl{10, 20, 30, 40, 50, 60};

    auto vi = v.begin();
    steps = 0;
    my_advance(vi, 4);
    std::cout << "vector: " << *vi << " in " << steps << " step(s)\n";

    auto fi = fl.begin();
    steps = 0;
    my_advance(fi, 4);
    std::cout << "forward_list: " << *fi << " in " << steps << " step(s)\n";
}
```

```output
vector: 50 in 1 step(s)
forward_list: 50 in 4 step(s)
```

## Sentinels

A **sentinel** is an object that marks the end of a range without being an iterator of the same type.
C++20 algorithms take `(I first, S last)` with `std::sentinel_for<S, I>`. Standard examples:

| Sentinel | Ends when |
| --- | --- |
| `std::default_sentinel_t` | the iterator says so (`counted_iterator` reaches 0, `istream_iterator` hits EOF, a generator finishes) |
| `std::unreachable_sentinel_t` | never: `it == unreachable_sentinel` is always `false` (for searches you know succeed) |
| a custom type | e.g. "the character is `'\0'`" for C strings (next lesson) |

```cpp run
#include <algorithm>
#include <iostream>
#include <iterator>
#include <vector>

int main() {
    std::vector<int> v{4, 8, 15, 16, 23, 42};

    // counted_iterator + default_sentinel: "the next 3 elements"
    std::counted_iterator first3(v.begin(), 3);
    for (auto it = first3; it != std::default_sentinel; ++it) std::cout << *it << ' ';
    std::cout << '\n';
    std::cout << "sum of first 3: " << [&] {
        int s = 0;
        std::ranges::for_each(first3, std::default_sentinel, [&](int x) { s += x; });
        return s;
    }() << '\n';

    // unreachable_sentinel: no end check in the loop, because 42 is known to be present
    auto it = std::ranges::find(v.begin(), std::unreachable_sentinel, 42);
    std::cout << "found at index " << (it - v.begin()) << '\n';
}
```

```output
4 8 15 
sum of first 3: 27
found at index 5
```

A range whose sentinel type equals its iterator type is a **common range** (`std::ranges::common_range`).
Legacy algorithms and the classic range-for before C++17 need common ranges; `std::views::common` adapts
a non-common range when you need to pass it to old code.

:::quiz
Which statements are true in C++20? (select all that apply)

- [x] An iterator whose `operator*` returns a prvalue can model `std::random_access_iterator`.
- [ ] `std::deque<int>::iterator` models `std::contiguous_iterator`.
- [x] `std::vector<bool>::iterator` models `std::random_access_iterator` but not `std::contiguous_iterator`.
- [ ] Declaring `using iterator_concept = std::random_access_iterator_tag;` is enough to model `std::random_access_iterator`.

The C++20 concepts allow prvalue references (that's how `iota_view` is random access). `deque` blocks
aren't adjacent and `vector<bool>` uses proxies, so neither is contiguous. A tag only caps what the
concepts may assume; the operations are still checked.
:::

:::quiz
Two overloads exist: `template <std::input_iterator I> void f(I)` and
`template <std::bidirectional_iterator I> void f(I)`. Which one does `f(std::list<int>::iterator{})` call?

- [ ] the `input_iterator` one, because it was declared first
- [x] the `bidirectional_iterator` one
- [ ] neither: the call is ambiguous
- [ ] it doesn't compile because list iterators aren't input iterators

Both are viable, and `bidirectional_iterator` subsumes `input_iterator` (it is defined in terms of it),
so it is more constrained and wins partial ordering.
:::

:::exercise Name that iterator {easy}
Write `template <typename It> std::string_view strongest()` that returns the name of the strongest
C++20 iterator concept `It` models: `contiguous`, `random_access`, `bidirectional`, `forward`, `input`,
or `none`. Use `if constexpr` with the standard concepts.

`main` reads container names and prints `NAME: CATEGORY` for each, for the iterator type of:
`vector` (`std::vector<int>`), `deque`, `list`, `forward_list`, `set` (`std::set<int>`), `string`
(`std::string`), `array` (`std::array<int, 3>`), and `istream` (`std::istream_iterator<int>`). Any
other name prints `NAME: unknown`.

**Input:** names separated by whitespace until end of input.
**Output:** one line per name.

```cpp starter
#include <array>
#include <deque>
#include <forward_list>
#include <iostream>
#include <iterator>
#include <list>
#include <set>
#include <string>
#include <string_view>
#include <vector>

template <typename It>
std::string_view strongest() {
    return "none";   // TODO
}

int main() {
    std::string name;
    while (std::cin >> name) {
        std::string_view cat = "unknown";
        if (name == "vector") cat = strongest<std::vector<int>::iterator>();
        else if (name == "deque") cat = strongest<std::deque<int>::iterator>();
        else if (name == "list") cat = strongest<std::list<int>::iterator>();
        else if (name == "forward_list") cat = strongest<std::forward_list<int>::iterator>();
        else if (name == "set") cat = strongest<std::set<int>::iterator>();
        else if (name == "string") cat = strongest<std::string::iterator>();
        else if (name == "array") cat = strongest<std::array<int, 3>::iterator>();
        else if (name == "istream") cat = strongest<std::istream_iterator<int>>();
        std::cout << name << ": " << cat << '\n';
    }
}
```

```cpp solution
#include <array>
#include <deque>
#include <forward_list>
#include <iostream>
#include <iterator>
#include <list>
#include <set>
#include <string>
#include <string_view>
#include <vector>

template <typename It>
std::string_view strongest() {
    if constexpr (std::contiguous_iterator<It>) return "contiguous";
    else if constexpr (std::random_access_iterator<It>) return "random_access";
    else if constexpr (std::bidirectional_iterator<It>) return "bidirectional";
    else if constexpr (std::forward_iterator<It>) return "forward";
    else if constexpr (std::input_iterator<It>) return "input";
    else return "none";
}

int main() {
    std::string name;
    while (std::cin >> name) {
        std::string_view cat = "unknown";
        if (name == "vector") cat = strongest<std::vector<int>::iterator>();
        else if (name == "deque") cat = strongest<std::deque<int>::iterator>();
        else if (name == "list") cat = strongest<std::list<int>::iterator>();
        else if (name == "forward_list") cat = strongest<std::forward_list<int>::iterator>();
        else if (name == "set") cat = strongest<std::set<int>::iterator>();
        else if (name == "string") cat = strongest<std::string::iterator>();
        else if (name == "array") cat = strongest<std::array<int, 3>::iterator>();
        else if (name == "istream") cat = strongest<std::istream_iterator<int>>();
        std::cout << name << ": " << cat << '\n';
    }
}
```

```hint
Test from the strongest concept down: `if constexpr (std::contiguous_iterator<It>) return "contiguous"; else if constexpr (std::random_access_iterator<It>) ...`.
```

```stdin
vector list deque
```

```expected
vector: contiguous
list: bidirectional
deque: random_access
```

```stdin
forward_list set istream map
```

```expected
forward_list: forward
set: bidirectional
istream: input
map: unknown
```

```stdin
string array
```

```expected hidden
string: contiguous
array: contiguous
```

```checks
must if\s+constexpr :: Use if constexpr to test the concepts.
must std::contiguous_iterator :: Test std::contiguous_iterator.
must std::bidirectional_iterator :: Test std::bidirectional_iterator.
```
:::

:::exercise Distance with the right algorithm {medium}
Write `template <std::input_iterator I, std::sentinel_for<I> S> std::iter_difference_t<I> distance_to(I first, S last)`
that counts the elements between `first` and `last`:

- if `S` is a **sized sentinel** for `I` (`std::sized_sentinel_for<S, I>`), compute `last - first`
  directly and add **1** to the global `steps` counter,
- otherwise walk with `++first`, adding **1** to `steps` per element.

`main` reads a container kind and `n` numbers, builds that container, and prints the distance from
`begin()` to `end()` and the steps used. For `counted` it uses a `std::counted_iterator` over a vector
with `std::default_sentinel` (that pair is sized too).

**Input:** a kind (`vector`, `list`, `forward_list` or `counted`), then `n`, then `n` integers.
**Output:** `distance D, steps S`.

```cpp starter
#include <forward_list>
#include <iostream>
#include <iterator>
#include <list>
#include <string>
#include <vector>

long long steps = 0;

// TODO: distance_to(first, last)

int main() {
    std::string kind;
    int n;
    std::cin >> kind >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    long long d = 0;
    std::cout << "distance " << d << ", steps " << steps << '\n';
}
```

```cpp solution
#include <forward_list>
#include <iostream>
#include <iterator>
#include <list>
#include <string>
#include <vector>

long long steps = 0;

template <std::input_iterator I, std::sentinel_for<I> S>
std::iter_difference_t<I> distance_to(I first, S last) {
    if constexpr (std::sized_sentinel_for<S, I>) {
        ++steps;
        return last - first;
    } else {
        std::iter_difference_t<I> d = 0;
        for (; first != last; ++first) {
            ++d;
            ++steps;
        }
        return d;
    }
}

int main() {
    std::string kind;
    int n;
    std::cin >> kind >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    long long d = 0;
    if (kind == "vector") {
        d = distance_to(v.begin(), v.end());
    } else if (kind == "list") {
        std::list<int> l(v.begin(), v.end());
        d = distance_to(l.begin(), l.end());
    } else if (kind == "forward_list") {
        std::forward_list<int> fl(v.begin(), v.end());
        d = distance_to(fl.begin(), fl.end());
    } else if (kind == "counted") {
        d = distance_to(std::counted_iterator(v.begin(), n), std::default_sentinel);
    }
    std::cout << "distance " << d << ", steps " << steps << '\n';
}
```

```hint
`if constexpr (std::sized_sentinel_for<S, I>) { ++steps; return last - first; }`, with the counting
loop in the `else` branch.
```

```hint
`std::counted_iterator(v.begin(), n)` paired with `std::default_sentinel` knows its remaining count, so
`std::default_sentinel - it` is O(1).
```

```stdin
vector 5
1 2 3 4 5
```

```expected
distance 5, steps 1
```

```stdin
list 4
9 8 7 6
```

```expected
distance 4, steps 4
```

```stdin
forward_list 0
```

```expected hidden
distance 0, steps 0
```

```stdin
counted 6
1 1 1 1 1 1
```

```expected hidden
distance 6, steps 1
```

```checks
must std::sized_sentinel_for :: Check std::sized_sentinel_for to choose the O(1) path.
must std::sentinel_for :: Constrain the sentinel with std::sentinel_for.
mustnot std::(ranges::)?distance :: Don't call std::distance; write the logic yourself.
```
:::
