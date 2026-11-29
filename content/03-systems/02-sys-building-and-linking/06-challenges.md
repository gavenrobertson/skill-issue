---
title: "Building and Linking: Challenges"
summary: Hard problems that rebuild the toolchain in miniature: a linker that processes archives in command-line order, a full Itanium name mangler with substitutions, an incremental build planner, and a relocation engine.
---

These problems are small versions of tools you use every day. Their specifications follow the real
tools closely (simplified where noted), so once you've solved them, linker errors and build-system
behavior stop being mysterious. Each has hidden tests for the cases real tools get asked about on Stack
Overflow: wrong library order, circular dependencies, substitution indices, equal timestamps, relocation
overflow.

## Warm-up: predict the output

:::quiz
What does `c++filt` print for `_ZN4util5splitERKNSt7__cxx1112basic_stringIcSt11char_traitsIcESaIcEEEc`?

- [x] `util::split(std::__cxx11::basic_string<char, std::char_traits<char>, std::allocator<char> > const&, char)`
- [ ] `std::string util::split(char)`
- [ ] `util::split(std::string&, char const)`

`N4util5splitE` is the function's qualified name. `RK` + `NSt7__cxx1112basic_string...E` is a reference to
const `std::__cxx11::basic_string<char, ...>`, that is, `const std::string&` with the C++11 ABI tag, and
the final `c` is a `char` parameter. The return type isn't encoded.
:::

:::quiz
`a.cpp` and `b.cpp` both include a header with `inline int limit() { return 10; }`, but `b.cpp` was
compiled with an older copy of the header where it returned `20`. `main.cpp` (which includes the new
header) prints `limit()`. What gets printed with `g++ -O0 main.o a.o b.o`?

- [ ] Always `10`, because `main.cpp` saw the new header
- [ ] A link error: two different definitions of `limit()`
- [x] Whatever copy the linker kept: the program has undefined behavior (an ODR violation)

All three objects contain a weak `_Z5limitv`. The linker keeps one (in practice the first, here from
`main.o`, so this build likely prints `10`), but nothing checks that they agree, and with optimization
`b.cpp` may have inlined its own version. It's an ODR violation: no diagnostic required.
:::

## Problems

:::exercise Archive-aware linker {hard}
Implement the symbol resolution rules of a traditional Unix linker, including the left-to-right processing
of static archives that makes library order matter.

**Input:**
- object files: `object NAME`, lines `def SYM` / `ref SYM`, `end`;
- archives: `archive LIB`, then members, each `member NAME`, lines `def SYM` / `ref SYM`, `end`; the archive
  ends with `endarchive`;
- finally one line `link ARGS...`, the command line: object names, archive names, `--start-group` and
  `--end-group`.

**Linking**, left to right over `ARGS`:
- An **object** is always added. Adding an object (or member): first its `def`s: a symbol that is already
  defined gives `multiple definition of 'SYM': WHO (first defined in WHERE)` (the new definition is
  ignored); otherwise it becomes defined and stops being undefined. Then its `ref`s: a symbol that isn't
  defined and isn't already undefined becomes **undefined**, remembering who referenced it first.
- An **archive** is scanned: go through its members in order, and add every member that is not yet added
  and defines at least one currently undefined symbol, printing `pull LIB(MEMBER)`. Repeat the pass until a
  full pass adds nothing.
- At `--end-group`, rescan all archives between the matching `--start-group` and here, in order, until a
  full round over all of them adds nothing.

An object is identified as `NAME`, an archive member as `LIB(MEMBER)`.

**Output:** `pull` lines and multiple-definition errors as they happen. At the end, for each symbol that is
still undefined, in the order they became undefined: `WHO: undefined reference to 'SYM'`. Finally either
`collect2: error: ld returned 1 exit status` (if there was any error) or `linked N objects`, `N` counting
objects and pulled members.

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
#include <algorithm>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Unit {
    std::string name;
    std::vector<std::string> defs, refs;
    bool added = false;
};

struct Linker {
    std::map<std::string, std::string> defined;            // symbol -> who defines it
    std::vector<std::pair<std::string, std::string>> undefined;   // (symbol, first referrer), in order
    bool error = false;
    int count = 0;

