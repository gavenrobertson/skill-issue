---
title: "Iterators & Ranges in Depth: Challenges"
summary: Hard problems where you build the range machinery yourself. A random-access strided view you can sort through, a lazy split view, a pipeable chunk adaptor, a flattening view that skips empty rows, and a streaming top-k algorithm with projections.
---

Each of these problems asks you to write a piece of range infrastructure: an iterator, a view or an
algorithm, and then use it **together with the standard library**. The tests are designed so that
"almost right" iterators fail: off-by-one ends, empty inner ranges, ties, empty input, and iterators
that don't really satisfy the concept a standard algorithm needs.

Write `static_assert`s for the concepts your types must model. They will save you from most of the
compile errors you'd otherwise meet deep inside `<algorithm>`.

## Warm-up: predict the output

:::quiz
What is the strongest iterator concept modeled by `std::ranges::iterator_t<decltype(r)>` for
`auto r = v | std::views::filter(p) | std::views::transform(f);` where `v` is a `std::vector<int>`?

- [ ] `std::random_access_iterator`
- [x] `std::bidirectional_iterator`
- [ ] `std::forward_iterator`
- [ ] `std::input_iterator`

`filter_view` can't jump (it must test every element in between), so it caps the category at
bidirectional; `transform_view` keeps whatever its base offers.
:::

:::quiz
What does this print?

```cpp
std::vector<int> v{3, 8, 1, 9};
int calls = 0;
auto r = v | std::views::filter([&](int x) { ++calls; return x > 2; });
auto n1 = std::ranges::distance(r);
auto n2 = std::ranges::distance(r);
std::cout << n1 << n2 << ' ' << calls;
```

- [ ] `33 8`
- [x] `33 7`
- [ ] `33 4`
- [ ] `34 7`

The first pass tests all 4 elements. The second pass reuses the cached `begin()` (which points at `3`),
so it only tests the 3 elements after it: 7 calls in total.
:::

## Problems

:::exercise Strided view {hard}
Write a view `Strided` over a `std::vector<int>` that presents the elements at indices
`offset, offset + stride, offset + 2*stride, ...` (while the index is `< n`). Its iterator must model
**`std::random_access_iterator`** with `int&` as its reference type, and `Strided` must be a
`std::ranges::view` deriving from `std::ranges::view_interface` (so you get `size()`, `empty()` and
`operator[]` for free). Prove it with `static_assert`s.

> **Warning:** Don't represent positions as raw pointers `data + offset + i * stride`: the end position
> can lie far beyond the end of the vector, and even *computing* such a pointer is undefined behavior.
> Store an index instead.

**Input:** `n`, `n` integers, then commands until end of input, each with an `offset o >= 0` and a
`stride s >= 1`:

| Command | Output |
| --- | --- |
| `show o s` | the view's elements separated by spaces, or `empty` |
| `rev o s` | the view reversed (use `std::views::reverse`), or `empty` |
| `size o s` | the number of elements |
| `at o s i` | the element at position `i` of the view (`operator[]`), or `out of range` |
| `max o s` | the largest element (`std::ranges::max_element`), or `empty` |
| `sort o s` | sort the view's elements **in place** with `std::ranges::sort`, then print the whole vector |

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
}
```

```cpp solution
#include <algorithm>
#include <compare>
#include <cstddef>
#include <iostream>
#include <iterator>
#include <ranges>
#include <string>
#include <vector>

class Strided : public std::ranges::view_interface<Strided> {
public:
    class iterator {
    public:
        using iterator_concept = std::random_access_iterator_tag;
        using iterator_category = std::random_access_iterator_tag;
        using value_type = int;
        using difference_type = std::ptrdiff_t;
        using reference = int&;

        iterator() = default;
        iterator(int* base, difference_type offset, difference_type stride, difference_type i)
            : base_(base), offset_(offset), stride_(stride), i_(i) {}

