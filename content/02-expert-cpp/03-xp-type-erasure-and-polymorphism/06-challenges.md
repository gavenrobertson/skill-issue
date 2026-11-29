---
title: "Type Erasure & Polymorphism: Challenges"
summary: Hard problems that build real polymorphic components - a std::function with small buffer optimization, a JSON value with visitors, Sean Parent's undoable document, a type-safe event bus and an expression simplifier.
---

These problems are **hard**. Each one is a component you'll find (in a bigger form) in production code:
a `std::function` replacement, a JSON library, an undo system, an event bus and a symbolic math engine.
They mix the techniques of this module: hand-written vtables, small buffers, `std::variant` with
recursive types, shared immutable state and type-keyed registries.

As always, read the specification twice. The hidden tests aim at the corners: empty wrappers, self
assignment, moving from objects stored inline versus on the heap, empty containers, and handlers that
unsubscribe while they're being called.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::function<int()> a = [n = 0]() mutable { return ++n; };
a();
a();
auto b = a;
std::cout << a() << b() << b();
```

- [ ] `312`
- [x] `334`
- [ ] `345`
- [ ] `123`

Copying a `std::function` copies the stored lambda, **including its captured state**. After two calls
`a`'s `n` is 2; `b` gets its own copy with `n == 2`. Then `a()` gives 3, and `b()` gives 3 and then 4. The
three operands of `<<` are evaluated left to right since C++17.
:::

:::quiz
`std::variant<int, double, std::string> v = 2.0;` What does visiting it with this visitor print?

```cpp
std::visit(overloaded{
    [](int) { std::cout << "int"; },
    [](auto) { std::cout << "auto"; },
    [](const std::string&) { std::cout << "string"; },
}, v);
```

- [ ] `int`: the double converts to int
- [x] `auto`
- [ ] it's ambiguous
- [ ] `string`

The active alternative is a `double`. `[](int)` needs a floating-integral conversion, while the generic
lambda's `operator()` template deduces `double` and is an exact match. An exact match beats a conversion,
even though non-templates win ties. Catch-alls can swallow more than you intended.
:::

## Problems

:::exercise Function with a small buffer {hard}
Write `Function<R(Args...)>`, a copyable type-erased callable like `std::function`, with a **small
buffer optimization** and a hand-made vtable:

- a 32-byte buffer aligned to `alignof(std::max_align_t)`. A callable of type `F` is stored **inline** if
  `sizeof(F) <= 32`, its alignment fits and it is nothrow move constructible; otherwise on the heap,
  incrementing `static inline int heap_allocations` (also when a heap-stored callable is **copied**);
- constructible from any copyable callable invocable as `R(Args...)`, including plain functions; an
  empty default state;
- copy constructor and copy assignment (deep), `noexcept` move constructor and move assignment (a heap
  callable is moved by handing over its pointer, without allocating; the source becomes empty);
  self-assignment is harmless;
- `R operator()(Args...) const`, throwing `std::bad_function_call` when empty; `explicit operator
  bool`; `bool is_inline() const`; `void reset()`.

Your `main` keeps four `Function<long long(long long)>` registers `F0`..`F3` and runs commands:

| Command | Effect |
| --- | --- |
| `small X K` | `F[X] = [k](long long v) { return v * k; };` |
| `big X K` | `F[X] =` a lambda capturing a `std::array<long long, 8>` filled with `K` (64 bytes), returning `v` plus the sum of the array |
| `fnptr X` | `F[X] = negate;` where `long long negate(long long v) { return -v; }` |
| `counter X` | `F[X] = [n = 0LL](long long v) mutable { return v + ++n; };` |
| `copy X Y` / `move X Y` | `F[Y] = F[X];` / `F[Y] = std::move(F[X]);` |
| `clear X` | `F[X].reset();` |
| `call X V` | prints `FX(V) = RESULT`, or `FX is empty` if the call throws `std::bad_function_call` |
| `info` | prints `F0:S F1:S F2:S F3:S` where `S` is `inline`, `heap` or `empty` |
| `allocs` | prints `heap allocations: N` |

```cpp starter
#include <iostream>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <array>
#include <cstddef>
#include <functional>
#include <iostream>
#include <new>
#include <string>
#include <type_traits>
#include <utility>

template <class Sig> class Function;

template <class R, class... Args>
class Function<R(Args...)> {
    static constexpr std::size_t BufSize = 32;

    struct VTable {
        R (*call)(void* obj, Args&&... args);
        void (*copy)(const void* src, Function& dst);
        void (*move)(void* src, Function& dst) noexcept;
        void (*destroy)(void* obj) noexcept;
        bool inline_storage;
    };

    template <class F>
    static constexpr bool fits = sizeof(F) <= BufSize && alignof(F) <= alignof(std::max_align_t) &&
                                 std::is_nothrow_move_constructible_v<F>;

    alignas(std::max_align_t) std::byte buf_[BufSize];
    void* obj_ = nullptr;
    const VTable* vt_ = nullptr;

    template <class F, class... A>
    static void create(Function& d, A&&... a) {
        if constexpr (fits<F>) {
            d.obj_ = ::new (static_cast<void*>(d.buf_)) F(std::forward<A>(a)...);
        } else {
            d.obj_ = new F(std::forward<A>(a)...);
            ++heap_allocations;
        }
        d.vt_ = &vtable_for<F>;
    }

