---
title: Writing Constrained Algorithms with Projections
summary: Write your own algorithms the way std::ranges does. Iterator/sentinel and range overloads, projections through std::invoke, the indirect callable concepts (indirect_unary_predicate, projected, sortable), function objects instead of function templates, and safe return types.
---

## Anatomy of a ranges algorithm

Every `std::ranges` algorithm follows the same pattern. Here is a simplified `count_if`:

```cpp
struct count_if_fn {
    // 1. the iterator + sentinel overload: does the work
    template <std::input_iterator I, std::sentinel_for<I> S,
              class Proj = std::identity,
              std::indirect_unary_predicate<std::projected<I, Proj>> Pred>
    constexpr std::iter_difference_t<I> operator()(I first, S last, Pred pred, Proj proj = {}) const {
        std::iter_difference_t<I> n = 0;
        for (; first != last; ++first)
            if (std::invoke(pred, std::invoke(proj, *first))) ++n;
        return n;
    }

    // 2. the range overload: forwards to the first one
    template <std::ranges::input_range R, class Proj = std::identity,
              std::indirect_unary_predicate<std::projected<std::ranges::iterator_t<R>, Proj>> Pred>
    constexpr std::ranges::range_difference_t<R> operator()(R&& r, Pred pred, Proj proj = {}) const {
        return (*this)(std::ranges::begin(r), std::ranges::end(r), std::ref(pred), std::ref(proj));
    }
};
inline constexpr count_if_fn count_if{};   // 3. one global function object
```

Each piece has a reason:

- **The sentinel type `S` differs from `I`**, so the algorithm works on C-strings with a sentinel,
  counted ranges, generators and other non-common ranges.
- **`R&&` is a forwarding reference**: the algorithm accepts lvalue containers, temporaries and views.
  `std::ranges::begin(r)` and `std::ranges::end(r)` are the CPOs from the last lesson.
- **The projection defaults to `std::identity`** (returns its argument unchanged), so callers who
  don't need one don't pay for it.
- **`std::invoke`** calls anything callable: a lambda, a function pointer, **or a pointer to member**.
  `std::invoke(&Person::age, p)` is `p.age`; `std::invoke(&Person::name_length, p)` calls a member
  function. That's why `&Person::age` works as a projection.
- **`std::ref(pred)`**: the range overload passes references to the caller's callables down, so a
  stateful predicate isn't copied (and doesn't need to be copyable).

## The indirect callable concepts

The constraints are written in terms of what you get **by dereferencing an iterator**, hence
"indirect":

| Concept | Checks |
| --- | --- |
| `std::projected<I, Proj>` | (a type, not a concept) an "iterator" whose `*` yields `std::invoke(proj, *i)` |
| `std::indirect_unary_predicate<F, I>` | `std::invoke(f, *i)` is valid and returns something boolean |
| `std::indirectly_unary_invocable<F, I>` | `std::invoke(f, *i)` is valid (for `for_each`, `transform`) |
| `std::indirect_strict_weak_order<F, I1, I2>` | `f` is a strict weak ordering on `*i1`, `*i2` (for `min`, `max`, `lower_bound`) |
| `std::indirectly_comparable<I1, I2, F, P1, P2>` | `f(p1(*i1), p2(*i2))` works (for `equal`, `search`) |
| `std::sortable<I, Comp, Proj>` | elements can be permuted in place and ordered by `Comp` after `Proj` |
| `std::mergeable<I1, I2, Out, Comp, P1, P2>` | the requirements of `merge` |

Using them means a call with the wrong kind of callable is rejected **at the call site**, with a message
naming the unsatisfied concept.

## Why function objects?

The standard's `std::ranges::sort` is not a function template but an object (informally a
*niebloid*, after Eric Niebler). Three practical reasons:

1. **No ADL surprises.** When you write `sort(v)` with a `using` declaration, argument-dependent lookup
   could find some other `sort` in the namespace of `v`'s element type. A function object can't be
   hijacked by ADL.
