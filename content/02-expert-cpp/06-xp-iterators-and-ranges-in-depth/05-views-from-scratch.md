---
title: Views and Adaptors From Scratch
summary: What the std::ranges::view concept demands, building a transform view on std::ranges::view_interface, views::all_t deduction guides, writing range adaptor closures and the pipe operator, and the laziness pitfalls of real views, including why filter_view caches begin().
---

## What a view is

A **view** is a range that is cheap to move and (if copyable) cheap to copy, and whose destruction
doesn't destroy elements it doesn't own. Formally:

```cpp
template <class T>
concept view = std::ranges::range<T> && std::movable<T> && std::ranges::enable_view<T>;
```

`enable_view<T>` is `true` when `T` derives from `std::ranges::view_base` or from
`std::ranges::view_interface<...>`, or when you specialize it. The "cheap" part (O(1) move, copy and
destruction) is a **semantic** requirement the compiler can't check. A `std::vector` is a range but not
a view, because copying it copies every element.

Why the distinction matters: views are passed **by value** through pipelines. `v | filter(p) |
transform(f)` builds a `transform_view<filter_view<ref_view<vector<int>>, P>, F>`: each layer stores the
layer below by value. That's only cheap if each layer is a view.

## std::ranges::view_interface

`view_interface<Derived>` is a CRTP base (the derived class passes itself as the template argument).
You write `begin()` and `end()`; it adds, whenever the iterator category allows:

| Member | Requires |
| --- | --- |
| `empty()`, `explicit operator bool()` | forward range (or sized) |
| `front()` | forward range |
| `back()` | bidirectional and common range |
| `size()` | the sentinel is a `sized_sentinel_for` the iterator |
| `operator[](n)` | random-access range |
| `data()` | contiguous iterator |

## A transform view, from scratch

Here is a simplified `std::ranges::transform_view`. It stores the underlying view and the function,
and its iterator wraps the underlying iterator, applying the function on dereference:

```cpp run
#include <cstddef>
#include <functional>
#include <iostream>
#include <iterator>
#include <ranges>
#include <type_traits>
#include <utility>
#include <vector>

namespace my {

template <std::ranges::input_range V, std::copy_constructible F>
    requires std::ranges::view<V> && std::is_object_v<F> &&
             std::regular_invocable<const F&, std::ranges::range_reference_t<V>>
class transform_view : public std::ranges::view_interface<transform_view<V, F>> {
    V base_ = V();
    F fn_;

public:
    class iterator {
        using BaseIt = std::ranges::iterator_t<V>;
        BaseIt it_{};
        const transform_view* parent_ = nullptr;

    public:
        using value_type = std::remove_cvref_t<std::invoke_result_t<const F&, std::ranges::range_reference_t<V>>>;
        using difference_type = std::ranges::range_difference_t<V>;
        using iterator_concept = std::conditional_t<std::ranges::forward_range<V>,
                                                    std::forward_iterator_tag, std::input_iterator_tag>;

        iterator() = default;
        iterator(BaseIt it, const transform_view* p) : it_(std::move(it)), parent_(p) {}

        decltype(auto) operator*() const { return std::invoke(parent_->fn_, *it_); }
        iterator& operator++() { ++it_; return *this; }
        iterator operator++(int) requires std::ranges::forward_range<V> { auto t = *this; ++it_; return t; }
        void operator++(int) requires (!std::ranges::forward_range<V>) { ++it_; }

        friend bool operator==(const iterator& a, const iterator& b)
            requires std::equality_comparable<BaseIt> { return a.it_ == b.it_; }
        friend bool operator==(const iterator& a, const std::ranges::sentinel_t<V>& s) { return a.it_ == s; }
    };

    transform_view() requires std::default_initializable<V> && std::default_initializable<F> = default;
    transform_view(V base, F fn) : base_(std::move(base)), fn_(std::move(fn)) {}

    iterator begin() { return {std::ranges::begin(base_), this}; }
    auto end() {
        if constexpr (std::ranges::common_range<V>) return iterator{std::ranges::end(base_), this};
        else return std::ranges::end(base_);                  // e.g. iota's unreachable sentinel
    }
    auto size() requires std::ranges::sized_range<V> { return std::ranges::size(base_); }
};

// Deduction guide: wrap whatever range we're given with views::all
template <class R, class F>
transform_view(R&&, F) -> transform_view<std::views::all_t<R>, F>;

}  // namespace my

int square(int x) { return x * x; }

using SquaresOfVector = my::transform_view<std::ranges::ref_view<std::vector<int>>, int (*)(int)>;
static_assert(std::ranges::view<SquaresOfVector>);
static_assert(std::ranges::forward_range<SquaresOfVector>);
static_assert(std::ranges::sized_range<SquaresOfVector>);

int main() {
    std::vector<int> v{1, 2, 3, 4, 5};
    my::transform_view squares(v, square);                    // V = ref_view<vector<int>>

    for (int x : squares) std::cout << x << ' ';
    std::cout << "| size " << squares.size() << ", front " << squares.front()
              << ", empty " << std::boolalpha << squares.empty() << '\n';

    // It's a real view, so the standard adaptors accept it:
    for (int x : squares | std::views::drop(1) | std::views::take(2)) std::cout << x << ' ';
    std::cout << '\n';

    // A temporary vector is moved into an owning_view by views::all_t:
    for (int x : my::transform_view(std::vector{7, 8}, square)) std::cout << x << ' ';
    std::cout << '\n';

    // An infinite, non-common base works too:
    for (int x : my::transform_view(std::views::iota(1), square) | std::views::take(4)) std::cout << x << ' ';
    std::cout << '\n';
}
```

