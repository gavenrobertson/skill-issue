---
title: "Modernizing Legacy C++: Interfaces and Idioms"
summary: The second half of the modernization playbook - output parameters to return values, structs and std::optional, error codes to exceptions or an expected-like Result type, C-style casts to named casts, and hand-written loops to standard algorithms and ranges.
---

The previous lesson modernized the *inside* of legacy code: memory, strings, constants. This one is about
**interfaces**, the way functions take inputs, return results and report failure, and about two idioms that
appear on almost every line of old code: C casts and hand-written loops.

## Output parameters → return values

C has one return value, so C-style code returns a status and writes the real results through pointers:

```cpp
// Before: which parameters are inputs? What's in *x if it fails? Can I pass nullptr?
int parse_point(const char* text, int* x, int* y);      // returns 1 on success
void min_max(const int* values, int n, int* lo, int* hi);
```

In C++, return what you compute. Returning by value is cheap: copy elision and move semantics avoid the
copies people used to fear.

```cpp
struct Point { int x; int y; };
std::optional<Point> parsePoint(std::string_view text);   // "no point" is part of the type

struct Range { int lo; int hi; };
Range minMax(std::span<const int> values);                // precondition: !values.empty()

auto [lo, hi] = minMax(values);                           // structured bindings at the call site
```

| Result | Return type |
| --- | --- |
| one value | the value |
| several values | a `struct` with named members (prefer it over `std::pair`/`std::tuple`, whose `.first`/`.second` say nothing) |
| a value or nothing | `std::optional<T>` |
| a value or an error with details | an exception, or `std::expected<T, E>` (C++23) / a `Result` type |

In-out parameters (`void normalize(std::string& s)`) are still fine when modifying the caller's object *is*
the point.

## Error codes → exceptions or a Result type

```cpp
// Before
int withdraw(Account* acct, long amount, long* new_balance);   // 0 ok, -1 no account, -2 insufficient funds
if (withdraw(a, 100, &bal) != 0) { /* which error? did anyone check? */ }
```

Error codes are easy to ignore, carry no details, and mix with real return values. Two modern options:

**Exceptions** for errors the immediate caller usually can't handle (a corrupt file, out of memory, a
broken invariant): they can't be ignored, carry a message, and unwind with RAII cleaning up.

**A Result type** for expected failures the caller handles right away (validation, parsing, "not found"):
the error is part of the return type, so it's visible in the signature and can't be confused with a value.
C++23 has `std::expected<T, E>`; before that, teams write a small one or use a library (`tl::expected`,
Boost.Outcome):

```cpp
template <typename T>
class Result {
public:
    static Result ok(T value) { return Result(std::move(value)); }
    static Result fail(std::string message) { Result r; r.error_ = std::move(message); return r; }
    bool isOk() const { return value_.has_value(); }
    const T& value() const { return *value_; }
    const std::string& error() const { return error_; }
private:
    Result() = default;
    explicit Result(T v) : value_(std::move(v)) {}
    std::optional<T> value_;
    std::string error_;
};

Result<long> withdraw(Account& acct, long amount);
```

Whichever you choose, choose it **per project** (the "Core Guidelines" module discusses error-handling
policies) and convert at the boundaries: a legacy C API returning codes gets a thin wrapper that turns them
into exceptions or Results once.

## C casts → named casts

A C-style cast `(T)x` tries `static_cast`, then `const_cast`, then `reinterpret_cast`, and silently picks
whichever works. It can drop `const` or reinterpret bits without any visible sign:

```cpp
const Config* cfg = get();
Config* c = (Config*)cfg;                         // silently casts away const
long addr = (long)ptr;                            // silently reinterprets a pointer as a number
double ratio = (double)hits / total;              // harmless, but looks the same as the dangerous ones
```

Named casts say which conversion you mean, are easy to search for, and refuse to do the others:

| Cast | For |
| --- | --- |
| `static_cast<T>(x)` | ordinary conversions: numeric types, `enum class` to `int`, base to derived when you know the type, `void*` back to `T*` |
| `const_cast<T>(x)` | removing `const` (only legitimate for APIs that forgot `const`; writing to a really-const object is UB) |
| `reinterpret_cast<T>(x)` | reinterpreting bits: pointer to integer, unrelated pointer types (low-level code only) |
| `dynamic_cast<T>(x)` | checked downcast in a polymorphic hierarchy (`nullptr` or `std::bad_cast` if it's the wrong type) |
| `std::bit_cast<T>(x)` (C++20) | copying the object representation, e.g. `float` bits to `std::uint32_t` |

```cpp
double ratio = static_cast<double>(hits) / total;
auto bits = std::bit_cast<std::uint32_t>(1.0f);
```

`-Wold-style-cast` (GCC/Clang) and clang-tidy's `cppcoreguidelines-pro-type-cstyle-cast` find the remaining
C casts.

## Hand-written loops → algorithms and ranges

A raw loop makes the reader reconstruct its purpose from the index arithmetic. A named algorithm states it,
and can't have an off-by-one:

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <ranges>
#include <string>
#include <vector>

int main() {
    std::vector<int> orders{120, 45, 300, 45, 80, 999, 15};

    // count_if instead of "int n = 0; for (...) if (...) ++n;"
    auto large = std::ranges::count_if(orders, [](int v) { return v >= 100; });

    // accumulate instead of a summing loop
    int total = std::accumulate(orders.begin(), orders.end(), 0);

    // find_if instead of a search loop with a break and a "found" flag
    auto firstSmall = std::ranges::find_if(orders, [](int v) { return v < 50; });

    // any_of / all_of / none_of instead of loops that set a bool
    bool anyHuge = std::ranges::any_of(orders, [](int v) { return v > 500; });

    // sort + unique instead of hand-written deduplication
    std::vector<int> distinct = orders;
    std::ranges::sort(distinct);
    distinct.erase(std::unique(distinct.begin(), distinct.end()), distinct.end());

    // views: transform and filter lazily, without temporary vectors
    std::string labels;
    for (int cents : orders | std::views::filter([](int v) { return v < 100; })
                            | std::views::transform([](int v) { return v * 10; }))
        labels += std::to_string(cents) + ' ';

    std::cout << large << ' ' << total << ' ' << *firstSmall << ' ' << anyHuge << '\n';
    for (int d : distinct) std::cout << d << ' ';
    std::cout << '\n' << labels << '\n';
}
```

```output
3 1604 45 1
15 45 80 120 300 999
450 450 800 150
```

Use a plain range-`for` when the loop body really is a sequence of actions; don't contort code into
`std::for_each` with a ten-line lambda. The goal is clarity, not zero loops.

## Common mistakes

- Returning `std::pair<bool, int>` instead of `std::optional<int>`, or a `std::tuple` of four unnamed values.
- Converting error codes to exceptions in the middle of a hot loop that fails routinely (validation of
  user input fails often; it's not exceptional).
- Replacing `(T*)p` with `reinterpret_cast<T*>(p)` mechanically, when the real fix is to remove the cast
  (most casts in legacy code exist because of `void*` APIs or missing `const`).
- Ignoring `[[nodiscard]]`-worthy return values: mark `Result`-returning functions `[[nodiscard]]`.

:::quiz
Which is the best modern signature for "find a user by name; it may not exist"?

- [ ] `bool findUser(const char* name, User* out);`
- [ ] `User* findUser(std::string name);` returning a pointer to a new `User`
- [x] `std::optional<User> findUser(std::string_view name);`
- [ ] `std::pair<User, bool> findUser(const std::string& name);`

`std::optional` says "maybe a user" in the type, needs no output parameter, and doesn't require a
default-constructible `User` the way the `pair` does. (Returning `const User*` into an existing container is
also reasonable when no copy is wanted.)
:::

:::quiz
`const Settings* s = load(); Settings* m = (Settings*)s; m->debug = true;` Which statement is true?

- [ ] The C cast is equivalent to `static_cast` here and is safe
- [x] It silently casts away `const`; if the object really is `const`, the write is undefined behavior, and `static_cast` would have refused to compile
- [ ] It's a `reinterpret_cast`, which is always undefined behavior
- [ ] C casts can't remove `const`

A C cast falls back to `const_cast` without saying so. With a named cast, removing `const` requires the
explicit, greppable `const_cast`, which makes reviewers ask why.
:::

:::exercise Casts with names {easy}
Replace the C-style casts with named casts, and finish the grade report.

**Input:** integer scores from 0 to 100, at least one, until the end of input.

**Output:**

```text
average A
rounded R
grade G
```

`A` is the average with two decimals; `R` is the average rounded to the nearest integer (halves round up);
`G` is the letter for `R`: `A` for 90 and above, `B` for 80-89, `C` for 70-79, `D` for 60-69, `F` below 60.

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    int total = 0, count = 0, score;
    while (std::cin >> score) {
        total += score;
        ++count;
    }
    double average = (double)total / count;
    int rounded = (int)(average + 0.5);
    std::cout << "average " << std::fixed << std::setprecision(2) << average << '\n';
    std::cout << "rounded " << rounded << '\n';
    // TODO: grade
}
```

```cpp solution
#include <iomanip>
#include <iostream>

char grade(int rounded) {
    if (rounded >= 90) return 'A';
    if (rounded >= 80) return 'B';
    if (rounded >= 70) return 'C';
    if (rounded >= 60) return 'D';
    return 'F';
}

int main() {
    int total = 0, count = 0, score;
    while (std::cin >> score) {
        total += score;
        ++count;
    }
    double average = static_cast<double>(total) / count;
    int rounded = static_cast<int>(average + 0.5);
    std::cout << "average " << std::fixed << std::setprecision(2) << average << '\n';
    std::cout << "rounded " << rounded << '\n';
    std::cout << "grade " << grade(rounded) << '\n';
}
```

```hint
`(double)total` becomes `static_cast<double>(total)`. The grade is a chain of `if (r >= 90) return 'A';`
in a small function.
```

```stdin
90 85 77
```

```expected
average 84.00
rounded 84
grade B
```

```stdin
59 60
```

```expected
average 59.50
rounded 60
grade D
```

```stdin
100
```

```expected hidden
average 100.00
rounded 100
grade A
```

```stdin
0 1
```

```expected hidden
average 0.50
rounded 1
grade F
```

```checks
mustnot \(\s*(unsigned\s+)?(int|double|char|long|float)\s*\*?\s*\) :: Replace the C-style casts with static_cast.
must \bstatic_cast\s*< :: Use static_cast for the conversions.
```
:::

:::exercise Return values, not output parameters {medium}
Modernize the point statistics program: `parsePoint` and `minMax` return their results through pointers.
Make them return values (`std::optional` for the parse), make the parser strict, and add the bounding-box
area.

**Input:** lines until the end of input. A **valid** line is exactly `(X,Y)` where `X` and `Y` are integers
(optional `-` followed by one or more digits), with no spaces or other characters. Coordinates fit in an
`int`, and areas in a `long long`.

**Output:** `invalid: LINE` for each invalid line, as it occurs. Then `points N`, and if `N > 0`:
`x range: MIN..MAX`, `y range: MIN..MAX` and `area A`, where `A = (maxX - minX) * (maxY - minY)`.

```cpp starter
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

// returns 1 on success and writes *x and *y
int parsePoint(const char* text, int* x, int* y) {
    return std::sscanf(text, "(%d,%d)", x, y) == 2;
}

// writes the smallest and largest value
void minMax(const int* values, int n, int* lo, int* hi) {
    *lo = values[0];
    *hi = values[0];
    for (int i = 1; i < n; ++i) {
        if (values[i] < *lo) *lo = values[i];
        if (values[i] > *hi) *hi = values[i];
    }
}

int main() {
    std::vector<int> xs, ys;
    std::string line;
    while (std::getline(std::cin, line)) {
        int x, y;
        if (parsePoint(line.c_str(), &x, &y)) {
            xs.push_back(x);
            ys.push_back(y);
        } else {
            std::cout << "invalid: " << line << '\n';
        }
    }
    std::cout << "points " << xs.size() << '\n';
    if (!xs.empty()) {
        int lo, hi;
        minMax(xs.data(), static_cast<int>(xs.size()), &lo, &hi);
        std::cout << "x range: " << lo << ".." << hi << '\n';
        minMax(ys.data(), static_cast<int>(ys.size()), &lo, &hi);
        std::cout << "y range: " << lo << ".." << hi << '\n';
        // TODO: area
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

struct Point {
    int x;
    int y;
};

struct Range {
    int lo;
    int hi;
};

std::optional<int> parseInt(std::string_view s) {
    std::size_t start = (!s.empty() && s[0] == '-') ? 1 : 0;
    if (start == s.size()) return std::nullopt;
    for (std::size_t i = start; i < s.size(); ++i)
        if (!std::isdigit(static_cast<unsigned char>(s[i]))) return std::nullopt;
    return std::stoi(std::string(s));
}

std::optional<Point> parsePoint(std::string_view text) {
    if (text.size() < 5 || text.front() != '(' || text.back() != ')') return std::nullopt;
    std::string_view inner = text.substr(1, text.size() - 2);
    std::size_t comma = inner.find(',');
    if (comma == std::string_view::npos) return std::nullopt;
    auto x = parseInt(inner.substr(0, comma));
    auto y = parseInt(inner.substr(comma + 1));
    if (!x || !y) return std::nullopt;
    return Point{*x, *y};
}

Range minMax(const std::vector<int>& values) {
    auto [lo, hi] = std::minmax_element(values.begin(), values.end());
    return {*lo, *hi};
}

int main() {
    std::vector<int> xs, ys;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (auto p = parsePoint(line)) {
            xs.push_back(p->x);
            ys.push_back(p->y);
        } else {
            std::cout << "invalid: " << line << '\n';
        }
    }
    std::cout << "points " << xs.size() << '\n';
    if (!xs.empty()) {
        Range rx = minMax(xs);
        Range ry = minMax(ys);
        std::cout << "x range: " << rx.lo << ".." << rx.hi << '\n';
        std::cout << "y range: " << ry.lo << ".." << ry.hi << '\n';
        long long area = (static_cast<long long>(rx.hi) - rx.lo) * (static_cast<long long>(ry.hi) - ry.lo);
        std::cout << "area " << area << '\n';
    }
}
```

```hint
`sscanf("(%d,%d)")` is too lenient: it accepts `(1, 2)`, `(1,2)junk` and `( 3,4)`. Write the parser by
hand: check the parentheses, split at the comma, and validate each number.
```

```hint
`std::minmax_element` returns a pair of iterators to the smallest and largest element; wrap the result in
a small `struct Range { int lo; int hi; };`.
```

```stdin
(1,2)
(4,-3)
(0,5)
```

```expected
points 3
x range: 0..4
y range: -3..5
area 32
```

```stdin
(10,10)
(1, 2)
(3,4)x
hello
(-7,0)
()
(5,)
```

```expected
invalid: (1, 2)
invalid: (3,4)x
invalid: hello
invalid: ()
invalid: (5,)
points 2
x range: -7..10
y range: 0..10
area 170
```

```stdin
nothing valid
```

```expected hidden
invalid: nothing valid
points 0
```

```stdin
(-2147483647,0)
(2147483647,1)
```

```expected hidden
points 2
x range: -2147483647..2147483647
y range: 0..1
area 4294967294
```

```checks
mustnot \b(int|double|long)\s*[*&]\s*\w+\s*[,)] :: Return results instead of writing through int* or int& parameters.
mustnot \bsscanf\b :: Parse the text yourself instead of using sscanf.
must std::optional :: Return std::optional from the parser.
```
:::

:::exercise From error codes to a Result type {medium}
The account functions return magic numbers (`0`, `-1`, `-2`) and write the new balance through a pointer.
Replace that with a small `Result<T>` class template that holds either a value or an error message, and add
the missing validation of amounts.

**Input:** commands until the end of input:

| Command | Success output |
| --- | --- |
| `open NAME` | `opened NAME` |
| `deposit NAME AMOUNT` | `NAME: BALANCE` |
| `withdraw NAME AMOUNT` | `NAME: BALANCE` |
| `balance NAME` | `NAME: BALANCE` |

Errors print `error: ` followed by, checked in this order:
- `no account NAME` (for `deposit`, `withdraw`, `balance` on an account that wasn't opened),
- `account NAME already exists` (for `open`),
- `invalid amount AMOUNT` (for `deposit` and `withdraw` when `AMOUNT <= 0`),
- `insufficient funds in NAME (balance B, requested AMOUNT)` (for `withdraw`).

Amounts are integers that fit in a `long long`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

std::map<std::string, long long> accounts;

// 0 = ok, -1 = no such account, -2 = insufficient funds
int withdraw(const std::string& name, long long amount, long long* newBalance) {
    auto it = accounts.find(name);
    if (it == accounts.end()) return -1;
    if (it->second < amount) return -2;
    it->second -= amount;
    *newBalance = it->second;
    return 0;
}

int deposit(const std::string& name, long long amount, long long* newBalance) {
    auto it = accounts.find(name);
    if (it == accounts.end()) return -1;
    it->second += amount;
    *newBalance = it->second;
    return 0;
}

int main() {
    std::string cmd, name;
    while (std::cin >> cmd >> name) {
        if (cmd == "open") {
            if (accounts.count(name)) std::cout << "error: account " << name << " already exists\n";
            else {
                accounts[name] = 0;
                std::cout << "opened " << name << '\n';
            }
        } else if (cmd == "balance") {
            if (!accounts.count(name)) std::cout << "error: no account " << name << '\n';
            else std::cout << name << ": " << accounts[name] << '\n';
        } else {
            long long amount, balance = 0;
            std::cin >> amount;
            int rc = (cmd == "deposit") ? deposit(name, amount, &balance) : withdraw(name, amount, &balance);
            if (rc == -1) std::cout << "error: no account " << name << '\n';
            else if (rc == -2) std::cout << "error: insufficient funds in " << name << " (balance "
                                          << accounts[name] << ", requested " << amount << ")\n";
            else std::cout << name << ": " << balance << '\n';
        }
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <optional>
#include <string>
#include <utility>

template <typename T>
class Result {
public:
    static Result ok(T value) { return Result(std::move(value), {}); }
    static Result fail(std::string message) { return Result(std::nullopt, std::move(message)); }

    bool isOk() const { return value_.has_value(); }
    const T& value() const { return *value_; }
    const std::string& error() const { return error_; }

private:
    Result(std::optional<T> value, std::string error) : value_(std::move(value)), error_(std::move(error)) {}
    std::optional<T> value_;
    std::string error_;
};

class Bank {
public:
    [[nodiscard]] Result<std::string> open(const std::string& name) {
        if (accounts_.count(name)) return Result<std::string>::fail("account " + name + " already exists");
        accounts_[name] = 0;
        return Result<std::string>::ok("opened " + name);
    }

    [[nodiscard]] Result<long long> balance(const std::string& name) const {
        auto it = accounts_.find(name);
        if (it == accounts_.end()) return Result<long long>::fail("no account " + name);
        return Result<long long>::ok(it->second);
    }

    [[nodiscard]] Result<long long> deposit(const std::string& name, long long amount) {
        auto it = accounts_.find(name);
        if (it == accounts_.end()) return Result<long long>::fail("no account " + name);
        if (amount <= 0) return Result<long long>::fail("invalid amount " + std::to_string(amount));
        it->second += amount;
        return Result<long long>::ok(it->second);
    }

    [[nodiscard]] Result<long long> withdraw(const std::string& name, long long amount) {
        auto it = accounts_.find(name);
        if (it == accounts_.end()) return Result<long long>::fail("no account " + name);
        if (amount <= 0) return Result<long long>::fail("invalid amount " + std::to_string(amount));
        if (it->second < amount)
            return Result<long long>::fail("insufficient funds in " + name + " (balance " + std::to_string(it->second) +
                                           ", requested " + std::to_string(amount) + ")");
        it->second -= amount;
        return Result<long long>::ok(it->second);
    }

private:
    std::map<std::string, long long> accounts_;
};

template <typename T>
void report(const std::string& name, const Result<T>& r) {
    if (!r.isOk()) std::cout << "error: " << r.error() << '\n';
    else std::cout << name << ": " << r.value() << '\n';
}

int main() {
    Bank bank;
    std::string cmd, name;
    while (std::cin >> cmd >> name) {
        if (cmd == "open") {
            auto r = bank.open(name);
            std::cout << (r.isOk() ? r.value() : "error: " + r.error()) << '\n';
        } else if (cmd == "balance") {
            report(name, bank.balance(name));
        } else {
            long long amount;
            std::cin >> amount;
            report(name, cmd == "deposit" ? bank.deposit(name, amount) : bank.withdraw(name, amount));
        }
    }
}
```

```hint
A `Result<T>` can be a `std::optional<T>` (the value) plus a `std::string` (the error), with two static
factory functions `ok(value)` and `fail(message)`. The message is built where the error is detected, so it
can include the details.
```

```hint
Mark the functions returning `Result` with `[[nodiscard]]`: forgetting to check the result then becomes a
compiler warning.
```

```stdin
open alice
deposit alice 100
withdraw alice 30
withdraw alice 500
balance alice
balance bob
open alice
```

```expected
opened alice
alice: 100
alice: 70
error: insufficient funds in alice (balance 70, requested 500)
alice: 70
error: no account bob
error: account alice already exists
```

```stdin
open bob
deposit bob 0
withdraw bob -5
deposit carol 10
withdraw bob 1
```

```expected
opened bob
error: invalid amount 0
error: invalid amount -5
error: no account carol
error: insufficient funds in bob (balance 0, requested 1)
```

```stdin
withdraw zed 0
open zed
withdraw zed 0
deposit zed 9000000000000
withdraw zed 9000000000000
```

```expected hidden
error: no account zed
opened zed
error: invalid amount 0
zed: 9000000000000
zed: 0
```

```checks
must template\s*<[^>]*>\s*(class|struct)\s+Result\b :: Write a class template named Result.
mustnot return\s+-\s*\d :: Don't return negative error codes.
mustnot \blong\s+long\s*\* :: Don't write results through long long* parameters.
```
:::

:::exercise Loops to algorithms {medium}
Rewrite this word statistics program **without any hand-written loop** (`for`, `while` or `do`), using
standard algorithms, iterators and ranges, and add the missing line.

**Input:** words separated by whitespace, until the end of input (possibly none).

**Output:**

```text
words N
long words L
total letters T
longest W
first with z: W
sorted unique: W1 W2 ...
all lowercase: yes
```

`L` counts words with more than 3 characters; `T` is the sum of the word lengths; `longest` is the first
word of maximum length (or `none` if there are no words); `first with z` is the first word starting with
`z` (or `none`); `sorted unique` lists the distinct words in sorted order separated by single spaces
(nothing after the colon if there are none); `all lowercase` is `yes` if every character of every word is
a lowercase letter `a`-`z` (`yes` when there are no words), otherwise `no`.

```cpp starter
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> words;
    std::string w;
    while (std::cin >> w) words.push_back(w);

    int longWords = 0;
    std::size_t letters = 0;
    for (std::size_t i = 0; i < words.size(); ++i) {
        if (words[i].size() > 3) ++longWords;
        letters += words[i].size();
    }
    std::string longest = "none";
    std::size_t best = 0;
    for (std::size_t i = 0; i < words.size(); ++i)
        if (words[i].size() > best) { best = words[i].size(); longest = words[i]; }
    std::string firstZ = "none";
    for (std::size_t i = 0; i < words.size(); ++i)
        if (words[i][0] == 'z') { firstZ = words[i]; break; }
    std::vector<std::string> sorted = words;
    std::sort(sorted.begin(), sorted.end());
    std::cout << "words " << words.size() << "\nlong words " << longWords << "\ntotal letters " << letters
              << "\nlongest " << longest << "\nfirst with z: " << firstZ << "\nsorted unique:";
    for (std::size_t i = 0; i < sorted.size(); ++i)
        if (i == 0 || sorted[i] != sorted[i - 1]) std::cout << ' ' << sorted[i];
    std::cout << '\n';
    // TODO: all lowercase
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <iterator>
#include <numeric>
#include <string>
#include <vector>

int main() {
    const std::vector<std::string> words{std::istream_iterator<std::string>(std::cin),
                                         std::istream_iterator<std::string>()};

    auto longWords = std::ranges::count_if(words, [](const std::string& w) { return w.size() > 3; });
    std::size_t letters = std::accumulate(words.begin(), words.end(), std::size_t{0},
                                          [](std::size_t sum, const std::string& w) { return sum + w.size(); });
    auto longestIt = std::ranges::max_element(words, {}, [](const std::string& w) { return w.size(); });
    auto zIt = std::ranges::find_if(words, [](const std::string& w) { return w.front() == 'z'; });

    std::vector<std::string> unique = words;
    std::ranges::sort(unique);
    unique.erase(std::unique(unique.begin(), unique.end()), unique.end());
    std::string joined = std::accumulate(unique.begin(), unique.end(), std::string{},
                                         [](std::string acc, const std::string& w) { return std::move(acc) + ' ' + w; });

    bool allLower = std::ranges::all_of(words, [](const std::string& w) {
        return std::ranges::all_of(w, [](char c) { return c >= 'a' && c <= 'z'; });
    });

    std::cout << "words " << words.size() << '\n';
    std::cout << "long words " << longWords << '\n';
    std::cout << "total letters " << letters << '\n';
    std::cout << "longest " << (longestIt == words.end() ? std::string("none") : *longestIt) << '\n';
    std::cout << "first with z: " << (zIt == words.end() ? std::string("none") : *zIt) << '\n';
    std::cout << "sorted unique:" << joined << '\n';
    std::cout << "all lowercase: " << (allLower ? "yes" : "no") << '\n';
}
```

```hint
Read all words without a loop:
`std::vector<std::string> words{std::istream_iterator<std::string>(std::cin), std::istream_iterator<std::string>()};`
```

```hint
`std::ranges::max_element(words, {}, [](const std::string& w) { return w.size(); })` compares by size (the
lambda is a *projection*) and returns the first maximal element. To join words, `std::accumulate` with a lambda that appends `' ' + w`.
```

```stdin
zebra apple zoo kiwi apple banana
```

```expected
words 6
long words 5
total letters 28
longest banana
first with z: zebra
sorted unique: apple banana kiwi zebra zoo
all lowercase: yes
```

```stdin
The quick fox
```

```expected
words 3
long words 1
total letters 11
longest quick
first with z: none
sorted unique: The fox quick
all lowercase: no
```

```stdin
```

```expected hidden
words 0
long words 0
total letters 0
longest none
first with z: none
sorted unique:
all lowercase: yes
```

```stdin
aaa bbb ccc zz9
```

```expected hidden
words 4
long words 0
total letters 12
longest aaa
first with z: zz9
sorted unique: aaa bbb ccc zz9
all lowercase: no
```

```checks
mustnot \bfor\s*\( :: Replace the for loops with algorithms.
mustnot \bwhile\s*\( :: Replace the while loop (hint: std::istream_iterator).
mustnot \bdo\s*\{ :: No do-while loops either.
must std::(ranges::)?(count_if|accumulate|max_element|find_if|sort|all_of) :: Use standard algorithms.
```
:::