2. **They can be passed around.** `std::ranges::for_each(rows, std::ranges::sort)` passes the
   algorithm itself as the function to apply to each row. A function template can't be passed without
   naming its template arguments.
3. **No explicit template arguments.** Callers never write `count_if<...>`, so the library can change
   the template parameters freely.

## A complete example

`insertion_sort` below is stable, works on bidirectional ranges (so it accepts a `std::list`, unlike
`std::ranges::sort`), takes a comparator and a projection, is `constexpr`, and returns the end
iterator, using `borrowed_iterator_t` so a temporary range gets `std::ranges::dangling`:

```cpp run
#include <algorithm>
#include <array>
#include <functional>
#include <iostream>
#include <iterator>
#include <list>
#include <ranges>
#include <string>
#include <vector>

namespace my {

struct count_if_fn {
    template <std::input_iterator I, std::sentinel_for<I> S, class Proj = std::identity,
              std::indirect_unary_predicate<std::projected<I, Proj>> Pred>
    constexpr std::iter_difference_t<I> operator()(I first, S last, Pred pred, Proj proj = {}) const {
        std::iter_difference_t<I> n = 0;
        for (; first != last; ++first)
            if (std::invoke(pred, std::invoke(proj, *first))) ++n;
        return n;
    }
    template <std::ranges::input_range R, class Proj = std::identity,
              std::indirect_unary_predicate<std::projected<std::ranges::iterator_t<R>, Proj>> Pred>
    constexpr std::ranges::range_difference_t<R> operator()(R&& r, Pred pred, Proj proj = {}) const {
        return (*this)(std::ranges::begin(r), std::ranges::end(r), std::ref(pred), std::ref(proj));
    }
};
inline constexpr count_if_fn count_if{};

struct insertion_sort_fn {
    template <std::bidirectional_iterator I, std::sentinel_for<I> S,
              class Comp = std::ranges::less, class Proj = std::identity>
        requires std::sortable<I, Comp, Proj>
    constexpr I operator()(I first, S last, Comp comp = {}, Proj proj = {}) const {
        I end = std::ranges::next(first, last);        // turn the sentinel into an iterator
        if (first == end) return end;
        for (I i = std::ranges::next(first); i != end; ++i) {
            for (I j = i; j != first; --j) {
                I prev = std::ranges::prev(j);
                if (!std::invoke(comp, std::invoke(proj, *j), std::invoke(proj, *prev))) break;
                std::ranges::iter_swap(j, prev);
            }
        }
        return end;
    }
    template <std::ranges::bidirectional_range R, class Comp = std::ranges::less, class Proj = std::identity>
        requires std::sortable<std::ranges::iterator_t<R>, Comp, Proj>
    constexpr std::ranges::borrowed_iterator_t<R> operator()(R&& r, Comp comp = {}, Proj proj = {}) const {
        return (*this)(std::ranges::begin(r), std::ranges::end(r), std::move(comp), std::move(proj));
    }
};
inline constexpr insertion_sort_fn insertion_sort{};

}  // namespace my

struct Employee {
    std::string name;
    int age;
    double salary;
};

int main() {
    std::vector<Employee> staff{{"ana", 41, 5200}, {"bo", 29, 6100}, {"cy", 35, 4800}, {"di", 29, 7000}};

    std::cout << "younger than 36: "
              << my::count_if(staff, [](int a) { return a < 36; }, &Employee::age) << '\n';

    std::list<Employee> roster(staff.begin(), staff.end());
    my::insertion_sort(roster, std::ranges::greater{}, &Employee::salary);   // a list!
    for (const auto& e : roster) std::cout << e.name << ' ';
    std::cout << "(by salary, descending)\n";

    my::insertion_sort(staff, {}, &Employee::age);                            // stable: bo before di
    for (const auto& e : staff) std::cout << e.name << ' ';
    std::cout << "(by age)\n";

    constexpr auto sorted = [] {
        std::array<int, 5> a{5, 2, 4, 1, 3};
        my::insertion_sort(a);
        return a;
    }();
    static_assert(sorted[0] == 1 && sorted[4] == 5);                          // ran at compile time

    std::cout << "evens in 1..10: "
              << my::count_if(std::views::iota(1, 11), [](int x) { return x % 2 == 0; }) << '\n';
}
```