```output
1 4 9 16 25 | size 5, front 1, empty false
4 9 
49 64 
1 4 9 16 
```

The important decisions:

- **Store a view, not a range.** The class template requires `std::ranges::view<V>`, and the deduction
  guide turns any argument into one with `std::views::all_t<R>`: `ref_view` for an lvalue container,
  `owning_view` for a temporary, the view itself otherwise.
- **Default construction is conditional.** `ref_view` has no default constructor, so
  `transform_view() requires std::default_initializable<V> && std::default_initializable<F> = default;`
  only exists when the members can be default-constructed (the member initializer `V base_ = V();`
  is used only by that constructor). Views needn't be default constructible since C++20's P2325.
- **The iterator points back to its parent** to reach `fn_`. That's why views like this are not
  borrowed ranges: their iterators depend on the view object.
- **`end()` returns the base sentinel when the base isn't common**, so infinite ranges work.
- **Propagate capabilities.** Ours caps at forward. The standard `transform_view` also forwards
  bidirectional and random-access operations when the base supports them, which is why
  `std::views::reverse` works after `std::views::transform` but not after `my::transform_view`.
- **`size()` exists only if the base is sized**, via a constrained member function.

## Adaptors and the pipe operator

`std::views::transform(f)` with one argument returns a **range adaptor closure**: an object that
remembers `f` and waits for a range. `range | closure` calls `closure(range)`. Writing your own takes
two small pieces:

```cpp
namespace my {

template <class F>
struct transform_closure {
    F fn;
    template <std::ranges::viewable_range R>
    friend auto operator|(R&& r, transform_closure c) {      // range | closure
        return transform_view(std::forward<R>(r), std::move(c.fn));
    }
};

struct transform_fn {
    template <std::ranges::viewable_range R, class F>
    auto operator()(R&& r, F f) const {                      // my::transform(range, f)
        return transform_view(std::forward<R>(r), std::move(f));
    }
    template <class F>
    auto operator()(F f) const {                             // my::transform(f): partial application
        return transform_closure<F>{std::move(f)};
    }
};
inline constexpr transform_fn transform{};

}  // namespace my

auto r = v | my::transform(square) | std::views::take(3);    // mixes with the standard adaptors
```

The `operator|` is a **hidden friend**: defined inside the class, found only by argument-dependent
lookup when a `transform_closure` is involved, so it can't accidentally match unrelated types.