    bool is_undefined(const std::string& sym) const {
        return std::any_of(undefined.begin(), undefined.end(), [&](const auto& u) { return u.first == sym; });
    }

    void add(Unit& u, const std::string& who) {
        u.added = true;
        ++count;
        for (const std::string& d : u.defs) {
            if (auto it = defined.find(d); it != defined.end()) {
                std::cout << "multiple definition of '" << d << "': " << who << " (first defined in " << it->second << ")\n";
                error = true;
                continue;
            }
            defined[d] = who;
            std::erase_if(undefined, [&](const auto& x) { return x.first == d; });
        }
        for (const std::string& r : u.refs)
            if (!defined.contains(r) && !is_undefined(r)) undefined.emplace_back(r, who);
    }

    // one archive until it stops changing; returns whether anything was pulled
    bool scan(const std::string& lib, std::vector<Unit>& members) {
        bool any = false, changed = true;
        while (changed) {
            changed = false;
            for (Unit& m : members) {
                if (m.added) continue;
                bool needed = std::any_of(m.defs.begin(), m.defs.end(), [&](const std::string& d) { return is_undefined(d); });
                if (!needed) continue;
                std::cout << "pull " << lib << '(' << m.name << ")\n";
                add(m, lib + "(" + m.name + ")");
                changed = any = true;
            }
        }
        return any;
    }
};