```output
younger than 36: 3
di bo ana cy (by salary, descending)
bo di cy ana (by age)
evens in 1..10: 5
```

Points to notice:

- `std::sortable` was enough to accept a `std::list`, because the algorithm only needs
  bidirectional iterators. `std::ranges::sort` demands random access.
- **Stability falls out of the comparison direction**: the inner loop only swaps while the element is
  *strictly* less than its predecessor, so equal elements (`bo` and `di`, both 29) keep their order.
- `std::ranges::next(first, last)` converts a sentinel into a real iterator (by walking, or in O(1) for
  sized sentinels). Algorithms that need to go backwards from the end, like this one, must do that.
- `std::ranges::iter_swap` rather than `std::swap(*j, *prev)`: it also works for proxy references such
  as `std::vector<bool>`'s.

## Projections compose with comparators

The comparator is applied to **projected** values: `std::ranges::greater{}` with `&Employee::salary`
compares salaries. To sort by two keys, project to a tuple of references with `std::tie` (tuples
compare lexicographically):

```cpp
std::ranges::sort(staff, {}, [](const Employee& e) { return std::tie(e.age, e.name); });
```

To sort descending by one key and ascending by another, write a comparator, or project a numeric key
to its negation.

## Return types: don't throw information away

An algorithm has often computed more than its "main" result. The standard returns it instead of
discarding it:

- `std::ranges::copy(r, out)` returns `{in, out}` (`std::ranges::in_out_result`): where the input ended
  (handy when the input was a sentinel-terminated range) and where the output ended.
- `std::ranges::minmax_element` returns both iterators; `std::ranges::mismatch` returns both
  positions.
- Algorithms that return iterators into `R` return `std::ranges::borrowed_iterator_t<R>`, and those
  returning subranges return `std::ranges::borrowed_subrange_t<R>`, so calls on temporaries are safe.

Do the same in your own algorithms: return the end iterator you had to compute anyway, and use the
`borrowed_*` aliases in range overloads.

:::quiz
Which projections compile with `std::ranges::sort(people, {}, PROJ)` where
`struct Person { std::string name; int age() const; };`? (select all that apply)

- [x] `&Person::name`
- [x] `&Person::age`
- [x] `[](const Person& p) { return p.name.size(); }`
- [ ] `[](Person& p) { return p.age(); }`, sorting a `const std::vector<Person>`

Projections are called through `std::invoke`, so pointers to data members and to member functions
both work. The last one fails twice over: you can't sort a `const` vector, and the lambda requires a
non-const `Person&`.
:::

:::quiz
Why are the `std::ranges` algorithms function objects rather than function templates? (select all that apply)

- [x] Argument-dependent lookup cannot pick up an unrelated function with the same name.
- [x] They can be passed to other algorithms as callables.
- [ ] Function objects are always faster than functions.
- [ ] Function templates can't have concept constraints.

Being objects disables ADL for the call and makes them first-class values. Performance is the same,
and function templates can be constrained perfectly well.
:::

:::exercise Sum with a projection {easy}
Write a constrained function template `my::sum_by` that adds up the **projected** values of a range:

```cpp
template <std::ranges::input_range R, class Proj = std::identity>
auto sum_by(R&& r, Proj proj = {});
```

Start from a value-initialized result of type
`std::remove_cvref_t<std::invoke_result_t<Proj&, std::ranges::range_reference_t<R>>>`, and add
`std::invoke(proj, x)` for every element `x`.

`main` reads orders (`item quantity unit_price`) and prints the total quantity (projection
`&Order::qty`), the total value (a lambda `qty * price`), and the sum of the quantities themselves via
`sum_by` without a projection on a vector of ints.

