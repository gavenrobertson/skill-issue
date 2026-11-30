---
title: Range-Compatible Types and Borrowed Ranges
summary: What std::ranges::begin actually looks for, making your own containers satisfy the range concepts (members or ADL free functions), exposing extra views such as rows of a grid, and how borrowed ranges, std::ranges::dangling and enable_borrowed_range protect you from dangling iterators.
---

## What makes something a range

The `std::ranges::range` concept is short:

```cpp
template <class T>
concept range = requires(T& t) {
    std::ranges::begin(t);
    std::ranges::end(t);
};
```

So the real question is: what does **`std::ranges::begin`** accept? It's a *customization point
object* (CPO), a global function object that tries, in order:

1. if `t` is an array: `t + 0`,
2. otherwise a **member** `t.begin()`, if it returns an iterator (`std::input_or_output_iterator`),
3. otherwise a **free function** `begin(t)` found by **argument-dependent lookup** (in the namespace of
   `t`'s type), if it returns an iterator.

`std::ranges::end` does the same and additionally requires the result to be a `std::sentinel_for` the
iterator. The checks on the return types are why CPOs are safer than calling `begin(t)` yourself: a
`begin` that returns an `int` is simply not considered.

Once that works, the refinements follow from the iterator and sentinel types:

| Concept | Meaning |
| --- | --- |
| `input_range`, `forward_range`, ..., `contiguous_range` | the iterator models that iterator concept |
| `sized_range` | `std::ranges::size(t)` is O(1) (a `size()` member, or a sized sentinel) |
| `common_range` | iterator and sentinel have the same type |
| `borrowed_range` | iterators stay valid after the range object itself is gone (below) |
| `view` | cheap to move, not owning (next lesson) |
| `viewable_range` | can be turned into a view with `std::views::all` (so it can go into a pipeline) |

## Making a container a range

Usually the easiest way is to **delegate** to the container you store. Provide `begin`/`end` in both
`const` and non-`const` versions, and `size()` if it's cheap. A type can also expose *additional*
ranges that look at the same data differently, such as the rows of a grid:

```cpp run
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <numeric>
#include <ranges>
#include <span>
#include <vector>

class Grid {
public:
    Grid(std::size_t rows, std::size_t cols) : rows_(rows), cols_(cols), cells_(rows * cols) {}

    // The grid itself is a range of all cells, row by row.
    auto begin() { return cells_.begin(); }
    auto end() { return cells_.end(); }
    auto begin() const { return cells_.begin(); }
    auto end() const { return cells_.end(); }
    std::size_t size() const { return cells_.size(); }

    // A second range: the rows, each one a std::span over the shared storage.
    auto rows() const {
        return std::views::iota(std::size_t{0}, rows_)
             | std::views::transform([this](std::size_t r) {
                   return std::span<const int>(cells_.data() + r * cols_, cols_);
               });
    }

private:
    std::size_t rows_, cols_;
    std::vector<int> cells_;
};

static_assert(std::ranges::contiguous_range<Grid>);
static_assert(std::ranges::sized_range<const Grid>);
static_assert(std::ranges::common_range<Grid>);
static_assert(!std::ranges::view<Grid>);                       // it owns its cells
static_assert(std::ranges::random_access_range<decltype(std::declval<const Grid&>().rows())>);

int main() {
    Grid g(3, 4);
    std::iota(g.begin(), g.end(), 1);
    std::ranges::reverse(g);                                   // works: Grid is a range

    for (auto row : g.rows()) {
        for (int x : row) std::cout << x << ' ';
        std::cout << "| sum " << std::accumulate(row.begin(), row.end(), 0) << '\n';
    }
    std::cout << "cells > 6: " << std::ranges::count_if(g, [](int x) { return x > 6; }) << '\n';
}
```

```output
12 11 10 9 | sum 42
8 7 6 5 | sum 26
4 3 2 1 | sum 10
cells > 6: 6
```

`rows()` creates no data at all: it's a lazy transform over row indices. Note the lambda captures
`this`, so the rows view must not outlive the grid. That's the general rule for member functions
returning views.

## Free begin/end for types you can't change

If a type comes from a C library or another team, you can't add members. Put `begin` and `end` as
**free functions in the type's namespace**, and ADL lets `std::ranges::begin` find them:

```cpp run
#include <algorithm>
#include <iostream>
#include <ranges>

namespace clib {                       // pretend this struct comes from a C header
struct IntBuffer {
    int data[8];
    int used;
};
}

namespace clib {                       // our additions, in the same namespace
inline int* begin(IntBuffer& b) { return b.data; }
inline int* end(IntBuffer& b) { return b.data + b.used; }
inline const int* begin(const IntBuffer& b) { return b.data; }
inline const int* end(const IntBuffer& b) { return b.data + b.used; }
}

static_assert(std::ranges::contiguous_range<clib::IntBuffer>);

int main() {
    clib::IntBuffer b{{5, 3, 9, 1, 0, 0, 0, 0}, 4};
    std::ranges::sort(b);
    for (int x : b) std::cout << x << ' ';
    std::cout << "| max " << std::ranges::max(b) << '\n';
}
```

```output
1 3 5 9 | max 9
```

> **Pitfall:** Putting those functions in the global namespace or in `namespace std` doesn't work
> (ADL only searches the type's associated namespaces), and adding overloads to `std` is undefined
> behavior anyway.

## Borrowed ranges and dangling

Ranges algorithms that return iterators protect you from using an iterator into a destroyed temporary.
The rule is in the return type: `std::ranges::find(r, x)` returns `std::ranges::borrowed_iterator_t<R>`,
which is:

- the real iterator type if `R` is an lvalue reference (the range outlives the call), or if `R` is a
  **borrowed range**,
- `std::ranges::dangling` (an empty struct you can't dereference) otherwise.

A **borrowed range** is a range whose iterators don't point into the range object itself, so they stay
valid after it's destroyed. `std::string_view`, `std::span`, `std::ranges::subrange`,
`std::views::iota`, `std::ranges::ref_view` and `std::views::empty` are borrowed. Containers are not
(their iterators point at elements they own), and neither are most views that store state such as
`filter_view` or `owning_view`.

```cpp compile-error
#include <algorithm>
#include <string>

std::string make() { return "hello, world"; }

int main() {
    auto it = std::ranges::find(make(), ',');   // returns std::ranges::dangling
    return *it == ',';                          // error: no match for 'operator*' (operand type is 'std::ranges::dangling')
}
```

### Your own borrowed range

A non-owning type whose iterators point into some other storage should opt in by specializing the
variable template `std::ranges::enable_borrowed_range`:

```cpp run
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <ranges>
#include <vector>

template <typename T>
class Slice {                                   // non-owning: a pointer and a length
public:
    Slice(T* data, std::size_t n) : data_(data), n_(n) {}
    T* begin() const { return data_; }
    T* end() const { return data_ + n_; }
    std::size_t size() const { return n_; }
private:
    T* data_;
    std::size_t n_;
};

template <typename T>
inline constexpr bool std::ranges::enable_borrowed_range<Slice<T>> = true;

static_assert(std::ranges::borrowed_range<Slice<int>>);
static_assert(!std::ranges::borrowed_range<std::vector<int>>);

Slice<int> middle(std::vector<int>& v) { return Slice<int>(v.data() + 1, v.size() - 2); }

int main() {
    std::vector<int> v{8, 4, -3, 7, -1, 6};

    // Called on a temporary Slice, but the iterator points into v, so it's returned as a real int*:
    int* neg = std::ranges::find_if(middle(v), [](int x) { return x < 0; });
    std::cout << "first negative in the middle: " << *neg << " at index " << (neg - v.data()) << '\n';

    auto [lo, hi] = std::ranges::minmax_element(middle(v));
    std::cout << "middle min " << *lo << ", max " << *hi << '\n';
}
```

```output
first negative in the middle: -3 at index 2
middle min -3, max 7
```

> **Warning:** `enable_borrowed_range` is a **promise**. Setting it for a type whose iterators point
> into the object (for example, a small-buffer container) brings the dangling bug right back, silently.

### Views of temporaries in pipelines

Pipelines follow a related rule. `std::views::all(r)` (applied implicitly by every adaptor) produces:

- `std::ranges::ref_view` for an lvalue range: the view refers to it, so it must outlive the view,
- `std::ranges::owning_view` for an rvalue (temporary) range: the view **moves the container inside
  itself**, so `make_vector() | std::views::transform(f)` is safe in C++20 (since GCC 12),
- the view itself, unchanged, if it already is a view.

So the dangerous case in pipelines isn't a temporary container but a view that refers to something
that is gone, such as a `std::string_view` of a temporary string, or a view of a local returned from a
function.

:::quiz
`auto it = std::ranges::max_element(f());` compiles and `*it` is valid. What could `f()` return?
(select all that apply)

- [x] `std::span<int>` (into a long-lived array)
- [ ] `std::vector<int>`
- [x] `std::string_view`
- [x] `std::vector<int>&`

`span` and `string_view` are borrowed ranges, and an lvalue reference means the range lives elsewhere.
For a `std::vector<int>` prvalue, the algorithm returns `std::ranges::dangling`.
:::

:::quiz
Where must the free functions `begin(Legacy&)` and `end(Legacy&)` be declared so that
`std::ranges::sort(x)` works for `ns::Legacy x`?

- [ ] in `namespace std`
- [x] in `namespace ns`, the namespace of `Legacy`
- [ ] anywhere before `main`, as long as they're visible
- [ ] as `static` member functions of a helper class

`std::ranges::begin` finds non-member `begin` only through argument-dependent lookup, which searches
the namespaces associated with the argument's type. Ordinary unqualified lookup from inside `std` would
never see your global function.
:::

:::exercise Make the inventory a range {easy}
`Inventory` stores `Item`s in a private vector. Add `begin()`/`end()` (both `const` and non-`const`)
and `size()`, and the assertion `static_assert(std::ranges::random_access_range<Inventory>);`.

`report` is already written as a template that only uses the inventory if it is a range. It sorts by
price (a projection), then prints every item and the names of the items under 10.

**Input:** `n`, then `n` lines `name price`.
**Output:** the items sorted by price (`name price`, stable for equal prices), then `cheap:` followed by
the names of items priced under 10, each preceded by a space.

```cpp starter
#include <algorithm>
#include <iostream>
#include <ranges>
#include <string>
#include <vector>

struct Item {
    std::string name;
    int price;
};

class Inventory {
public:
    void add(Item it) { items_.push_back(std::move(it)); }
    // TODO: begin/end (const and non-const), size
private:
    std::vector<Item> items_;
};

template <typename Inv>
void report(Inv& inv) {
    if constexpr (std::ranges::random_access_range<Inv>) {
        std::ranges::stable_sort(inv, {}, &Item::price);
        for (const Item& it : inv) std::cout << it.name << ' ' << it.price << '\n';
        std::cout << "cheap:";
        for (const Item& it : inv | std::views::filter([](const Item& i) { return i.price < 10; }))
            std::cout << ' ' << it.name;
        std::cout << '\n';
    } else {
        std::cout << "Inventory is not a range yet\n";
    }
}

int main() {
    int n;
    std::cin >> n;
    Inventory inv;
    for (int i = 0; i < n; ++i) {
        Item it;
        std::cin >> it.name >> it.price;
        inv.add(it);
    }
    report(inv);
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <ranges>
#include <string>
#include <vector>

struct Item {
    std::string name;
    int price;
};

class Inventory {
public:
    void add(Item it) { items_.push_back(std::move(it)); }
    auto begin() { return items_.begin(); }
    auto end() { return items_.end(); }
    auto begin() const { return items_.begin(); }
    auto end() const { return items_.end(); }
    std::size_t size() const { return items_.size(); }
private:
    std::vector<Item> items_;
};

static_assert(std::ranges::random_access_range<Inventory>);

template <typename Inv>
void report(Inv& inv) {
    if constexpr (std::ranges::random_access_range<Inv>) {
        std::ranges::stable_sort(inv, {}, &Item::price);
        for (const Item& it : inv) std::cout << it.name << ' ' << it.price << '\n';
        std::cout << "cheap:";
        for (const Item& it : inv | std::views::filter([](const Item& i) { return i.price < 10; }))
            std::cout << ' ' << it.name;
        std::cout << '\n';
    } else {
        std::cout << "Inventory is not a range yet\n";
    }
}

int main() {
    int n;
    std::cin >> n;
    Inventory inv;
    for (int i = 0; i < n; ++i) {
        Item it;
        std::cin >> it.name >> it.price;
        inv.add(it);
    }
    report(inv);
}
```

```hint
Delegate: `auto begin() { return items_.begin(); }` and `auto begin() const { return items_.begin(); }`
(which returns a `const_iterator`), and the same for `end`.
```

```stdin
4
lamp 25
pen 2
mug 8
desk 120
```

```expected
pen 2
mug 8
lamp 25
desk 120
cheap: pen mug
```

```stdin
3
a 10
b 10
c 10
```

```expected hidden
a 10
b 10
c 10
cheap:
```

```stdin
0
```

```expected hidden
cheap:
```

```checks
must static_assert\s*\(\s*std::ranges::random_access_range\s*<\s*Inventory :: Assert that Inventory is a random_access_range.
must begin\s*\(\s*\)\s*const :: Provide a const begin().
```
:::

:::exercise Borrow the window {medium}
This program doesn't compile. `Window` is a non-owning view of part of a vector, and `main` calls
`std::ranges::find_if` and `std::ranges::max_element` on **temporary** windows. Because `Window` isn't
known to be a borrowed range, the algorithms return `std::ranges::dangling`.

Fix it **without changing `main`**: `Window`'s iterators point into the vector, not into the window, so
it is safe to declare it a borrowed range. Specialize `std::ranges::enable_borrowed_range` and add a
`static_assert` that `Window` is a `std::ranges::borrowed_range`.

**Input:** `n`, `n` integers, then `q` and `q` queries `l r` (the window is indices `l` to `r - 1`,
`0 <= l < r <= n`).
**Output:** per query, `first negative at I` (index into the whole vector) or `no negative`, then
`, max M`.

```cpp starter broken
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <ranges>
#include <vector>

class Window {
public:
    Window(const std::vector<int>& v, std::size_t l, std::size_t r) : first_(v.data() + l), last_(v.data() + r) {}
    const int* begin() const { return first_; }
    const int* end() const { return last_; }
private:
    const int* first_;
    const int* last_;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    int q;
    std::cin >> q;
    while (q--) {
        std::size_t l, r;
        std::cin >> l >> r;
        const int* neg = std::ranges::find_if(Window(v, l, r), [](int x) { return x < 0; });
        if (neg != v.data() + r) std::cout << "first negative at " << (neg - v.data());
        else std::cout << "no negative";
        std::cout << ", max " << *std::ranges::max_element(Window(v, l, r)) << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <ranges>
#include <vector>

class Window {
public:
    Window(const std::vector<int>& v, std::size_t l, std::size_t r) : first_(v.data() + l), last_(v.data() + r) {}
    const int* begin() const { return first_; }
    const int* end() const { return last_; }
private:
    const int* first_;
    const int* last_;
};

template <>
inline constexpr bool std::ranges::enable_borrowed_range<Window> = true;

static_assert(std::ranges::borrowed_range<Window>);

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    int q;
    std::cin >> q;
    while (q--) {
        std::size_t l, r;
        std::cin >> l >> r;
        const int* neg = std::ranges::find_if(Window(v, l, r), [](int x) { return x < 0; });
        if (neg != v.data() + r) std::cout << "first negative at " << (neg - v.data());
        else std::cout << "no negative";
        std::cout << ", max " << *std::ranges::max_element(Window(v, l, r)) << '\n';
    }
}
```

```hint
For a non-template class the specialization is
`template <> inline constexpr bool std::ranges::enable_borrowed_range<Window> = true;`, written at
namespace scope after the class.
```

```stdin
6
5 -2 7 -9 3 4
3
0 6
2 3
4 6
```

```expected
first negative at 1, max 7
no negative, max 7
no negative, max 4
```

```stdin
3
-1 -5 -3
2
1 3
0 1
```

```expected hidden
first negative at 1, max -3
first negative at 0, max -1
```

```stdin
1
0
1
0 1
```

```expected hidden
no negative, max 0
```

```checks
must enable_borrowed_range :: Specialize std::ranges::enable_borrowed_range for Window.
must static_assert\s*\(\s*std::ranges::borrowed_range :: Assert that Window is a borrowed_range.
```
:::

:::exercise Ranges over a C struct {medium}
A "C library" gives you `struct samples { double* values; int count; }` in `namespace sensor` (don't
modify the struct). Make it usable with the ranges library by writing **free** `begin` and `end`
functions (for `samples&` and `const samples&`) in the right namespace, then use only ranges algorithms
to print:

- `min X max Y` (`std::ranges::minmax`),
- `median Z`: sort the samples with `std::ranges::sort`; for an odd count it's the middle value, for
  an even count the mean of the two middle values,
- `above_mean K`: the number of samples strictly above the mean.

Print numbers with `std::cout` defaults (no special formatting).

**Input:** `n >= 1`, then `n` numbers. **Output:** three lines as above.

```cpp starter
#include <algorithm>
#include <iostream>
#include <ranges>
#include <vector>

namespace sensor {
struct samples {        // from a C header: do not change
    double* values;
    int count;
};
}

// TODO: begin/end for sensor::samples

int main() {
    int n;
    std::cin >> n;
    std::vector<double> storage(n);
    for (double& x : storage) std::cin >> x;
    sensor::samples s{storage.data(), n};
    (void)s;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <ranges>
#include <vector>

namespace sensor {
struct samples {        // from a C header: do not change
    double* values;
    int count;
};
}

namespace sensor {
inline double* begin(samples& s) { return s.values; }
inline double* end(samples& s) { return s.values + s.count; }
inline const double* begin(const samples& s) { return s.values; }
inline const double* end(const samples& s) { return s.values + s.count; }
}

static_assert(std::ranges::contiguous_range<sensor::samples>);

int main() {
    int n;
    std::cin >> n;
    std::vector<double> storage(n);
    for (double& x : storage) std::cin >> x;
    sensor::samples s{storage.data(), n};

    auto [lo, hi] = std::ranges::minmax(s);
    std::cout << "min " << lo << " max " << hi << '\n';

    double sum = 0;
    std::ranges::for_each(s, [&](double x) { sum += x; });
    double mean = sum / n;

    std::ranges::sort(s);
    double median = (n % 2 == 1) ? s.values[n / 2] : (s.values[n / 2 - 1] + s.values[n / 2]) / 2;
    std::cout << "median " << median << '\n';
    std::cout << "above_mean " << std::ranges::count_if(s, [&](double x) { return x > mean; }) << '\n';
}
```

```hint
ADL looks in `namespace sensor` because that's where `samples` is declared. Reopen the namespace and
define `inline double* begin(samples& s) { return s.values; }` and friends there.
```

```hint
Compute the mean **before** sorting or after, it doesn't matter, but compute it from all `n` values;
`std::ranges::for_each` with a capturing lambda works.
```

```stdin
5
3 1 4 1 5
```

```expected
min 1 max 5
median 3
above_mean 3
```

```stdin
4
10 -2 7.5 0
```

```expected hidden
min -2 max 10
median 3.75
above_mean 2
```

```stdin
1
42
```

```expected hidden
min 42 max 42
median 42
above_mean 0
```

```checks
must namespace\s+sensor\s*\{[^}]*begin\s*\( :: Define begin in namespace sensor.
must std::ranges::sort :: Sort with std::ranges::sort.
must std::ranges::minmax :: Use std::ranges::minmax.
```
:::