    template <class F>
    static constexpr VTable vtable_for = {
        [](void* o, Args&&... args) -> R { return std::invoke(*static_cast<F*>(o), std::forward<Args>(args)...); },
        [](const void* src, Function& dst) { create<F>(dst, *static_cast<const F*>(src)); },
        [](void* src, Function& dst) noexcept {
            if constexpr (fits<F>) {
                create<F>(dst, std::move(*static_cast<F*>(src)));
            } else {
                dst.obj_ = src;          // hand over the heap object
            }
        },
        [](void* o) noexcept {
            if constexpr (fits<F>) static_cast<F*>(o)->~F();
            else delete static_cast<F*>(o);
        },
        fits<F>,
    };

    void take(Function& o) noexcept {      // *this is empty
        if (!o.vt_) return;
        vt_ = o.vt_;
        o.vt_->move(o.obj_, *this);
        if (o.vt_->inline_storage) o.vt_->destroy(o.obj_);   // destroy the moved-from inline object
        o.obj_ = nullptr;
        o.vt_ = nullptr;
    }

public:
    static inline int heap_allocations = 0;

    Function() = default;
    template <class F>
        requires (!std::is_same_v<std::remove_cvref_t<F>, Function>) &&
                 std::is_invocable_r_v<R, std::decay_t<F>&, Args...> && std::is_copy_constructible_v<std::decay_t<F>>
    Function(F&& f) { create<std::decay_t<F>>(*this, std::forward<F>(f)); }

    Function(const Function& o) { if (o.vt_) o.vt_->copy(o.obj_, *this); }
    Function(Function&& o) noexcept { take(o); }
    Function& operator=(const Function& o) {
        if (this != &o) {
            Function tmp(o);
            reset();
            take(tmp);
        }
        return *this;
    }
    Function& operator=(Function&& o) noexcept {
        if (this != &o) {
            reset();
            take(o);
        }
        return *this;
    }
    ~Function() { reset(); }

    void reset() noexcept {
        if (vt_) vt_->destroy(obj_);
        obj_ = nullptr;
        vt_ = nullptr;
    }

    explicit operator bool() const { return vt_ != nullptr; }
    bool is_inline() const { return vt_ && vt_->inline_storage; }

    R operator()(Args... args) const {
        if (!vt_) throw std::bad_function_call();
        return vt_->call(obj_, std::forward<Args>(args)...);
    }
};

long long negate(long long x) { return -x; }