int main() {
    std::map<std::string, Unit> objects;
    std::map<std::string, std::vector<Unit>> archives;
    std::vector<std::string> args;

    std::string line, archive;
    Unit* current = nullptr;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, name;
        if (!(in >> word)) continue;
        in >> name;
        if (word == "object") {
            current = &objects[name];
            current->name = name;
        } else if (word == "archive") {
            archive = name;
            archives[archive];
        } else if (word == "member") {
            archives[archive].push_back(Unit{name, {}, {}});
            current = &archives[archive].back();
        } else if (word == "def") {
            current->defs.push_back(name);
        } else if (word == "ref") {
            current->refs.push_back(name);
        } else if (word == "end") {
            current = nullptr;
        } else if (word == "endarchive") {
            archive.clear();
        } else if (word == "link") {
            if (!name.empty()) args.push_back(name);
            while (in >> name) args.push_back(name);
        }
    }

    Linker ld;
    std::vector<std::string> group;
    bool in_group = false;
    for (const std::string& arg : args) {
        if (arg == "--start-group") {
            in_group = true;
            group.clear();
        } else if (arg == "--end-group") {
            in_group = false;
            bool any = true;
            while (any) {
                any = false;
                for (const std::string& lib : group) any = ld.scan(lib, archives[lib]) || any;
            }
        } else if (archives.contains(arg)) {
            ld.scan(arg, archives[arg]);
            if (in_group) group.push_back(arg);
        } else {
            ld.add(objects[arg], arg);
        }
    }
    for (const auto& [sym, who] : ld.undefined) {
        std::cout << who << ": undefined reference to '" << sym << "'\n";
        ld.error = true;
    }
    if (ld.error) std::cout << "collect2: error: ld returned 1 exit status\n";
    else std::cout << "linked " << ld.count << " objects\n";
}
```

```hint
Keep the undefined symbols in an ordered container (a vector of `(symbol, referrer)` pairs) so the final
error list comes out in the right order; remove a symbol from it as soon as something defines it.
```

```hint
An archive pass can make a member needed that was skipped *earlier in the same archive* (a later member
references it), which is why each archive is rescanned until nothing changes. Archives earlier on the
command line are never revisited, except inside a group.
```

```hint
A member is pulled because of **one** needed symbol, but all of its definitions come with it, and they
can clash with definitions that already exist.
```

```stdin
object main.o
def main
ref parse
ref log
end
archive libparse.a
member lexer.o
def tokenize
end
member parser.o
def parse
ref tokenize
end
member unused.o
def pretty_print
end
endarchive
archive liblog.a
member log.o
def log
end
endarchive
link main.o libparse.a liblog.a
```

```expected
pull libparse.a(parser.o)
pull libparse.a(lexer.o)
pull liblog.a(log.o)
linked 4 objects
```

```stdin
object main.o
def main
ref parse
end
archive libparse.a
member parser.o
def parse
end
endarchive
link libparse.a main.o
```

```expected
main.o: undefined reference to 'parse'
collect2: error: ld returned 1 exit status
```

```stdin
object main.o
def main
ref a_func
end
archive liba.a
member a.o
def a_func
ref b_func
end
endarchive
archive libb.a
member b.o
def b_func
ref a_helper
end
endarchive
archive liba2.a
member helper.o
def a_helper
end
endarchive
link main.o --start-group liba.a libb.a --end-group liba2.a
```

```expected hidden
pull liba.a(a.o)
pull libb.a(b.o)
pull liba2.a(helper.o)
linked 4 objects
```

```stdin
object main.o
def main
ref x
end
archive libcycle.a
member first.o
def y
end
member second.o
def x
ref y
ref z
end
endarchive
archive libdup.a
member dup.o
def z
def main
end
endarchive
link main.o libcycle.a libdup.a
```

```expected hidden
pull libcycle.a(second.o)
pull libcycle.a(first.o)
pull libdup.a(dup.o)
multiple definition of 'main': libdup.a(dup.o) (first defined in main.o)
collect2: error: ld returned 1 exit status
```

```stdin
object a.o
def shared
end
object b.o
def shared
ref missing
end
link a.o b.o
```

```expected hidden
multiple definition of 'shared': b.o (first defined in a.o)
b.o: undefined reference to 'missing'
collect2: error: ld returned 1 exit status
```
:::

:::exercise Itanium name mangler {hard}
Write a real C++ name mangler, matching GCC's output on Linux, **including substitutions**.

**Input:** one function declaration per line until the input ends: `NAME(PARAMS)`. `NAME` may be qualified
(`a::b::f`). `PARAMS` is a comma-separated list, possibly empty. A parameter is an optional `const `, a base
type, zero or more `*`, and optionally a final `&` or `&&`. A base type is either a builtin (the same list
as in the "Mangle qualified names and pointers" exercise) or a **class name**, possibly qualified
(`Point`, `geo::Point`).

**Encoding:**
- A name with one component is `<len><id>`; a qualified one is `N<prefix...><len><id>E`.
- A class type is encoded like a name.
- Compound types are built outside-in: `R`/`O` for `&`/`&&`, `P` per `*`, `K` for `const`, then the base.

**Substitutions.** Every time a *substitutable* entity is encoded for the first time, it is appended to a
list (one list per declaration). Later occurrences are written `S_` (entry 0), `S0_` (entry 1), `S1_`, ...,
`S9_`, `SA_`, ... `SZ_`, `S10_`, ... (the number after `S` is the entry index minus 1, in base 36 with
digits `0-9A-Z`). The substitutable entities are:
- every **proper prefix** of a qualified name: for `a::b::f`, `a` and then `a::b` (the function's own full
  name is not substitutable, a class type's full name is);
- every **class type** (`Point`, `geo::Point`);
- every **compound type** (`const T`, `T*`, `T&`, `T&&`), added *after* its inner type has been encoded.

Builtin types are never added. When encoding a qualified name, use the longest prefix that is already in the
list (as `N S0_ 1fE`, for example). Examples:

```text
f(const char*, const char*)                       _Z1fPKcS0_          (Kc = S_, PKc = S0_)
geo::dist(const geo::Point&, const geo::Point&)   _ZN3geo4distERKNS_5PointES2_
h(Point, Point&, Point*)                          _Z1h5PointRS_PS_
```

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "_Z" << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(' ');
    if (b == std::string::npos) return "";
    return s.substr(b, s.find_last_not_of(' ') - b + 1);
}

std::vector<std::string> split(const std::string& s, const std::string& sep) {
    std::vector<std::string> parts;
    std::size_t start = 0, pos;
    while ((pos = s.find(sep, start)) != std::string::npos) {
        parts.push_back(s.substr(start, pos - start));
        start = pos + sep.size();
    }
    parts.push_back(s.substr(start));
    return parts;
}

const std::map<std::string, std::string> builtin{
    {"void", "v"}, {"bool", "b"}, {"char", "c"}, {"signed char", "a"}, {"unsigned char", "h"},
    {"short", "s"}, {"unsigned short", "t"}, {"int", "i"}, {"unsigned", "j"}, {"unsigned int", "j"},
    {"long", "l"}, {"unsigned long", "m"}, {"long long", "x"}, {"unsigned long long", "y"},
    {"float", "f"}, {"double", "d"}, {"long double", "e"}};

class Mangler {
public:
    // A substitution candidate is identified by a canonical key string.
    std::string substitution(std::size_t index) const {
        if (index == 0) return "S_";
        std::size_t n = index - 1;
        std::string digits;
        do {
            int d = n % 36;
            digits.insert(digits.begin(), static_cast<char>(d < 10 ? '0' + d : 'A' + d - 10));
            n /= 36;
        } while (n);
        return "S" + digits + "_";
    }

    // returns the encoding of a (possibly qualified) name; adds prefixes (and the whole name if is_type)
    std::string name(const std::vector<std::string>& parts, bool is_type) {
        if (parts.size() == 1) {
            const std::string key = "name:" + parts[0];
            if (is_type) {
                if (auto s = find(key)) return *s;
                candidates_.push_back(key);
            }
            return std::to_string(parts[0].size()) + parts[0];
        }
        if (is_type) {
            if (auto s = find("name:" + join(parts, parts.size()))) return *s;
        }
        // longest already-substitutable prefix
        std::string out = "N";
        std::size_t used = 0;
        for (std::size_t k = parts.size() - 1; k >= 1; --k) {
            if (auto s = find("name:" + join(parts, k))) {
                out += *s;
                used = k;
                break;
            }
        }
        for (std::size_t k = used + 1; k <= parts.size(); ++k) {
            out += std::to_string(parts[k - 1].size()) + parts[k - 1];
            if (k < parts.size() || is_type) candidates_.push_back("name:" + join(parts, k));
        }
        return out + "E";
    }

    std::string type(std::string p) {
        std::string key = canonical(p);
        if (auto s = find(key)) return *s;
        std::string inner, code;
        if (p.ends_with("&&")) { code = "O"; inner = p.substr(0, p.size() - 2); }
        else if (p.ends_with("&")) { code = "R"; inner = p.substr(0, p.size() - 1); }
        else if (trim(p).ends_with("*")) { code = "P"; std::string t = trim(p); inner = t.substr(0, t.size() - 1); }
        else if (p.rfind("const ", 0) == 0) { code = "K"; inner = p.substr(6); }
        else {
            std::string base = trim(p);
            if (auto it = builtin.find(base); it != builtin.end()) return it->second;
            return name(split(base, "::"), true);
        }
        std::string out = code + type(trim(inner));
        candidates_.push_back(key);
        return out;
    }

private:
    static std::string join(const std::vector<std::string>& parts, std::size_t k) {
        std::string s;
        for (std::size_t i = 0; i < k; ++i) s += (i ? "::" : "") + parts[i];
        return s;
    }
    static std::string canonical(std::string p) {
        std::string out;
        for (char c : p) if (c != ' ' || (!out.empty() && out.back() != ' ')) out += c;
        return "type:" + trim(out);
    }
    const std::string* find(const std::string& key) {
        for (std::size_t i = 0; i < candidates_.size(); ++i)
            if (candidates_[i] == key) { cache_ = substitution(i); return &cache_; }
        return nullptr;
    }
    std::vector<std::string> candidates_;
    std::string cache_;
};

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        if (trim(line).empty()) continue;
        const auto open = line.find('('), close = line.rfind(')');
        Mangler m;
        std::string out = "_Z" + m.name(split(trim(line.substr(0, open)), "::"), false);
        const std::string params = trim(line.substr(open + 1, close - open - 1));
        if (params.empty()) out += 'v';
        else for (const std::string& p : split(params, ",")) out += m.type(trim(p));
        std::cout << out << '\n';
    }
}
```

