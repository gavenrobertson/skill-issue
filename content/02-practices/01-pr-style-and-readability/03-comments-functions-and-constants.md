---
title: Comments, Small Functions and Named Constants
summary: Write code that explains itself, keep comments for the why, split functions until each does one thing, and replace magic numbers with named constants instead of macros.
---

## Self-documenting code first

The best comment is the one you didn't need, because the code already says it. Before writing a comment,
try to make the code clearer:

```cpp
// Before: the comment explains what the code should have said
// check if the user can vote
if (u.a >= 18 && !u.f) { ... }

// After: names carry the meaning, no comment needed
const bool is_adult = user.age >= kVotingAge;
if (is_adult && !user.is_felon) { ... }
```

Extracting a well-named variable or function is the standard tool: `if (is_leap_year(year))` needs no
comment, `if ((y % 4 == 0 && y % 100 != 0) || y % 400 == 0)` does.

## What good comments say

Code tells you **what** and **how**. Comments are for what code can't express:

- **Why** this approach: "Linear search: the list never exceeds 8 entries and this is a hot path."
- **Why not** the obvious approach: "Don't use `std::regex` here; it is 50x slower on this input."
- **Constraints and contracts:** preconditions, units, thread-safety, ownership. "Caller must hold
  `mutex_`." "Returns a view into `buffer_`; invalid after the next `read()`."
- **Surprises and workarounds:** "GCC 12 miscompiles the range version (bug 105432); keep the loop."
- **References:** the spec section, the paper, the ticket. "See RFC 9110 §15.5.3."
- **Interface documentation** in headers: what a function does, its parameters, return value and errors.
  Teams often use Doxygen syntax (`/// @param`, `/// @returns`) so docs can be generated.

And what they should **not** say:

```cpp
++count;                 // increment count               <- restates the code
// int old_total = 0;    <- commented-out code: delete it, version control remembers
// Fixed by Bob 2019     <- history belongs in git log
// TODO: fix this        <- TODO without who or what; Google style: TODO(bob): handle EOF (#1234)
```

> **Warning:** Comments rot. The compiler checks code but not comments, so a comment that drifts from the
> code actively misleads. Fewer, better comments stay correct longer.

## Functions should do one thing

The Core Guidelines say it plainly: **F.2: A function should perform a single logical operation** and
**F.3: Keep functions short and simple.** Signs a function does too much:

- you need "and" to describe it (`parse_and_validate_and_print`);
- it has sections separated by blank lines and comments like `// --- step 2 ---`;
- it mixes **levels of abstraction**: business logic next to byte twiddling;
- it is longer than a screen (many teams use ~40-60 lines as a smell, not a hard limit);
- it has deep nesting; prefer **early returns** (guard clauses) to arrow-shaped code.

```cpp
// Before: one function, three jobs
void process(const std::string& line) {
    // parse
    std::istringstream in(line);
    std::string name; int qty; double price;
    in >> name >> qty >> price;
    // validate
    if (qty <= 0 || price < 0) { std::cout << "bad line\n"; return; }
    // report
    std::cout << name << ": " << qty * price << '\n';
}

// After: each piece is testable and reusable on its own
std::optional<Order> parse_order(const std::string& line);
bool is_valid(const Order& order);
void print_order(std::ostream& out, const Order& order);
```

Small functions also kill **duplication**. Duplicated logic is dangerous because the copies drift: one
gets a bug fix, the other doesn't. "Don't repeat yourself" is really "have one source of truth".

## Magic numbers become named constants

A **magic number** is a literal whose meaning isn't obvious: `if (len > 255)`, `price * 0.075`,
`sleep(86400)`. Name it, once, close to where it's used:

```cpp
constexpr double kSalesTaxRate = 0.075;      // 7.5%, state law as of 2025
constexpr int kMaxUsernameLength = 255;
constexpr auto kOneDay = std::chrono::hours{24};
```

Benefits: the name documents the meaning, there is one place to change it, and a typo can't make two
copies disagree. `0`, `1`, `-1` and `2` in obvious roles (`i = 0`, `n / 2`) are fine as literals.