int main() {
    using Fn = Function<long long(long long)>;
    Fn reg[4];
    std::string cmd;
    while (std::cin >> cmd) {
        int x, y;
        long long k;
        if (cmd == "small") { std::cin >> x >> k; reg[x] = [k](long long v) { return v * k; }; }
        else if (cmd == "big") {
            std::cin >> x >> k;
            std::array<long long, 8> a;
            a.fill(k);
            reg[x] = [a](long long v) { long long s = v; for (long long e : a) s += e; return s; };
        }
        else if (cmd == "fnptr") { std::cin >> x; reg[x] = negate; }
        else if (cmd == "counter") { std::cin >> x; reg[x] = [n = 0LL](long long v) mutable { return v + ++n; }; }
        else if (cmd == "copy") { std::cin >> x >> y; reg[y] = reg[x]; }
        else if (cmd == "move") { std::cin >> x >> y; reg[y] = std::move(reg[x]); }
        else if (cmd == "clear") { std::cin >> x; reg[x].reset(); }
        else if (cmd == "call") {
            long long v;
            std::cin >> x >> v;
            try {
                long long r = reg[x](v);
                std::cout << "F" << x << "(" << v << ") = " << r << '\n';
            } catch (const std::bad_function_call&) {
                std::cout << "F" << x << " is empty\n";
            }
        } else if (cmd == "info") {
            for (int i = 0; i < 4; ++i)
                std::cout << (i ? " " : "") << 'F' << i << ':' << (!reg[i] ? "empty" : reg[i].is_inline() ? "inline" : "heap");
            std::cout << '\n';
        } else if (cmd == "allocs") {
            std::cout << "heap allocations: " << Fn::heap_allocations << '\n';
        }
    }
}
```

```hint
Copy the structure of the lesson's small-buffer `Drawable`: a buffer, a `void*` to the stored object
(pointing into the buffer or to the heap), and a pointer to a `static constexpr` vtable per stored type
with `call`, `copy`, `move` and `destroy` entries plus an "inline" flag.
```

```hint
Moving: an inline callable must be move-constructed into the destination's buffer, and then the
moved-from object in the source must be **destroyed**; a heap callable just changes owner. In both cases
the source ends up empty.
```

```hint
Copy assignment is easiest as "copy into a temporary, then move from it": it handles self-assignment and
leaves the target unchanged if the copy throws. Store `std::decay_t<F>`, so a function name becomes a
function pointer (which fits inline).
```

```stdin
small 0 3
big 1 2
fnptr 2
counter 3
info
call 0 5
call 1 1
call 2 7
call 3 10
call 3 10
allocs
```

```expected
F0:inline F1:heap F2:inline F3:inline
F0(5) = 15
F1(1) = 17
F2(7) = -7
F3(10) = 11
F3(10) = 12
heap allocations: 1
```

```stdin
big 0 1
copy 0 1
copy 0 2
allocs
move 1 3
info
allocs
call 1 5
call 3 5
clear 0
info
call 0 0
move 2 2
copy 3 3
info
call 2 1
allocs
```

```expected hidden
heap allocations: 3
F0:heap F1:empty F2:heap F3:heap
heap allocations: 3
F1 is empty
F3(5) = 13
F0:empty F1:empty F2:heap F3:heap
F0 is empty
F0:empty F1:empty F2:heap F3:heap
F2(1) = 9
heap allocations: 3
```

```stdin
counter 0
call 0 0
call 0 0
copy 0 1
call 1 0
call 0 0
move 0 2
call 2 0
call 0 0
info
small 1 -2
call 1 21
fnptr 3
copy 3 0
call 0 9
info
allocs
```

```expected hidden
F0(0) = 1
F0(0) = 2
F1(0) = 3
F0(0) = 3
F2(0) = 4
F0 is empty
F0:empty F1:inline F2:inline F3:empty
F1(21) = -42
F0(9) = -9
F0:inline F1:inline F2:inline F3:inline
heap allocations: 0
```

```stdin
info
call 3 1
copy 0 1
move 1 2
info
allocs
```

```expected hidden
F0:empty F1:empty F2:empty F3:empty
F3 is empty
F0:empty F1:empty F2:empty F3:empty
heap allocations: 0
```

```checks
mustnot std::function\s*< :: Write the type erasure yourself (std::bad_function_call is fine).
mustnot \bvirtual\b :: Use a hand-made vtable of function pointers.
must alignas :: Align the small buffer.
```
:::

:::exercise JSON values {hard}
Represent JSON documents with a **recursive `std::variant`** and process them with visitors:

```cpp
struct Value;
struct Member;
using Array = std::vector<Value>;
using Object = std::vector<Member>;   // keeps the members in input order
struct Value { std::variant<std::nullptr_t, bool, double, std::string, Array, Object> v; };
struct Member { std::string key; Value value; };
```

**Input:** one JSON document, possibly spread over several lines, with arbitrary whitespace between
tokens. It uses `null`, `true`, `false`, numbers (parse them with `std::stod`), strings without escape
sequences, arrays and objects. **Output:**

1. the document in compact form: no whitespace except inside strings; numbers in default stream format;
2. one line per **leaf**, in document order: `PATH: VALUE` where `VALUE` is the leaf in compact form and
   `PATH` starts at `$`, adding `.key` for object members and `[i]` for array elements. Scalars are
   leaves, and so are **empty** arrays and objects (printed `[]` and `{}`);
3. `depth=D`: 0 for a scalar, and 1 + the largest depth among the elements for an array or object (1 if
   it's empty).

Write `compact`, the leaf listing and `depth` with `std::visit`.

```cpp starter
#include <iostream>
#include <string>
#include <variant>
#include <vector>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <cstddef>
#include <iostream>
#include <iterator>
#include <sstream>
#include <stdexcept>
#include <string>
#include <variant>
#include <vector>

struct Value;
struct Member;
using Array = std::vector<Value>;
using Object = std::vector<Member>;

struct Value {
    std::variant<std::nullptr_t, bool, double, std::string, Array, Object> v;
};
struct Member {
    std::string key;
    Value value;
};

template <class... Fs>
struct overloaded : Fs... {
    using Fs::operator()...;
};

class Parser {
    const std::string& s_;
    std::size_t i_ = 0;

    void ws() { while (i_ < s_.size() && std::isspace(static_cast<unsigned char>(s_[i_]))) ++i_; }
    char peek() { ws(); return i_ < s_.size() ? s_[i_] : '\0'; }
    void expect(char c) {
        if (peek() != c) throw std::runtime_error(std::string("expected ") + c);
        ++i_;
    }
    std::string string_literal() {
        expect('"');
        std::size_t end = s_.find('"', i_);
        std::string out = s_.substr(i_, end - i_);
        i_ = end + 1;
        return out;
    }

public:
    explicit Parser(const std::string& s) : s_(s) {}

    Value value() {
        char c = peek();
        if (c == '{') {
            ++i_;
            Object obj;
            if (peek() == '}') { ++i_; return Value{std::move(obj)}; }
            while (true) {
                std::string key = string_literal();
                expect(':');
                obj.push_back(Member{std::move(key), value()});
                if (peek() == ',') { ++i_; continue; }
                expect('}');
                return Value{std::move(obj)};
            }
        }
        if (c == '[') {
            ++i_;
            Array arr;
            if (peek() == ']') { ++i_; return Value{std::move(arr)}; }
            while (true) {
                arr.push_back(value());
                if (peek() == ',') { ++i_; continue; }
                expect(']');
                return Value{std::move(arr)};
            }
        }
        if (c == '"') return Value{string_literal()};
        if (s_.compare(i_, 4, "null") == 0) { i_ += 4; return Value{nullptr}; }
        if (s_.compare(i_, 4, "true") == 0) { i_ += 4; return Value{true}; }
        if (s_.compare(i_, 5, "false") == 0) { i_ += 5; return Value{false}; }
        std::size_t start = i_;
        while (i_ < s_.size() && (std::isdigit(static_cast<unsigned char>(s_[i_])) || std::string("+-.eE").find(s_[i_]) != std::string::npos)) ++i_;
        return Value{std::stod(s_.substr(start, i_ - start))};
    }
};

