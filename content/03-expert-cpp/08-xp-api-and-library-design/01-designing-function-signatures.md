---
title: Designing Function Signatures
summary: The C++ Core Guidelines rules for passing parameters (in, in-out, out, sink, forward), views versus owning types, returning multiple values, expressing ownership with smart pointers, [[nodiscard]], and replacing bool flags and argument-order traps with types.
---

## A signature is a contract you can read

Callers read your function's declaration far more often than its body. A good signature answers,
without documentation: *Does it modify my argument? Does it keep it? Can it be null? Who owns the
result? Can I ignore the return value?* The C++ Core Guidelines (F.15 to F.21, R.30 to R.37) give a
small set of rules that make those answers visible in the types.

## Parameter passing at a glance

| Role of the parameter | Pass as | Example |
| --- | --- | --- |
| **in**, cheap to copy (≲ 2–3 machine words: `int`, `double`, pointers, `std::string_view`, `std::span`, small structs) | by value | `double area(double w, double h)` |
| **in**, expensive or unknown cost | `const T&` | `bool contains(const std::set<int>& s, int x)` |
| **in**, read-only sequence of characters / elements | `std::string_view` / `std::span<const T>` | `int count_vowels(std::string_view s)` |
| **in-out** (function modifies the caller's object) | `T&` | `void normalize(std::vector<double>& v)` |
| **out** | **return value** (a struct for several values) | `Stats compute(std::span<const int> v)` |
| **sink** (function keeps a copy: stores, moves into a member) | by value, then `std::move` | `void set_name(std::string n) { name_ = std::move(n); }` |
| **forward** (template that passes it on) | `T&&` + `std::forward` | `template <class... A> T& emplace(A&&... a)` |

Notes on the less obvious rows:

- **Views for read-only sequences.** `std::string_view` accepts `std::string`, string literals and
  substrings without copying; `std::span<const int>` accepts vectors, arrays and `std::array`s. A
  `const std::string&` parameter forces a `std::string` to exist, so a call with a literal allocates a
  temporary. (Views are non-owning: don't store them past the call.)
- **Out parameters are a last resort.** Return values compose (`auto [lo, hi] = minmax(v);`), can't be
  forgotten, and copy elision makes returning large objects cheap. Use an out-parameter only to reuse
  a caller's buffer in a hot loop.
- **Sink by value** is the simple, almost-optimal default for constructors and setters: lvalue callers
  pay one copy plus one move, rvalue callers pay one move. The `const T&` / `T&&` overload pair saves
  one move but doubles the code (and grows exponentially with several sink parameters).

```cpp run
#include <iostream>
#include <string>
#include <utility>

struct Counted {
    static inline int copies = 0, moves = 0;
    std::string text;
    Counted(const char* t) : text(t) {}
    Counted(const Counted& o) : text(o.text) { ++copies; }
    Counted(Counted&& o) noexcept : text(std::move(o.text)) { ++moves; }
    Counted& operator=(const Counted& o) { text = o.text; ++copies; return *this; }
    Counted& operator=(Counted&& o) noexcept { text = std::move(o.text); ++moves; return *this; }
};

struct ByConstRef {
    Counted stored{""};
    void set(const Counted& c) { stored = c; }                    // always copies
};
struct ByValue {
    Counted stored{""};
    void set(Counted c) { stored = std::move(c); }                // copy or move in, then move
};
struct Overloads {
    Counted stored{""};
    void set(const Counted& c) { stored = c; }                    // lvalue: one copy
    void set(Counted&& c) { stored = std::move(c); }              // rvalue: one move
};

template <typename T>
void measure(const char* name) {
    T holder;
    Counted lvalue{"hello"};
    Counted::copies = Counted::moves = 0;
    holder.set(lvalue);
    int lc = Counted::copies, lm = Counted::moves;
    Counted::copies = Counted::moves = 0;
    holder.set(Counted{"temp"});
    std::cout << name << ": lvalue " << lc << " copy + " << lm << " move, rvalue "
              << Counted::copies << " copy + " << Counted::moves << " move\n";
}

int main() {
    measure<ByConstRef>("const T&   ");
    measure<ByValue>("T by value ");
    measure<Overloads>("& and &&   ");
}
```

```output
const T&   : lvalue 1 copy + 0 move, rvalue 1 copy + 0 move
T by value : lvalue 1 copy + 1 move, rvalue 0 copy + 1 move
& and &&   : lvalue 1 copy + 0 move, rvalue 0 copy + 1 move
```

For a sink, `const T&` is the worst choice: temporaries are copied even though they could be moved.
(The rvalue passed by value costs only one move because the temporary is constructed directly in the
parameter: guaranteed copy elision.)

> **Note:** Sink-by-value has one subtle cost for *assignment* into an existing member: the member's
> old buffer can't be reused. For a hot setter on long strings, the overload pair (or
> `const T&` + reuse) can be measurably faster. Measure before optimizing.

## Returning several values

Return a **struct with named members** (F.21). Structured bindings make the call site as convenient as
a tuple, and the names document the meaning:

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <optional>
#include <span>
#include <vector>

struct Summary {
    int min;
    int max;
    double mean;
};

std::optional<Summary> summarize(std::span<const int> values) {   // "maybe a result"
    if (values.empty()) return std::nullopt;
    auto [lo, hi] = std::ranges::minmax(values);
    double mean = std::accumulate(values.begin(), values.end(), 0.0) / static_cast<double>(values.size());
    return Summary{lo, hi, mean};
}

int main() {
    std::vector<int> v{4, 8, 15, 16, 23, 42};
    if (auto s = summarize(v)) {
        auto [min, max, mean] = *s;
        std::cout << "min " << min << ", max " << max << ", mean " << mean << '\n';
    }
    int raw[] = {7};
    std::cout << summarize(raw)->mean << '\n';                 // span accepts C arrays too
    std::cout << std::boolalpha << summarize({}).has_value() << '\n';
}
```

```output
min 4, max 42, mean 18
7
false
```

`std::pair` and `std::tuple` are fine in generic code; in application code `.first`/`.second` hide
the meaning.

## Ownership in signatures

Smart pointers in a signature say something about **ownership**, so use them only when that's what
you mean (R.30 to R.37):

| Parameter | Means |
| --- | --- |
| `T&` / `const T&` | non-owning, never null: "use this object during the call" |
| `T*` / `const T*` | non-owning, **may be null** ("optional reference") |
| `std::unique_ptr<T>` by value | the function **takes ownership** (caller must `std::move`) |
| `std::unique_ptr<T>&` | the function may reseat the caller's pointer (rare) |
| `std::shared_ptr<T>` by value | the function **shares ownership** (keeps a copy) |
| `const std::shared_ptr<T>&` | "might take a copy" (rare; usually you want `T&`) |

A function that only *uses* a widget should take `Widget&`, not `const std::shared_ptr<Widget>&`: it
then works with widgets owned in any way, and doesn't pay for reference counting. Return
`std::unique_ptr<T>` from factories: callers can convert it to `std::shared_ptr` if they need to.

## Make misuse hard

### [[nodiscard]]

Mark functions whose result must be used (error codes, results, pure computations, "creates a
resource" functions), or mark the **type** so every function returning it is covered:

```cpp run warns
#include <iostream>

enum class [[nodiscard]] Status { ok, failed };

Status save() { return Status::failed; }

[[nodiscard]] int checked_sum(int a, int b) { return a + b; }

int main() {
    save();                     // warning: ignoring returned value of type 'Status', declared with attribute 'nodiscard'
    checked_sum(1, 2);          // warning: ignoring return value of 'int checked_sum(int, int)', declared with attribute 'nodiscard'
    if (save() == Status::failed) std::cout << "save failed\n";
    (void)checked_sum(3, 4);    // explicitly discarding silences it
}
```

```output
save failed
```

C++20 lets you add a reason: `[[nodiscard("the connection closes when the handle is dropped")]]`.

### No naked bools, no swappable arguments

`draw(rect, true, false)` is unreadable, and `copy_file(dst, src)` vs `copy_file(src, dst)` compiles
either way. Use **enums** (or the strong types of the previous module) so the call site reads like
prose and mistakes don't compile:

```cpp
enum class Fill { solid, outline };
enum class Shadow { on, off };
void draw(const Rect& r, Fill fill, Shadow shadow);
draw(rect, Fill::solid, Shadow::off);

void copy_file(Source from, Destination to);   // strong types: swapping is a compile error
```

### Overloads versus default arguments

Default arguments are baked into the **caller's** code at compile time (changing a default doesn't
affect already-compiled callers), they can't be skipped in the middle, and they can't be used with
function pointers. Prefer overloads (or an options struct with designated initializers) in library
APIs.

:::quiz
Which parameter declarations follow the Core Guidelines for the described role? (select all that apply)

- [x] A constructor that stores a name: `Person(std::string name)` with `name_(std::move(name))`
- [ ] A function that only counts characters in a string: `int count(std::string s)`
- [x] A function that sorts the caller's vector in place: `void sort_desc(std::vector<int>& v)`
- [ ] A function that only reads a widget: `void render(std::shared_ptr<Widget> w)`

`count` copies a whole string just to read it: take `std::string_view`. `render` doesn't need
ownership; `const Widget&` works with any owner and avoids reference-count traffic.
:::

:::quiz
A setter is written `void set(std::string s) { s_ = std::move(s); }`. How many `std::string` copies
does `obj.set(make_name())` perform, where `make_name()` returns a `std::string` by value?

- [x] 0
- [ ] 1
- [ ] 2
- [ ] It depends on the optimizer.

The prvalue `make_name()` initializes the parameter directly (guaranteed elision), and the body moves
from it. No copies, one move assignment.
:::

:::exercise Return a struct, not out-parameters {easy}
The old API was `void analyze(const std::vector<int>& v, int& evens, int& odds, long long& sum)`.
Replace it with `Analysis analyze(std::span<const int> v)` returning a struct with members `evens`,
`odds` and `sum`, and use **structured bindings** at the call site.

**Input:** `n`, then `n` integers. **Output:** `evens E, odds O, sum S`.

```cpp starter
#include <iostream>
#include <span>
#include <vector>

void analyze(const std::vector<int>& v, int& evens, int& odds, long long& sum) {
    evens = odds = 0;
    sum = 0;
    for (int x : v) {
        (x % 2 == 0 ? evens : odds) += 1;
        sum += x;
    }
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    int evens = 0, odds = 0;
    long long sum = 0;
    std::cout << "evens " << evens << ", odds " << odds << ", sum " << sum << '\n';
}
```

```cpp solution
#include <iostream>
#include <span>
#include <vector>

struct Analysis {
    int evens = 0;
    int odds = 0;
    long long sum = 0;
};

Analysis analyze(std::span<const int> v) {
    Analysis a;
    for (int x : v) {
        (x % 2 == 0 ? a.evens : a.odds) += 1;
        a.sum += x;
    }
    return a;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    auto [evens, odds, sum] = analyze(v);
    std::cout << "evens " << evens << ", odds " << odds << ", sum " << sum << '\n';
}
```

```hint
`auto [evens, odds, sum] = analyze(v);` binds the three members in declaration order. A
`std::vector<int>` converts to `std::span<const int>` implicitly.
```

```stdin
5
1 2 3 4 -6
```

```expected
evens 3, odds 2, sum 4
```

```stdin
0
```

```expected hidden
evens 0, odds 0, sum 0
```

```stdin
3
-1 -3 1000000000
```

```expected hidden
evens 1, odds 2, sum 999999996
```

```checks
must std::span\s*<\s*const\s+int\s*> :: Take the input as std::span<const int>.
must auto\s*\[ :: Use structured bindings at the call site.
mustnot int\s*&\s*evens :: Don't use out-parameters.
```
:::

:::exercise A proper sink parameter {medium}
`Playlist::add` stores the `Track` it receives. Write it as a **sink parameter**: take `Track` by value
and `std::move` it into the vector (which has enough capacity reserved). `Track` counts its copies and
moves.

`main` (given) adds one track from an **lvalue** and one from a **temporary**, and prints the counts after
each. With a correct sink, the lvalue costs exactly one copy and one move, and the temporary costs only
one move.

**Input:** two track titles. **Output:** as printed by `main`.

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Track {
    static inline int copies = 0, moves = 0;
    std::string title;
    explicit Track(std::string t) : title(std::move(t)) {}
    Track(const Track& o) : title(o.title) { ++copies; }
    Track(Track&& o) noexcept : title(std::move(o.title)) { ++moves; }
    Track& operator=(const Track&) = default;
    Track& operator=(Track&&) = default;
};

class Playlist {
public:
    Playlist() { tracks_.reserve(16); }
    void add(const Track& t) { tracks_.push_back(t); }   // TODO: make this a sink
    std::size_t size() const { return tracks_.size(); }
    const std::string& title(std::size_t i) const { return tracks_[i].title; }
private:
    std::vector<Track> tracks_;
};

int main() {
    std::string a, b;
    std::cin >> a >> b;
    Playlist p;
    Track first(a);
    p.add(first);
    std::cout << "lvalue: " << Track::copies << " copies, " << Track::moves << " moves\n";
    Track::copies = Track::moves = 0;
    p.add(Track(b));
    std::cout << "temporary: " << Track::copies << " copies, " << Track::moves << " moves\n";
    std::cout << p.size() << " tracks: " << p.title(0) << ", " << p.title(1) << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Track {
    static inline int copies = 0, moves = 0;
    std::string title;
    explicit Track(std::string t) : title(std::move(t)) {}
    Track(const Track& o) : title(o.title) { ++copies; }
    Track(Track&& o) noexcept : title(std::move(o.title)) { ++moves; }
    Track& operator=(const Track&) = default;
    Track& operator=(Track&&) = default;
};

class Playlist {
public:
    Playlist() { tracks_.reserve(16); }
    void add(Track t) { tracks_.push_back(std::move(t)); }
    std::size_t size() const { return tracks_.size(); }
    const std::string& title(std::size_t i) const { return tracks_[i].title; }
private:
    std::vector<Track> tracks_;
};

int main() {
    std::string a, b;
    std::cin >> a >> b;
    Playlist p;
    Track first(a);
    p.add(first);
    std::cout << "lvalue: " << Track::copies << " copies, " << Track::moves << " moves\n";
    Track::copies = Track::moves = 0;
    p.add(Track(b));
    std::cout << "temporary: " << Track::copies << " copies, " << Track::moves << " moves\n";
    std::cout << p.size() << " tracks: " << p.title(0) << ", " << p.title(1) << '\n';
}
```

```hint
`void add(Track t) { tracks_.push_back(std::move(t)); }`: the copy (for lvalues) happens when the
parameter is initialized; inside, the parameter is yours to move from.
```

```stdin
intro outro
```

```expected
lvalue: 1 copies, 1 moves
temporary: 0 copies, 1 moves
2 tracks: intro, outro
```

```stdin
a b
```

```expected hidden
lvalue: 1 copies, 1 moves
temporary: 0 copies, 1 moves
2 tracks: a, b
```

```checks
must void\s+add\s*\(\s*Track\s+\w+\s*\) :: Take the Track by value.
must std::move :: Move the parameter into the vector.
```
:::

:::exercise Replace the bool flags {medium}
`format_name(first, last, true, false)` is impossible to read. Replace the two `bool` parameters with
two `enum class` types:

- `enum class Case { as_is, upper }`,
- `enum class Order { first_last, last_first }`,

and write `std::string format_name(std::string_view first, std::string_view last, Case c, Order o)`.
`first_last` gives `First Last`; `last_first` gives `Last, First`; `upper` upper-cases the whole result.

**Input:** lines `FIRST LAST CASE ORDER` where `CASE` is `as_is`/`upper` and `ORDER` is
`first_last`/`last_first`. **Output:** the formatted name per line.

```cpp starter
#include <cctype>
#include <iostream>
#include <string>
#include <string_view>

std::string format_name(std::string_view first, std::string_view last, bool upper, bool last_first) {
    std::string s = last_first ? std::string(last) + ", " + std::string(first)
                               : std::string(first) + " " + std::string(last);
    if (upper)
        for (char& ch : s) ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
    return s;
}

int main() {
    std::string first, last, c, o;
    while (std::cin >> first >> last >> c >> o) {
        std::cout << format_name(first, last, false, false) << '\n';
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>
#include <string_view>

enum class Case { as_is, upper };
enum class Order { first_last, last_first };

std::string format_name(std::string_view first, std::string_view last, Case c, Order o) {
    std::string s = o == Order::last_first ? std::string(last) + ", " + std::string(first)
                                           : std::string(first) + " " + std::string(last);
    if (c == Case::upper)
        for (char& ch : s) ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
    return s;
}

int main() {
    std::string first, last, c, o;
    while (std::cin >> first >> last >> c >> o) {
        Case kase = c == "upper" ? Case::upper : Case::as_is;
        Order order = o == "last_first" ? Order::last_first : Order::first_last;
        std::cout << format_name(first, last, kase, order) << '\n';
    }
}
```

```hint
Convert the input words to enum values once in `main`, then call
`format_name(first, last, Case::upper, Order::last_first)`. Nobody can confuse the two arguments now:
passing them in the wrong order doesn't compile.
```

```stdin
Ada Lovelace as_is first_last
Alan Turing upper last_first
```

```expected
Ada Lovelace
TURING, ALAN
```

```stdin
grace hopper upper first_last
x y as_is last_first
```

```expected hidden
GRACE HOPPER
y, x
```

```checks
must enum\s+class\s+Case :: Define enum class Case.
must enum\s+class\s+Order :: Define enum class Order.
mustnot bool\s+\w+\s*[,)] :: Don't keep bool parameters.
```
:::