```hint
Keep, per declaration, a `std::vector` of the entities added so far, each as a canonical key (for example
`"name:geo::Point"` or `"type:const geo::Point&"`). Before encoding anything substitutable, look it up; if
found, emit `S..._` instead.
```

```hint
Encode compound types recursively from the outside in: `const geo::Point&` is `R` + encode(`const geo::Point`),
which is `K` + encode(`geo::Point`). Add each one to the list *after* its inner part, so the inner entries
get the smaller indices.
```

```hint
The function's own name contributes its prefixes: in `geo::dist(...)`, `geo` is entry 0 before any parameter
is looked at, which is why `geo::Point` in the parameters starts with `NS_`.
```

```stdin
f(const char*, const char*)
geo::dist(const geo::Point&, const geo::Point&)
h(Point, Point&, Point*, const Point&, Point&&)
```

```expected
_Z1fPKcS0_
_ZN3geo4distERKNS_5PointES2_
_Z1h5PointRS_PS_RKS_OS_
```

```stdin
g(int*, int*, const int&)
ns::f(const char*, const char*)
geo::area(geo::Shape, geo::Shape*, const geo::Shape*)
a::b::g(const int*, const int*, a::b::C, a::D)
init()
```

```expected hidden
_Z1gPiS_RKi
_ZN2ns1fEPKcS1_
_ZN3geo4areaENS_5ShapeEPS0_PKS0_
_ZN1a1b1gEPKiS2_NS0_1CENS_1DE
_Z4initv
```

