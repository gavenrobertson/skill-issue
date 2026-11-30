---
title: Consistency and Naming Conventions
summary: Why a team picks one style and sticks to it, how Google, LLVM and the C++ Core Guidelines name things, and how to choose names that reveal intent (and expose bugs).
---

## Code is read far more than it is written

A line of production code is written once and then read dozens of times: in code review, while
debugging at 2 a.m., when someone adds a feature two years later. Every professional style rule exists
to make **reading** cheaper. That is why teams care so much about something the compiler ignores.

The single most important style rule is not any particular rule. It is **consistency**:

- When every file looks the same, your brain stops noticing the formatting and sees the logic.
- Conventions carry information. If members end in `_`, then `count_` in a function body tells you
  "this is object state" without scrolling up.
- Diffs stay small. If everyone formats the same way, a change shows what changed, not who touched it.
- Arguments end. A team that agrees on a style guide (and a formatter that enforces it) spends review
  time on design and correctness, not on brace placement.

> **Tip:** When you join an existing code base, follow **its** style, even if you prefer another one.
> "Consistency with the surrounding code" beats "my favorite rule" in every major style guide. The Google
> guide says so explicitly, and so does LLVM's: "If you are extending, enhancing, or bug fixing already
> implemented code, use the style that is already being used so that the source is uniform."

## The major style guides

You don't have to invent a style. Most C++ code follows (or is derived from) one of these:

| Guide | Used by | Character |
| --- | --- | --- |
| **Google C++ Style Guide** | Google, Chromium (variant), many startups | Detailed, conservative, strong on readability for huge code bases. Historically banned exceptions. |
| **LLVM Coding Standards** | LLVM, Clang, Swift compiler, MLIR | Short, pragmatic; camelCase functions, PascalCase variables. |
| **C++ Core Guidelines** (NL section) | Recommended by Stroustrup & Sutter; many modern code bases | Mostly about *semantics* (safety, resources); naming advice is deliberately light and close to the standard library. |
| **Mozilla, WebKit, Qt, Unreal** | Their projects | Each a variation with its own prefixes (`mFoo`, `aParam`, `FMyStruct`, ...). |

The Core Guidelines' naming section (NL) is notably humble: it says naming and layout rules are "a matter
of taste" and that **consistency matters more than the specific choice**. Its few firm rules are about
clarity: don't encode types in names (NL.5), use `ALL_CAPS` only for macros (NL.9), make the length of a
name roughly proportional to its scope (NL.7), and avoid names that are easily misread (NL.19).

## Naming conventions compared

| Entity | Google | LLVM | Core Guidelines / Stroustrup style | Standard library |
| --- | --- | --- | --- | --- |
| Types (class, struct, alias, enum) | `UrlTable` | `UrlTable` | `Url_table` | `url_table`-like (`string_view`) |
| Functions | `AddEntry()`; accessors `count()` | `addEntry()` | `add_entry()` | `push_back()` |
| Local variables, parameters | `table_name` | `TableName` | `table_name` | `first`, `last` |
| Class data members | `table_name_` (trailing `_`) | `TableName` | `table_name` (some add `m_`) | (implementation-reserved `_M_x`) |
| Struct data members | `table_name` (no `_`) | `TableName` | `table_name` | `first`, `second` |
| Constants (`constexpr`/`const`) | `kDaysInWeek` | `DaysInWeek` | `days_in_week` | `npos` |
| Enumerators | `kRed` | `Red` (often prefixed, `CK_Red`) | `red` | `memory_order::relaxed` |
| Macros | `MY_PROJECT_ASSERT` | `LLVM_DEBUG` | `ALL_CAPS` only for macros | `assert` (legacy) |
| Namespaces | `my_project` | `llvm` | `my_project` | `std`, `chrono` |
| Files | `url_table.cc`, `.h` | `UrlTable.cpp`, `.h` | `url_table.cpp`, `.h` | `<string_view>` |

Here is the same tiny class in each style:

```cpp
// Google
constexpr int kMaxRetries = 3;
class ConnectionPool {
 public:
  bool TryAcquire(int timeout_ms);
  int size() const { return size_; }   // accessors may be named like variables
 private:
  int size_ = 0;
};

// LLVM
constexpr int MaxRetries = 3;
class ConnectionPool {
public:
  bool tryAcquire(int TimeoutMs);
  int size() const { return Size; }
private:
  int Size = 0;
};

// Core Guidelines / standard-library flavored
constexpr int max_retries = 3;
class Connection_pool {
public:
    bool try_acquire(int timeout_ms);
    int size() const { return sz; }
private:
    int sz = 0;
};
```