Use `constexpr` (or `const`) variables, `enum class` for sets of related values, and **not** `#define`:

```cpp
#define MAX_USERS 100        // no type, no scope, invisible to the debugger,
                             // and it replaces MAX_USERS everywhere, even inside other identifiers' macros
constexpr int kMaxUsers = 100;   // typed, scoped, visible, obeys namespaces
```

The Core Guidelines say **ES.31: Don't use macros for constants or "functions"** and **Enum.1: Prefer
enumerations over macros**. Macros are for the few things only the preprocessor can do: include guards,
conditional compilation, and stringizing `#x` in assertion and test macros.

:::quiz
Which comment is worth keeping?

- [ ] `i++; // increment i`
- [ ] `// old version: return a + b;`
- [x] `// Sorted by insertion time, not by key: callers rely on FIFO order.`
- [ ] `// TODO: fix`

Only the third explains something the code cannot: an invariant and who depends on it. The others restate
the code, keep dead code around, or record a vague TODO with no owner or description.
:::

## Exercises

:::exercise Name the magic numbers {easy}
This checkout program was "quickly patched" and its magic numbers have drifted: the specification says
sales tax is **7.5%**, but the tax line was computed with a different rate than the total.

Replace every magic number with a named `constexpr` constant (and remove the `#define`), so each value
appears exactly once:

- orders of **50.00 or more** ship free, otherwise shipping is **4.99**;
- tax is **7.5%** of the subtotal (shipping is not taxed);
- total = subtotal + shipping + tax.

**Input:** the subtotal (a decimal number).
**Output:** four lines `subtotal: X`, `shipping: X`, `tax: X`, `total: X`, all with two decimals.

```cpp starter
#include <iomanip>
#include <iostream>

#define FREE_SHIPPING 50

int main() {
    double subtotal = 0;
    std::cin >> subtotal;
    double shipping = subtotal >= FREE_SHIPPING ? 0 : 4.99;
    std::cout << std::fixed << std::setprecision(2);
    std::cout << "subtotal: " << subtotal << '\n';
    std::cout << "shipping: " << shipping << '\n';
    std::cout << "tax: " << subtotal * 0.07 << '\n';
    std::cout << "total: " << subtotal + shipping + subtotal * 0.075 << '\n';
}
```

```cpp solution
#include <iomanip>
#include <iostream>

constexpr double kFreeShippingThreshold = 50.00;
constexpr double kShippingFee = 4.99;
constexpr double kSalesTaxRate = 0.075;

int main() {
    double subtotal = 0;
    std::cin >> subtotal;
    const double shipping = subtotal >= kFreeShippingThreshold ? 0.0 : kShippingFee;
    const double tax = subtotal * kSalesTaxRate;
    std::cout << std::fixed << std::setprecision(2);
    std::cout << "subtotal: " << subtotal << '\n';
    std::cout << "shipping: " << shipping << '\n';
    std::cout << "tax: " << tax << '\n';
    std::cout << "total: " << subtotal + shipping + tax << '\n';
}
```

```hint
Compute `tax` once into a named variable and use it in both output lines. Then the tax line and the total
can never disagree again.
```

```stdin
20.00
```

```expected
subtotal: 20.00
shipping: 4.99
tax: 1.50
total: 26.49
```

```stdin
80.00
```

```expected
subtotal: 80.00
shipping: 0.00
tax: 6.00
total: 86.00
```

```stdin
50
```

```expected hidden
subtotal: 50.00
shipping: 0.00
tax: 3.75
total: 53.75
```

```checks
mustnot #\s*define :: Use constexpr constants, not #define.
must \bconstexpr\b :: Declare the constants constexpr.
mustnot \b0\.07\b :: The tax rate is 7.5%, not 7%.
mustnot 0\.075[\s\S]*0\.075 :: The tax rate literal should appear only once.
mustnot 4\.99[\s\S]*4\.99 :: The shipping fee literal should appear only once.
```
:::

:::exercise Extract the functions {medium}
This grade report works, mostly. Its letter-grade logic was copy-pasted for the class average, and the
copies have drifted: a class average of exactly `90.0` is reported as `B`.