```stdin
copy(char*, const char*, char**, const char**, const char**&)
x::y::z::w(x::y::T, x::U, x::y::z::V, x::y::T&)
many(int*, long*, char*, double*, float*, short*, bool*, unsigned*, int**, long**, char**, double**, float**, short**, bool**, unsigned**, int&, long&)
```

```expected hidden
_Z4copyPcPKcPS_PS1_RS3_
_ZN1x1y1z1wENS0_1TENS_1UENS1_1VERS2_
_Z4manyPiPlPcPdPfPsPbPjPS_PS0_PS1_PS2_PS3_PS4_PS5_PS6_RiRl
```
:::

:::exercise Incremental build planner {hard}
Implement the core of `make`: decide what to rebuild from a dependency graph and file modification times.

**Input:** lines until the input ends:

| Line | Meaning |
| --- | --- |
| `file NAME T` | `NAME` exists with modification time `T` (a positive integer) |
| `rule TARGET: DEP1 DEP2 ...` | `TARGET` is built from these prerequisites (possibly none) |
| `touch NAME` | sets `NAME`'s time to *now* (see below); the file now exists |
| `make GOAL` | runs make for `GOAL` |

All `file` and `rule` lines come before the first `touch` or `make`. *Now* starts one above the largest time
given in `file` lines, and increases by one every time it is used (each `touch` and each rebuild uses one).

**`make GOAL`**: bring `GOAL` up to date. To bring a name `X` up to date:
- If `X` has no rule: it must exist, otherwise print `make: *** No rule to make target 'X', needed by 'P'.  Stop.`
  (`P` is the target that needed it; for the goal itself, `make: *** No rule to make target 'X'.  Stop.`) and
  stop this `make` (builds already done stay done).
- Otherwise, first bring every prerequisite up to date, in order. Then `X` is rebuilt if it doesn't exist or
  any prerequisite is **strictly newer** than it. Rebuilding prints `build X` and sets its time to *now*.
- Each name is processed at most once per `make`. If a prerequisite is currently being processed (a cycle),
  print `make: Circular X <- D dependency dropped.` and skip that prerequisite.

