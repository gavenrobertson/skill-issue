---
title: "C++ Core Guidelines Essentials: Challenges"
summary: Modernize a C-with-classes inventory, write a Core Guidelines lint checker, build a parameter-passing advisor, manage handles with a move-only RAII type, and process bank transfers with a real error-handling policy and the strong guarantee.
---

These problems apply the guidelines the way a senior engineer does on a real code base: modernizing
legacy code, writing tools that enforce rules, designing resource handles, and choosing an error-handling
policy. Each one has a precise specification. The checks enforce the guidelines; the hidden tests enforce
the edge cases.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
struct Base {
    virtual ~Base() = default;
    virtual std::string name() const { return "base"; }
};
struct Derived : Base {
    std::string name() const override { return "derived"; }
};

void by_value(Base b) { std::cout << b.name() << ' '; }
void by_ref(const Base& b) { std::cout << b.name() << '\n'; }

int main() {
    Derived d;
    by_value(d);
    by_ref(d);
}
```

- [ ] `derived derived`
- [x] `base derived`
- [ ] `base base`
- [ ] It does not compile.

Passing by value copies only the `Base` part of `d` (slicing), so the copy really is a `Base`. This is why
C.67 says polymorphic classes should suppress public copying, and F.16's "expensive types by `const&`"
matters for more than speed.
:::

:::quiz
What does this print?

```cpp
struct Tracer {
    Tracer() = default;
    Tracer(const Tracer&) { std::cout << "copy\n"; }
    Tracer(Tracer&&) noexcept { std::cout << "move\n"; }
};

struct Holder {
    Tracer t;
    ~Holder() {}   // "harmless" empty destructor
};

int main() {
    Holder a;
    Holder b = std::move(a);
}
```

- [ ] `move`
- [x] `copy`
- [ ] Nothing.
- [ ] It does not compile.

A user-declared destructor suppresses the implicit move constructor, so `std::move(a)` falls back to the
(still generated) copy constructor. This is exactly the trap C.21 warns about: declare all five or none.
:::

## Problems

:::exercise Modernize the inventory {hard}
This inventory program is "C with classes": an array of raw `new`ed pointers, fixed-size `char` names,
`#define` limits, `strcpy`/`strcmp` and `printf`. It also has two silent limits: at most 4 different items
fit, and names are cut to 7 characters.

Rewrite it in modern C++ following the guidelines (R.11, R.20, ES.31, SL.str.1...): no `new`/`delete`, no
`char` arrays, no macros, no C string or C I/O functions. Keep the output **identical** for inputs the old
program handled, and remove both limits.

**Commands** (one per line until the end of input):

| Command | Effect and output |
| --- | --- |
| `add NAME QTY PRICE` | adds `QTY` units (if the item exists, increases its quantity and sets its price to `PRICE`); prints `added QTY NAME` |
| `sell NAME QTY` | prints `error: unknown item 'NAME'` if absent, `error: only N NAME left` if `QTY > N`; otherwise reduces the quantity (removing the item when it reaches 0) and prints `sold QTY NAME` |
| `report` | prints `(empty)` if there are no items; otherwise one line `NAME: QTY @ PRICE` per item sorted by name, then `total: VALUE`, where `VALUE` adds `QTY * PRICE` over the items in that order |

Prices and values have two decimals.

