---
title: "Modernizing Legacy C++: Memory, Strings and Constants"
summary: A step-by-step playbook for C-style and C++98 code - raw arrays to std::array and std::vector, malloc/free and new/delete to containers and smart pointers, char buffers and strcpy to std::string and string_view, macros to constexpr and inline functions, NULL to nullptr, typedef to using, and plain enums to enum class.
---

Most C++ jobs involve code older than C++11: C-style arrays, `malloc`, `char*` strings, `#define`
constants. It works (mostly), but every line is a potential buffer overflow, leak or type confusion, and
every new feature takes longer than it should. **Modernizing** it is one of the most valuable things you can
do, and one of the easiest to get wrong if you do it carelessly.

## The strategy

1. **Get it under test.** Characterization tests first (previous lesson). Run them under ASan/UBSan: legacy
   code often has latent memory bugs, and you want to know about them *before* you touch it.
2. **Compile with a modern standard and warnings on.** `-std=c++20 -Wall -Wextra` alone finds things.
3. **Let tools do the mechanical part.** clang-tidy's `modernize-*` checks rewrite `NULL` to `nullptr`,
   `typedef` to `using`, loops to range-`for`, add `override`, and more, with `--fix`.
4. **One kind of transformation at a time**, in small commits: "replace `NULL` with `nullptr`" across a
   module is easy to review; a commit that changes strings, ownership and error handling at once is not.
5. **Change interfaces last.** Modernize the inside of functions first; changing signatures ripples out to
   every caller.

The rest of this lesson is the "before → after" for the most common transformations. The next lesson covers
interfaces: output parameters, error codes, casts and loops.

## Raw arrays → `std::array` and `std::vector`

```cpp
// Before
int scores[10];                         // fixed size, no .size(), decays to int* when passed
void print(int* a, int n);              // the size travels separately (and can be wrong)
int* buffer = new int[n];               // manual lifetime
delete[] buffer;

// After
std::array<int, 10> scores{};           // fixed size, knows its size, value semantics, zero-initialized
void print(std::span<const int> a);     // pointer + size in one parameter (C++20)
std::vector<int> buffer(n);             // dynamic size, freed automatically
```

`std::array` has the same layout and speed as a C array. `std::vector` replaces every `new T[n]`,
`malloc(n * sizeof(T))` and `realloc` growth loop. `.at(i)` is bounds-checked when you need it.

## `malloc`/`free`, `new`/`delete` → containers and smart pointers

Every manual `free` or `delete` is a leak waiting for an early `return` or an exception, and a double free
waiting for a copy:

```cpp
// Before
Parser* p = new Parser(config);
if (!p->open(path)) return false;       // leak
p->run();
delete p;

// After
auto p = std::make_unique<Parser>(config);   // deleted on every path, can't be copied by accident
if (!p->open(path)) return false;
p->run();
```

| Legacy | Modern |
| --- | --- |
| `T* p = new T(...)`, single owner | `std::unique_ptr<T>` via `std::make_unique<T>(...)` |
| shared ownership with manual ref counts | `std::shared_ptr<T>` via `std::make_shared` (only when ownership is really shared) |
| `new T[n]`, `malloc` | `std::vector<T>` |
| `FILE* f = fopen(...)` ... `fclose(f)` | `std::ifstream`/`std::ofstream`, or `std::unique_ptr<FILE, decltype(&std::fclose)>` |
| a non-owning pointer | `T*` or `T&` is fine: modern C++ doesn't ban raw pointers, only **owning** ones |

## `char*` and `strcpy` → `std::string` and `std::string_view`

C string handling is the classic source of buffer overflows: `strcpy`, `strcat` and `sprintf` write past
the end of the buffer whenever the input is longer than the programmer expected.

```cpp
// Before
char label[32];
strcpy(label, last);                    // overflow if last has 32+ characters
strcat(label, ", ");
strcat(label, first);
sprintf(label + strlen(label), " (%d)", age);
if (strcmp(label, other) == 0) { ... }

// After
std::string label = last + ", " + first + " (" + std::to_string(age) + ")";
// or, C++20: std::string label = std::format("{}, {} ({})", last, first, age);
if (label == other) { ... }
```