If a `make` built nothing (and didn't stop with an error), print `make: 'GOAL' is up to date.` if `GOAL` has
a rule, or `make: Nothing to be done for 'GOAL'.` if it is a plain file.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Make {
    std::map<std::string, long> mtime;                       // existing files
    std::map<std::string, std::vector<std::string>> rules;
    long now = 1;

    std::set<std::string> done, in_progress;
    int builds = 0;

    // returns false if make has to stop
    bool update(const std::string& x, const std::string& parent) {
        if (done.contains(x)) return true;
        auto rule = rules.find(x);
        if (rule == rules.end()) {
            if (!mtime.contains(x)) {
                std::cout << "make: *** No rule to make target '" << x << "'";
                if (!parent.empty()) std::cout << ", needed by '" << parent << "'";
                std::cout << ".  Stop.\n";
                return false;
            }
            done.insert(x);
            return true;
        }
        in_progress.insert(x);
        bool rebuild = !mtime.contains(x);
        for (const std::string& dep : rule->second) {
            if (in_progress.contains(dep)) {
                std::cout << "make: Circular " << x << " <- " << dep << " dependency dropped.\n";
                continue;
            }
            if (!update(dep, x)) return false;
            if (mtime.contains(dep) && mtime.contains(x) && mtime[dep] > mtime[x]) rebuild = true;
        }
        in_progress.erase(x);
        done.insert(x);
        if (rebuild) {
            std::cout << "build " << x << '\n';
            mtime[x] = now++;
            ++builds;
        }
        return true;
    }

    void run(const std::string& goal) {
        done.clear();
        in_progress.clear();
        builds = 0;
        if (!update(goal, "")) return;
        if (builds == 0) {
            if (rules.contains(goal)) std::cout << "make: '" << goal << "' is up to date.\n";
            else std::cout << "make: Nothing to be done for '" << goal << "'.\n";
        }
    }
};

int main() {
    Make make;
    long latest = 0;
    bool started = false;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, name;
        if (!(in >> cmd >> name)) continue;
        if (cmd == "file") {
            long t;
            in >> t;
            make.mtime[name] = t;
            latest = std::max(latest, t);
            continue;
        }
        if (cmd == "rule") {
            name.pop_back();                      // drop ':'
            auto& deps = make.rules[name];
            std::string dep;
            while (in >> dep) deps.push_back(dep);
            continue;
        }
        if (!started) {
            make.now = latest + 1;
            started = true;
        }
        if (cmd == "touch") make.mtime[name] = make.now++;
        else if (cmd == "make") make.run(name);
    }
}
```

```hint
A recursive `update(name, parent)` mirrors make exactly: recurse into the prerequisites first, then compare
times. Use two sets per run: names already finished, and names currently on the recursion stack (for cycle
detection).
```

```hint
"Strictly newer" matters: a prerequisite with the *same* time as its target does not trigger a rebuild.
And a target that doesn't exist yet is always built, even with no prerequisites.
```

```hint
A rebuilt prerequisite gets the newest time, which automatically makes everything that depends on it
out of date; you don't need a separate "was rebuilt" flag.
```

```stdin
file main.cpp 10
file math.cpp 11
file math.h 12
file main.o 20
file math.o 21
rule app: main.o math.o
rule main.o: main.cpp math.h
rule math.o: math.cpp math.h
make app
make app
touch math.cpp
make app
touch math.h
make app
```

```expected
build app
make: 'app' is up to date.
build math.o
build app
build main.o
build math.o
build app
```

```stdin
file a.cpp 5
file a.o 5
rule a.o: a.cpp
rule all: a.o b.o
rule b.o: b.cpp
make a.o
make all
make a.cpp
make nothing.txt
```

```expected hidden
make: 'a.o' is up to date.
make: *** No rule to make target 'b.cpp', needed by 'b.o'.  Stop.
make: Nothing to be done for 'a.cpp'.
make: *** No rule to make target 'nothing.txt'.  Stop.
```

```stdin
file x 3
file y 3
rule x: y
rule y: x z
file z 9
rule clean:
make x
make x
make clean
make clean
touch z
make y
```

```expected hidden
make: Circular y <- x dependency dropped.
build y
build x
make: Circular y <- x dependency dropped.
make: 'x' is up to date.
build clean
make: 'clean' is up to date.
make: Circular x <- y dependency dropped.
build y
```
:::

:::exercise Relocation engine {hard}
Finish what the linker does after resolution: lay out the sections, assign addresses, and patch the
relocations, with the same overflow checks as `ld` on x86-64.

**Input:**
- a line `base ADDR` (hex): where the first `.text` section is placed;
- objects, each `object NAME`, then lines in any order: `text SIZE`, optionally `data SIZE` (decimal byte
  counts), `sym NAME text|data OFFSET`, `reloc OFFSET TYPE SYMBOL ADDEND` (offsets and addends decimal,
  addends may be negative; relocation offsets are inside the object's `.text`), and `end`.

**Layout:** the `.text` sections of all objects in input order, starting at `base`, each starting at the next
multiple of 16. Then the `.data` sections of the objects that have one, in input order, starting at the first
multiple of `0x1000` at or after the end of the last `.text`, each at the next multiple of 8.

**Relocations:** `S` is the symbol's address, `A` the addend, `P` the address being patched (the object's
`.text` address plus the offset).

| `TYPE` | Value | Field | Must fit |
| --- | --- | --- | --- |
| `ABS64` | `S + A` | 8 bytes | always |
| `ABS32` | `S + A` | 4 bytes | `0 <= value < 2^32` |
| `PC32` | `S + A - P` | 4 bytes | `-2^31 <= value < 2^31` |

**Output:**
1. `NAME .text 0xADDR` for every object, then `NAME .data 0xADDR` for every object with data.
2. Every symbol, sorted by name: `SYM 0xADDR`.
3. One line per relocation in input order: `OBJ+0xOFF TYPE SYM = 0xVALUE [b0 b1 ...]` (`OFF` is the
   relocation's offset, in hex like everything else in the output), the value as 16 hex
   digits for `ABS64` and 8 for the others (negative PC32 values in two's complement), followed by the field's
   bytes in little-endian order. Errors instead: `OBJ+0xOFF: undefined reference to 'SYM'`, or
   `OBJ+0xOFF: relocation truncated to fit: TYPE against 'SYM'`.
4. `ok`, or `collect2: error: ld returned 1 exit status` if any relocation failed.

All hex output is lowercase; addresses without leading zeros.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string word;
    std::uint64_t base;
    std::cin >> word >> std::hex >> base >> std::dec;
    while (std::cin >> word) {
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Reloc {
    std::int64_t offset;
    std::string type, symbol;
    std::int64_t addend;
};

struct Object {
    std::string name;
    std::int64_t text_size = 0, data_size = 0;
    std::int64_t text_addr = 0, data_addr = 0;
    std::vector<std::pair<std::string, std::pair<std::string, std::int64_t>>> syms;   // name -> (section, offset)
    std::vector<Reloc> relocs;
};

std::int64_t align_up(std::int64_t x, std::int64_t a) { return (x + a - 1) / a * a; }

int main() {
    std::string word;
    std::uint64_t base;
    std::cin >> word >> std::hex >> base >> std::dec;

    std::vector<Object> objects;
    while (std::cin >> word) {
        if (word == "object") {
            objects.emplace_back();
            std::cin >> objects.back().name;
        } else if (word == "text") {
            std::cin >> objects.back().text_size;
        } else if (word == "data") {
            std::cin >> objects.back().data_size;
        } else if (word == "sym") {
            std::string name, section;
            std::int64_t offset;
            std::cin >> name >> section >> offset;
            objects.back().syms.push_back({name, {section, offset}});
        } else if (word == "reloc") {
            Reloc r;
            std::cin >> r.offset >> r.type >> r.symbol >> r.addend;
            objects.back().relocs.push_back(r);
        }
    }

    std::int64_t addr = static_cast<std::int64_t>(base);
    for (Object& o : objects) {
        o.text_addr = align_up(addr, 16);
        addr = o.text_addr + o.text_size;
    }
    addr = align_up(addr, 0x1000);
    for (Object& o : objects) {
        if (!o.data_size) continue;
        o.data_addr = align_up(addr, 8);
        addr = o.data_addr + o.data_size;
    }

    std::map<std::string, std::int64_t> symbols;
    for (const Object& o : objects)
        for (const auto& [name, where] : o.syms)
            symbols[name] = (where.first == "text" ? o.text_addr : o.data_addr) + where.second;

    std::cout << std::hex;
    for (const Object& o : objects) std::cout << o.name << " .text 0x" << o.text_addr << '\n';
    for (const Object& o : objects)
        if (o.data_size) std::cout << o.name << " .data 0x" << o.data_addr << '\n';
    for (const auto& [name, a] : symbols) std::cout << name << " 0x" << a << '\n';

    bool error = false;
    char buf[32];
    for (const Object& o : objects) {
        for (const Reloc& r : o.relocs) {
            std::cout << o.name << "+0x" << r.offset;
            auto it = symbols.find(r.symbol);
            if (it == symbols.end()) {
                std::cout << ": undefined reference to '" << r.symbol << "'\n";
                error = true;
                continue;
            }
            const std::int64_t S = it->second, P = o.text_addr + r.offset;
            std::int64_t value = r.type == "PC32" ? S + r.addend - P : S + r.addend;
            int width = r.type == "ABS64" ? 8 : 4;
            bool fits = r.type == "ABS64" ||
                        (r.type == "ABS32" && value >= 0 && value <= 0xffffffffLL) ||
                        (r.type == "PC32" && value >= -(1LL << 31) && value < (1LL << 31));
            if (!fits) {
                std::cout << ": relocation truncated to fit: " << r.type << " against '" << r.symbol << "'\n";
                error = true;
                continue;
            }
            std::uint64_t bits = static_cast<std::uint64_t>(value);
            if (width == 4) bits &= 0xffffffffu;
            std::snprintf(buf, sizeof buf, width == 8 ? "%016llx" : "%08llx", static_cast<unsigned long long>(bits));
            std::cout << ' ' << r.type << ' ' << r.symbol << " = 0x" << buf << " [";
            for (int i = 0; i < width; ++i) {
                std::snprintf(buf, sizeof buf, "%02llx", static_cast<unsigned long long>((bits >> (8 * i)) & 0xff));
                std::cout << (i ? " " : "") << buf;
            }
            std::cout << "]\n";
        }
    }
    std::cout << (error ? "collect2: error: ld returned 1 exit status" : "ok") << '\n';
}
```