        reference operator*() const { return base_[offset_ + i_ * stride_]; }
        reference operator[](difference_type n) const { return *(*this + n); }
        iterator& operator++() { ++i_; return *this; }
        iterator operator++(int) { iterator t = *this; ++i_; return t; }
        iterator& operator--() { --i_; return *this; }
        iterator operator--(int) { iterator t = *this; --i_; return t; }
        iterator& operator+=(difference_type n) { i_ += n; return *this; }
        iterator& operator-=(difference_type n) { i_ -= n; return *this; }
        friend iterator operator+(iterator it, difference_type n) { return it += n; }
        friend iterator operator+(difference_type n, iterator it) { return it += n; }
        friend iterator operator-(iterator it, difference_type n) { return it -= n; }
        friend difference_type operator-(const iterator& a, const iterator& b) { return a.i_ - b.i_; }
        friend bool operator==(const iterator& a, const iterator& b) { return a.i_ == b.i_; }
        friend std::strong_ordering operator<=>(const iterator& a, const iterator& b) { return a.i_ <=> b.i_; }

    private:
        int* base_ = nullptr;
        difference_type offset_ = 0, stride_ = 1, i_ = 0;
    };

    Strided() = default;
    Strided(std::vector<int>& v, std::ptrdiff_t offset, std::ptrdiff_t stride)
        : base_(v.data()), offset_(offset), stride_(stride) {
        std::ptrdiff_t n = static_cast<std::ptrdiff_t>(v.size());
        count_ = offset < n ? (n - offset + stride - 1) / stride : 0;
    }
    iterator begin() const { return {base_, offset_, stride_, 0}; }
    iterator end() const { return {base_, offset_, stride_, count_}; }

private:
    int* base_ = nullptr;
    std::ptrdiff_t offset_ = 0, stride_ = 1, count_ = 0;
};

static_assert(std::random_access_iterator<Strided::iterator>);
static_assert(std::ranges::random_access_range<Strided>);
static_assert(std::ranges::sized_range<Strided>);
static_assert(std::ranges::view<Strided>);