- Take read-only string parameters as `std::string_view` (accepts `std::string`, literals and
  `char*` without copying) or `const std::string&`.
- `std::string` grows as needed; `.size()` is O(1) (unlike `strlen`).
- `scanf("%15s", buf)` silently truncates; `std::cin >> s` doesn't.

## Macros → `constexpr`, inline functions and templates

Macros are text substitution: no types, no scope, no debugging, and surprising evaluation:

```cpp
#define MAX_USERS 100
#define SQUARE(x) x * x
#define MAX(a, b) ((a) > (b) ? (a) : (b))

SQUARE(n + 1);        // expands to n + 1 * n + 1: wrong precedence
MAX(i++, j);          // i++ may be evaluated twice
```

```cpp
constexpr int MaxUsers = 100;                         // typed, scoped, visible in the debugger

constexpr int square(int x) { return x * x; }         // a real function: arguments evaluated once
template <typename T>
constexpr const T& maxOf(const T& a, const T& b) { return a > b ? a : b; }   // or just std::max
```

Macros that remain legitimate: include guards (or `#pragma once`), conditional compilation for platforms
(`#ifdef _WIN32`), and the rare case where you need `__FILE__`/`__LINE__` at the call site (C++20's
`std::source_location` covers most of those).

## `NULL` → `nullptr`

`NULL` is an integer constant pretending to be a pointer. With overloads it picks the wrong one:

```cpp
void log(int code);
void log(const char* message);
log(NULL);       // calls log(int) (GCC warns), not the pointer overload
log(nullptr);    // calls log(const char*)
```

`nullptr` has its own type, `std::nullptr_t`, which converts to any pointer type and to nothing else.

## `typedef` → `using`

```cpp
typedef std::map<std::string, std::vector<int>> Index;   // before
typedef void (*Callback)(int);

using Index = std::map<std::string, std::vector<int>>;   // after: reads left to right
using Callback = void (*)(int);
template <typename T> using Table = std::map<std::string, T>;   // alias templates: typedef can't do this
```

C code also writes `typedef struct { ... } Point;` so the struct can be used without the `struct` keyword.
In C++ that's never needed: `struct Point { ... };`.

## `enum` → `enum class`

Plain enums leak their enumerators into the surrounding scope and convert silently to `int`:

```cpp
enum Color { RED, GREEN };
enum Alert { GREEN_LEVEL, RED_LEVEL };
int x = RED + 1;                 // compiles; meaningless
if (color == GREEN_LEVEL) { }    // compiles: comparing two unrelated enums (just a warning)

enum class Color { Red, Green };                   // scoped: Color::Red
enum class Alert : std::uint8_t { Green, Red };    // and you can choose the underlying type
// int x = Color::Red + 1;       // error: no implicit conversion
auto raw = static_cast<int>(Color::Red);           // explicit when you really need the number
```

## Common mistakes

- Modernizing without tests, and "fixing" behavior along the way.
- Replacing `new`/`delete` with `std::shared_ptr` everywhere "to be safe": unclear ownership becomes
  permanently unclear ownership. Default to `std::unique_ptr` or a container.
- Converting `char buf[16]` to `std::string` but keeping the code that truncates at 15 characters (or
  keeping it on purpose without a test that documents why).
- Taking `std::string_view` parameters and then storing the view in a member that outlives the caller's
  string.
- One giant "modernize everything" commit.

:::quiz
`#define SQUARE(x) x * x` and then `int r = SQUARE(a + 1);` with `a == 3`. What is `r`?

- [ ] `16`
- [x] `7`
- [ ] `10`
- [ ] It doesn't compile

The preprocessor pastes text: `a + 1 * a + 1` is `3 + 3 + 1 = 7`. A `constexpr int square(int x)` function
evaluates its argument first and returns 16.
:::

:::quiz
Which replacement is usually right for `Widget* w = new Widget(); ... delete w;` where `w` is used only
inside one function?