```hint
Do it in phases: read everything, assign section addresses, build the symbol table, then patch. Use signed
64-bit integers for all address arithmetic so negative PC-relative values come out naturally.
```

```hint
A PC-relative call `call add` is encoded as `e8` followed by a 4-byte displacement, relative to the end of
the instruction. That's why the compiler emits the relocation with addend `-4`: `S - 4 - P` equals
`S - (P + 4)`.
```

```hint
To print a negative 32-bit value in two's complement, convert to `std::uint64_t` and mask with `0xffffffff`.
Then the bytes are `(bits >> (8 * i)) & 0xff`.
```

```stdin
base 401000
object main.o
text 69
sym main text 0
reloc 15 PC32 counter -4
reloc 30 PC32 add -4
end
object math.o
text 20
data 8
sym add text 0
sym counter data 4
end
```

```expected
main.o .text 0x401000
math.o .text 0x401050
math.o .data 0x402000
add 0x401050
counter 0x402004
main 0x401000
main.o+0xf PC32 counter = 0x00000ff1 [f1 0f 00 00]
main.o+0x1e PC32 add = 0x0000002e [2e 00 00 00]
ok
```

```stdin
base 400000
object start.o
text 16
sym _start text 0
reloc 1 PC32 main -4
end
object table.o
text 40
data 24
sym helper text 32
sym table data 0
reloc 0 ABS64 table 8
reloc 12 ABS32 table 16
reloc 20 PC32 helper -4
reloc 24 PC32 start -4
end
object main.o
text 1
data 1
sym main text 0
sym flag data 0
reloc 0 ABS32 flag -9999999
end
```