```cpp starter
#include <cstdio>
#include <cstring>

#define MAX_ITEMS 4
#define NAME_LEN 8

class Item {
public:
    char name[NAME_LEN];
    int qty;
    double price;
    Item(const char* n, int q, double p) {
        strncpy(name, n, NAME_LEN - 1);
        name[NAME_LEN - 1] = '\0';
        qty = q;
        price = p;
    }
};

class Inventory {
public:
    Inventory() {
        count = 0;
        for (int i = 0; i < MAX_ITEMS; i++) items[i] = NULL;
    }
    ~Inventory() {
        for (int i = 0; i < count; i++) delete items[i];
    }
    int find(const char* name) {
        for (int i = 0; i < count; i++)
            if (strcmp(items[i]->name, name) == 0) return i;
        return -1;
    }
    void add(const char* name, int qty, double price) {
        int i = find(name);
        if (i >= 0) {
            items[i]->qty += qty;
            items[i]->price = price;
        } else {
            if (count == MAX_ITEMS) {
                printf("error: inventory full\n");
                return;
            }
            items[count++] = new Item(name, qty, price);
        }
        printf("added %d %s\n", qty, name);
    }
    void sell(const char* name, int qty) {
        int i = find(name);
        if (i < 0) {
            printf("error: unknown item '%s'\n", name);
            return;
        }
        if (qty > items[i]->qty) {
            printf("error: only %d %s left\n", items[i]->qty, name);
            return;
        }
        items[i]->qty -= qty;
        if (items[i]->qty == 0) {
            delete items[i];
            for (int j = i; j + 1 < count; j++) items[j] = items[j + 1];
            count--;
        }
        printf("sold %d %s\n", qty, name);
    }
    void report() {
        if (count == 0) {
            printf("(empty)\n");
            return;
        }
        for (int a = 0; a < count; a++)
            for (int b = 0; b + 1 < count - a; b++)
                if (strcmp(items[b]->name, items[b + 1]->name) > 0) {
                    Item* t = items[b];
                    items[b] = items[b + 1];
                    items[b + 1] = t;
                }
        double total = 0;
        for (int i = 0; i < count; i++) {
            printf("%s: %d @ %.2f\n", items[i]->name, items[i]->qty, items[i]->price);
            total += items[i]->qty * items[i]->price;
        }
        printf("total: %.2f\n", total);
    }

private:
    Item* items[MAX_ITEMS];
    int count;
};

int main() {
    Inventory inv;
    char cmd[16], name[64];
    int qty;
    double price;
    while (scanf("%15s", cmd) == 1) {
        if (strcmp(cmd, "add") == 0 && scanf("%63s %d %lf", name, &qty, &price) == 3) inv.add(name, qty, price);
        else if (strcmp(cmd, "sell") == 0 && scanf("%63s %d", name, &qty) == 2) inv.sell(name, qty);
        else if (strcmp(cmd, "report") == 0) inv.report();
    }
    return 0;
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <map>
#include <string>

struct Item {
    int quantity = 0;
    double price = 0.0;
};

class Inventory {
public:
    void add(const std::string& name, int quantity, double price) {
        Item& item = items_[name];
        item.quantity += quantity;
        item.price = price;
        std::cout << "added " << quantity << ' ' << name << '\n';
    }

    void sell(const std::string& name, int quantity) {
        const auto it = items_.find(name);
        if (it == items_.end()) {
            std::cout << "error: unknown item '" << name << "'\n";
            return;
        }
        Item& item = it->second;
        if (quantity > item.quantity) {
            std::cout << "error: only " << item.quantity << ' ' << name << " left\n";
            return;
        }
        item.quantity -= quantity;
        if (item.quantity == 0) items_.erase(it);
        std::cout << "sold " << quantity << ' ' << name << '\n';
    }

    void report(std::ostream& out) const {
        if (items_.empty()) {
            out << "(empty)\n";
            return;
        }
        out << std::fixed << std::setprecision(2);
        double total = 0.0;
        for (const auto& [name, item] : items_) {
            out << name << ": " << item.quantity << " @ " << item.price << '\n';
            total += item.quantity * item.price;
        }
        out << "total: " << total << '\n';
    }

private:
    std::map<std::string, Item> items_;   // sorted by name, owns its items
};

int main() {
    Inventory inventory;
    std::string command;
    while (std::cin >> command) {
        if (command == "add") {
            std::string name;
            int quantity = 0;
            double price = 0.0;
            if (std::cin >> name >> quantity >> price) inventory.add(name, quantity, price);
        } else if (command == "sell") {
            std::string name;
            int quantity = 0;
            if (std::cin >> name >> quantity) inventory.sell(name, quantity);
        } else if (command == "report") {
            inventory.report(std::cout);
        }
    }
}
```

```hint
`std::map<std::string, Item>` replaces the pointer array, the linear `find`, the manual delete-and-shift
and the bubble sort: it owns the items, finds them by name and iterates in sorted order.
```

```hint
`items_[name]` creates a zero-initialized `Item` if the name is new, which makes `add` a three-liner.
`std::fixed << std::setprecision(2)` prints like `%.2f`.
```

```stdin
add bolt 100 0.25
add nut 50 0.10
sell bolt 30
sell screw 1
sell nut 60
report
```

```expected
added 100 bolt
added 50 nut
sold 30 bolt
error: unknown item 'screw'
error: only 50 nut left
bolt: 70 @ 0.25
nut: 50 @ 0.10
total: 22.50
```

```stdin
report
add gear 2 9.99
sell gear 2
report
```

```expected
(empty)
added 2 gear
sold 2 gear
(empty)
```

```stdin
add apple 1 1
add pear 1 2
add plum 1 3
add fig 1 4
add kiwi 1 5
add apple 4 1.5
report
sell kiwi 1
report
```

```expected hidden
added 1 apple
added 1 pear
added 1 plum
added 1 fig
added 1 kiwi
added 4 apple
apple: 5 @ 1.50
fig: 1 @ 4.00
kiwi: 1 @ 5.00
pear: 1 @ 2.00
plum: 1 @ 3.00
total: 21.50
sold 1 kiwi
apple: 5 @ 1.50
fig: 1 @ 4.00
pear: 1 @ 2.00
plum: 1 @ 3.00
total: 16.50
```

```stdin
add screwdriver 3 7.50
add screwdrivers 2 8.25
sell screwdriver 1
report
```

```expected hidden
added 3 screwdriver
added 2 screwdrivers
sold 1 screwdriver
screwdriver: 2 @ 7.50
screwdrivers: 2 @ 8.25
total: 31.50
```

```checks
mustnot \bnew\b :: No naked new (R.11).
mustnot \bdelete\b :: No delete: let a container own the items.
mustnot #\s*define :: No macros for constants (ES.31).
mustnot \bchar\s+\w+\s*\[ :: No char arrays: use std::string.
mustnot \b(strcpy|strncpy|strcmp|printf|scanf|malloc|free)\b :: Use std::string and iostreams, not the C library.
```
:::

