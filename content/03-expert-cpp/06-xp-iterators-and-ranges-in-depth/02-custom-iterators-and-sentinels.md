---
title: Writing Iterators and Sentinels
summary: Write a forward iterator for a linked list and a random-access iterator for a ring buffer, prove them with static_assert against the C++20 concepts, share code between iterator and const_iterator, and end ranges with custom sentinels.
---

## The checklist

Writing an iterator is mostly bookkeeping. For each concept, here is exactly what to provide (with
`It` your iterator type):

| To model | Provide |
| --- | --- |
| `std::input_iterator` | `value_type`, `difference_type` (signed), `reference operator*() const`, `It& operator++()`, `operator++(int)` |
| `std::forward_iterator` | + default constructor, copyable, `bool operator==(const It&) const`, `It operator++(int)` returning the old value, and `iterator_concept` or `iterator_category` of at least `forward_iterator_tag` |
| `std::bidirectional_iterator` | + `operator--()`, `operator--(int)` |
| `std::random_access_iterator` | + `+=`, `-=`, `It + n`, `n + It`, `It - n`, `It - It`, `it[n]`, and `<`, `>`, `<=`, `>=` (easiest: `operator<=>`) |
| `std::contiguous_iterator` | + `iterator_concept = std::contiguous_iterator_tag`, `reference` a real `T&`, and `std::to_address(it)` (provide `operator->`) |

Then **check it at compile time**, right after the class:

```cpp
static_assert(std::forward_iterator<MyList::iterator>);
static_assert(std::ranges::forward_range<MyList>);
```

That one line catches every missing typedef and wrongly-typed operator immediately, instead of as a
cryptic error the first time someone calls `std::ranges::find`.

## A forward iterator for a linked list

```cpp run
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <iterator>
#include <memory>
#include <ranges>

template <typename T>
class SList {                                  // a minimal singly linked list
    struct Node {
        T value;
        std::unique_ptr<Node> next;
    };
    std::unique_ptr<Node> head_;
    Node* tail_ = nullptr;

public:
    void push_back(T v) {
        auto n = std::make_unique<Node>(Node{std::move(v), nullptr});
        Node* raw = n.get();
        if (tail_) tail_->next = std::move(n);
        else head_ = std::move(n);
        tail_ = raw;
    }

    template <bool Const>
    class Iter {
        using NodePtr = std::conditional_t<Const, const Node*, Node*>;
    public:
        using iterator_concept = std::forward_iterator_tag;
        using iterator_category = std::forward_iterator_tag;
        using value_type = T;
        using difference_type = std::ptrdiff_t;
        using reference = std::conditional_t<Const, const T&, T&>;
        using pointer = std::conditional_t<Const, const T*, T*>;

        Iter() = default;                                          // forward iterators must be default constructible
        explicit Iter(NodePtr n) : n_(n) {}
        operator Iter<true>() const requires (!Const) { return Iter<true>{n_}; }   // iterator -> const_iterator

        reference operator*() const { return n_->value; }
        pointer operator->() const { return &n_->value; }
        Iter& operator++() { n_ = n_->next.get(); return *this; }
        Iter operator++(int) { Iter old = *this; ++*this; return old; }
        bool operator==(const Iter&) const = default;              // compares n_

    private:
        NodePtr n_ = nullptr;
    };

    using iterator = Iter<false>;
    using const_iterator = Iter<true>;

    iterator begin() { return iterator{head_.get()}; }
    iterator end() { return iterator{}; }
    const_iterator begin() const { return const_iterator{head_.get()}; }
    const_iterator end() const { return const_iterator{}; }
};

static_assert(std::forward_iterator<SList<int>::iterator>);
static_assert(std::forward_iterator<SList<int>::const_iterator>);
static_assert(!std::bidirectional_iterator<SList<int>::iterator>);
static_assert(std::ranges::forward_range<const SList<int>>);
static_assert(std::convertible_to<SList<int>::iterator, SList<int>::const_iterator>);

int main() {
    SList<int> list;
    for (int x : {5, 1, 4, 1, 5, 9, 2, 6}) list.push_back(x);

    for (int& x : list) x *= 10;                                     // non-const iteration
    const SList<int>& view = list;
    for (int x : view) std::cout << x << ' ';                        // const iteration
    std::cout << '\n';

    std::cout << "max " << *std::ranges::max_element(list) << '\n';
    std::cout << "count of 10: " << std::ranges::count(list, 10) << '\n';
    auto it = std::ranges::adjacent_find(list, std::ranges::greater{});
    std::cout << "first descent at " << *it << '\n';
    for (int x : list | std::views::filter([](int v) { return v > 40; })) std::cout << x << ' ';
    std::cout << '\n';
}
```