**Input:** `n`, then `n` lines `item qty price` (integers).
**Output:** `quantity Q`, `value V`, `check Q` on three lines.

```cpp starter
#include <functional>
#include <iostream>
#include <ranges>
#include <string>
#include <type_traits>
#include <vector>

struct Order {
    std::string item;
    long long qty;
    long long price;
};

namespace my {
// TODO: sum_by
}

int main() {
    int n;
    std::cin >> n;
    std::vector<Order> orders(n);
    for (auto& o : orders) std::cin >> o.item >> o.qty >> o.price;
    std::vector<long long> qtys;
    for (const auto& o : orders) qtys.push_back(o.qty);
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <ranges>
#include <string>
#include <type_traits>
#include <vector>

struct Order {
    std::string item;
    long long qty;
    long long price;
};

namespace my {
template <std::ranges::input_range R, class Proj = std::identity>
auto sum_by(R&& r, Proj proj = {}) {
    using T = std::remove_cvref_t<std::invoke_result_t<Proj&, std::ranges::range_reference_t<R>>>;
    T total{};
    for (auto&& x : r) total += std::invoke(proj, x);
    return total;
}
}

int main() {
    int n;
    std::cin >> n;
    std::vector<Order> orders(n);
    for (auto& o : orders) std::cin >> o.item >> o.qty >> o.price;
    std::vector<long long> qtys;
    for (const auto& o : orders) qtys.push_back(o.qty);

    std::cout << "quantity " << my::sum_by(orders, &Order::qty) << '\n';
    std::cout << "value " << my::sum_by(orders, [](const Order& o) { return o.qty * o.price; }) << '\n';
    std::cout << "check " << my::sum_by(qtys) << '\n';
}
```

```hint
`std::invoke(proj, x)` works for both the member pointer `&Order::qty` (it reads `x.qty`) and the
lambda. With the default `std::identity`, it returns `x` itself.
```

```hint
`std::invoke_result_t<Proj&, std::ranges::range_reference_t<R>>` for `&Order::qty` is
`long long&` (or `const long long&`), hence the `std::remove_cvref_t`.
```

```stdin
3
apple 4 25
pear 10 3
fig 1 400
```

```expected
quantity 15
value 530
check 15
```

```stdin
0
```

```expected hidden
quantity 0
value 0
check 0
```

```stdin
2
bulk 1000000 1000000
neg -5 7
```

```expected hidden
quantity 999995
value 999999999965
check 999995
```

```checks
must std::invoke\s*\( :: Apply the projection with std::invoke.
must std::identity :: Default the projection to std::identity.
must std::ranges::input_range :: Constrain the range with std::ranges::input_range.
```
:::

:::exercise A max_by algorithm object {medium}
Write a ranges-style algorithm **object** `my::max_by`, with an iterator/sentinel overload and a range
overload:

```cpp
inline constexpr max_by_fn max_by{};
// max_by(first, last, comp = std::ranges::less{}, proj = std::identity{}) -> I
// max_by(range, comp = std::ranges::less{}, proj = std::identity{}) -> std::ranges::borrowed_iterator_t<R>
```

It returns an iterator to the **first** element whose projected value is greatest under `comp` (an
element replaces the current best only if `comp(proj(best), proj(x))` is true), or the end for an
empty range. Constrain the comparator with `std::indirect_strict_weak_order<Comp, std::projected<I, Proj>>`.

`main` reads players (`name score`) and prints three lines: the top scorer, the **lowest** scorer
(use `std::ranges::greater` as the comparator), and the player with the longest name (a lambda
projection). Each line is `top NAME SCORE`, `bottom NAME SCORE`, `longest NAME`, or the word `none` in
place of the data if there are no players.

**Input:** `n`, then `n` lines `name score`.