:::exercise Core Guidelines lint {hard}
Write a small checker in the spirit of clang-tidy's `cppcoreguidelines-*` checks. It reads C++ source and
reports violations of six rules.

**Cleaning.** Before checking, remove from each line: `//` comments (to the end of the line), `/* ... */`
comments (which may span several lines), and the **contents** of string literals `"..."` and character
literals `'...'` (keep the quotes; a backslash escapes the next character).

**Rules**, checked on each cleaned line, each reported at most once per line:

| ID | Reported when the cleaned line... | Message |
| --- | --- | --- |
| `ES.20` | is a declaration with no initializer: optional spaces, then one or more of the words `unsigned`, `signed`, `long`, `short`, `int`, `char`, `bool`, `float`, `double`, `size_t`, `std::size_t` (each followed by spaces), then an identifier, optional spaces, and `;` | `always initialize an object` |
| `ES.31` | starts (after optional spaces) with `#define NAME` or `#define NAME(params)` followed by spaces and at least one more non-space character | `don't use macros for constants or functions` |
| `ES.47` | contains the word `NULL` | `use nullptr rather than 0 or NULL` |
| `ES.49` | contains a C-style cast: `(`, optional spaces, optional `const` and/or `unsigned` (each followed by spaces), one of `int`, `long`, `short`, `char`, `float`, `double`, `bool`, `unsigned`, `size_t`, `void`, then any mix of spaces and `*`, then `)`, optional spaces, and then a letter, digit, `_` or `(`, unless the word right after the `)` is `const`, `noexcept`, `override` or `final` | `if you must use a cast, use a named cast` |
| `R.10` | contains `malloc`, `calloc`, `realloc` or `free` as a word followed by optional spaces and `(` | `avoid malloc() and free()` |
| `R.11` | contains the word `new` or `delete`, not counting a `delete` that is preceded by `=` and optional spaces (a deleted function) | `avoid calling new and delete explicitly` |

**Output:** for each finding, `LINE: ID MESSAGE`, ordered by line, then by rule ID as listed. Then a
summary: `N finding(s): ID xCOUNT, ID xCOUNT` listing only rules with findings in the table's order, or
`no findings`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "no findings\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <regex>
#include <string>
#include <vector>

namespace {

struct Rule {
    std::string id;
    std::string message;
    std::regex pattern;
};

std::vector<Rule> make_rules() {
    const std::string types = R"((?:int|long|short|char|float|double|bool|unsigned|size_t|void))";
    return {
        {"ES.20", "always initialize an object",
         std::regex(R"(^\s*(?:(?:unsigned|signed|long|short|int|char|bool|float|double|size_t|std::size_t)\s+)+\w+\s*;)")},
        {"ES.31", "don't use macros for constants or functions",
         std::regex(R"(^\s*#\s*define\s+\w+(?:\([^)]*\))?\s+\S)")},
        {"ES.47", "use nullptr rather than 0 or NULL", std::regex(R"(\bNULL\b)")},
        {"ES.49", "if you must use a cast, use a named cast",
         std::regex(R"(\(\s*(?:const\s+)?(?:unsigned\s+)?)" + types +
                    R"([\s*]*\)\s*(?!(?:const|noexcept|override|final)\b)[\w(])")},
        {"R.10", "avoid malloc() and free()", std::regex(R"(\b(?:malloc|calloc|realloc|free)\s*\()")},
        {"R.11", "avoid calling new and delete explicitly", std::regex(R"(\b(?:new|delete)\b)")},
    };
}

// Removes comments and literal contents. in_block carries /* */ state across lines.
std::string clean(const std::string& line, bool& in_block) {
    std::string out;
    for (std::size_t i = 0; i < line.size(); ++i) {
        const char c = line[i];
        const char next = i + 1 < line.size() ? line[i + 1] : '\0';
        if (in_block) {
            if (c == '*' && next == '/') {
                in_block = false;
                ++i;
                out += ' ';
            }
            continue;
        }
        if (c == '/' && next == '/') break;
        if (c == '/' && next == '*') {
            in_block = true;
            ++i;
            continue;
        }
        if (c == '"' || c == '\'') {
            const char quote = c;
            out += quote;
            ++i;
            while (i < line.size() && line[i] != quote) {
                if (line[i] == '\\') ++i;
                ++i;
            }
            out += quote;
            continue;
        }
        out += c;
    }
    return out;
}

}  // namespace