template <std::ranges::input_range R>
void print(R&& r) {
    bool first = true;
    for (int x : r) {
        if (!first) std::cout << ' ';
        std::cout << x;
        first = false;
    }
    if (first) std::cout << "empty";
    std::cout << '\n';
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    std::string cmd;
    while (std::cin >> cmd) {
        std::ptrdiff_t o, s;
        std::cin >> o >> s;
        Strided view(v, o, s);
        if (cmd == "show") print(view);
        else if (cmd == "rev") print(view | std::views::reverse);
        else if (cmd == "size") std::cout << view.size() << '\n';
        else if (cmd == "sort") { std::ranges::sort(view); print(v); }
        else if (cmd == "at") {
            std::ptrdiff_t i;
            std::cin >> i;
            if (i >= 0 && i < std::ranges::ssize(view)) std::cout << view[i] << '\n';
            else std::cout << "out of range\n";
        } else if (cmd == "max") {
            if (view.empty()) std::cout << "empty\n";
            else std::cout << *std::ranges::max_element(view) << '\n';
        }
    }
}
```

```hint
The view's size is `(n - o + s - 1) / s` when `o < n`, and `0` otherwise. `end()` is the iterator at
position `size`.
```

```hint
`std::ranges::sort` needs `std::random_access_iterator` **and** `std::sortable` (the elements must be
swappable through `*it`), so `operator*` must return a real `int&`. Give the iterator
`operator<=>` returning `std::strong_ordering` for the relational operators.
```

```hint
For `rev`, `std::views::reverse` needs a bidirectional, common range: `begin()` and `end()` must
return the same iterator type, and both must be `const` member functions if you iterate a `const` view.
```

```stdin
10
9 8 7 6 5 4 3 2 1 0
show 0 3
size 0 3
rev 1 4
at 2 2 3
at 2 2 4
sort 0 2
sort 1 3
show 12 1
size 9 5
max 3 100
```

```expected
9 6 3 0
4
0 4 8
1
out of range
1 8 3 6 5 4 7 2 9 0
1 2 3 6 5 4 7 8 9 0
empty
1
6
```

```stdin
1
42
show 0 1
rev 0 5
sort 0 1
at 0 7 0
at 0 7 -1
size 1 1
max 0 1
```

```expected hidden
42
42
42
42
out of range
0
42
```

```stdin
6
3 1 2 6 5 4
sort 0 1
rev 0 1
show 5 2
sort 2 2
size 0 6
```

```expected hidden
1 2 3 4 5 6
6 5 4 3 2 1
6
1 2 3 4 5 6
1
```

```checks
must static_assert\s*\(\s*std::random_access_iterator :: Assert that your iterator models std::random_access_iterator.
must view_interface :: Derive the view from std::ranges::view_interface.
must std::ranges::sort :: Sort through the view with std::ranges::sort.
mustnot views::stride :: std::views::stride is C++23; write the view yourself.
```
:::

:::exercise Lazy split view {hard}
Write a lazy view `SplitView` that splits a `std::string_view` on a delimiter character and yields
each token as a `std::string_view` **without copying anything**. It must be a `std::ranges::forward_range`
and a `std::ranges::view` (derive from `std::ranges::view_interface`), and since its tokens point into
the original text, also mark it as a borrowed range.

**Splitting rules** (like Python's `str.split(d)`): consecutive delimiters produce empty tokens, a
leading or trailing delimiter produces an empty token at that end, a text without delimiters is one
token, and an **empty text has zero tokens**.

**Input:** lines until end of input. Each line is `D|TEXT`: the first character is the delimiter, the
second is `|`, and the rest is the text (possibly empty).
**Output:** for each line, two lines: `N tokens:` followed by ` [token]` for each token, and
`longest: T` with the **first** longest token (use `std::ranges::max_element` with a projection), or
`longest: -` if there are no tokens.

```cpp starter
#include <iostream>
#include <string>
#include <string_view>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <iterator>
#include <ranges>
#include <string>
#include <string_view>

class SplitView : public std::ranges::view_interface<SplitView> {
public:
    class iterator {
    public:
        using value_type = std::string_view;
        using difference_type = std::ptrdiff_t;
        using iterator_concept = std::forward_iterator_tag;

        iterator() = default;
        iterator(std::string_view text, char delim, std::size_t pos) : text_(text), delim_(delim), pos_(pos) { find_end(); }

        std::string_view operator*() const { return text_.substr(pos_, end_ - pos_); }
        iterator& operator++() {
            if (end_ == text_.size()) { pos_ = std::string_view::npos; return *this; }   // that was the last token
            pos_ = end_ + 1;
            find_end();
            return *this;
        }
        iterator operator++(int) { iterator t = *this; ++*this; return t; }
        bool operator==(const iterator& o) const { return pos_ == o.pos_; }
        bool operator==(std::default_sentinel_t) const { return pos_ == std::string_view::npos; }

    private:
        void find_end() {
            if (pos_ == std::string_view::npos) return;
            std::size_t e = text_.find(delim_, pos_);
            end_ = (e == std::string_view::npos) ? text_.size() : e;
        }
        std::string_view text_;
        char delim_ = ' ';
        std::size_t pos_ = std::string_view::npos;
        std::size_t end_ = 0;
    };

    SplitView() = default;
    SplitView(std::string_view text, char delim) : text_(text), delim_(delim) {}
    iterator begin() const { return text_.empty() ? iterator{} : iterator{text_, delim_, 0}; }
    std::default_sentinel_t end() const { return {}; }

private:
    std::string_view text_;
    char delim_ = ' ';
};

template <>
inline constexpr bool std::ranges::enable_borrowed_range<SplitView> = true;

static_assert(std::forward_iterator<SplitView::iterator>);
static_assert(std::ranges::forward_range<SplitView>);
static_assert(std::ranges::view<SplitView>);

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.size() < 2) continue;
        char delim = line[0];
        std::string_view text = std::string_view(line).substr(2);
        SplitView tokens(text, delim);
        auto count = std::ranges::distance(tokens);
        std::cout << count << " tokens:";
        for (std::string_view t : tokens) std::cout << " [" << t << ']';
        std::cout << '\n';
        if (count == 0) std::cout << "longest: -\n";
        else std::cout << "longest: " << *std::ranges::max_element(tokens, {}, [](std::string_view t) { return t.size(); }) << '\n';
    }
}
```

```hint
Let the iterator remember the text, the delimiter, the start of the current token (`pos`) and its end
(the next delimiter or the end of the text). Use `std::string_view::npos` as "past the last token", and
compare against `std::default_sentinel_t` for the end.
```

```hint
The tricky part is the last token: after the token that ends at the end of the text, the next `++`
must produce "past the end", but after a token that ends at a delimiter there is always one more token
(possibly empty).
```

```stdin
,|a,,b
 |to be or not