```cpp starter
#include <functional>
#include <iostream>
#include <iterator>
#include <ranges>
#include <string>
#include <vector>

struct Player {
    std::string name;
    int score;
};

namespace my {
// TODO: struct max_by_fn and inline constexpr max_by_fn max_by{};
}

int main() {
    int n;
    std::cin >> n;
    std::vector<Player> ps(n);
    for (auto& p : ps) std::cin >> p.name >> p.score;
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <iterator>
#include <ranges>
#include <string>
#include <vector>

struct Player {
    std::string name;
    int score;
};

namespace my {
struct max_by_fn {
    template <std::forward_iterator I, std::sentinel_for<I> S, class Proj = std::identity,
              std::indirect_strict_weak_order<std::projected<I, Proj>> Comp = std::ranges::less>
    constexpr I operator()(I first, S last, Comp comp = {}, Proj proj = {}) const {
        if (first == last) return first;
        I best = first;
        for (++first; first != last; ++first)
            if (std::invoke(comp, std::invoke(proj, *best), std::invoke(proj, *first))) best = first;
        return best;
    }
    template <std::ranges::forward_range R, class Proj = std::identity,
              std::indirect_strict_weak_order<std::projected<std::ranges::iterator_t<R>, Proj>> Comp = std::ranges::less>
    constexpr std::ranges::borrowed_iterator_t<R> operator()(R&& r, Comp comp = {}, Proj proj = {}) const {
        return (*this)(std::ranges::begin(r), std::ranges::end(r), std::ref(comp), std::ref(proj));
    }
};
inline constexpr max_by_fn max_by{};
}

int main() {
    int n;
    std::cin >> n;
    std::vector<Player> ps(n);
    for (auto& p : ps) std::cin >> p.name >> p.score;

    auto top = my::max_by(ps, {}, &Player::score);
    auto bottom = my::max_by(ps, std::ranges::greater{}, &Player::score);
    auto longest = my::max_by(ps, {}, [](const Player& p) { return p.name.size(); });

    if (top == ps.end()) {
        std::cout << "top none\nbottom none\nlongest none\n";
        return 0;
    }
    std::cout << "top " << top->name << ' ' << top->score << '\n';
    std::cout << "bottom " << bottom->name << ' ' << bottom->score << '\n';
    std::cout << "longest " << longest->name << '\n';
}
```

```hint
Put the constrained template parameter for the comparator **after** `Proj`, because its constraint
mentions `Proj`: `class Proj = std::identity, std::indirect_strict_weak_order<std::projected<I, Proj>> Comp = std::ranges::less`.
```

```hint
"First wins on ties" means you only replace `best` when `comp(proj(*best), proj(*it))` is true. With
`std::ranges::greater`, that is "strictly smaller", so the first of several equal minimums is kept.
```

```stdin
4
ann 70
bartholomew 95
cy 95
dee 12
```

```expected
top bartholomew 95
bottom dee 12
longest bartholomew
```

```stdin
0
```

```expected
top none
bottom none
longest none
```

```stdin
3
aa 5
bb 5
cc 5
```

```expected hidden
top aa 5
bottom aa 5
longest aa
```

```checks
must indirect_strict_weak_order :: Constrain the comparator with std::indirect_strict_weak_order.
must borrowed_iterator_t :: The range overload must return std::ranges::borrowed_iterator_t<R>.
must inline\s+constexpr\s+\w+\s+max_by\s*\{ :: Make max_by an inline constexpr function object.
```
:::

:::exercise Insertion sort that counts {medium}
Write `my::insertion_sort` as a function object with an iterator/sentinel overload and a range
overload, constrained with `std::bidirectional_iterator` and `std::sortable<I, Comp, Proj>`. Use
exactly this algorithm: for each position `i` from the second element on, let `j = i`; while
`j != first` and `comp(proj(*j), proj(*prev(j)))` is true, swap `*j` and `*prev(j)` and step `j` back.

Count every call of the comparator in a global `long long comparisons`.

`main` reads numbers into a **`std::list<int>`**, sorts it with your algorithm using the comparator
and projection selected by the mode, and prints the sorted values and the comparison count.