int main() {
    const std::vector<Rule> rules = make_rules();
    const std::regex deleted_function(R"(=\s*delete\b)");
    std::map<std::string, int> counts;
    int total = 0;
    bool in_block = false;
    std::string line;
    int number = 0;
    while (std::getline(std::cin, line)) {
        ++number;
        std::string code = clean(line, in_block);
        for (const Rule& rule : rules) {
            std::string text = code;
            if (rule.id == "R.11") text = std::regex_replace(text, deleted_function, "=");
            if (std::regex_search(text, rule.pattern)) {
                std::cout << number << ": " << rule.id << ' ' << rule.message << '\n';
                ++counts[rule.id];
                ++total;
            }
        }
    }
    if (total == 0) {
        std::cout << "no findings\n";
        return 0;
    }
    std::cout << total << " finding(s):";
    bool first = true;
    for (const Rule& rule : rules) {
        const auto it = counts.find(rule.id);
        if (it == counts.end()) continue;
        std::cout << (first ? " " : ", ") << rule.id << " x" << it->second;
        first = false;
    }
    std::cout << '\n';
}
```

```hint
Clean first, check second. A cleaning function that turns `"call new now"` into `""` and drops comments
makes every rule a simple regular expression over the cleaned line.
```

```hint
`std::regex` (ECMAScript syntax) supports negative lookahead `(?!...)`, which is handy for "unless the
next word is `const`". For `= delete`, replace it before searching for `\b(new|delete)\b`.
```

```hint
Block comments need state that survives from one line to the next: pass a `bool& in_block` into your
cleaning function.
```

```stdin
#define MAX_SIZE 100
#define HEADER_H
int count;
int* p = new int(5);
delete p;
char* s = (char*)malloc(10);
if (ptr == NULL) return;
Widget(const Widget&) = delete;
```

```expected
1: ES.31 don't use macros for constants or functions
3: ES.20 always initialize an object
4: R.11 avoid calling new and delete explicitly
5: R.11 avoid calling new and delete explicitly
6: ES.49 if you must use a cast, use a named cast
6: R.10 avoid malloc() and free()
7: ES.47 use nullptr rather than 0 or NULL
7 finding(s): ES.20 x1, ES.31 x1, ES.47 x1, ES.49 x1, R.10 x1, R.11 x2
```

```stdin
#include <memory>
auto p = std::make_unique<int>(5);
int x = 0;
const double r = static_cast<double>(x);
```

```expected
no findings
```

```stdin
std::string msg = "new delete NULL (int)x"; // delete me
/* int y;
   delete q; */ int z;
double d = (double) total / n;
void f(int) const;
long long big;
#define SQUARE(x) ((x) * (x))
free (buf);
char c = '"'; int* q = new int;
size_t n = sizeof(int) * 4;
```

```expected hidden
3: ES.20 always initialize an object
4: ES.49 if you must use a cast, use a named cast
6: ES.20 always initialize an object
7: ES.31 don't use macros for constants or functions
8: R.10 avoid malloc() and free()
9: R.11 avoid calling new and delete explicitly
6 finding(s): ES.20 x2, ES.31 x1, ES.49 x1, R.10 x1, R.11 x1
```
:::

:::exercise Parameter-passing advisor {hard}
Write a tool that applies the Core Guidelines' parameter-passing table (F.16-F.21) to function
descriptions and prints the recommended declaration.

**Input:** one or more function descriptions, each:

```text
function NAME
returns TYPE            (optional; without it the function returns nothing)
param KIND TYPE SIZE PNAME
...
end
```

`KIND` is `in`, `inout`, `out`, `sink` or `forward`; `SIZE` is the type's size in bytes. A type is
**cheap** if `SIZE <= 16`. Types contain no spaces.

**Rules** for each parameter, in order:

| Kind | Cheap | Expensive |
| --- | --- | --- |
| `in` | `TYPE PNAME` | `const TYPE& PNAME` |
| `inout` | `TYPE& PNAME` | `TYPE& PNAME` |
| `sink` | `TYPE PNAME` | `TYPE&& PNAME` |
| `forward` | `Tk&& PNAME` | `Tk&& PNAME` |
| `out` | removed from the list: becomes a result | |

Forward parameters get template parameters `T1`, `T2`, ... in order of appearance (their `TYPE` and `SIZE`
are ignored), and the declaration starts with `template <class T1, class T2> `.

**Results** are the `returns` type (if given and not `void`), named `value`, followed by each `out`
parameter (its type and name). With no results the return type is `void`; with one it is that type; with
two or more, first print `struct NAME_result { TYPE1 NAME1; TYPE2 NAME2; };` on its own line, and the return
type is `NAME_result`.

**Output:** for each function, the optional struct line, then the declaration ending with `;`, e.g.
`template <class T1> bool store(Cache& cache, T1&& value);`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

namespace {

constexpr int kCheapLimitBytes = 16;

struct Param {
    std::string kind;
    std::string type;
    int size = 0;
    std::string name;
};

struct Function {
    std::string name;
    std::string returns = "void";
    std::vector<Param> params;
};

struct Field {
    std::string type;
    std::string name;
};

std::string join(const std::vector<std::string>& parts, const std::string& sep) {
    std::string out;
    for (std::size_t i = 0; i < parts.size(); ++i) out += (i ? sep : "") + parts[i];
    return out;
}

void print_declaration(const Function& f) {
    std::vector<Field> results;
    if (f.returns != "void") results.push_back({f.returns, "value"});

    std::vector<std::string> params;
    std::vector<std::string> template_params;
    for (const Param& p : f.params) {
        const bool cheap = p.size <= kCheapLimitBytes;
        if (p.kind == "in") params.push_back(cheap ? p.type + ' ' + p.name : "const " + p.type + "& " + p.name);
        else if (p.kind == "inout") params.push_back(p.type + "& " + p.name);
        else if (p.kind == "sink") params.push_back(cheap ? p.type + ' ' + p.name : p.type + "&& " + p.name);
        else if (p.kind == "forward") {
            const std::string t = "T" + std::to_string(template_params.size() + 1);
            template_params.push_back("class " + t);
            params.push_back(t + "&& " + p.name);
        } else if (p.kind == "out") {
            results.push_back({p.type, p.name});
        }
    }

    std::string return_type = "void";
    if (results.size() == 1) return_type = results.front().type;
    if (results.size() >= 2) {
        return_type = f.name + "_result";
        std::cout << "struct " << return_type << " {";
        for (const Field& r : results) std::cout << ' ' << r.type << ' ' << r.name << ';';
        std::cout << " };\n";
    }
    if (!template_params.empty()) std::cout << "template <" << join(template_params, ", ") << "> ";
    std::cout << return_type << ' ' << f.name << '(' << join(params, ", ") << ");\n";
}

}  // namespace

int main() {
    std::string word;
    Function current;
    while (std::cin >> word) {
        if (word == "function") {
            current = Function{};
            std::cin >> current.name;
        } else if (word == "returns") {
            std::cin >> current.returns;
        } else if (word == "param") {
            Param p;
            std::cin >> p.kind >> p.type >> p.size >> p.name;
            current.params.push_back(p);
        } else if (word == "end") {
            print_declaration(current);
        }
    }
}
```

