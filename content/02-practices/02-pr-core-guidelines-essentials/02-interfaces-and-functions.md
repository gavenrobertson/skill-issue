---
title: Interfaces and Functions
summary: The I and F rules - precise, strongly typed interfaces, no ownership through raw pointers, the parameter-passing table (in, in-out, out, forward, sink), and returning values instead of writing through out-parameters.
---

## I: interfaces are contracts

An interface (a function signature, a class's public members) is where two pieces of code, often written
by different people, meet. The I rules say: make that meeting point **explicit and hard to misuse**.

- **I.1 Make interfaces explicit.** No hidden inputs: don't let a function secretly read a global or a
  static that changes its behavior.
- **I.2 Avoid non-const global variables.** They are hidden inputs *and* outputs for every function.
- **I.4 Make interfaces precisely and strongly typed.** `void set_timeout(int)` - seconds? milliseconds?
  `void set_timeout(std::chrono::milliseconds)` can't be misread, and `set_timeout(2s)` converts
  correctly.
- **I.5/I.6 State preconditions** (and check them, see `Expects` in the GSL lesson).
- **I.11 Never transfer ownership by a raw pointer (`T*`) or reference (`T&`).** A raw pointer in an
  interface means "I'm looking at it, someone else owns it". Ownership goes through `std::unique_ptr`,
  `std::shared_ptr` or a value.
- **I.12 Declare a pointer that must not be null as `not_null`.**
- **I.13 Do not pass an array as a single pointer.** `f(int* p, int n)` loses the size; pass
  `std::span<int>`.
- **I.23 Keep the number of function arguments low.** Four or more is a smell; group related ones into a
  struct.

```cpp
// Before: what is owned? what unit? how long is the array? which bool is which?
Widget* make_widget(int timeout, int* sizes, int count, bool visible, bool modal);

// After: every question answered by a type
std::unique_ptr<Widget> make_widget(std::chrono::milliseconds timeout,
                                    std::span<const int> sizes,
                                    WidgetOptions options);
```

## F: the parameter-passing table

The F rules F.15-F.21 replace a lot of folklore with one table. Ask two questions about each parameter:
**which way does information flow**, and **is the type cheap to copy**? ("Cheap" means roughly up to two
or three words, e.g. `int`, `double`, a pointer, `std::string_view`, `std::span`; `std::string`,
`std::vector` and most classes are not.)

| Parameter kind | Cheap to copy | Expensive to copy | Rule |
| --- | --- | --- | --- |
| **in** (only read) | `f(X)` | `f(const X&)` | F.16 |
| **in-out** (read and modified) | `f(X&)` | `f(X&)` | F.17 |
| **out** (only written) | return `X` | return `X` | F.20 |
| **will-move-from** (sink) | `f(X)` | `f(X&&)`, or `f(X)` + move | F.18 |
| **forward** (pass along unchanged) | `template <class T> f(T&& x)` + `std::forward<T>(x)` | same | F.19 |

```cpp
double area(Circle c);                                    // in, cheap: by value
std::size_t count_words(const std::string& text);         // in, expensive: const&
void normalize(std::vector<double>& samples);              // in-out: non-const &
std::vector<Token> tokenize(std::string_view source);     // out: return it
void set_name(std::string name) { name_ = std::move(name); }        // sink: by value + move
template <class... Args> auto make(Args&&... args) { return T(std::forward<Args>(args)...); }  // forward
```

> **Pitfall:** `const int&` is not "more efficient" than `int`. For small types a reference adds an
> indirection and can block optimizations (the compiler must assume aliasing). F.16 says pass cheap types
> by value.

### F.20/F.21: return values, not out-parameters

Out-parameters (`void f(int* result)` or `void f(int& result)`) hide data flow, force the caller to
declare an uninitialized variable first, and can't be `const`. Return the value. For several values,
return a struct (or `std::pair`/`std::tuple` with structured bindings). For "maybe no value", return
`std::optional`.

```cpp run
#include <iostream>
#include <optional>
#include <string>
#include <vector>

struct Stats {
    int min;
    int max;
    double mean;
};

std::optional<Stats> compute_stats(const std::vector<int>& values) {
    if (values.empty()) return std::nullopt;
    Stats s{values[0], values[0], 0.0};
    long long sum = 0;
    for (int v : values) {
        if (v < s.min) s.min = v;
        if (v > s.max) s.max = v;
        sum += v;
    }
    s.mean = static_cast<double>(sum) / static_cast<double>(values.size());
    return s;
}

int main() {
    if (const auto stats = compute_stats({4, 8, 15, 16, 23, 42})) {
        const auto& [min, max, mean] = *stats;
        std::cout << min << ' ' << max << ' ' << mean << '\n';
    }
    std::cout << std::boolalpha << compute_stats({}).has_value() << '\n';
}
```

```output
4 42 18
false
```

Returning large objects is cheap: the compiler constructs the result directly in the caller
(**copy elision**, guaranteed in C++17 for returning a temporary, and almost always applied for named
locals), or moves it.

### Other F rules worth knowing

- **F.2/F.3** One operation per function; keep functions short (see the readability module).
- **F.4** If a function might be evaluated at compile time, make it `constexpr`.
- **F.6** If your function must not throw, declare it `noexcept` (especially move operations).
- **F.8** Prefer pure functions: same inputs, same output, no side effects. They are trivial to test.
- **F.51** Prefer default arguments over overloading when the behavior is the same.
- **F.53/F.52** Capture by value for lambdas that escape (stored, returned, run on another thread); by
  reference only for lambdas used locally.

:::quiz
According to the parameter-passing table, how should `void print(??? report)` take a `Report` (a large
class) that it only reads?

- [ ] `Report report`
- [x] `const Report& report`
- [ ] `Report& report`
- [ ] `Report&& report`

It is an **in** parameter of an expensive-to-copy type: `const&` (F.16). By value would copy, `Report&`
claims it modifies the report, and `Report&&` claims it consumes it.
:::

:::quiz
Which signature does F.20 (return values over out-parameters) recommend for parsing that can fail?

- [ ] `bool parse(const std::string& text, Config* out);`
- [ ] `void parse(const std::string& text, Config& out, bool& ok);`
- [x] `std::optional<Config> parse(const std::string& text);`
- [ ] `Config* parse(const std::string& text);`

`std::optional` returns the value **and** the "no value" case in one object. The last one is the worst:
who owns the pointer? (I.11)
:::

## Exercises

:::exercise Return, don't write through {easy}
`find_range` reports the minimum and maximum through out-parameters and a `bool*` flag. The caller forgot
to check the flag, so for empty input the program prints a made-up range.

Refactor it (F.20, F.21): define `struct Range { int min; int max; };` and make `find_range` return
`std::optional<Range>`, with no pointer parameters. `main` must handle the empty case.

**Input:** integers until the end of input.
**Output:** `range MIN..MAX`, or `empty` if there are no numbers.

```cpp starter
#include <iostream>
#include <vector>

void find_range(const std::vector<int>& values, int* min, int* max, bool* ok) {
    *ok = false;
    for (std::size_t i = 0; i < values.size(); ++i) {
        if (i == 0 || values[i] < *min) *min = values[i];
        if (i == 0 || values[i] > *max) *max = values[i];
        *ok = true;
    }
}

int main() {
    std::vector<int> values;
    int v;
    while (std::cin >> v) values.push_back(v);
    int min = 0, max = 0;
    bool ok = false;
    find_range(values, &min, &max, &ok);
    std::cout << "range " << min << ".." << max << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <optional>
#include <vector>

struct Range {
    int min;
    int max;
};

std::optional<Range> find_range(const std::vector<int>& values) {
    if (values.empty()) return std::nullopt;
    const auto [lo, hi] = std::minmax_element(values.begin(), values.end());
    return Range{*lo, *hi};
}

int main() {
    std::vector<int> values;
    int v;
    while (std::cin >> v) values.push_back(v);
    if (const auto range = find_range(values)) {
        std::cout << "range " << range->min << ".." << range->max << '\n';
    } else {
        std::cout << "empty\n";
    }
}
```

```hint
`if (const auto range = find_range(values)) { ... } else { ... }` declares the optional, tests it, and
keeps it scoped to the if/else.
```

```stdin
3 -2 9 4
```

```expected
range -2..9
```

```stdin
```

```expected
empty
```

```stdin
7
```

```expected hidden
range 7..7
```

```checks
must \bstruct\s+Range\b :: Define struct Range { int min; int max; }.
must std::optional\s*<\s*Range\s*> :: Return std::optional<Range>.
mustnot (int|bool)\s*\* :: No pointer out-parameters.
```
:::

:::exercise Pass it the right way {medium}
This program counts how many times a `Document` is **copied**. Every function takes its parameters the
wrong way, and the report shows lots of copies. Fix the **signatures** (and only add `std::move` where a
function stores a parameter) using the parameter-passing table, so that the program makes **zero** copies.

- `word_count` only reads the document;
- `append` adds a line to the document (in-out);
- `make_document` produces a document (out: return it);
- `Archive::store` keeps the document (a sink).

The program reads lines, builds a document, prints `words: N`, stores it, and prints
`stored: S, copies: C`.

**Input:** lines of text until the end of input.
**Output:** `words: N`, then `stored: 1, copies: 0`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int copies = 0;

struct Document {
    std::vector<std::string> lines;
    Document() = default;
    Document(const Document& other) : lines(other.lines) { ++copies; }
    Document(Document&&) noexcept = default;
    Document& operator=(const Document& other) {
        lines = other.lines;
        ++copies;
        return *this;
    }
    Document& operator=(Document&&) noexcept = default;
};

int word_count(Document doc) {
    int n = 0;
    for (const auto& line : doc.lines) {
        std::istringstream in(line);
        std::string w;
        while (in >> w) ++n;
    }
    return n;
}

Document append(Document doc, const std::string& line) {
    doc.lines.push_back(line);
    return doc;
}

void make_document(std::istream& in, Document* out) {
    std::string line;
    while (std::getline(in, line)) *out = append(*out, line);
}

class Archive {
public:
    void store(const Document& doc) { docs_.push_back(doc); }
    std::size_t size() const { return docs_.size(); }

private:
    std::vector<Document> docs_;
};

int main() {
    Document doc;
    make_document(std::cin, &doc);
    std::cout << "words: " << word_count(doc) << '\n';
    Archive archive;
    archive.store(doc);
    std::cout << "stored: " << archive.size() << ", copies: " << copies << '\n';
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int copies = 0;

struct Document {
    std::vector<std::string> lines;
    Document() = default;
    Document(const Document& other) : lines(other.lines) { ++copies; }
    Document(Document&&) noexcept = default;
    Document& operator=(const Document& other) {
        lines = other.lines;
        ++copies;
        return *this;
    }
    Document& operator=(Document&&) noexcept = default;
};

int word_count(const Document& doc) {                   // in, expensive: const&
    int n = 0;
    for (const auto& line : doc.lines) {
        std::istringstream in(line);
        std::string w;
        while (in >> w) ++n;
    }
    return n;
}

void append(Document& doc, const std::string& line) {   // in-out: &
    doc.lines.push_back(line);
}

Document make_document(std::istream& in) {             // out: return value
    Document doc;
    std::string line;
    while (std::getline(in, line)) append(doc, line);
    return doc;
}

class Archive {
public:
    void store(Document&& doc) { docs_.push_back(std::move(doc)); }   // sink: &&
    std::size_t size() const { return docs_.size(); }

private:
    std::vector<Document> docs_;
};

int main() {
    Document doc = make_document(std::cin);
    std::cout << "words: " << word_count(doc) << '\n';
    Archive archive;
    archive.store(std::move(doc));
    std::cout << "stored: " << archive.size() << ", copies: " << copies << '\n';
}
```

```hint
`word_count(const Document&)`, `append(Document&, const std::string&)`, `Document make_document(std::istream&)`.
For the sink, `store(Document&& doc)` (or `store(Document doc)`) plus `docs_.push_back(std::move(doc))`,
and the caller hands it over with `archive.store(std::move(doc))`.
```

```stdin
the quick brown fox
jumps over the lazy dog
```

```expected
words: 9
stored: 1, copies: 0
```

```stdin
```

```expected
words: 0
stored: 1, copies: 0
```

```stdin
one

two three
```

```expected hidden
words: 3
stored: 1, copies: 0
```

```checks
mustnot Document\s*\* :: make_document should return the document, not write through a pointer.
must \bstd::move\b :: Move the document into the archive.
```
:::

:::exercise Precise types for durations {medium}
I.4 says interfaces should be precisely and strongly typed. This scheduler's `schedule(int delay)` was
written for **milliseconds**, but one caller passes **seconds**, so the backup runs almost immediately.

Change the interface to take a `std::chrono::milliseconds` and fix the callers using chrono literals or
types (`std::chrono::seconds{n}` converts to milliseconds automatically). Jobs then run in order of
their due time (ties keep the order in which they were scheduled).

**Input:** three integers: the backup delay in **seconds**, the email delay in **milliseconds**, and the
report delay in **minutes**.
**Output:** the three jobs in the order they run, each as `NAME at MS ms`.

```cpp starter
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

struct Job {
    std::string name;
    long long due_ms;
};

class Scheduler {
public:
    void schedule(const std::string& name, int delay) { jobs_.push_back({name, delay}); }
    void run() {
        std::stable_sort(jobs_.begin(), jobs_.end(),
                         [](const Job& a, const Job& b) { return a.due_ms < b.due_ms; });
        for (const auto& job : jobs_) std::cout << job.name << " at " << job.due_ms << " ms\n";
    }

private:
    std::vector<Job> jobs_;
};

int main() {
    int backup_s = 0, email_ms = 0, report_min = 0;
    std::cin >> backup_s >> email_ms >> report_min;
    Scheduler scheduler;
    scheduler.schedule("backup", backup_s);
    scheduler.schedule("email", email_ms);
    scheduler.schedule("report", report_min * 60 * 1000);
    scheduler.run();
}
```

```cpp solution
#include <algorithm>
#include <chrono>
#include <iostream>
#include <string>
#include <vector>

struct Job {
    std::string name;
    std::chrono::milliseconds due;
};

class Scheduler {
public:
    void schedule(const std::string& name, std::chrono::milliseconds delay) {
        jobs_.push_back({name, delay});
    }
    void run() {
        std::stable_sort(jobs_.begin(), jobs_.end(),
                         [](const Job& a, const Job& b) { return a.due < b.due; });
        for (const auto& job : jobs_) std::cout << job.name << " at " << job.due.count() << " ms\n";
    }

private:
    std::vector<Job> jobs_;
};

int main() {
    int backup_s = 0, email_ms = 0, report_min = 0;
    std::cin >> backup_s >> email_ms >> report_min;
    Scheduler scheduler;
    scheduler.schedule("backup", std::chrono::seconds{backup_s});
    scheduler.schedule("email", std::chrono::milliseconds{email_ms});
    scheduler.schedule("report", std::chrono::minutes{report_min});
    scheduler.run();
}
```

```hint
`std::chrono::seconds` converts implicitly to `std::chrono::milliseconds` (no precision is lost), so
`schedule("backup", std::chrono::seconds{backup_s})` just works. The reverse direction would need an
explicit `duration_cast`.
```

```stdin
5 3000 1
```

```expected
email at 3000 ms
backup at 5000 ms
report at 60000 ms
```

```stdin
2 2000 0
```

```expected
report at 0 ms
backup at 2000 ms
email at 2000 ms
```

```stdin
120 119999 2
```

```expected hidden
email at 119999 ms
backup at 120000 ms
report at 120000 ms
```

```checks
must std::chrono::milliseconds :: Take the delay as std::chrono::milliseconds.
mustnot \*\s*60\b :: Let chrono do the unit conversions.
mustnot schedule\s*\([^)]*\bint\s+\w+\s*\) :: schedule must not take a raw int.
```
:::