std::string compact(const Value& val) {
    return std::visit(overloaded{
        [](std::nullptr_t) -> std::string { return "null"; },
        [](bool b) -> std::string { return b ? "true" : "false"; },
        [](double d) -> std::string { std::ostringstream os; os << d; return os.str(); },
        [](const std::string& s) -> std::string { return '"' + s + '"'; },
        [](const Array& a) -> std::string {
            std::string out = "[";
            for (std::size_t i = 0; i < a.size(); ++i) out += (i ? "," : "") + compact(a[i]);
            return out + "]";
        },
        [](const Object& o) -> std::string {
            std::string out = "{";
            for (std::size_t i = 0; i < o.size(); ++i) out += (i ? ",\"" : "\"") + o[i].key + "\":" + compact(o[i].value);
            return out + "}";
        },
    }, val.v);
}

void leaves(const Value& val, const std::string& path) {
    std::visit(overloaded{
        [&](const Array& a) {
            if (a.empty()) std::cout << path << ": []\n";
            for (std::size_t i = 0; i < a.size(); ++i) leaves(a[i], path + "[" + std::to_string(i) + "]");
        },
        [&](const Object& o) {
            if (o.empty()) std::cout << path << ": {}\n";
            for (const Member& m : o) leaves(m.value, path + "." + m.key);
        },
        [&](const auto&) { std::cout << path << ": " << compact(val) << '\n'; },
    }, val.v);
}

int depth(const Value& val) {
    return std::visit(overloaded{
        [](const Array& a) {
            int d = 0;
            for (const Value& e : a) d = std::max(d, depth(e));
            return d + 1;
        },
        [](const Object& o) {
            int d = 0;
            for (const Member& m : o) d = std::max(d, depth(m.value));
            return d + 1;
        },
        [](const auto&) { return 0; },
    }, val.v);
}