- [ ] `std::shared_ptr<Widget> w = std::make_shared<Widget>();`
- [x] `auto w = std::make_unique<Widget>();`, or simply a local `Widget w;`
- [ ] `Widget* w = (Widget*)malloc(sizeof(Widget));`
- [ ] Keep it; raw `new` is fine if you remember the `delete`

A single owner is `std::unique_ptr`, and if the object doesn't need to outlive the function or be
polymorphic, a plain local variable is simplest of all. `shared_ptr` is for genuinely shared ownership.
:::

:::exercise NULL, typedef and plain enums {easy}
Modernize this small lookup program, and add the new light.

**Input:** light names, one per line (or separated by spaces), until the end of input.

**Output:** for each name, `NAME: COLOR` if it's one of the lights below, otherwise `NAME: not found`.

| Light | Color |
| --- | --- |
| `kitchen` | `red` |
| `hall` | `green` |
| `porch` | `blue` |
| `garage` | `amber` (new) |

Replace `typedef` with plain C++ declarations, the plain `enum` with an `enum class`, and `NULL` with
`nullptr`.

```cpp starter
#include <cstddef>
#include <iostream>
#include <string>

typedef enum { RED, GREEN, BLUE } Color;

typedef struct {
    const char* name;
    Color color;
} Light;

const Light* findLight(const Light* lights, int count, const std::string& name) {
    for (int i = 0; i < count; ++i)
        if (name == lights[i].name) return &lights[i];
    return NULL;
}

const char* colorName(Color c) {
    switch (c) {
        case RED: return "red";
        case GREEN: return "green";
        case BLUE: return "blue";
    }
    return "?";
}

int main() {
    Light lights[] = {{"kitchen", RED}, {"hall", GREEN}, {"porch", BLUE}};
    std::string name;
    while (std::cin >> name) {
        const Light* light = findLight(lights, 3, name);
        if (light == NULL) std::cout << name << ": not found\n";
        else std::cout << name << ": " << colorName(light->color) << '\n';
    }
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>
#include <string_view>

enum class Color { Red, Green, Blue, Amber };

struct Light {
    std::string_view name;
    Color color;
};

constexpr std::array<Light, 4> lights{{
    {"kitchen", Color::Red},
    {"hall", Color::Green},
    {"porch", Color::Blue},
    {"garage", Color::Amber},
}};

const Light* findLight(std::string_view name) {
    for (const Light& light : lights)
        if (light.name == name) return &light;
    return nullptr;
}

std::string_view colorName(Color c) {
    switch (c) {
        case Color::Red: return "red";
        case Color::Green: return "green";
        case Color::Blue: return "blue";
        case Color::Amber: return "amber";
    }
    return "?";
}

int main() {
    std::string name;
    while (std::cin >> name) {
        const Light* light = findLight(name);
        if (light == nullptr) std::cout << name << ": not found\n";
        else std::cout << name << ": " << colorName(light->color) << '\n';
    }
}
```

```hint
`typedef enum { ... } Color;` becomes `enum class Color { ... };` and `typedef struct { ... } Light;`
becomes `struct Light { ... };`. Enumerators are then written `Color::Red`.
```

```hint
With the table in a `std::array`, `findLight` no longer needs a count parameter (which could be wrong):
iterate with a range-`for`.
```

```stdin
kitchen
porch
attic
```

```expected
kitchen: red
porch: blue
attic: not found
```

```stdin
garage hall garage
```

```expected
garage: amber
hall: green
garage: amber
```

```stdin
Kitchen
```

```expected hidden
Kitchen: not found
```

```checks
mustnot \bNULL\b :: Use nullptr instead of NULL.
mustnot \btypedef\b :: Replace typedef with C++ declarations (or using).
must \benum\s+class\b :: Use an enum class for the colors.
mustnot \benum\s+(?!class\b|struct\b) :: Every enum should be a scoped enum (enum class).
```
:::

:::exercise Out of malloc {medium}
This program collects numbers in a hand-grown `malloc`/`realloc` buffer and sorts them with `qsort`.
Replace the manual memory management with `std::vector` and `std::sort`, then add the missing median.

**Input:** integers until the end of input (possibly none).