```hint
Parse each description into a small `Function` struct first; then one function turns a `Function` into
the output. Mixing parsing and printing makes the struct-line-before-declaration rule painful.
```

```hint
Build the parameter strings in a `std::vector<std::string>` and join them with `", "`; collect results in
a separate vector as you go. Only after the loop do you know the return type.
```

```stdin
function word_count
returns int
param in std::string 32 text
end
function normalize
param inout std::vector<double> 24 samples
param in double 8 scale
end
```

```expected
int word_count(const std::string& text);
void normalize(std::vector<double>& samples, double scale);
```

```stdin
function parse
returns bool
param in std::string_view 16 source
param out Config 200 config
param out int 4 errors
end
function set_name
param sink std::string 32 name
param sink int 4 id
end
```

```expected
struct parse_result { bool value; Config config; int errors; };
parse_result parse(std::string_view source);
void set_name(std::string&& name, int id);
```

```stdin
function emplace_both
param inout Registry 512 registry
param forward - 0 first
param in Point 17 origin
param forward - 0 second
end
function load
param out Image 4096 image
end
function tick
end
```

```expected hidden
template <class T1, class T2> void emplace_both(Registry& registry, T1&& first, const Point& origin, T2&& second);
Image load();
void tick();
```
:::

:::exercise Move-only handles {hard}
A C library hands out numbered handles: `api_open(name)` prints `open NAME #ID` (IDs count up from 1) and
`api_close(id)` prints `close #ID`. Every opened handle must be closed exactly once.

Write a move-only RAII class `Handle` (R.1, C.20/C.21): it opens in its constructor, closes in its
destructor, deletes copying, and moves with `noexcept` operations that leave the source empty (a
moved-to `Handle` that already held a handle closes the old one first). Then drive it with a tiny scripting
language that has nested scopes:

| Command | Effect |
| --- | --- |
| `{` | opens a scope |
| `}` | closes the innermost scope: its variables are destroyed in reverse order of declaration (a `}` with no open scope is ignored) |
| `open VAR NAME` | if `VAR` is declared in the **innermost** scope, opens a new handle and move-assigns it to `VAR`; otherwise declares `VAR` there with a newly opened handle |
| `move SRC DST` | if `DST` is declared in any enclosing scope (innermost first), move-assigns `SRC` into it; otherwise declares `DST` in the innermost scope, move-constructed from `SRC` |
| `reset VAR` | closes `VAR`'s handle now, if it has one |
| `show VAR` | prints `VAR -> #ID` or `VAR -> empty` |

Variable lookup always searches from the innermost scope outward. A command naming an undeclared `SRC` or
`VAR` prints `error: unknown NAME` and does nothing. At the end of the input, every scope still open is
closed (innermost first), including the outermost one.

**Output:** the lines printed by `api_open`, `api_close`, `show` and errors, in order.

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int next_id = 1;

int api_open(const std::string& name) {
    const int id = next_id++;
    std::cout << "open " << name << " #" << id << '\n';
    return id;
}

void api_close(int id) { std::cout << "close #" << id << '\n'; }

// TODO: class Handle