;|
```

```expected
3 tokens: [a] [] [b]
longest: a
4 tokens: [to] [be] [or] [not]
longest: not
0 tokens:
longest: -
```

```stdin
,|,
-|x-
,|lonely
```

```expected hidden
2 tokens: [] []
longest: 
2 tokens: [x] []
longest: x
1 tokens: [lonely]
longest: lonely
```

```stdin
:|::a::bb
```

```expected hidden
5 tokens: [] [] [a] [] [bb]
longest: bb
```

```checks
must view_interface :: Derive the view from std::ranges::view_interface.
must enable_borrowed_range :: Mark the view as a borrowed range.
mustnot views::split|lazy_split|getline\s*\([^)]*,\s*\w+\s*,|find_first_of :: Write the splitting logic yourself.
```
:::

:::exercise Pipeable chunk adaptor {hard}
Write `my::chunk_view` and the adaptor object `my::chunk` so that `v | my::chunk(k)` splits a forward
range into consecutive chunks of `k` elements (the last chunk may be shorter). Each chunk is a
`std::ranges::subrange` of the underlying iterators, so no elements are copied. The result must be a
`std::ranges::view`, so it composes with standard adaptors:

```cpp
auto sums = v | my::chunk(k) | std::views::transform(sum_of_chunk);
```

Don't use `std::views::chunk` (C++23).

**Input:** `n`, `n` integers, then `k >= 1`.
**Output:** if there are no chunks, just `no chunks`. Otherwise four lines:

```
[1 2 3][4 5 6][7]
sums: 6 15 7
chunks: 3
best chunk 1 (sum 15)
```

The last line is the index of the **first** chunk with the largest sum (find it with
`std::ranges::max_element` on the transformed view).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <iterator>
#include <numeric>
#include <ranges>
#include <utility>
#include <vector>

namespace my {

template <std::ranges::forward_range V>
    requires std::ranges::view<V>
class chunk_view : public std::ranges::view_interface<chunk_view<V>> {
    using BaseIt = std::ranges::iterator_t<V>;
    using Diff = std::ranges::range_difference_t<V>;
    V base_ = V();
    Diff n_ = 1;

public:
    class iterator {
        BaseIt cur_{};
        BaseIt next_{};
        std::ranges::sentinel_t<V> end_{};
        Diff n_ = 1;
    public:
        using value_type = std::ranges::subrange<BaseIt>;
        using difference_type = Diff;
        using iterator_concept = std::forward_iterator_tag;
        iterator() = default;
        iterator(BaseIt cur, std::ranges::sentinel_t<V> end, Diff n) : cur_(cur), end_(end), n_(n) {
            next_ = std::ranges::next(cur_, n_, end_);
        }
        value_type operator*() const { return {cur_, next_}; }
        iterator& operator++() {
            cur_ = next_;
            next_ = std::ranges::next(cur_, n_, end_);
            return *this;
        }
        iterator operator++(int) { auto t = *this; ++*this; return t; }
        friend bool operator==(const iterator& a, const iterator& b) { return a.cur_ == b.cur_; }
        friend bool operator==(const iterator& a, std::default_sentinel_t) { return a.cur_ == a.end_; }
    };

    chunk_view() requires std::default_initializable<V> = default;
    chunk_view(V base, Diff n) : base_(std::move(base)), n_(n) {}
    iterator begin() { return {std::ranges::begin(base_), std::ranges::end(base_), n_}; }
    std::default_sentinel_t end() { return {}; }
};

template <class R>
chunk_view(R&&, std::ranges::range_difference_t<R>) -> chunk_view<std::views::all_t<R>>;

struct chunk_closure {
    std::ptrdiff_t n;
    template <std::ranges::viewable_range R>
        requires std::ranges::forward_range<R>
    friend auto operator|(R&& r, chunk_closure c) { return chunk_view(std::forward<R>(r), c.n); }
};

struct chunk_fn {
    template <std::ranges::viewable_range R>
        requires std::ranges::forward_range<R>
    auto operator()(R&& r, std::ptrdiff_t n) const { return chunk_view(std::forward<R>(r), n); }
    chunk_closure operator()(std::ptrdiff_t n) const { return {n}; }
};
inline constexpr chunk_fn chunk{};

}

static_assert(std::ranges::forward_range<my::chunk_view<std::views::all_t<std::vector<int>&>>>);
static_assert(std::ranges::view<my::chunk_view<std::views::all_t<std::vector<int>&>>>);

int main() {
    int n;
    std::ptrdiff_t k;
    std::cin >> n;
    std::vector<long long> v(n);
    for (auto& x : v) std::cin >> x;
    std::cin >> k;

    auto chunks = v | my::chunk(k);
    if (std::ranges::begin(chunks) == std::ranges::end(chunks)) {
        std::cout << "no chunks\n";
        return 0;
    }
    for (auto c : chunks) {
        std::cout << '[';
        bool first = true;
        for (long long x : c) { if (!first) std::cout << ' '; std::cout << x; first = false; }
        std::cout << ']';
    }
    std::cout << '\n';
    auto sums = v | my::chunk(k) | std::views::transform([](auto c) {
        long long s = 0;
        for (long long x : c) s += x;
        return s;
    });
    std::cout << "sums:";
    for (long long s : sums) std::cout << ' ' << s;
    std::cout << '\n';
    std::cout << "chunks: " << std::ranges::distance(chunks) << '\n';
    auto best = std::ranges::max_element(sums);
    std::cout << "best chunk " << std::ranges::distance(std::ranges::begin(sums), best) << " (sum " << *best << ")\n";
}
```