int main() {
    std::string text((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());
    Parser p(text);
    Value root = p.value();
    std::cout << compact(root) << '\n';
    leaves(root, "$");
    std::cout << "depth=" << depth(root) << '\n';
}
```

```hint
A recursive-descent parser is a function `Value value()` that skips whitespace, looks at the next
character and dispatches: `{` parses members until `}`, `[` parses values until `]`, `"` reads up to the
next quote, `n`/`t`/`f` are the literals, and anything else is a number.
```

```hint
For the leaf listing, a visitor with overloads for `Array` and `Object` that recurse with an extended
path, and a generic `[](const auto&)` that prints the scalar, is all you need. Give every lambda of the
`compact` visitor the same return type (`-> std::string`).
```

```hint
Read the whole input with `std::string text((std::istreambuf_iterator<char>(std::cin)), {});` so the
document may span lines.
```

```stdin
{"name": "Ada", "langs": ["C++", "Lisp"], "age": 36,
 "meta": {"active": true, "score": 9.5, "tags": []}, "none": null}
```

```expected
{"name":"Ada","langs":["C++","Lisp"],"age":36,"meta":{"active":true,"score":9.5,"tags":[]},"none":null}
$.name: "Ada"
$.langs[0]: "C++"
$.langs[1]: "Lisp"
$.age: 36
$.meta.active: true
$.meta.score: 9.5
$.meta.tags: []
$.none: null
depth=3
```

```stdin
  42  
```

```expected hidden
42
$: 42
depth=0
```

```stdin
[[[]], [1, [-1.5e3, "a b"]],
  {}, false]
```

```expected hidden
[[[]],[1,[-1500,"a b"]],{},false]
$[0][0]: []
$[1][0]: 1
$[1][1][0]: -1500
$[1][1][1]: "a b"
$[2]: {}
$[3]: false
depth=3
```

```stdin
{"a": {"b": {"c": {"d": [0.25, 1e2, -0]}}}, "e": "", "f": [{}, []]}
```

```expected hidden
{"a":{"b":{"c":{"d":[0.25,100,-0]}}},"e":"","f":[{},[]]}
$.a.b.c.d[0]: 0.25
$.a.b.c.d[1]: 100
$.a.b.c.d[2]: -0
$.e: ""
$.f[0]: {}
$.f[1]: []
depth=5
```

```checks
must std::visit :: Process the value with std::visit.
must std::variant :: Represent values as a std::variant.
mustnot \bvirtual\b :: Use the variant, not a class hierarchy.
```
:::

:::exercise Undoable document {hard}
Implement Sean Parent's *value-semantic document with undo*. The document is a `std::vector<Object>`,
where `Object` is a type-erased, **immutable** wrapper that can hold an `int`, a `std::string` or a whole
`Document`. Because the stored objects never change, copies can **share** them: `Object` holds a
`std::shared_ptr<const Concept>`, so copying a document (for the undo history) copies pointers, never the
objects.

- drawing is a free function `draw(const T&, std::ostream&, int indent)`: a generic template for
  streamable types prints the value on its own line after `indent` spaces; `Object` forwards to its
  model; a `Document` prints `<document>`, its elements indented by 2 more spaces, and `</document>`;
- count model constructions in `static inline int models` (in the model's constructor).

Your `main` keeps a `Document current` and a `std::vector<Document> history`:

| Command | Effect |
| --- | --- |
| `int N` / `text W` | append an object to `current` |
| `group` | append a copy of the whole `current` document as a single object (a nested document) |
| `pop` | remove the last object of `current`, if any |
| `commit` | push a copy of `current` onto `history` |
| `undo` | `current` becomes the last history entry, which is removed; or print `nothing to undo` |
| `show` | draw `current` with indent 0 |
| `models` | print `models=N` |

Copying documents, committing and undoing must not construct any model.

```cpp starter
#include <iostream>
#include <memory>
#include <string>
#include <vector>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

template <class T>
void draw(const T& x, std::ostream& os, int indent) {
    os << std::string(indent, ' ') << x << '\n';
}

class Object {
    struct Concept {
        virtual ~Concept() = default;
        virtual void draw_(std::ostream& os, int indent) const = 0;
    };
    template <class T>
    struct Model final : Concept {
        T data;
        explicit Model(T x) : data(std::move(x)) { ++models; }
        void draw_(std::ostream& os, int indent) const override { draw(data, os, indent); }
    };
    std::shared_ptr<const Concept> self_;   // immutable and shared: copies are cheap

public:
    static inline int models = 0;

    template <class T>
    Object(T x) : self_(std::make_shared<Model<T>>(std::move(x))) {}

    friend void draw(const Object& o, std::ostream& os, int indent) { o.self_->draw_(os, indent); }
};

using Document = std::vector<Object>;

void draw(const Document& doc, std::ostream& os, int indent) {
    std::string pad(indent, ' ');
    os << pad << "<document>\n";
    for (const Object& o : doc) draw(o, os, indent + 2);
    os << pad << "</document>\n";
}

using History = std::vector<Document>;

int main() {
    Document current;
    History history;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "int") { int n; std::cin >> n; current.emplace_back(n); }
        else if (cmd == "text") { std::string w; std::cin >> w; current.emplace_back(w); }
        else if (cmd == "group") {
            Document copy = current;            // shares every element's model
            current.emplace_back(std::move(copy));
        }
        else if (cmd == "pop") { if (!current.empty()) current.pop_back(); }
        else if (cmd == "commit") history.push_back(current);
        else if (cmd == "undo") {
            if (history.empty()) std::cout << "nothing to undo\n";
            else {
                current = std::move(history.back());
                history.pop_back();
            }
        } else if (cmd == "show") draw(current, std::cout, 0);
        else if (cmd == "models") std::cout << "models=" << Object::models << '\n';
    }
}
```

```hint
The concept/model pattern from lesson 3, with `std::shared_ptr<const Concept>` instead of
`std::unique_ptr<Concept>`. No `clone` is needed: since nothing can modify a model, sharing it is
indistinguishable from copying it.
```

```hint
The generic `draw` template must be declared **before** `Object`, and the `Document` overload must be
found from inside `Model<Document>`: it is, by argument-dependent lookup at instantiation, because
`Object` (the vector's element type) lives in the global namespace.
```

```hint
For `group`, copy `current` into a local first, then `emplace_back(std::move(copy))`. Passing `current`
itself to `current.emplace_back` would read the vector while it might be reallocating.
```

```stdin
int 1
text hi
commit
group
show
models
undo
show
models
```

```expected
<document>
  1
  hi
  <document>
    1
    hi
  </document>
</document>
models=3
<document>
  1
  hi
</document>
models=3
```

```stdin
undo
show
models
```

```expected hidden
nothing to undo
<document>
</document>
models=0
```

```stdin
int 7
group
group
commit
commit
pop
show
undo
show
undo
undo
show
models
```

```expected hidden
<document>
  7
  <document>
    7
  </document>
</document>
<document>
  7
  <document>
    7
  </document>
  <document>
    7
    <document>
      7
    </document>
  </document>
</document>
nothing to undo
<document>
  7
  <document>
    7
  </document>
  <document>
    7
    <document>
      7
    </document>
  </document>
</document>
models=3
```

```stdin
text a
commit
text b
commit
text c
undo
undo
show
undo
models
```

```expected hidden
<document>
  a
</document>
nothing to undo
models=3
```

```checks
must shared_ptr\s*<\s*const :: Share immutable models through std::shared_ptr<const ...>.
must virtual :: Use an internal concept interface.
```
:::

:::exercise Event bus {hard}
Write an `EventBus` that dispatches events by their **static type**, without RTTI (no `typeid`,
`std::type_index`, `dynamic_cast` or `std::any`):

- `template <class E, class F> int subscribe(F handler)` registers a handler for events of type `E` (any
  callable taking `const E&`) and returns a token (1, 2, 3, ... in order);
- `bool unsubscribe(int token)`;
- `template <class E> int publish(const E& e)` calls every handler registered for **exactly** `E`, in
  subscription order, and returns how many it called;
- handlers are stored type-erased in one container keyed by a **type id** you generate yourself (for
  example, the address of a static member of a class template instantiated per event type);
- a handler may unsubscribe itself (or others) while being called: it is not called again, and
  unsubscribing must not invalidate the ongoing `publish`.

The events are `struct Key { char c; };`, `struct Click { int x, y; };` and `struct Resize { int w, h; };`.
Your `main` keeps two counters, `keys` and `clicks`, and runs commands:

| Command | Effect |
| --- | --- |
| `on key print` / `on key count` | subscribe to `Key`: print `key C`, or increment `keys`; print `token T` |
| `on click print` / `on click count` | subscribe to `Click`: print `click at (X, Y)`, or increment `clicks`; print `token T` |
| `on resize print` | subscribe to `Resize`: print `resized to WxH`; print `token T` |
| `once` | subscribe a `Key` handler that prints `first key C` and then unsubscribes itself; print `token T` |
| `off T` | print `removed T` or `no T` |
| `key C` / `click X Y` / `resize W H` | publish; print `unhandled key` (`click`, `resize`) if no handler was called |
| `stats` | print `keys counted K, clicks counted C` |

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

struct Key { char c; };
struct Click { int x, y; };
struct Resize { int w, h; };

template <class E>
struct TypeId {
    static constexpr char tag = 0;   // one distinct address per type: a type id without RTTI
};
template <class E>
const void* type_id() { return &TypeId<E>::tag; }

class EventBus {
    struct Handler {
        int token;
        std::function<void(const void*)> call;   // the event type is erased
        bool alive = true;
    };
    std::map<const void*, std::vector<Handler>> handlers_;
    int next_ = 1;
    int publishing_ = 0;

    void compact() {
        for (auto& [id, list] : handlers_) std::erase_if(list, [](const Handler& h) { return !h.alive; });
    }

public:
    template <class E, class F>
    int subscribe(F f) {
        handlers_[type_id<E>()].push_back(Handler{next_, [f = std::move(f)](const void* e) { f(*static_cast<const E*>(e)); }});
        return next_++;
    }

    bool unsubscribe(int token) {
        for (auto& [id, list] : handlers_)
            for (Handler& h : list)
                if (h.token == token && h.alive) {
                    h.alive = false;
                    if (!publishing_) compact();
                    return true;
                }
        return false;
    }

    template <class E>
    int publish(const E& e) {   // returns the number of handlers called
        auto it = handlers_.find(type_id<E>());
        if (it == handlers_.end()) return 0;
        ++publishing_;
        int called = 0;
        std::size_t n = it->second.size();
        for (std::size_t i = 0; i < n; ++i) {
            if (!it->second[i].alive) continue;
            auto f = it->second[i].call;   // copy: a handler may subscribe and reallocate the list
            f(&e);
            ++called;
        }
        if (--publishing_ == 0) compact();
        return called;
    }
};

int main() {
    EventBus bus;
    int key_count = 0, click_count = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "on") {
            std::string type, what;
            std::cin >> type >> what;
            int t = 0;
            if (type == "key" && what == "print") t = bus.subscribe<Key>([](const Key& k) { std::cout << "key " << k.c << '\n'; });
            else if (type == "key") t = bus.subscribe<Key>([&key_count](const Key&) { ++key_count; });
            else if (type == "click" && what == "print") t = bus.subscribe<Click>([](const Click& c) { std::cout << "click at (" << c.x << ", " << c.y << ")\n"; });
            else if (type == "click") t = bus.subscribe<Click>([&click_count](const Click&) { ++click_count; });
            else if (type == "resize") t = bus.subscribe<Resize>([](const Resize& r) { std::cout << "resized to " << r.w << 'x' << r.h << '\n'; });
            std::cout << "token " << t << '\n';
        } else if (cmd == "once") {
            // a key handler that unsubscribes itself after its first event
            auto token = std::make_shared<int>(0);
            *token = bus.subscribe<Key>([token, &bus](const Key& k) {
                std::cout << "first key " << k.c << '\n';
                bus.unsubscribe(*token);
            });
            std::cout << "token " << *token << '\n';
        } else if (cmd == "off") {
            int t;
            std::cin >> t;
            std::cout << (bus.unsubscribe(t) ? "removed " : "no ") << t << '\n';
        } else if (cmd == "key") {
            char c;
            std::cin >> c;
            if (!bus.publish(Key{c})) std::cout << "unhandled key\n";
        } else if (cmd == "click") {
            int x, y;
            std::cin >> x >> y;
            if (!bus.publish(Click{x, y})) std::cout << "unhandled click\n";
        } else if (cmd == "resize") {
            int w, h;
            std::cin >> w >> h;
            if (!bus.publish(Resize{w, h})) std::cout << "unhandled resize\n";
        } else if (cmd == "stats") {
            std::cout << "keys counted " << key_count << ", clicks counted " << click_count << '\n';
        }
    }
}
```

```hint
A type id without RTTI: `template <class E> struct TypeId { static constexpr char tag = 0; };` Each
instantiation has its own `tag` object, so `&TypeId<E>::tag` is a unique `const void*` per type.
```

```hint
Erase the event type when subscribing: wrap the handler in a `std::function<void(const void*)>` (or your
own erased callable) whose body casts the `const void*` back to `const E*`. Only `subscribe<E>` and
`publish<E>` know `E`.
```

```hint
To survive unsubscribing during `publish`, mark handlers dead instead of erasing them while a publish is
running, skip dead ones, and erase them when the outermost `publish` finishes.
```

```stdin
on key print
on click count
key a
click 1 2
resize 3 4
stats
```

```expected
token 1
token 2
key a
unhandled resize
keys counted 0, clicks counted 1
```

```stdin
once
on key count
key x
key y
key z
off 1
off 2
key w
stats
```

```expected hidden
token 1
token 2
first key x
no 1
removed 2
unhandled key
keys counted 3, clicks counted 0
```

```stdin
on click print
on click print
on resize print
off 2
click 5 6
resize 800 600
once
once
key q
key r
off 9
on key print
key s
```

```expected hidden
token 1
token 2
token 3
removed 2
click at (5, 6)
resized to 800x600
token 4
token 5
first key q
first key q
unhandled key
no 9
token 6
key s
```

```stdin
key a
click 0 0
resize 1 1
off 1
stats
```

```expected hidden
unhandled key
unhandled click
unhandled resize
no 1
keys counted 0, clicks counted 0
```

```checks
mustnot typeid|type_index|dynamic_cast|std::any :: Generate your own type ids; no RTTI.
must template\s*<\s*class\s+\w+\s*>\s*struct\s+\w+|template\s*<\s*typename\s+\w+\s*>\s*struct\s+\w+ :: Use a class template to generate a type id per event type.
```
:::

:::exercise Symbolic expressions {hard}
Represent arithmetic expressions as a **recursive variant** and implement four operations as visitors:

```cpp
struct Expr;
using Box = std::unique_ptr<Expr>;
struct Num { double v; };
struct Var { std::string name; };
struct Bin { char op; Box l, r; };         // op is + - * /
struct Expr { std::variant<Num, Var, Bin> node; };
```

Expressions are written in prefix notation: `(+ (* 2 x) 3)`; numbers are parsed with `std::stod`,
variables are words starting with a letter. Printing uses the same notation, with numbers in default
stream format.

- `eval X EXPR`: the value, with variable `x` equal to `X` (no other variables appear in `eval`);
- `show EXPR`: print it back (normalizes the spacing);
- `simp EXPR`: simplify **bottom-up, one pass**: simplify both children, then apply the first rule that
  matches: if both children are numbers, compute the result; `0 + e` and `e + 0` give `e`; `e - 0` gives
  `e`; `0 * e` and `e * 0` give `0`; `1 * e` and `e * 1` give `e`; `e / 1` gives `e`; `0 / e` gives `0`;
  otherwise keep the node;
- `diff EXPR`: the derivative with respect to `x` using the rules below, then simplified as in `simp`.
  The derivative of a number or of a variable other than `x` is `0`, of `x` is `1`, and

| `e` | derivative |
| --- | --- |
| `(+ u v)`, `(- u v)` | `(+ u' v')`, `(- u' v')` |
| `(* u v)` | `(+ (* u' v) (* u v'))` |
| `(/ u v)` | `(/ (- (* u' v) (* u v')) (* v v))` |

**Input:** one command per line. **Output:** one line per command.

```cpp starter
#include <iostream>
#include <memory>
#include <string>
#include <variant>

int main() {
    std::cout << "TODO\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <memory>
#include <sstream>
#include <string>
#include <utility>
#include <variant>
#include <vector>

struct Expr;
using Box = std::unique_ptr<Expr>;

struct Num { double v; };
struct Var { std::string name; };
struct Bin { char op; Box l, r; };

struct Expr {
    std::variant<Num, Var, Bin> node;
};

template <class... Fs>
struct overloaded : Fs... {
    using Fs::operator()...;
};

Box num(double v) { return std::make_unique<Expr>(Expr{Num{v}}); }
Box var(std::string n) { return std::make_unique<Expr>(Expr{Var{std::move(n)}}); }
Box bin(char op, Box l, Box r) { return std::make_unique<Expr>(Expr{Bin{op, std::move(l), std::move(r)}}); }

// ---- parsing: "(+ (* 2 x) 3)" ----
std::vector<std::string> tokenize(const std::string& s) {
    std::vector<std::string> out;
    std::string cur;
    for (char c : s) {
        if (c == '(' || c == ')' || std::isspace(static_cast<unsigned char>(c))) {
            if (!cur.empty()) out.push_back(std::exchange(cur, ""));
            if (c == '(' || c == ')') out.push_back(std::string(1, c));
        } else {
            cur += c;
        }
    }
    if (!cur.empty()) out.push_back(cur);
    return out;
}

Box parse(const std::vector<std::string>& t, std::size_t& i) {
    const std::string& tok = t[i++];
    if (tok == "(") {
        char op = t[i++][0];
        Box l = parse(t, i);
        Box r = parse(t, i);
        ++i;   // ')'
        return bin(op, std::move(l), std::move(r));
    }
    if (std::isalpha(static_cast<unsigned char>(tok[0]))) return var(tok);
    return num(std::stod(tok));
}

// ---- operations, each a visitor ----
std::string show(const Expr& e) {
    return std::visit(overloaded{
        [](const Num& n) { std::ostringstream os; os << n.v; return os.str(); },
        [](const Var& v) { return v.name; },
        [](const Bin& b) { return std::string("(") + b.op + ' ' + show(*b.l) + ' ' + show(*b.r) + ')'; },
    }, e.node);
}

Box clone(const Expr& e) {
    return std::visit(overloaded{
        [](const Num& n) { return num(n.v); },
        [](const Var& v) { return var(v.name); },
        [](const Bin& b) { return bin(b.op, clone(*b.l), clone(*b.r)); },
    }, e.node);
}

double apply(char op, double a, double b) {
    switch (op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        default: return a / b;
    }
}

double eval(const Expr& e, double x) {
    return std::visit(overloaded{
        [](const Num& n) { return n.v; },
        [x](const Var&) { return x; },
        [x](const Bin& b) { return apply(b.op, eval(*b.l, x), eval(*b.r, x)); },
    }, e.node);
}

bool is_num(const Expr& e, double v) {
    const Num* n = std::get_if<Num>(&e.node);
    return n && n->v == v;
}

Box simplify(const Expr& e) {
    const Bin* b = std::get_if<Bin>(&e.node);
    if (!b) return clone(e);
    Box l = simplify(*b->l);
    Box r = simplify(*b->r);
    const Num* ln = std::get_if<Num>(&l->node);
    const Num* rn = std::get_if<Num>(&r->node);
    if (ln && rn) return num(apply(b->op, ln->v, rn->v));
    switch (b->op) {
        case '+':
            if (is_num(*l, 0)) return r;
            if (is_num(*r, 0)) return l;
            break;
        case '-':
            if (is_num(*r, 0)) return l;
            break;
        case '*':
            if (is_num(*l, 0) || is_num(*r, 0)) return num(0);
            if (is_num(*l, 1)) return r;
            if (is_num(*r, 1)) return l;
            break;
        case '/':
            if (is_num(*r, 1)) return l;
            if (is_num(*l, 0)) return num(0);
            break;
    }
    return bin(b->op, std::move(l), std::move(r));
}

Box derive(const Expr& e) {
    return std::visit(overloaded{
        [](const Num&) { return num(0); },
        [](const Var& v) { return num(v.name == "x" ? 1 : 0); },
        [](const Bin& b) -> Box {
            const Expr& u = *b.l;
            const Expr& v = *b.r;
            switch (b.op) {
                case '+': return bin('+', derive(u), derive(v));
                case '-': return bin('-', derive(u), derive(v));
                case '*': return bin('+', bin('*', derive(u), clone(v)), bin('*', clone(u), derive(v)));
                default:
                    return bin('/', bin('-', bin('*', derive(u), clone(v)), bin('*', clone(u), derive(v))),
                               bin('*', clone(v), clone(v)));
            }
        },
    }, e.node);
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        double x = 0;
        if (cmd == "eval") in >> x;
        std::string rest;
        std::getline(in, rest);
        auto toks = tokenize(rest);
        std::size_t i = 0;
        Box e = parse(toks, i);
        if (cmd == "eval") std::cout << eval(*e, x) << '\n';
        else if (cmd == "show") std::cout << show(*e) << '\n';
        else if (cmd == "simp") std::cout << show(*simplify(*e)) << '\n';
        else if (cmd == "diff") std::cout << show(*simplify(*derive(*e))) << '\n';
    }
}
```

```hint
`std::unique_ptr` makes `Expr` move-only, so `diff`, which uses `u` and `v` twice, needs a `clone`
visitor. Write small factories `num(v)`, `var(name)` and `bin(op, l, r)` returning `Box`es.
```

```hint
`simplify` builds a **new** tree: return a clone for numbers and variables; for a `Bin`, simplify the
children into two `Box`es first, then test them with `std::get_if<Num>` to apply the rules, returning one
of the children (moved) when a rule says so.
```

```hint
Tokenize by treating `(` and `)` as separate tokens and splitting the rest on whitespace; then parse
recursively: a `(` starts `op left right )`.
```

```stdin
eval 3 (+ (* 2 x) 1)
show (+ x   (* 2.5 y))
simp (+ (* 1 x) (* 0 y))
diff (* x x)
```

```expected
7
(+ x (* 2.5 y))
x
(+ x x)
```

```stdin
diff (+ (* 3 x) 7)
diff (/ 1 x)
diff (* y x)
diff 42
simp x
```

```expected hidden
3
(/ -1 (* x x))
y
0
x
```

```stdin
eval 2 (/ x 4)
eval -1.5 (- (* x x) (/ x 2))
simp (* (+ 2 3) (- x 0))
simp (/ 0 (+ x 1))
simp (- (+ 0 0) (* x 1))
```

```expected hidden
0.5
3
(* 5 x)
0
(- 0 x)
```

```stdin
diff (/ x (+ x 1))
diff (- (* x (* x x)) x)
diff (* (+ x 1) (- x 1))
show (/ (- a b) 0.5)
```

```expected hidden
(/ (- (+ x 1) x) (* (+ x 1) (+ x 1)))
(- (+ (* x x) (* x (+ x x))) 1)
(+ (- x 1) (+ x 1))
(/ (- a b) 0.5)
```

```checks
must std::visit :: Implement the operations as visitors with std::visit.
must unique_ptr :: Box the recursive children with std::unique_ptr.
mustnot \bvirtual\b :: Use the variant, not a class hierarchy.
```
:::