None of these is "correct". Pick one per code base and apply it everywhere.

> **Pitfall:** Some names are **reserved** for the implementation no matter which style you follow:
> anything starting with an underscore followed by an uppercase letter (`_Count`), anything containing a
> double underscore (`my__name`), and names starting with an underscore at global scope. Use a
> **trailing** underscore (`count_`) or a prefix (`m_count`) for members, never a leading one.

## What makes a good name

Conventions decide the *shape* of a name; you still have to choose the *words*.

- **Reveal intent.** `elapsed_ms` beats `t`; `is_expired()` beats `check()`. A reader should not need
  the function body to know what a name means.
- **Scope length rule (NL.7).** A loop index used on two lines can be `i`. A global, a member, or a
  function used across files needs a descriptive name.
- **Booleans read like questions:** `is_open`, `has_children`, `can_retry`, `should_flush`.
- **Functions are verbs, values are nouns:** `parse_header()`, `header`; `compute_total()`, `total`.
- **Include units** when a number has one: `timeout_ms`, `distance_km`, `size_bytes`. The Mars Climate
  Orbiter was lost to a pound-seconds vs newton-seconds mix-up.
- **Don't encode the type** (`strName`, `iCount`, `pszBuffer`). That is Hungarian notation; the compiler
  and your IDE already know the type, and the name goes stale when the type changes.
- **Avoid near-twins and misreadable characters:** `l` vs `1`, `O` vs `0`, `data`/`data2`/`the_data`.
- **Don't be cute:** `nuke_everything()`, `whack()` and `banana` are fun to write and miserable to read.

Bad names don't just slow readers down; they **hide bugs**. Spot the problem:

```cpp
int a = total / 3600;
int b = (total % 3600) / 60;
int c = total % 60;
print_time(a, c, b);   // is this right?
```

With `hours`, `minutes` and `seconds` instead, `print_time(hours, seconds, minutes)` jumps off the page.

:::quiz
In the Google C++ style, which declaration follows the conventions for a class data member and a constant?

- [ ] `int m_Count; const int MAX_COUNT = 10;`
- [x] `int count_; constexpr int kMaxCount = 10;`
- [ ] `int Count; constexpr int MaxCount = 10;`
- [ ] `int _count; constexpr int kMaxCount = 10;`

Google uses a trailing underscore for class members and `k` + PascalCase for constants. `Count`/`MaxCount`
is LLVM style, `MAX_COUNT` is reserved for macros by every modern guide, and `_count` is legal at class
scope but a leading underscore is a habit that eventually produces reserved names like `_Count`.
:::

:::quiz
Which names are **reserved** for the compiler and standard library, so your code must not declare them?

- [x] `_Buffer`
- [x] `read__all`
- [ ] `buffer_`
- [ ] `m_buffer`

An underscore followed by an uppercase letter, and any double underscore, are reserved everywhere.
Trailing underscores and `m_` prefixes are fine.
:::

## Exercises

:::exercise Names that reveal a bug {easy}
This program should read a duration in seconds and print it as `H:MM:SS` (hours not padded, minutes and
seconds always two digits). It uses meaningless names, and it has a bug that the names hide.

Rename the variables to `total_seconds`, `hours`, `minutes` and `seconds`. Once the names say what they
mean, the bug becomes obvious: fix it.

**Input:** one non-negative integer, the number of seconds.
**Output:** the duration as `H:MM:SS`.

```cpp starter
#include <iostream>

int main() {
    long a = 0;
    std::cin >> a;
    long b = a / 3600;
    long c = (a % 3600) / 60;
    long d = a % 60;
    std::cout << b << ':' << (d < 10 ? "0" : "") << d << ':' << (c < 10 ? "0" : "") << c << '\n';
}
```

```cpp solution
#include <iostream>

int main() {
    long total_seconds = 0;
    std::cin >> total_seconds;
    const long hours = total_seconds / 3600;
    const long minutes = (total_seconds % 3600) / 60;
    const long seconds = total_seconds % 60;
    std::cout << hours << ':' << (minutes < 10 ? "0" : "") << minutes << ':'
              << (seconds < 10 ? "0" : "") << seconds << '\n';
}
```

```hint
After renaming, read the output statement aloud: "hours, colon, seconds, colon, minutes". That's the bug.
```

```stdin
3725
```

```expected
1:02:05
```

```stdin
59
```

```expected
0:00:59
```

```stdin
7260
```