```hint
The iterator can hold the start of the current chunk, the start of the next one, and the base's end.
`std::ranges::next(it, k, end)` advances by `k` but never past `end`, which handles the short last
chunk.
```

```hint
To be usable after `|` with `std::views::transform`, your chunk view must model `std::ranges::view`:
derive it from `std::ranges::view_interface<chunk_view<V>>`, store the base **view** (use
`std::views::all_t` in a deduction guide), and keep it default constructible and movable.
```

```stdin
7
1 2 3 4 5 6 7
3
```

```expected
[1 2 3][4 5 6][7]
sums: 6 15 7
chunks: 3
best chunk 1 (sum 15)
```

```stdin
0
4
```

```expected
no chunks
```

```stdin
3
-1 -2 -3
5
```

```expected hidden
[-1 -2 -3]
sums: -6
chunks: 1
best chunk 0 (sum -6)
```

```stdin
4
5 -5 5 -5
1
```

```expected hidden
[5][-5][5][-5]
sums: 5 -5 5 -5
chunks: 4
best chunk 0 (sum 5)
```

```checks
must friend\s+auto\s+operator\| :: Make the adaptor pipeable with a hidden friend operator|.
must view_interface :: Derive the chunk view from std::ranges::view_interface.
must views::transform :: Compose your adaptor with std::views::transform.
mustnot views::chunk :: Write the chunk view yourself.
```
:::

:::exercise Flatten the rows {hard}
Write a forward view `Flatten` over a `const std::vector<std::vector<int>>&` that presents all the
elements of all rows in order, **skipping empty rows** anywhere (at the start, in the middle, at the end,
or all of them). Its iterator must model `std::forward_iterator`; check it with `static_assert`.

Then answer queries with **standard algorithms** applied to your view.

**Input:** `r`, then `r` rows, each `len x1 ... xlen` (`len` may be `0`). Then queries until end of input:

- `count X`: print `count X: C` (`std::ranges::count`),
- `first_above X`: print `first above X: V at I` where `I` is the position in the flattened sequence
  (`std::ranges::find_if` and `std::ranges::distance`), or `none above X`,
- `take M`: print `take M:` followed by ` V` for each of the first `M` elements
  (`std::views::take` on your view).

Before the queries print `all:` followed by ` V` for every element, and `count: N` (the total).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int r;
    std::cin >> r;
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <iterator>
#include <ranges>
#include <sstream>
#include <string>
#include <vector>