**Input:** a mode (`asc`: default comparator, no projection; `desc`: `std::ranges::greater`;
`abs`: default comparator with an absolute-value projection), then `n` and `n` integers.
**Output:** the values separated by spaces (an empty line if `n = 0`), then `comparisons C`.

```cpp starter
#include <cstdlib>
#include <functional>
#include <iostream>
#include <iterator>
#include <list>
#include <ranges>
#include <string>

long long comparisons = 0;

namespace my {
// TODO: insertion_sort
}

int main() {
    std::string mode;
    int n;
    std::cin >> mode >> n;
    std::list<int> values;
    for (int i = 0; i < n; ++i) {
        int x;
        std::cin >> x;
        values.push_back(x);
    }
    std::cout << "comparisons " << comparisons << '\n';
}
```

```cpp solution
#include <cstdlib>
#include <functional>
#include <iostream>
#include <iterator>
#include <list>
#include <ranges>
#include <string>

long long comparisons = 0;

namespace my {
struct insertion_sort_fn {
    template <std::bidirectional_iterator I, std::sentinel_for<I> S,
              class Comp = std::ranges::less, class Proj = std::identity>
        requires std::sortable<I, Comp, Proj>
    I operator()(I first, S last, Comp comp = {}, Proj proj = {}) const {
        I end = std::ranges::next(first, last);
        if (first == end) return end;
        for (I i = std::ranges::next(first); i != end; ++i) {
            for (I j = i; j != first; --j) {
                I prev = std::ranges::prev(j);
                ++comparisons;
                if (!std::invoke(comp, std::invoke(proj, *j), std::invoke(proj, *prev))) break;
                std::ranges::iter_swap(j, prev);
            }
        }
        return end;
    }
    template <std::ranges::bidirectional_range R, class Comp = std::ranges::less, class Proj = std::identity>
        requires std::sortable<std::ranges::iterator_t<R>, Comp, Proj>
    std::ranges::borrowed_iterator_t<R> operator()(R&& r, Comp comp = {}, Proj proj = {}) const {
        return (*this)(std::ranges::begin(r), std::ranges::end(r), std::move(comp), std::move(proj));
    }
};
inline constexpr insertion_sort_fn insertion_sort{};
}

int main() {
    std::string mode;
    int n;
    std::cin >> mode >> n;
    std::list<int> values;
    for (int i = 0; i < n; ++i) {
        int x;
        std::cin >> x;
        values.push_back(x);
    }
    if (mode == "asc") my::insertion_sort(values);
    else if (mode == "desc") my::insertion_sort(values, std::ranges::greater{});
    else my::insertion_sort(values, {}, [](int x) { return std::abs(x); });

    bool first = true;
    for (int x : values) {
        if (!first) std::cout << ' ';
        std::cout << x;
        first = false;
    }
    std::cout << '\n' << "comparisons " << comparisons << '\n';
}
```

```hint
`std::ranges::next(first, last)` turns the sentinel into an iterator, and `std::ranges::prev(j)` steps
back one position; both work on bidirectional iterators.
```

```hint
Count **before** testing: `++comparisons; if (!std::invoke(comp, std::invoke(proj, *j), std::invoke(proj, *prev))) break;`.
A sorted input of `n` elements needs exactly `n - 1` comparisons.
```

```stdin
asc 5
5 2 4 1 3
```

```expected
1 2 3 4 5
comparisons 9
```

```stdin
desc 4
1 2 3 4
```

```expected
4 3 2 1
comparisons 6
```

```stdin
abs 5
-3 2 -1 3 0
```

```expected hidden
0 -1 2 -3 3
comparisons 8
```

```stdin
asc 0
```

```expected hidden

comparisons 0
```

```checks
must std::sortable :: Constrain the algorithm with std::sortable.
must std::bidirectional_iterator :: Require only std::bidirectional_iterator.
mustnot \.sort\s*\( :: Don't call std::list::sort; implement the algorithm.
```
:::