```expected hidden
2:01:00
```

```checks
must \btotal_seconds\b :: Name the input total_seconds.
must \bhours\b :: Name the hour count hours.
must \bminutes\b :: Name the minute count minutes.
must \bseconds\b :: Name the second count seconds.
mustnot \blong\s+[a-d]\b :: Replace the one-letter names a, b, c and d.
```
:::

:::exercise One convention, no shadowing {medium}
This temperature log mixes three naming styles, and it has a bug: the log's name always prints empty.
The cause is a classic that member naming conventions exist to prevent: a parameter with the same name
as a member **shadows** it, so `name = name;` assigns the parameter to itself.

Convert the program to the **Google** conventions and fix the bug on the way:

- the class is `TemperatureLog`, the constant is `kMaxReadings`;
- methods are `AddReading` and `Average`; the accessor for the name is `name()`;
- data members are `name_` and `readings_`;
- initialize `name_` in the constructor's member initializer list (and make the constructor `explicit`).

The behavior stays: the log keeps at most 5 readings and ignores any extra ones.

**Input:** a name (one word), then any number of readings (decimal numbers) until the end of input.
**Output:** `<name>: <n> readings, average <avg>` with the average printed with one decimal, or
`<name>: no readings` when there are none.

```cpp starter
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

const int max_READINGS = 5;

class temperature_log {
public:
    temperature_log(std::string name) { name = name; }

    void add_Reading(double Value) {
        if (static_cast<int>(readings.size()) < max_READINGS) readings.push_back(Value);
    }
    double AVERAGE() const {
        double Sum = 0;
        for (double r : readings) Sum += r;
        return Sum / static_cast<double>(readings.size());
    }
    int count() const { return static_cast<int>(readings.size()); }
    std::string GetName() const { return name; }

private:
    std::string name;
    std::vector<double> readings;
};

int main() {
    std::string logName;
    std::cin >> logName;
    temperature_log Log(logName);
    double v;
    while (std::cin >> v) Log.add_Reading(v);
    if (Log.count() == 0) {
        std::cout << Log.GetName() << ": no readings\n";
    } else {
        std::cout << Log.GetName() << ": " << Log.count() << " readings, average " << std::fixed
                  << std::setprecision(1) << Log.AVERAGE() << '\n';
    }
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

constexpr int kMaxReadings = 5;

class TemperatureLog {
 public:
  explicit TemperatureLog(std::string name) : name_(std::move(name)) {}

  void AddReading(double reading) {
    if (static_cast<int>(readings_.size()) < kMaxReadings) readings_.push_back(reading);
  }
  double Average() const {
    double sum = 0;
    for (double reading : readings_) sum += reading;
    return sum / static_cast<double>(readings_.size());
  }
  int count() const { return static_cast<int>(readings_.size()); }
  const std::string& name() const { return name_; }

 private:
  std::string name_;
  std::vector<double> readings_;
};

int main() {
  std::string log_name;
  std::cin >> log_name;
  TemperatureLog log(log_name);
  double reading;
  while (std::cin >> reading) log.AddReading(reading);
  if (log.count() == 0) {
    std::cout << log.name() << ": no readings\n";
  } else {
    std::cout << log.name() << ": " << log.count() << " readings, average " << std::fixed
              << std::setprecision(1) << log.Average() << '\n';
  }
}
```

```hint
`TemperatureLog(std::string name) : name_(std::move(name)) {}` cannot shadow anything: the member is
`name_`, the parameter is `name`. Compile with `-Wshadow` and GCC will point at the original bug.
```

```hint
Rename every use, not just the declarations: `readings` inside `Average()` must become `readings_`.
```

```stdin
lab 20.5 21.5 22.0
```

```expected
lab: 3 readings, average 21.3
```

```stdin
roof
```

```expected
roof: no readings
```

```stdin
cellar 10 11 12 13 14 100 200
```

```expected hidden
cellar: 5 readings, average 12.0
```

```checks
must \bclass\s+TemperatureLog\b :: Name the class TemperatureLog.
must \bkMaxReadings\b :: Name the constant kMaxReadings.
must \bAddReading\b :: Name the method AddReading.
must \bAverage\b :: Name the method Average.
must \bname_\b :: Name the member name_.
must \breadings_\b :: Name the member readings_.
must \bexplicit\b :: Make the one-argument constructor explicit.
mustnot \bmax_READINGS\b|\btemperature_log\b|\bAVERAGE\b|\badd_Reading\b :: Remove the old mixed-style names.
```
:::