class Flatten : public std::ranges::view_interface<Flatten> {
    using Outer = std::vector<std::vector<int>>;
public:
    class iterator {
        const Outer* rows_ = nullptr;
        std::size_t row_ = 0, col_ = 0;
        void skip_empty() {
            while (row_ < rows_->size() && col_ == (*rows_)[row_].size()) {
                ++row_;
                col_ = 0;
            }
        }
    public:
        using value_type = int;
        using difference_type = std::ptrdiff_t;
        using iterator_concept = std::forward_iterator_tag;
        iterator() = default;
        iterator(const Outer* rows, std::size_t row) : rows_(rows), row_(row) { skip_empty(); }
        const int& operator*() const { return (*rows_)[row_][col_]; }
        iterator& operator++() { ++col_; skip_empty(); return *this; }
        iterator operator++(int) { auto t = *this; ++*this; return t; }
        bool operator==(const iterator& o) const { return row_ == o.row_ && col_ == o.col_; }
    };
    Flatten() = default;
    explicit Flatten(const Outer& rows) : rows_(&rows) {}
    iterator begin() const { return {rows_, 0}; }
    iterator end() const { return {rows_, rows_->size()}; }
private:
    const Outer* rows_ = nullptr;
};

static_assert(std::forward_iterator<Flatten::iterator>);
static_assert(std::ranges::forward_range<Flatten>);
static_assert(std::ranges::view<Flatten>);