```expected hidden
start.o .text 0x400000
table.o .text 0x400010
main.o .text 0x400040
table.o .data 0x401000
main.o .data 0x401018
_start 0x400000
flag 0x401018
helper 0x400030
main 0x400040
table 0x401000
start.o+0x1 PC32 main = 0x0000003b [3b 00 00 00]
table.o+0x0 ABS64 table = 0x0000000000401008 [08 10 40 00 00 00 00 00]
table.o+0xc ABS32 table = 0x00401010 [10 10 40 00]
table.o+0x14 PC32 helper = 0x00000008 [08 00 00 00]
table.o+0x18: undefined reference to 'start'
main.o+0x0: relocation truncated to fit: ABS32 against 'flag'
collect2: error: ld returned 1 exit status
```

```stdin
base ffffff000
object big.o
text 8
data 4
sym f text 0
sym g data 0
reloc 0 ABS32 g 0
reloc 4 ABS64 g 0
reloc 2 PC32 f 3000000000
reloc 3 PC32 f -4
end
```

```expected hidden
big.o .text 0xffffff000
big.o .data 0x1000000000
f 0xffffff000
g 0x1000000000
big.o+0x0: relocation truncated to fit: ABS32 against 'g'
big.o+0x4 ABS64 g = 0x0000001000000000 [00 00 00 00 10 00 00 00]
big.o+0x2: relocation truncated to fit: PC32 against 'f'
big.o+0x3 PC32 f = 0xfffffff9 [f9 ff ff ff]
collect2: error: ld returned 1 exit status
```
:::