```output
50 10 40 10 50 90 20 60 
max 90
count of 10: 2
first descent at 50
50 50 90 60 
```

Design notes:

- **One template, two iterators.** `Iter<bool Const>` produces both `iterator` and `const_iterator`.
  The conversion operator, enabled only for the non-const version with `requires (!Const)`, lets you
  pass an `iterator` where a `const_iterator` is expected, just like the standard containers.
- **`end()` is a default-constructed iterator** (null node). Comparing with `= default` compares the
  node pointer, so reaching the end of the list makes the iterator equal to `end()`.
- **`operator++(int)` returns a copy** of the old position. For a forward iterator that's required; an
  input iterator may return `void` (that's what the coroutine generator did).

If a requirement is missing, the `static_assert` fails and GCC explains which part of the concept
wasn't satisfied:

```cpp compile-error
#include <cstddef>
#include <iterator>

struct BadIter {
    using value_type = int;
    using difference_type = std::ptrdiff_t;
    explicit BadIter(int* p) : p_(p) {}       // no default constructor!
    int& operator*() const { return *p_; }
    BadIter& operator++() { ++p_; return *this; }
    BadIter operator++(int) { BadIter t = *this; ++p_; return t; }
    bool operator==(const BadIter&) const = default;
    int* p_;
};

static_assert(std::forward_iterator<BadIter>);   // error: static assertion failed
                                                 // note: the expression 'is_constructible_v<_Tp, _Args ...>' evaluated to 'false'
int main() {}
```

## A random-access iterator for a ring buffer

A ring buffer keeps the last `N` values in a fixed array, wrapping around. Its *logical* order (oldest
to newest) is not the array order, so pointers into the array won't do. An index-based iterator can
still be random access: position `i` means element `data[(start + i) % N]`.

```cpp run
#include <algorithm>
#include <array>
#include <compare>
#include <cstddef>
#include <iostream>
#include <iterator>
#include <ranges>
#include <type_traits>

template <typename T, std::size_t N>
class RingBuffer {
public:
    void push(const T& v) {
        data_[(start_ + size_) % N] = v;
        if (size_ < N) ++size_;
        else start_ = (start_ + 1) % N;          // full: overwrite the oldest
    }

    template <bool Const>
    class Iter {
        using Buf = std::conditional_t<Const, const RingBuffer, RingBuffer>;
    public:
        using iterator_concept = std::random_access_iterator_tag;
        using iterator_category = std::random_access_iterator_tag;
        using value_type = T;
        using difference_type = std::ptrdiff_t;
        using reference = std::conditional_t<Const, const T&, T&>;

        Iter() = default;
        Iter(Buf* buf, difference_type i) : buf_(buf), i_(i) {}
        operator Iter<true>() const requires (!Const) { return {buf_, i_}; }

        reference operator*() const { return buf_->data_[(buf_->start_ + i_) % N]; }
        reference operator[](difference_type n) const { return *(*this + n); }

        Iter& operator++() { ++i_; return *this; }
        Iter operator++(int) { Iter t = *this; ++i_; return t; }
        Iter& operator--() { --i_; return *this; }
        Iter operator--(int) { Iter t = *this; --i_; return t; }
        Iter& operator+=(difference_type n) { i_ += n; return *this; }
        Iter& operator-=(difference_type n) { i_ -= n; return *this; }
        friend Iter operator+(Iter it, difference_type n) { return it += n; }
        friend Iter operator+(difference_type n, Iter it) { return it += n; }
        friend Iter operator-(Iter it, difference_type n) { return it -= n; }
        friend difference_type operator-(const Iter& a, const Iter& b) { return a.i_ - b.i_; }

        friend bool operator==(const Iter& a, const Iter& b) { return a.i_ == b.i_; }
        friend auto operator<=>(const Iter& a, const Iter& b) { return a.i_ <=> b.i_; }   // gives < > <= >=

    private:
        Buf* buf_ = nullptr;
        difference_type i_ = 0;
    };

    using iterator = Iter<false>;
    using const_iterator = Iter<true>;
    iterator begin() { return {this, 0}; }
    iterator end() { return {this, static_cast<std::ptrdiff_t>(size_)}; }
    const_iterator begin() const { return {this, 0}; }
    const_iterator end() const { return {this, static_cast<std::ptrdiff_t>(size_)}; }
    std::size_t size() const { return size_; }

private:
    std::array<T, N> data_{};
    std::size_t start_ = 0, size_ = 0;
};

using RB = RingBuffer<int, 5>;
static_assert(std::random_access_iterator<RB::iterator>);
static_assert(std::random_access_iterator<RB::const_iterator>);
static_assert(!std::contiguous_iterator<RB::iterator>);
static_assert(std::ranges::random_access_range<RB>);
static_assert(std::ranges::sized_range<const RB>);

void print(const RB& rb) {
    for (int x : rb) std::cout << x << ' ';
    std::cout << '\n';
}

int main() {
    RB rb;
    for (int i : {7, 3, 9, 1, 8, 2, 6}) rb.push(i);    // keeps the last 5: 9 1 8 2 6
    print(rb);
    std::ranges::sort(rb);                             // sorts the LOGICAL sequence in place
    print(rb);
    std::cout << std::boolalpha << std::ranges::binary_search(rb, 8) << ' '
              << rb.begin()[2] << ' ' << (rb.end() - rb.begin()) << '\n';
    for (int x : rb | std::views::reverse | std::views::take(2)) std::cout << x << ' ';
    std::cout << '\n';
}
```

```output
9 1 8 2 6 
1 2 6 8 9 
true 6 5
9 8 
```

Because the iterator models `std::random_access_iterator` (and its `reference` is a real `T&`, so
elements are swappable), `std::ranges::sort` works on a data structure that isn't stored in order at
all. That's the payoff of writing the iterator properly.

> **Tip:** `operator<=>` returning the comparison of a single member gives you `<`, `>`, `<=` and `>=`
> for free. Comparisons between iterators of **different** containers are meaningless; like the standard
> library, we don't check for that.

> **Pitfall:** The member functions `begin()`/`end()` must come in **both** `const` and non-const
> versions. With only the non-const ones, `const RingBuffer&` isn't a range and a range-for over a
> `const` reference doesn't compile.

## Custom sentinels

When the end of a range is a **condition** rather than a position, write a sentinel: an empty class
with an `operator==` against the iterator. C-strings are the classic example. With a sentinel you don't
need `strlen` (an extra pass) before you can call an algorithm:

```cpp run
#include <algorithm>
#include <cctype>
#include <iostream>
#include <iterator>
#include <ranges>

struct NullTerminated {
    friend bool operator==(const char* p, NullTerminated) { return *p == '\0'; }
};

static_assert(std::sentinel_for<NullTerminated, const char*>);
static_assert(!std::sized_sentinel_for<NullTerminated, const char*>);

int main() {
    const char* text = "Hello, sentinel world";

    // An iterator/sentinel pair can go straight into the ranges algorithms...
    auto n = std::ranges::count_if(text, NullTerminated{}, [](char c) { return c == 'l'; });
    std::cout << "l appears " << n << " times\n";

    // ...or be packaged as a range with std::ranges::subrange
    std::ranges::subrange str{text, NullTerminated{}};
    for (char c : str | std::views::filter([](char c) { return std::isupper(static_cast<unsigned char>(c)); }))
        std::cout << c;
    std::cout << '\n';

    auto comma = std::ranges::find(str, ',');
    std::cout << "prefix length " << (comma - text) << '\n';
}
```

```output
l appears 4 times
H
prefix length 5
```

Note `operator==(const char*, NullTerminated)` is enough: C++20 rewrites `s == p`, `p != s` and `s != p`
from it automatically. A sentinel that knows a **count** can also offer `operator-` to become a
`std::sized_sentinel_for`; then algorithms can compute distances in O(1).

:::quiz
An iterator type has `value_type`, `difference_type`, `operator*() const`, `operator++()`,
`operator++(int)` returning a copy, `operator==`, a default constructor and
`using iterator_category = std::input_iterator_tag;`. Which is the strongest concept it models?

- [x] `std::input_iterator`
- [ ] `std::forward_iterator`
- [ ] `std::bidirectional_iterator`
- [ ] none

It has everything `forward_iterator` needs syntactically, but the tag caps it: the type declares itself
single-pass, and `std::forward_iterator` requires the tag (via `iterator_concept` or
`iterator_category`) to derive from `forward_iterator_tag`. Syntax can't tell multi-pass from
single-pass, so the tag is how you promise it.
:::

:::exercise Finish the list iterator {easy}
`IntList` is a singly linked list whose iterator is incomplete: it has no `value_type`, no
`difference_type`, no default constructor, and no post-increment. `main` uses `if constexpr` to fall
back to a message when the iterator isn't a forward iterator.

Complete the iterator so that it models `std::forward_iterator`, and add
`static_assert(std::forward_iterator<IntList::iterator>);` after the class. Then `main` prints the
maximum, the number of even values, and whether the list is sorted.

**Input:** `n`, then `n >= 1` integers.
**Output:** `max M, evens E, sorted yes|no`.

```cpp starter
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <iterator>
#include <memory>
#include <vector>

class IntList {
    struct Node {
        int value;
        std::unique_ptr<Node> next;
    };
    std::unique_ptr<Node> head_;

public:
    explicit IntList(const std::vector<int>& values) {
        for (auto it = values.rbegin(); it != values.rend(); ++it)
            head_ = std::make_unique<Node>(Node{*it, std::move(head_)});
    }

    class iterator {
    public:
        using iterator_category = std::forward_iterator_tag;
        explicit iterator(Node* n) : n_(n) {}
        int& operator*() const { return n_->value; }
        iterator& operator++() { n_ = n_->next.get(); return *this; }
        bool operator==(const iterator&) const = default;
    private:
        Node* n_;
    };

    iterator begin() const { return iterator{head_.get()}; }
    iterator end() const { return iterator{nullptr}; }
};

template <typename List>       // a template, so the discarded branch is never instantiated
void report(const List& list) {
    if constexpr (std::forward_iterator<typename List::iterator>) {
        auto evens = std::ranges::count_if(list, [](int x) { return x % 2 == 0; });
        std::cout << "max " << *std::ranges::max_element(list) << ", evens " << evens
                  << ", sorted " << (std::ranges::is_sorted(list) ? "yes" : "no") << '\n';
    } else {
        std::cout << "not a forward iterator\n";
    }
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    report(IntList(v));
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <iterator>
#include <memory>
#include <vector>

class IntList {
    struct Node {
        int value;
        std::unique_ptr<Node> next;
    };
    std::unique_ptr<Node> head_;

public:
    explicit IntList(const std::vector<int>& values) {
        for (auto it = values.rbegin(); it != values.rend(); ++it)
            head_ = std::make_unique<Node>(Node{*it, std::move(head_)});
    }

    class iterator {
    public:
        using iterator_category = std::forward_iterator_tag;
        using value_type = int;
        using difference_type = std::ptrdiff_t;
        iterator() = default;
        explicit iterator(Node* n) : n_(n) {}
        int& operator*() const { return n_->value; }
        iterator& operator++() { n_ = n_->next.get(); return *this; }
        iterator operator++(int) { iterator old = *this; ++*this; return old; }
        bool operator==(const iterator&) const = default;
    private:
        Node* n_ = nullptr;
    };

    iterator begin() const { return iterator{head_.get()}; }
    iterator end() const { return iterator{nullptr}; }
};

static_assert(std::forward_iterator<IntList::iterator>);

template <typename List>       // a template, so the discarded branch is never instantiated
void report(const List& list) {
    if constexpr (std::forward_iterator<typename List::iterator>) {
        auto evens = std::ranges::count_if(list, [](int x) { return x % 2 == 0; });
        std::cout << "max " << *std::ranges::max_element(list) << ", evens " << evens
                  << ", sorted " << (std::ranges::is_sorted(list) ? "yes" : "no") << '\n';
    } else {
        std::cout << "not a forward iterator\n";
    }
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    report(IntList(v));
}
```

```hint
Add `using value_type = int;` and `using difference_type = std::ptrdiff_t;`, a default constructor
(`iterator() = default;` with `Node* n_ = nullptr;`), and
`iterator operator++(int) { iterator old = *this; ++*this; return old; }`.
```

```stdin
5
3 8 1 6 2
```

```expected
max 8, evens 3, sorted no
```

```stdin
1
7
```

```expected
max 7, evens 0, sorted yes
```

```stdin
4
-6 -6 0 10
```

```expected hidden
max 10, evens 4, sorted yes
```

```checks
must static_assert\s*\(\s*std::forward_iterator :: Add static_assert(std::forward_iterator<IntList::iterator>).
must difference_type :: Declare difference_type.
```
:::

:::exercise A field sentinel {medium}
Write a sentinel `FieldEnd` that ends a `const char*` range at the first `','` **or** at the end of the
string (`'\0'`), whichever comes first. Use it with `std::ranges::subrange` and ranges algorithms to
analyze the **first field** of each input line:

- its length (use `std::ranges::distance` on the subrange),
- how many digits it contains (`std::ranges::count_if`),
- the field itself, upper-cased (copy it with `std::ranges::transform` into a `std::string`).

**Input:** lines until end of input (no line is longer than 100 characters).
**Output:** one line per input line: `FIELD len=L digits=D` (with `FIELD` upper-cased; it may be empty).

```cpp starter
#include <algorithm>
#include <cctype>
#include <iostream>
#include <iterator>
#include <ranges>
#include <string>

// TODO: struct FieldEnd

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        const char* p = line.c_str();
        std::cout << p << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <iterator>
#include <ranges>
#include <string>

struct FieldEnd {
    friend bool operator==(const char* p, FieldEnd) { return *p == ',' || *p == '\0'; }
};

static_assert(std::sentinel_for<FieldEnd, const char*>);

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::ranges::subrange field{line.c_str(), FieldEnd{}};
        auto len = std::ranges::distance(field);
        auto digits = std::ranges::count_if(field, [](char c) { return std::isdigit(static_cast<unsigned char>(c)) != 0; });
        std::string upper;
        std::ranges::transform(field, std::back_inserter(upper),
                               [](char c) { return static_cast<char>(std::toupper(static_cast<unsigned char>(c))); });
        std::cout << upper << " len=" << len << " digits=" << digits << '\n';
    }
}
```

```hint
`struct FieldEnd { friend bool operator==(const char* p, FieldEnd) { return *p == ',' || *p == '\0'; } };`
C++20 generates `!=` and the reversed comparisons from it.
```

```hint
`std::ranges::subrange field{line.c_str(), FieldEnd{}};` is a range you can pass to any ranges
algorithm. It isn't sized, so `std::ranges::distance` walks it.
```

```stdin
abc12,rest,of,line
no commas here 42
```

```expected
ABC12 len=5 digits=2
NO COMMAS HERE 42 len=17 digits=2
```

```stdin
,starts with comma
```

```expected hidden
 len=0 digits=0
```

```stdin
r2d2,c3po
x
```

```expected hidden
R2D2 len=4 digits=2
X len=1 digits=0
```

```checks
must operator==\s*\(\s*const\s+char\s*\* :: Write operator==(const char*, FieldEnd) for the sentinel.
must subrange :: Wrap the iterator and sentinel in std::ranges::subrange.
mustnot strlen :: Let the sentinel find the end of the field.
```
:::