**Output:** `count N`; if `N > 0`, also `min X max Y` and `median M`, where the median of an odd count is the
middle value of the sorted numbers and of an even count the average of the two middle values. Print the
median with exactly one decimal.

```cpp starter
#include <cstdlib>
#include <iostream>

int compareInts(const void* a, const void* b) {
    int x = *(const int*)a;
    int y = *(const int*)b;
    return (x > y) - (x < y);
}

int main() {
    int capacity = 4;
    int count = 0;
    int* data = (int*)malloc(capacity * sizeof(int));
    int x;
    while (std::cin >> x) {
        if (count == capacity) {
            capacity *= 2;
            data = (int*)realloc(data, capacity * sizeof(int));
        }
        data[count++] = x;
    }
    qsort(data, count, sizeof(int), compareInts);
    std::cout << "count " << count << '\n';
    if (count > 0) {
        std::cout << "min " << data[0] << " max " << data[count - 1] << '\n';
        // TODO: median
    }
    free(data);
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <iterator>
#include <vector>

double median(const std::vector<int>& sorted) {
    std::size_t n = sorted.size();
    if (n % 2 == 1) return sorted[n / 2];
    return (static_cast<double>(sorted[n / 2 - 1]) + sorted[n / 2]) / 2.0;
}

int main() {
    std::vector<int> data{std::istream_iterator<int>(std::cin), std::istream_iterator<int>()};
    std::sort(data.begin(), data.end());
    std::cout << "count " << data.size() << '\n';
    if (!data.empty()) {
        std::cout << "min " << data.front() << " max " << data.back() << '\n';
        std::cout << "median " << std::fixed << std::setprecision(1) << median(data) << '\n';
    }
}
```

```hint
`std::vector<int> data{std::istream_iterator<int>(std::cin), std::istream_iterator<int>()};` reads every
integer from the input in one line; the vector grows by itself.
```

```hint
For an even count, compute the average in `double` (`(a + b) / 2.0`), otherwise `(3 + 4) / 2` is `3`.
```

```stdin
5 3 9 1
```

```expected
count 4
min 1 max 9
median 4.0
```

```stdin
7 -2 7 4 0 11 3 8 -5
```

```expected
count 9
min -5 max 11
median 4.0
```

```stdin
```

```expected hidden
count 0
```

```stdin
-3 0
```

```expected hidden
count 2
min -3 max 0
median -1.5
```

```checks
mustnot \b(malloc|calloc|realloc|free)\s*\( :: Replace malloc/realloc/free with std::vector.
mustnot \bqsort\b :: Use std::sort (or std::ranges::sort) instead of qsort.
mustnot \bnew\b :: No manual new: let the container manage memory.
must std::vector :: Store the numbers in a std::vector.
```
:::

:::exercise Strings without strcpy {medium}
This label printer uses fixed-size `char` buffers, `scanf`, `strcpy`, `strcat` and `sprintf`, and silently
truncates long names. Rewrite it with `std::string` and streams, and add the initials.

**Input:** lines `FIRST LAST AGE` until the end of input. Names can be of any length.

**Output:** per line, `LAST, FIRST (AGE) [F.L.]`, where `F` and `L` are the first characters of the first
and last name.

```cpp starter
#include <cstdio>
#include <cstring>

void makeLabel(char* out, const char* first, const char* last, int age) {
    strcpy(out, last);
    strcat(out, ", ");
    strcat(out, first);
    char number[16];
    sprintf(number, " (%d)", age);
    strcat(out, number);
}

int main() {
    char first[16], last[16];
    int age;
    while (scanf("%15s %15s %d", first, last, &age) == 3) {
        char label[64];
        makeLabel(label, first, last, age);
        printf("%s\n", label);   // TODO: append the initials, e.g. " [A.L.]"
    }
}
```

```cpp solution
#include <iostream>
#include <string>

std::string makeLabel(const std::string& first, const std::string& last, int age) {
    return last + ", " + first + " (" + std::to_string(age) + ")";
}

std::string initials(const std::string& first, const std::string& last) {
    return std::string{first.front(), '.', last.front(), '.'};
}

int main() {
    std::string first, last;
    int age;
    while (std::cin >> first >> last >> age)
        std::cout << makeLabel(first, last, age) << " [" << initials(first, last) << "]\n";
}
```