Refactor it so each job lives in its own function, with **one** source of truth for grading:

- `struct Student { std::string name; std::vector<int> scores; };`
- `double average(const std::vector<int>& scores)`
- `char letter_grade(double average)`: `A` for 90 and up, `B` for 80 and up, `C` for 70 and up, `D` for
  60 and up, otherwise `F`;
- `main` reads the students and prints, using those functions.

**Input:** lines of the form `name s1 s2 ... sk` (at least one score per student, at least one student).
**Output:** one line per student `name: avg (G)`, then `class: avg (G)`, where `avg` has one decimal and
the class average is the average of the students' averages.

```cpp starter
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    double sum_of_averages = 0;
    int students = 0;
    std::cout << std::fixed << std::setprecision(1);
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string name;
        in >> name;
        int score, total = 0, count = 0;
        while (in >> score) {
            total += score;
            ++count;
        }
        double avg = static_cast<double>(total) / count;
        char g;
        if (avg >= 90) g = 'A';
        else if (avg >= 80) g = 'B';
        else if (avg >= 70) g = 'C';
        else if (avg >= 60) g = 'D';
        else g = 'F';
        std::cout << name << ": " << avg << " (" << g << ")\n";
        sum_of_averages += avg;
        ++students;
    }
    double class_avg = sum_of_averages / students;
    char cg;
    if (class_avg > 90) cg = 'A';
    else if (class_avg > 80) cg = 'B';
    else if (class_avg > 70) cg = 'C';
    else if (class_avg > 60) cg = 'D';
    else cg = 'F';
    std::cout << "class: " << class_avg << " (" << cg << ")\n";
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <numeric>
#include <sstream>
#include <string>
#include <vector>

struct Student {
    std::string name;
    std::vector<int> scores;
};

double average(const std::vector<int>& scores) {
    const int total = std::accumulate(scores.begin(), scores.end(), 0);
    return static_cast<double>(total) / static_cast<double>(scores.size());
}

char letter_grade(double average) {
    if (average >= 90) return 'A';
    if (average >= 80) return 'B';
    if (average >= 70) return 'C';
    if (average >= 60) return 'D';
    return 'F';
}

Student parse_student(const std::string& line) {
    std::istringstream in(line);
    Student student;
    in >> student.name;
    int score = 0;
    while (in >> score) student.scores.push_back(score);
    return student;
}

void print_line(const std::string& label, double avg) {
    std::cout << label << ": " << avg << " (" << letter_grade(avg) << ")\n";
}

int main() {
    std::vector<Student> students;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (!line.empty()) students.push_back(parse_student(line));
    }

    std::cout << std::fixed << std::setprecision(1);
    double sum_of_averages = 0;
    for (const Student& student : students) {
        const double avg = average(student.scores);
        print_line(student.name, avg);
        sum_of_averages += avg;
    }
    print_line("class", sum_of_averages / static_cast<double>(students.size()));
}
```

```hint
Once `letter_grade` exists, both the per-student line and the class line call it, so the `>` vs `>=` drift
disappears by construction.
```

```hint
A small `print_line(label, avg)` helper removes the duplicated output formatting too.
```

```stdin
ana 90 90
ben 90 90
```

```expected
ana: 90.0 (A)
ben: 90.0 (A)
class: 90.0 (A)
```

```stdin
cy 55 65
dee 100 79 81
```

```expected
cy: 60.0 (D)
dee: 86.7 (B)
class: 73.3 (C)
```

```stdin
eve 80
fay 60
```

```expected hidden
eve: 80.0 (B)
fay: 60.0 (D)
class: 70.0 (C)
```

```checks
must \bstruct\s+Student\b :: Group a student's data in struct Student.
must \bdouble\s+average\s*\( :: Write a function double average(...).
must \bchar\s+letter_grade\s*\(\s*double :: Write a function char letter_grade(double).
mustnot \belse\s+if\s*\(\s*\w+\s*>=?\s*80[\s\S]*\belse\s+if\s*\(\s*\w+\s*>=?\s*80 :: Keep a single copy of the grading thresholds.
```
:::