Two limits of this C++20 approach: your closure can't be composed with standard closures *before*
a range is supplied (`auto pipeline = my::transform(f) | std::views::take(3);` doesn't work), and each
adaptor needs its own closure type. **C++23** adds `std::ranges::range_adaptor_closure<Derived>`: derive
your closure from it and it composes with the standard ones in every way. C++23 also adds many new
views (`zip`, `enumerate`, `chunk`, `slide`, `stride`, `join_with`, `cartesian_product`, `as_const`)
and `std::ranges::to`.

## Laziness pitfalls

### filter_view caches begin()

The `range` concept requires `begin()` to be **amortized O(1)**. But the first element of a filtered
range can be anywhere, so `filter_view::begin()` searches once and **caches** the result inside the
view. Watch the predicate calls:

```cpp run
#include <iostream>
#include <ranges>
#include <vector>

int main() {
    std::vector<int> v{1, 2, 3, 4, 5, 6, 7, 8};
    int pred_calls = 0;
    auto big = v | std::views::filter([&](int x) { ++pred_calls; return x > 5; });

    auto b1 = big.begin();
    std::cout << "first begin(): " << pred_calls << " predicate calls, *b = " << *b1 << '\n';
    auto b2 = big.begin();
    std::cout << "second begin(): " << pred_calls << " predicate calls, *b = " << *b2 << '\n';

    int f_calls = 0;
    auto pipeline = v | std::views::transform([&](int x) { ++f_calls; return x * 10; })
                      | std::views::filter([](int x) { return x % 20 == 0; });
    int sum = 0;
    for (int x : pipeline) sum += x;
    std::cout << "sum " << sum << ", transform called " << f_calls << " times for " << v.size() << " elements\n";
}
```

```output
first begin(): 6 predicate calls, *b = 6
second begin(): 6 predicate calls, *b = 6
sum 200, transform called 12 times for 8 elements
```

Consequences of the cache:

- **`begin()` modifies the view**, so it's a non-`const` member. A `const filter_view&` is not a range,
  which is why generic functions should take views as `auto&&` or by value, not `const auto&`.
  (`drop_while_view`, `reverse_view` over non-common ranges, and `split_view` cache too.)
- **The cache can go stale.** If you iterate a filter view, then change the underlying data so that the
  cached first element no longer matches, the next iteration still starts at the cached position. The
  standard makes that **undefined behavior** for modifications through the view's iterators; either
  way, don't keep filter views alive across modifications of their base. Build a fresh view instead:
  views are cheap.

```cpp
std::vector<int> v{6, 1, 7};
auto big = v | std::views::filter([](int x) { return x > 5; });
for (int x : big) {}          // caches begin() -> points at 6
v[0] = 0;                     // the cached element no longer satisfies the predicate
for (int x : big) {}          // still starts at v[0]: you'd see 0 (and with modification through the
                              // view's own iterator, it's formally undefined behavior)
```

### Functions run more than once

In the program above, `transform` ran **12** times for 8 elements: the filter dereferences each element
to test it, and the loop dereferences the 4 survivors again. Views don't memoize. Keep functions in
views cheap and free of side effects, or materialize the expensive stage into a container first.

### Views don't extend lifetimes

```cpp
auto words() {
    std::string text = "a view of a dead string";
    return std::string_view(text) | std::views::split(' ');   // BAD: string_view into a local
}
```

`std::views::all` moves *containers* into an `owning_view`, but a `string_view`, `span` or `ref_view`
refers to storage owned elsewhere. Return the container (or make the view own it: pass
`std::move(text)` instead of a `string_view`).

### Single-pass views are consumed

`std::views::istream<int>(std::cin)` and generators are input ranges: iterating them a second time
continues where you stopped, it doesn't restart.

:::quiz
`auto r = v | std::views::transform(f) | std::views::filter(p);` with `v` holding 10 elements, of which
4 satisfy `p(f(x))`. How many times is `f` called by one full `for (auto x : r)` loop?

- [ ] 4
- [ ] 10
- [x] 14
- [ ] 20

The filter calls `f` (through the transform iterator) once per element to test it: 10 calls. The loop
then dereferences each of the 4 matching positions again, calling `f` again: 14 in total.
:::

:::quiz
Why does `filter_view` have no `const` `begin()`?

- [ ] Because its predicate might modify the elements.
- [x] Because `begin()` caches the first matching position inside the view.
- [ ] Because filtered ranges are always input ranges.
- [ ] It's an oversight that C++23 fixed.

To meet the amortized O(1) `begin()` requirement, the first `begin()` call stores its result in the
view. Mutating a member requires a non-`const` member function.
:::

:::exercise Your own take view {medium}
Write `my::take_view<V>`, deriving from `std::ranges::view_interface`, that presents at most `n`
elements of a view `V`. Its iterator stores the base iterator **and** the number of elements left; its
`end()` returns a **sentinel** that compares equal to an iterator when the count is `0` or the base
iterator reached the base's end. Add the deduction guide
`template <class R> take_view(R&&, std::ranges::range_difference_t<R>) -> take_view<std::views::all_t<R>>;`.

Because the sentinel checks the count first, `my::take_view(std::views::iota(1), k)` must work on the
infinite range.

**Input:** `n`, `n` integers, then `k >= 0`.
**Output:** two lines: the first `k` input numbers (space separated; empty line if none), and
`sum of first k naturals S`.

```cpp starter
#include <iostream>
#include <iterator>
#include <ranges>
#include <vector>

namespace my {
// TODO: take_view
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    long long k;
    std::cin >> k;
    std::cout << '\n' << "sum of first k naturals 0\n";
}
```

```cpp solution
#include <iostream>
#include <iterator>
#include <ranges>
#include <utility>
#include <vector>

namespace my {

template <std::ranges::view V>
    requires std::ranges::input_range<V>
class take_view : public std::ranges::view_interface<take_view<V>> {
    using BaseIt = std::ranges::iterator_t<V>;
    using Diff = std::ranges::range_difference_t<V>;
    V base_ = V();
    Diff count_ = 0;

public:
    struct sentinel {
        std::ranges::sentinel_t<V> end{};
    };

    class iterator {
        BaseIt it_{};
        Diff left_ = 0;
    public:
        using value_type = std::ranges::range_value_t<V>;
        using difference_type = Diff;
        using iterator_concept = std::conditional_t<std::ranges::forward_range<V>,
                                                    std::forward_iterator_tag, std::input_iterator_tag>;
        iterator() = default;
        iterator(BaseIt it, Diff left) : it_(std::move(it)), left_(left) {}
        decltype(auto) operator*() const { return *it_; }
        iterator& operator++() { ++it_; --left_; return *this; }
        iterator operator++(int) { auto t = *this; ++*this; return t; }
        friend bool operator==(const iterator& a, const iterator& b) { return a.it_ == b.it_; }
        friend bool operator==(const iterator& i, const sentinel& s) { return i.left_ == 0 || i.it_ == s.end; }
    };

    take_view() requires std::default_initializable<V> = default;
    take_view(V base, Diff count) : base_(std::move(base)), count_(count) {}
    iterator begin() { return {std::ranges::begin(base_), count_}; }
    sentinel end() { return {std::ranges::end(base_)}; }
};

template <class R>
take_view(R&&, std::ranges::range_difference_t<R>) -> take_view<std::views::all_t<R>>;

}  // namespace my

static_assert(std::ranges::view<my::take_view<std::views::all_t<std::vector<int>&>>>);
static_assert(std::ranges::forward_range<my::take_view<std::views::all_t<std::vector<int>&>>>);

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    long long k;
    std::cin >> k;

    bool first = true;
    for (int x : my::take_view(v, k)) {
        if (!first) std::cout << ' ';
        std::cout << x;
        first = false;
    }
    std::cout << '\n';

    long long sum = 0;
    for (long long x : my::take_view(std::views::iota(1LL), k)) sum += x;
    std::cout << "sum of first k naturals " << sum << '\n';
}
```

```hint
The sentinel holds the base's sentinel; the iterator holds the base iterator and the count left. The
comparison `i.left_ == 0 || i.it_ == s.end` must test the count **first**: with an infinite base,
`i.it_ == s.end` is never true.
```

```hint
`std::ranges::range_difference_t<V>` is the right type for the count. For `iota(1LL)` it's a signed
integer type wide enough for `long long`.
```

```stdin
5
4 8 15 16 23
3
```

```expected
4 8 15
sum of first k naturals 6
```

```stdin
2
9 9
5
```

```expected
9 9
sum of first k naturals 15
```

```stdin
3
1 2 3
0
```

```expected hidden

sum of first k naturals 0
```

```stdin
0
1000000
```

```expected hidden

sum of first k naturals 500000500000
```

```checks
must view_interface :: Derive from std::ranges::view_interface.
must all_t :: Write a deduction guide using std::views::all_t.
mustnot views::take|views::counted :: Implement the view yourself.
```
:::

:::exercise Make it pipeable {medium}
`my::scale_view(r, k)` multiplies every element of a range by `k` (it's provided, built on
`std::views::transform`). Write the adaptor object `my::scale` so that both forms work:

```cpp
my::scale(v, 3)                      // call form
v | my::scale(3)                     // pipe form, composable with standard adaptors and itself
v | my::scale(2) | my::scale(5) | std::views::take(2)
```

Write a closure type holding the factor, with a **hidden friend** `operator|(R&& r, closure)`, and a
`scale_fn` with two `operator()` overloads. Declare `inline constexpr scale_fn scale{};`.

**Input:** `n`, `n` integers, then `a`, `b` and `m`.
**Output:** three lines: `scale(v, a)`; `v | scale(a) | scale(b)`; and
`v | scale(b) | std::views::take(m)`. Values separated by spaces (empty line if none).

```cpp starter
#include <iostream>
#include <ranges>
#include <utility>
#include <vector>

namespace my {
template <std::ranges::viewable_range R>
auto scale_view(R&& r, long long k) {
    return std::views::transform(std::forward<R>(r), [k](auto x) { return x * k; });
}
// TODO: closure type, scale_fn, and inline constexpr scale_fn scale{};
}

void print(auto&& r) {
    bool first = true;
    for (auto x : r) {
        if (!first) std::cout << ' ';
        std::cout << x;
        first = false;
    }
    std::cout << '\n';
}

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;
    long long a, b;
    int m;
    std::cin >> a >> b >> m;
    print(my::scale_view(v, a));
}
```

```cpp solution
#include <iostream>
#include <ranges>
#include <utility>
#include <vector>

namespace my {
template <std::ranges::viewable_range R>
auto scale_view(R&& r, long long k) {
    return std::views::transform(std::forward<R>(r), [k](auto x) { return x * k; });
}

struct scale_closure {
    long long k;
    template <std::ranges::viewable_range R>
    friend auto operator|(R&& r, scale_closure c) {
        return scale_view(std::forward<R>(r), c.k);
    }
};

struct scale_fn {
    template <std::ranges::viewable_range R>
    auto operator()(R&& r, long long k) const { return scale_view(std::forward<R>(r), k); }
    scale_closure operator()(long long k) const { return scale_closure{k}; }
};
inline constexpr scale_fn scale{};
}

void print(auto&& r) {
    bool first = true;
    for (auto x : r) {
        if (!first) std::cout << ' ';
        std::cout << x;
        first = false;
    }
    std::cout << '\n';
}

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;
    long long a, b;
    int m;
    std::cin >> a >> b >> m;
    print(my::scale(v, a));
    print(v | my::scale(a) | my::scale(b));
    print(v | my::scale(b) | std::views::take(m));
}
```

```hint
`v | my::scale(a) | my::scale(b)` parses as `(v | my::scale(a)) | my::scale(b)`. The left operand of the
second `|` is a view, which is a `viewable_range`, so the same `operator|` handles it.
```

```hint
Define the `operator|` inside the closure struct as `friend`: it then takes part in overload
resolution only when one of the operands is a `scale_closure`.
```

```stdin
3
1 2 3
2 10 2
```

```expected
2 4 6
20 40 60
10 20
```

```stdin
0
5 5 5
```

```expected hidden



```

```stdin
4
-1 0 7 100
-3 0 10
```

```expected hidden
3 0 -21 -300
0 0 0 0
0 0 0 0
```

```checks
must friend\s+auto\s+operator\| :: Write the pipe as a hidden friend operator| in the closure.
must inline\s+constexpr\s+scale_fn\s+scale :: Declare inline constexpr scale_fn scale{}.
```
:::

:::exercise A filter view that caches begin {hard}
Implement `my::filter_view<V, Pred>` (deriving from `std::ranges::view_interface`) for **forward**
views, with the same caching behavior as the standard one:

- `begin()` searches for the first element satisfying the predicate **only the first time** it's
  called; it stores the result (e.g. in a `std::optional` of the base iterator) and returns the cached
  position afterwards,
- `++it` advances to the next element satisfying the predicate,
- `end()` returns the base's end (assume a common base range),
- include a deduction guide with `std::views::all_t`.

Don't use `std::views::filter`. The program counts predicate calls to check your view is exactly as
lazy as the standard one.

**Input:** `n`, then `n` integers, then a threshold `t`. The predicate is `x > t`.
**Output:**

```
pass 1: VALUES (C1 calls)
pass 2: VALUES (C2 calls)
```

where `VALUES` are the matching values separated by spaces (or `none`) and `C1`, `C2` are the number of
predicate calls made **during** each full pass over the **same** view object.

```cpp starter
#include <functional>
#include <iostream>
#include <optional>
#include <ranges>
#include <vector>

namespace my {
// TODO: filter_view
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    int t;
    std::cin >> t;
    long long calls = 0;
    auto pred = [&calls, t](int x) { ++calls; return x > t; };
    (void)pred;
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <iterator>
#include <optional>
#include <ranges>
#include <utility>
#include <vector>

namespace my {

template <std::ranges::forward_range V, class Pred>
    requires std::ranges::view<V> && std::ranges::common_range<V> &&
             std::indirect_unary_predicate<const Pred, std::ranges::iterator_t<V>>
class filter_view : public std::ranges::view_interface<filter_view<V, Pred>> {
    using BaseIt = std::ranges::iterator_t<V>;
    V base_ = V();
    Pred pred_;
    std::optional<BaseIt> cached_begin_;

    BaseIt find_from(BaseIt it) const {
        auto last = std::ranges::end(base_);
        while (it != last && !std::invoke(pred_, *it)) ++it;
        return it;
    }

public:
    class iterator {
        BaseIt it_{};
        filter_view* parent_ = nullptr;
    public:
        using value_type = std::ranges::range_value_t<V>;
        using difference_type = std::ranges::range_difference_t<V>;
        using iterator_concept = std::forward_iterator_tag;
        iterator() = default;
        iterator(BaseIt it, filter_view* p) : it_(std::move(it)), parent_(p) {}
        decltype(auto) operator*() const { return *it_; }
        iterator& operator++() {
            ++it_;
            it_ = parent_->find_from(it_);
            return *this;
        }
        iterator operator++(int) { auto t = *this; ++*this; return t; }
        friend bool operator==(const iterator& a, const iterator& b) { return a.it_ == b.it_; }
    };

    filter_view(V base, Pred pred) : base_(std::move(base)), pred_(std::move(pred)) {}

    iterator begin() {
        if (!cached_begin_) cached_begin_ = find_from(std::ranges::begin(base_));
        return {*cached_begin_, this};
    }
    iterator end() { return {std::ranges::end(base_), this}; }
};

template <class R, class Pred>
filter_view(R&&, Pred) -> filter_view<std::views::all_t<R>, Pred>;

}  // namespace my

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    int t;
    std::cin >> t;
    long long calls = 0;
    auto pred = [&calls, t](int x) { ++calls; return x > t; };

    my::filter_view view(v, pred);
    static_assert(std::ranges::forward_range<decltype(view)>);
    for (int pass = 1; pass <= 2; ++pass) {
        long long before = calls;
        std::cout << "pass " << pass << ':';
        bool any = false;
        for (int x : view) {
            std::cout << ' ' << x;
            any = true;
        }
        if (!any) std::cout << " none";
        std::cout << " (" << (calls - before) << " calls)\n";
    }
}
```

```hint
Write one private helper, `find_from(it)`, that advances `it` until the predicate holds or the end is
reached. `begin()` uses it once and stores the result; `operator++` steps once and then uses it.
```

```hint
The iterator needs access to the predicate and the base's end, so give it a pointer to its parent
`filter_view` (that's also why `begin()` is non-`const`).
```

```hint
On the second pass, `begin()` costs nothing, so the pass makes `n - (index of first match + 1)` calls
when there is a match, and `0` when nothing matches (the cached begin is already the end).
```

```stdin
6
1 7 3 9 2 8
5
```

```expected
pass 1: 7 9 8 (6 calls)
pass 2: 7 9 8 (4 calls)
```

```stdin
3
1 2 3
10
```

```expected
pass 1: none (3 calls)
pass 2: none (0 calls)
```

```stdin
4
10 20 30 40
0
```

```expected hidden
pass 1: 10 20 30 40 (4 calls)
pass 2: 10 20 30 40 (3 calls)
```

```stdin
0
0
```

```expected hidden
pass 1: none (0 calls)
pass 2: none (0 calls)
```

```checks
must view_interface :: Derive from std::ranges::view_interface.
must optional :: Cache the begin iterator (for example in a std::optional).
mustnot views::filter|ranges::filter_view :: Write the filter view yourself.
```
:::