```hint
`std::string` concatenates with `+`, and `std::to_string` turns the age into text. A function can simply
**return** the label instead of writing into a caller's buffer.
```

```stdin
Ada Lovelace 36
Alan Turing 41
```

```expected
Lovelace, Ada (36) [A.L.]
Turing, Alan (41) [A.T.]
```

```stdin
Grace Hopper 85
```

```expected
Hopper, Grace (85) [G.H.]
```

```stdin
Maximilianus Wolfeschlegelsteinhausenbergerdorff 77
```

```expected hidden
Wolfeschlegelsteinhausenbergerdorff, Maximilianus (77) [M.W.]
```

```checks
mustnot \b(strcpy|strcat|strncpy|sprintf|snprintf|strlen|strcmp)\b :: Replace the C string functions with std::string operations.
mustnot \b(scanf|printf)\b :: Use streams instead of scanf/printf.
mustnot \bchar\s+\w+\s*\[ :: No fixed-size char buffers.
mustnot \bchar\s*\* :: No char* strings: use std::string.
must std::string :: Use std::string.
```
:::

:::exercise Macros to constexpr {medium}
The macros in this score keeper hide a bug. Replace every `#define` with `constexpr` constants and
functions (or `std::` algorithms), and the bug disappears.

**Input:** integer scores until the end of input (at least one).

**Rules:** each score gets a bonus of 5 and is then capped at 100. For each score print
`score S -> B` (B is the boosted score). At the end print `best X`, `worst Y` and `range squared R`, where
`X` and `Y` are the highest and lowest **boosted** scores and `R = (X - Y) * (X - Y)`.

```cpp starter
#include <iostream>

#define MAX_SCORE 100
#define BONUS 5
#define CAP(x) ((x) > MAX_SCORE ? MAX_SCORE : (x))
#define MAX(a, b) ((a) > (b) ? (a) : (b))
#define MIN(a, b) ((a) < (b) ? (a) : (b))
#define SQUARE(x) x * x

int main() {
    int best = -1000000, worst = 1000000;
    int s;
    while (std::cin >> s) {
        int boosted = CAP(s + BONUS);
        std::cout << "score " << s << " -> " << boosted << '\n';
        best = MAX(best, boosted);
        worst = MIN(worst, boosted);
    }
    std::cout << "best " << best << '\n';
    std::cout << "worst " << worst << '\n';
    std::cout << "range squared " << SQUARE(best - worst) << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <limits>

constexpr int MaxScore = 100;
constexpr int Bonus = 5;

constexpr int boost(int score) { return std::min(score + Bonus, MaxScore); }
constexpr int square(int x) { return x * x; }

int main() {
    int best = std::numeric_limits<int>::min();
    int worst = std::numeric_limits<int>::max();
    int s;
    while (std::cin >> s) {
        int boosted = boost(s);
        std::cout << "score " << s << " -> " << boosted << '\n';
        best = std::max(best, boosted);
        worst = std::min(worst, boosted);
    }
    std::cout << "best " << best << '\n';
    std::cout << "worst " << worst << '\n';
    std::cout << "range squared " << square(best - worst) << '\n';
}
```

```hint
`SQUARE(best - worst)` expands to `best - worst * best - worst`. A `constexpr int square(int x)` function
receives the already-computed difference.
```

```stdin
90
40
97
```

```expected
score 90 -> 95
score 40 -> 45
score 97 -> 100
best 100
worst 45
range squared 3025
```

```stdin
50
```

```expected
score 50 -> 55
best 55
worst 55
range squared 0
```

```stdin
-10
100
3
```

```expected hidden
score -10 -> -5
score 100 -> 100
score 3 -> 8
best 100
worst -5
range squared 11025
```

```checks
mustnot #\s*define :: Replace every #define with constexpr constants and functions.
must \bconstexpr\b :: Use constexpr for the constants.
```
:::