int main() {
    std::string command;
    while (std::cin >> command) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int next_id = 1;

int api_open(const std::string& name) {
    const int id = next_id++;
    std::cout << "open " << name << " #" << id << '\n';
    return id;
}

void api_close(int id) { std::cout << "close #" << id << '\n'; }

class Handle {
public:
    Handle() = default;
    explicit Handle(const std::string& name) : id_(api_open(name)) {}
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    Handle(Handle&& other) noexcept : id_(std::exchange(other.id_, 0)) {}
    Handle& operator=(Handle&& other) noexcept {
        if (this != &other) {
            reset();
            id_ = std::exchange(other.id_, 0);
        }
        return *this;
    }
    ~Handle() { reset(); }

    void reset() noexcept {
        if (id_ != 0) api_close(std::exchange(id_, 0));
    }
    int id() const noexcept { return id_; }

private:
    int id_ = 0;   // 0 means "no handle"
};

using Scope = std::vector<std::pair<std::string, Handle>>;

class Interpreter {
public:
    Interpreter() { scopes_.emplace_back(); }
    ~Interpreter() {
        while (!scopes_.empty()) close_scope();
    }
    Interpreter(const Interpreter&) = delete;
    Interpreter& operator=(const Interpreter&) = delete;

    void open_scope() { scopes_.emplace_back(); }
    void end_scope() {
        if (scopes_.size() > 1) close_scope();
    }

    void open(const std::string& var, const std::string& name) {
        if (Handle* existing = find_in(scopes_.back(), var)) {
            *existing = Handle(name);
        } else {
            Handle h(name);
            scopes_.back().emplace_back(var, std::move(h));
        }
    }

    void move(const std::string& src, const std::string& dst) {
        Handle* from = lookup(src);
        if (from == nullptr) return unknown(src);
        if (Handle* to = lookup(dst)) {
            *to = std::move(*from);
        } else {
            Handle moved = std::move(*from);   // move out first: emplace_back may reallocate
            scopes_.back().emplace_back(dst, std::move(moved));
        }
    }

    void reset(const std::string& var) {
        if (Handle* h = lookup(var)) h->reset();
        else unknown(var);
    }

    void show(const std::string& var) {
        const Handle* h = lookup(var);
        if (h == nullptr) return unknown(var);
        if (h->id() == 0) std::cout << var << " -> empty\n";
        else std::cout << var << " -> #" << h->id() << '\n';
    }

private:
    static Handle* find_in(Scope& scope, const std::string& var) {
        for (auto& [name, handle] : scope)
            if (name == var) return &handle;
        return nullptr;
    }
    Handle* lookup(const std::string& var) {
        for (auto it = scopes_.rbegin(); it != scopes_.rend(); ++it)
            if (Handle* h = find_in(*it, var)) return h;
        return nullptr;
    }
    static void unknown(const std::string& var) { std::cout << "error: unknown " << var << '\n'; }
    void close_scope() {
        Scope& scope = scopes_.back();
        while (!scope.empty()) scope.pop_back();   // reverse order of declaration
        scopes_.pop_back();
    }

    std::vector<Scope> scopes_;
};

int main() {
    Interpreter interpreter;
    std::string command;
    while (std::cin >> command) {
        if (command == "{") {
            interpreter.open_scope();
        } else if (command == "}") {
            interpreter.end_scope();
        } else if (command == "open") {
            std::string var, name;
            std::cin >> var >> name;
            interpreter.open(var, name);
        } else if (command == "move") {
            std::string src, dst;
            std::cin >> src >> dst;
            interpreter.move(src, dst);
        } else if (command == "reset") {
            std::string var;
            std::cin >> var;
            interpreter.reset(var);
        } else if (command == "show") {
            std::string var;
            std::cin >> var;
            interpreter.show(var);
        }
    }
}
```

```hint
Write `Handle` first and test it alone: open in the constructor, `reset()` closes if the id isn't 0, the
destructor calls `reset()`, the move constructor uses `std::exchange(other.id_, 0)`, move assignment
does `reset()` and then steals.
```

```hint
Keep the scopes as `std::vector<std::vector<std::pair<std::string, Handle>>>`. Closing a scope with
repeated `pop_back()` destroys the variables in reverse order of declaration. The handles must be
`noexcept`-movable so the vectors can grow.
```

```hint
Careful with `move SRC DST` when `DST` is new and `SRC` lives in the innermost scope: `emplace_back`
can reallocate the vector and leave your pointer to `SRC` dangling. Move into a local `Handle` first.
```

```stdin
open a log.txt
{
open b data.bin
show b
}
show a
```

```expected
open log.txt #1
open data.bin #2
b -> #2
close #2
a -> #1
close #1
```

```stdin
open a one
open b two
move a b
show a
show b
{
move b c
open c three
}
show b
reset x
```

```expected
open one #1
open two #2
close #2
a -> empty
b -> #1
open three #3
close #1
close #3
b -> empty
error: unknown x
```

```stdin
}
{
{
open a p
open b q
move a b
move b b
reset b
show b
open b r
}
}
move a z
open a s
open a t
```

```expected hidden
open p #1
open q #2
close #2
close #1
b -> empty
open r #3
close #3
error: unknown a
open s #4
open t #5
close #4
close #5
```

```checks
must Handle\s*\(\s*const\s+Handle\s*&\s*\)\s*=\s*delete :: Delete Handle's copy constructor.
must Handle\s*\(\s*Handle\s*&&[^)]*\)\s*noexcept :: Give Handle a noexcept move constructor.
must ~Handle\s*\( :: Close the handle in Handle's destructor.
mustnot \bnew\b :: No naked new.
```
:::

:::exercise Transfers with an error policy {hard}
Implement a small bank that follows a deliberate error-handling policy (E.1-E.15):

- every failure is a purpose-designed exception derived from one base class, with a `code()`;
- exceptions are thrown by value and caught by `const` reference, in **one** place per command;
- money is held as integer **cents** (amounts are parsed from text, never through `double`);
- a `batch` gives the **strong guarantee**: either all of its transfers happen, or none.

**Amounts** are written as digits with an optional `.` and one or two more digits (`5`, `5.5`, `5.50`).
Anything else is invalid; for `transfer`, an amount of zero is invalid too.

| Command | Success output |
| --- | --- |
| `open NAME AMOUNT` | `opened NAME with X` |
| `transfer FROM TO AMOUNT` | `transferred X from FROM to TO` |
| `batch N` followed by `N` transfer lines | `batch ok: N transfer(s)` |
| `show` | `NAME: X` per account sorted by name, or `(no accounts)` |

A failing command prints `error [CODE]: MESSAGE` and changes nothing. A failing batch prints
`batch failed at step K: [CODE] MESSAGE` (K counts from 1) and changes nothing. `transfer` checks, in
this order:

| Check | Code | Message |
| --- | --- | --- |
| amount valid and > 0 | `AMOUNT` | `invalid amount 'TEXT'` |
| `FROM` exists | `UNKNOWN` | `no account 'FROM'` |
| `TO` exists | `UNKNOWN` | `no account 'TO'` |
| `FROM` differs from `TO` | `SAME` | `cannot transfer from 'NAME' to itself` |
| enough money | `FUNDS` | `'FROM' has X, needs Y` |

`open` checks the amount (zero allowed) and then whether the name is taken: `DUPLICATE`,
`account 'NAME' already exists`. All money is printed with two decimals (`12.50`).

```cpp starter
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>

int main() {
    std::string command;
    while (std::cin >> command) {
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>

namespace {

using Cents = long long;

class BankError : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
    virtual std::string code() const = 0;
};

class InvalidAmount : public BankError {
public:
    explicit InvalidAmount(const std::string& text) : BankError("invalid amount '" + text + "'") {}
    std::string code() const override { return "AMOUNT"; }
};

class UnknownAccount : public BankError {
public:
    explicit UnknownAccount(const std::string& name) : BankError("no account '" + name + "'") {}
    std::string code() const override { return "UNKNOWN"; }
};

class DuplicateAccount : public BankError {
public:
    explicit DuplicateAccount(const std::string& name)
        : BankError("account '" + name + "' already exists") {}
    std::string code() const override { return "DUPLICATE"; }
};

class SameAccount : public BankError {
public:
    explicit SameAccount(const std::string& name)
        : BankError("cannot transfer from '" + name + "' to itself") {}
    std::string code() const override { return "SAME"; }
};

std::string format_cents(Cents cents) {
    std::string frac = std::to_string(cents % 100);
    if (frac.size() < 2) frac = "0" + frac;
    return std::to_string(cents / 100) + "." + frac;
}

class InsufficientFunds : public BankError {
public:
    InsufficientFunds(const std::string& name, Cents has, Cents needs)
        : BankError("'" + name + "' has " + format_cents(has) + ", needs " + format_cents(needs)) {}
    std::string code() const override { return "FUNDS"; }
};

bool all_digits(const std::string& s) {
    if (s.empty()) return false;
    for (char c : s)
        if (!std::isdigit(static_cast<unsigned char>(c))) return false;
    return true;
}

Cents parse_amount(const std::string& text) {
    const auto dot = text.find('.');
    const std::string whole = text.substr(0, dot);
    const std::string frac = dot == std::string::npos ? "" : text.substr(dot + 1);
    if (!all_digits(whole) || whole.size() > 12) throw InvalidAmount(text);
    if (dot != std::string::npos && (frac.empty() || frac.size() > 2 || !all_digits(frac)))
        throw InvalidAmount(text);
    Cents cents = std::stoll(whole) * 100;
    if (frac.size() == 1) cents += (frac[0] - '0') * 10;
    if (frac.size() == 2) cents += std::stoll(frac);
    return cents;
}

using Accounts = std::map<std::string, Cents>;

Cents& account(Accounts& accounts, const std::string& name) {
    const auto it = accounts.find(name);
    if (it == accounts.end()) throw UnknownAccount(name);
    return it->second;
}

// Basic guarantee is enough here: it only changes balances after every check passed.
Cents transfer(Accounts& accounts, const std::string& from, const std::string& to,
               const std::string& amount_text) {
    const Cents amount = parse_amount(amount_text);
    if (amount == 0) throw InvalidAmount(amount_text);
    Cents& source = account(accounts, from);
    Cents& target = account(accounts, to);
    if (from == to) throw SameAccount(from);
    if (source < amount) throw InsufficientFunds(from, source, amount);
    source -= amount;
    target += amount;
    return amount;
}

class Bank {
public:
    void open(const std::string& name, const std::string& amount_text) {
        const Cents amount = parse_amount(amount_text);
        if (accounts_.contains(name)) throw DuplicateAccount(name);
        accounts_[name] = amount;
        std::cout << "opened " << name << " with " << format_cents(amount) << '\n';
    }

    void transfer_now(const std::string& from, const std::string& to, const std::string& amount) {
        const Cents moved = transfer(accounts_, from, to, amount);
        std::cout << "transferred " << format_cents(moved) << " from " << from << " to " << to << '\n';
    }

    // Strong guarantee: work on a copy, commit with a non-throwing swap.
    void batch(std::istream& in, int count) {
        Accounts draft = accounts_;
        int failed_step = 0;
        std::string error;
        for (int step = 1; step <= count; ++step) {
            std::string word, from, to, amount;
            in >> word >> from >> to >> amount;
            if (failed_step != 0) continue;   // keep reading the batch's lines
            try {
                transfer(draft, from, to, amount);
            } catch (const BankError& e) {
                failed_step = step;
                error = "[" + e.code() + "] " + e.what();
            }
        }
        if (failed_step != 0) {
            std::cout << "batch failed at step " << failed_step << ": " << error << '\n';
            return;
        }
        accounts_.swap(draft);
        std::cout << "batch ok: " << count << " transfer(s)\n";
    }

    void show() const {
        if (accounts_.empty()) std::cout << "(no accounts)\n";
        for (const auto& [name, cents] : accounts_) std::cout << name << ": " << format_cents(cents) << '\n';
    }

private:
    Accounts accounts_;
};

}  // namespace

int main() {
    Bank bank;
    std::string command;
    while (std::cin >> command) {
        try {
            if (command == "open") {
                std::string name, amount;
                std::cin >> name >> amount;
                bank.open(name, amount);
            } else if (command == "transfer") {
                std::string from, to, amount;
                std::cin >> from >> to >> amount;
                bank.transfer_now(from, to, amount);
            } else if (command == "batch") {
                int count = 0;
                std::cin >> count;
                bank.batch(std::cin, count);
            } else if (command == "show") {
                bank.show();
            }
        } catch (const BankError& e) {
            std::cout << "error [" << e.code() << "]: " << e.what() << '\n';
        }
    }
}
```

```hint
Design the exception hierarchy first: a `BankError : std::runtime_error` base with a pure virtual
`code()`, and one small class per failure. Then the top-level loop needs exactly one
`catch (const BankError& e)`.
```

```hint
The strong guarantee for a batch is easiest with "copy, modify the copy, swap": run the transfers
against a copy of the accounts map and `swap` it in only if all of them succeeded. `swap` doesn't throw.
```

```hint
Parse amounts by hand: split at the `.`, check both parts are digits, and compute
`whole * 100 + fraction` (a one-digit fraction means tens of cents). `std::stod` would bring back the
rounding problems cents are meant to avoid.
```

```stdin
open alice 100
open bob 20.5
transfer alice bob 30.25
transfer bob carol 1
transfer alice bob 500
show
```

```expected
opened alice with 100.00
opened bob with 20.50
transferred 30.25 from alice to bob
error [UNKNOWN]: no account 'carol'
error [FUNDS]: 'alice' has 69.75, needs 500.00
alice: 69.75
bob: 50.75
```

```stdin
show
open x 1.234
open x 0
open x 5
transfer x x 1
transfer x y 0
transfer x y abc
```

```expected
(no accounts)
error [AMOUNT]: invalid amount '1.234'
opened x with 0.00
error [DUPLICATE]: account 'x' already exists
error [SAME]: cannot transfer from 'x' to itself
error [AMOUNT]: invalid amount '0'
error [AMOUNT]: invalid amount 'abc'
```

```stdin
open a 10
open b 10
batch 3
transfer a b 5
transfer b a 15
transfer a b 1
show
batch 2
transfer a b 5
transfer b a 30
show
batch 2
transfer a b 5.
transfer a b 1
transfer a b 10.00
show
```

```expected hidden
opened a with 10.00
opened b with 10.00
batch ok: 3 transfer(s)
a: 19.00
b: 1.00
batch failed at step 2: [FUNDS] 'b' has 6.00, needs 30.00
a: 19.00
b: 1.00
batch failed at step 1: [AMOUNT] invalid amount '5.'
transferred 10.00 from a to b
a: 9.00
b: 11.00
```

```checks
must catch\s*\(\s*const\s+\w+\s*& :: Catch exceptions by const reference (E.15).
mustnot catch\s*\(\s*\w+\s+\w+\s*\) :: Never catch by value (E.15).
mustnot \bstod\b|\bstof\b|\batof\b|\bdouble\b :: Keep money in integer cents; don't parse through floating point.
must :\s*public\s+std::runtime_error :: Derive your error types from std::runtime_error (E.14).
```
:::