int main() {
    int r;
    std::cin >> r;
    std::vector<std::vector<int>> rows(r);
    for (auto& row : rows) {
        int len;
        std::cin >> len;
        row.resize(len);
        for (int& x : row) std::cin >> x;
    }
    Flatten flat(rows);
    std::cout << "all:";
    for (int x : flat) std::cout << ' ' << x;
    std::cout << "\ncount: " << std::ranges::distance(flat) << '\n';
    std::string cmd;
    while (std::cin >> cmd) {
        int x;
        std::cin >> x;
        if (cmd == "count") std::cout << "count " << x << ": " << std::ranges::count(flat, x) << '\n';
        else if (cmd == "first_above") {
            auto it = std::ranges::find_if(flat, [x](int y) { return y > x; });
            if (it == flat.end()) std::cout << "none above " << x << '\n';
            else std::cout << "first above " << x << ": " << *it << " at " << std::ranges::distance(flat.begin(), it) << '\n';
        } else if (cmd == "take") {
            std::cout << "take " << x << ":";
            for (int y : flat | std::views::take(x)) std::cout << ' ' << y;
            std::cout << '\n';
        }
    }
}
```

```hint
Represent a position as `(row, col)`. After every step, and once in the constructor, skip forward over
rows where `col == row.size()`. The end iterator is `(rows.size(), 0)`, which is exactly where skipping
stops after the last row.
```

```hint
Comparing `(row, col)` pairs is a correct `operator==` only if every position is **normalized** (never
sitting at the end of a row). That's why skipping must happen in the constructor too, not just in `++`.
```

```stdin
5
0
3 1 2 3
0
2 4 5
0
count 2
first_above 3
take 4
first_above 9
```

```expected
all: 1 2 3 4 5
count: 5
count 2: 1
first above 3: 4 at 3
take 4: 1 2 3 4
none above 9
```

```stdin
3
0
0
0
take 2
count 0
```

```expected hidden
all:
count: 0
take 2:
count 0: 0
```

```stdin
4
2 7 7
0
1 7
3 -1 8 7
count 7
first_above 7
take 10
```

```expected hidden
all: 7 7 7 -1 8 7
count: 6
count 7: 4
first above 7: 8 at 4
take 10: 7 7 7 -1 8 7
```

```checks
must static_assert\s*\(\s*std::forward_iterator :: Assert that your iterator models std::forward_iterator.
mustnot views::join :: Write the flattening view yourself.
must std::ranges::find_if :: Use std::ranges::find_if on your view.
```
:::

:::exercise Top-k of a stream {hard}
Write a ranges-style algorithm object `my::top_k(range, k, comp = std::ranges::less{}, proj = std::identity{})`
that returns a `std::vector` with the `k` **best** elements of an **input range**, best first. An
element `y` is better than `x` when `comp(proj(x), proj(y))` is true; elements with equal projected
values keep their input order (earlier first).

The range is `std::views::istream<long long>(std::cin)`, a single-pass range: you can't sort it or
iterate it twice, so keep only the current best `k` while reading. Constrain the algorithm with
`std::ranges::input_range` and `std::indirect_strict_weak_order<Comp, std::projected<...>>`, and apply
the projection with `std::invoke`. Count in a global `seen` how many elements the algorithm reads (for
`k = 0` it must not read any).

**Input:** `k`, a mode, then integers until end of input. Modes: `max` (default comparator), `min`
(`std::ranges::greater`), `abs` (projection `|x|`), `digit` (projection: last decimal digit of `|x|`).
**Output:** `top:` followed by ` V` per selected element (or ` none`), then `seen N`.

```cpp starter
#include <iostream>
#include <ranges>
#include <string>

int main() {
    std::size_t k;
    std::string mode;
    std::cin >> k >> mode;
}
```

```cpp solution
#include <cstddef>
#include <cstdlib>
#include <functional>
#include <iostream>
#include <iterator>
#include <ranges>
#include <string>
#include <vector>

long long seen = 0;

namespace my {
struct top_k_fn {
    template <std::ranges::input_range R, class Proj = std::identity,
              std::indirect_strict_weak_order<std::projected<std::ranges::iterator_t<R>, Proj>> Comp = std::ranges::less>
        requires std::copyable<std::ranges::range_value_t<R>>
    std::vector<std::ranges::range_value_t<R>> operator()(R&& r, std::size_t k, Comp comp = {}, Proj proj = {}) const {
        std::vector<std::ranges::range_value_t<R>> best;     // best first
        if (k == 0) return best;
        for (auto&& x : r) {
            ++seen;
            // find the first position whose element is worse than x
            std::size_t pos = best.size();
            for (std::size_t i = 0; i < best.size(); ++i) {
                if (std::invoke(comp, std::invoke(proj, best[i]), std::invoke(proj, x))) { pos = i; break; }
            }
            if (pos == best.size() && best.size() == k) continue;
            best.insert(best.begin() + static_cast<std::ptrdiff_t>(pos), x);
            if (best.size() > k) best.pop_back();
        }
        return best;
    }
};
inline constexpr top_k_fn top_k{};
}

int main() {
    std::size_t k;
    std::string mode;
    std::cin >> k >> mode;
    auto input = std::views::istream<long long>(std::cin);
    std::vector<long long> result;
    if (mode == "max") result = my::top_k(input, k);
    else if (mode == "min") result = my::top_k(input, k, std::ranges::greater{});
    else if (mode == "abs") result = my::top_k(input, k, {}, [](long long x) { return x < 0 ? -x : x; });
    else result = my::top_k(input, k, {}, [](long long x) { return ((x % 10) + 10) % 10; });
    std::cout << "top:";
    for (long long x : result) std::cout << ' ' << x;
    if (result.empty()) std::cout << " none";
    std::cout << "\nseen " << seen << '\n';
}
```

```hint
Keep a small vector `best`, ordered best first. For each new element, find the first position whose
element is **strictly worse** (`comp(proj(best[i]), proj(x))`); inserting there puts it after all equal
ones, which keeps ties in input order. Then drop the last element if the vector grew past `k`.
```

```hint
`std::views::istream<long long>(std::cin)` reads lazily as you iterate. Pass it as an lvalue (store it
in a variable first) so your `R&&` binds to it.
```

```stdin
3 max 5 1 9 3 9 7
```

```expected
top: 9 9 7
seen 6
```

```stdin
3 abs 4 -7 7 -2 6
```

```expected
top: -7 7 6
seen 5
```

```stdin
2 digit 15 23 35 9 19 4
```

```expected hidden
top: 9 19
seen 6
```

```stdin
0 max 1 2 3
```

```expected hidden
top: none
seen 0
```

```stdin
4 min 3 3 3
```

```expected hidden
top: 3 3 3
seen 3
```

```stdin
2 min 5 1 9 1 3
```

```expected hidden
top: 1 1
seen 5
```

```checks
must views::istream :: Read the numbers through std::views::istream.
must std::invoke :: Apply comparator and projection with std::invoke.
must indirect_strict_weak_order :: Constrain the comparator with std::indirect_strict_weak_order.
mustnot std::(ranges::)?(sort|partial_sort|nth_element) :: Select the top k in one pass instead of sorting.
```
:::
