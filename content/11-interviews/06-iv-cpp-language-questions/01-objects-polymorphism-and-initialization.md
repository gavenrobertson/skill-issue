---
title: Objects, Polymorphism and Initialization
summary: The questions that open almost every C++ knowledge round - how virtual dispatch works and what it costs, virtual destructors, object slicing, virtual calls in constructors, name hiding and default arguments, member initialization order and the initialization syntaxes - with code that proves each answer.
---

The "C++ round" is not a trivia quiz. The interviewer asks a short question ("why do we need virtual
destructors?"), listens to the answer, then pushes one level deeper ("and what exactly goes wrong without
one?") until you reach the edge of what you know. The winning strategy is to answer **precisely**, in the
language of the standard where it matters, and to back claims with a tiny example you could type in a
minute. This module gives you those answers and examples. The Expert C++ track covers each topic in far
more depth; here the focus is what to say.

## How virtual dispatch works

> "How are virtual functions implemented?"

The standard doesn't say, but every mainstream compiler does the same thing, and that is the expected
answer:

- Each **class** with virtual functions has a **vtable**: a static array of function pointers, one slot per
  virtual function, filled with the most-derived overrider for that class.
- Each **object** of such a class holds a hidden **vptr** pointing at its class's vtable. The constructor of
  each class in the hierarchy sets it, so during `Base`'s constructor the vptr points at `Base`'s vtable.
- A virtual call `p->f()` loads the vptr, loads the slot for `f`, and calls through it: two dependent loads
  and an indirect call.

The costs to mention: one pointer per object (8 bytes on x86-64), an indirect call the CPU must predict,
and, mostly, **lost inlining**, because the compiler usually can't see which function will run. `final`
on a class or function lets it devirtualize.

```cpp run
#include <iostream>

struct Plain {
    int x;
};
struct Poly {
    virtual ~Poly() = default;
    int x;
};
struct Base {
    Base() { hello(); }                       // virtual call during construction
    virtual ~Base() = default;
    virtual void hello() { std::cout << "Base::hello\n"; }
};
struct Derived : Base {
    void hello() override { std::cout << "Derived::hello\n"; }
};

int main() {
    // Sizes assume x86-64 Linux (LP64): pointers are 8 bytes and aligned to 8.
    std::cout << "sizeof(Plain) " << sizeof(Plain) << ", sizeof(Poly) " << sizeof(Poly) << '\n';
    Derived d;          // prints Base::hello: Derived's part doesn't exist yet
    d.hello();          // Derived::hello
}
```

```output
sizeof(Plain) 4, sizeof(Poly) 16
Base::hello
Derived::hello
```

`Poly` is 16 bytes: an 8-byte vptr, a 4-byte `int`, and 4 bytes of padding so arrays of `Poly` keep the
vptr aligned. The constructor call shows the second classic answer: **a virtual call in a constructor
(or destructor) dispatches to the class currently being constructed**, never to a more-derived one, because
the derived part either doesn't exist yet or has already been destroyed. (Calling a **pure** virtual this
way is undefined behavior; in practice it aborts with "pure virtual method called".)

## Virtual destructors

> "When must a destructor be virtual?"

When an object may be **deleted through a pointer to its base class**. `delete basePtr` on an object whose
base has a non-virtual destructor is **undefined behavior**: in practice only `~Base` runs, so `Derived`'s
members leak, but the standard says anything can happen. Rules of thumb that interviewers like:

- A class meant to be a polymorphic base: public **and** virtual destructor.
- A base class not meant for polymorphic deletion: **protected non-virtual** destructor, so
  `delete basePtr` doesn't compile.
- `std::shared_ptr<Base>(new Derived)` happens to be safe even without a virtual destructor, because the
  control block remembers the deleter for the real type. `std::unique_ptr<Base>` is not.

## Object slicing

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Animal {
    virtual ~Animal() = default;
    virtual std::string sound() const { return "..."; }
};
struct Dog : Animal {
    std::string sound() const override { return "woof"; }
};

int main() {
    Dog rex;
    Animal copy = rex;                      // slicing: only the Animal part is copied
    const Animal& ref = rex;                // no copy: still a Dog
    std::vector<std::unique_ptr<Animal>> zoo;
    zoo.push_back(std::make_unique<Dog>());
    std::cout << copy.sound() << ' ' << ref.sound() << ' ' << zoo[0]->sound() << '\n';
}
```

```output
... woof woof
```

Copying a derived object into a base **object** copies only the base subobject, and the result's dynamic
type is `Animal`: that is slicing. It happens with by-value parameters, `std::vector<Animal>`, and catch
clauses written `catch (Base e)` (always catch by `const&`). The fixes: pass by reference, store
`std::unique_ptr<Base>`, and for copying a polymorphic object, a virtual `clone()`.

## Two traps: name hiding and default arguments

```cpp
struct A { void g(int); };
struct B : A { void g(double); };     // hides A::g(int): name lookup stops at B
B b; b.g(1);                          // calls B::g(double); add `using A::g;` to overload

struct Base    { virtual void f(int x = 1); };
struct Derived : Base { void f(int x = 2) override; };
Base& r = derived; r.f();             // calls Derived::f with x = 1
```

Default arguments are chosen by the **static** type at the call site, while the function body is chosen
by the **dynamic** type. Never give overriders different defaults.

## Initialization, the short version

| You write | What happens |
| --- | --- |
| `int x;` (local) | default-initialized: **indeterminate**; reading it is UB |
| `int x{};` / `int x = int();` | value-initialized: `0` |
| `T t;` for a class | default constructor; members without initializers may be indeterminate |
| `T t{};` | value-initialization: zeroes first if the default constructor is not user-provided |
| `T t{a, b};` | list-init: prefers an `initializer_list` constructor; **narrowing is an error** |
| `T t(a, b);` | direct-init: ordinary overload resolution; narrowing allowed |
| `T t();` | **declares a function** (most vexing parse) |
| `Agg a{1, 2};` | aggregate init in member order; C++20 also allows `Agg a{.x = 1, .y = 2}` |

The two examples everyone should know: `std::vector<int> v(3, 1)` is `{1, 1, 1}`, while
`std::vector<int> v{3, 1}` is `{3, 1}`. And members are initialized in **declaration order**, not in the
order of the member initializer list:

```cpp
struct M {
    int a, b;
    M(int x) : b(x), a(b + 1) {}      // a is initialized FIRST, from an uninitialized b: UB
};
```

GCC and Clang warn about that with `-Wall` (`-Wreorder`), which is the answer to the follow-up "how would
you catch it?"

:::quiz
What does this print?

```cpp
struct Base {
    virtual void f(int x = 1) { std::cout << "Base " << x; }
    virtual ~Base() = default;
};
struct Derived : Base {
    void f(int x = 2) override { std::cout << "Derived " << x; }
};
Derived d;
Base& b = d;
b.f();
```

- [ ] `Base 1`
- [x] `Derived 1`
- [ ] `Derived 2`
- [ ] `Base 2`

The body is chosen dynamically (`Derived::f`), but the default argument comes from the static type
`Base`.
:::

:::quiz
What does this print?

```cpp
struct A { void g(int) { std::cout << "A::g(int)"; } };
struct B : A { void g(double) { std::cout << "B::g(double)"; } };
B b;
b.g(1);
```

- [ ] `A::g(int)`
- [x] `B::g(double)`
- [ ] It does not compile: the call is ambiguous

Name lookup finds `g` in `B` and stops; `A::g` is hidden, so `1` is converted to `double`. Add
`using A::g;` in `B` to overload instead of hide.
:::

:::quiz
What does this print? (x86-64 Linux)

```cpp
std::vector<int> v1(3, 1), v2{3, 1};
struct E {};
struct F { virtual ~F() = default; };
std::cout << v1.size() << v2.size() << ' ' << sizeof(E) << sizeof(F);
```

- [ ] `33 08`
- [x] `32 18`
- [ ] `32 08`
- [ ] `23 14`

`v1` has three elements, `v2` has two (the `initializer_list` constructor wins). An empty class still has
size 1 so distinct objects have distinct addresses; a class with a virtual function holds an 8-byte
vptr.
:::

:::exercise Stop slicing the zoo {easy}
The program below keeps animals in a `std::vector<Animal>`, so every `Dog` and `Cat` is sliced and all
of them say `...` (and the temporaries print confusing destructor lines). Fix the storage so that each
animal keeps its dynamic type, and make destruction correct: at the end, destroy the animals in the order
they were added, and each destruction must run the **whole** destructor chain, derived first.

**Input:** lines `dog NAME`, `cat NAME` or `animal NAME`.

**Output:** for each animal, in order, `NAME says SOUND` (`woof`, `meow` or `...`); then the destructor
lines. A dog prints `bye NAME (dog)` then `bye NAME (animal)`; a cat `bye NAME (cat)` then
`bye NAME (animal)`; a plain animal only `bye NAME (animal)`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

struct Animal {
    std::string name;
    explicit Animal(std::string n) : name(std::move(n)) {}
    ~Animal() { std::cout << "bye " << name << " (animal)\n"; }
    virtual std::string sound() const { return "..."; }
};

struct Dog : Animal {
    using Animal::Animal;
    ~Dog() { std::cout << "bye " << name << " (dog)\n"; }
    std::string sound() const override { return "woof"; }
};

struct Cat : Animal {
    using Animal::Animal;
    ~Cat() { std::cout << "bye " << name << " (cat)\n"; }
    std::string sound() const override { return "meow"; }
};

int main() {
    std::vector<Animal> zoo;
    zoo.reserve(100);
    std::string kind, name;
    while (std::cin >> kind >> name) {
        if (kind == "dog") zoo.push_back(Dog(name));
        else if (kind == "cat") zoo.push_back(Cat(name));
        else zoo.push_back(Animal(name));
    }
    for (const auto& a : zoo) std::cout << a.name << " says " << a.sound() << '\n';
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Animal {
    std::string name;
    explicit Animal(std::string n) : name(std::move(n)) {}
    virtual ~Animal() { std::cout << "bye " << name << " (animal)\n"; }
    virtual std::string sound() const { return "..."; }
};

struct Dog : Animal {
    using Animal::Animal;
    ~Dog() override { std::cout << "bye " << name << " (dog)\n"; }
    std::string sound() const override { return "woof"; }
};

struct Cat : Animal {
    using Animal::Animal;
    ~Cat() override { std::cout << "bye " << name << " (cat)\n"; }
    std::string sound() const override { return "meow"; }
};

int main() {
    std::vector<std::unique_ptr<Animal>> zoo;
    std::string kind, name;
    while (std::cin >> kind >> name) {
        if (kind == "dog") zoo.push_back(std::make_unique<Dog>(name));
        else if (kind == "cat") zoo.push_back(std::make_unique<Cat>(name));
        else zoo.push_back(std::make_unique<Animal>(name));
    }
    for (const auto& a : zoo) std::cout << a->name << " says " << a->sound() << '\n';
    // The standard doesn't specify the order in which vector destroys its elements, so be explicit.
    for (auto& a : zoo) a.reset();
}
```

```hint
Store `std::unique_ptr<Animal>` and create the animals with `std::make_unique<Dog>(name)`. Through a
pointer or reference there is no slicing.
```

```hint
Deleting a `Dog` through a `unique_ptr<Animal>` only runs `~Dog` if `~Animal` is **virtual**. Then both
destructors run, derived first, then base. Destroy the elements explicitly in order (`reset()` each
pointer), since the standard doesn't specify the order in which `std::vector` destroys its elements.
```

```checks
must unique_ptr :: Store the animals through std::unique_ptr.
must virtual\s+~Animal :: The base destructor must be virtual.
```

```stdin
dog rex
cat tom
animal blob
```

```expected
rex says woof
tom says meow
blob says ...
bye rex (dog)
bye rex (animal)
bye tom (cat)
bye tom (animal)
bye blob (animal)
```

```stdin
cat a
cat b
dog c
```

```expected hidden
a says meow
b says meow
c says woof
bye a (cat)
bye a (animal)
bye b (cat)
bye b (animal)
bye c (dog)
bye c (animal)
```
:::

:::exercise Deep copy with virtual clone {medium}
A scene holds shapes polymorphically. Copying a scene must copy the **shapes**, not share them, and the
copy must keep each shape's dynamic type. Give `Shape` a virtual `clone()` (the "virtual constructor"
idiom), and give `Scene` a copy constructor and copy assignment that deep-copy.

**Input:** commands, one per line:

- `rect W H` / `square S`: add a shape to scene `A`
- `snapshot`: `B = A` (copy assignment; the first snapshot assigns over an empty scene)
- `grow I K`: multiply every side of shape `I` (0-based) **in scene A** by `K`
- `print`: print `A: ...` and `B: ...`, each followed by the shapes as `rect(WxH)` or `square(S)`
  separated by spaces, and the total area: `A: rect(2x3) square(4) area 22`

**Output:** one line per scene for each `print`.

```cpp starter
#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Shape {
    virtual ~Shape() = default;
    virtual long long area() const = 0;
    virtual std::string describe() const = 0;
    virtual void grow(long long k) = 0;
};

struct Rect : Shape {
    long long w, h;
    Rect(long long w_, long long h_) : w(w_), h(h_) {}
    long long area() const override { return w * h; }
    std::string describe() const override { return "rect(" + std::to_string(w) + "x" + std::to_string(h) + ")"; }
    void grow(long long k) override { w *= k; h *= k; }
};

struct Square : Shape {
    long long s;
    explicit Square(long long s_) : s(s_) {}
    long long area() const override { return s * s; }
    std::string describe() const override { return "square(" + std::to_string(s) + ")"; }
    void grow(long long k) override { s *= k; }
};

struct Scene {
    std::vector<std::shared_ptr<Shape>> shapes;   // shared: a copy aliases the same shapes
};

void print(const char* name, const Scene& s) {
    long long total = 0;
    std::cout << name << ':';
    for (const auto& p : s.shapes) {
        std::cout << ' ' << p->describe();
        total += p->area();
    }
    std::cout << " area " << total << '\n';
}

int main() {
    Scene a, b;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "rect") { long long w, h; std::cin >> w >> h; a.shapes.push_back(std::make_shared<Rect>(w, h)); }
        else if (cmd == "square") { long long s; std::cin >> s; a.shapes.push_back(std::make_shared<Square>(s)); }
        else if (cmd == "snapshot") b = a;
        else if (cmd == "grow") { std::size_t i; long long k; std::cin >> i >> k; a.shapes[i]->grow(k); }
        else if (cmd == "print") { print("A", a); print("B", b); }
    }
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include <vector>

struct Shape {
    virtual ~Shape() = default;
    virtual std::unique_ptr<Shape> clone() const = 0;
    virtual long long area() const = 0;
    virtual std::string describe() const = 0;
    virtual void grow(long long k) = 0;
};

struct Rect : Shape {
    long long w, h;
    Rect(long long w_, long long h_) : w(w_), h(h_) {}
    std::unique_ptr<Shape> clone() const override { return std::make_unique<Rect>(*this); }
    long long area() const override { return w * h; }
    std::string describe() const override { return "rect(" + std::to_string(w) + "x" + std::to_string(h) + ")"; }
    void grow(long long k) override { w *= k; h *= k; }
};

struct Square : Shape {
    long long s;
    explicit Square(long long s_) : s(s_) {}
    std::unique_ptr<Shape> clone() const override { return std::make_unique<Square>(*this); }
    long long area() const override { return s * s; }
    std::string describe() const override { return "square(" + std::to_string(s) + ")"; }
    void grow(long long k) override { s *= k; }
};

struct Scene {
    std::vector<std::unique_ptr<Shape>> shapes;
    Scene() = default;
    Scene(const Scene& other) {
        shapes.reserve(other.shapes.size());
        for (const auto& p : other.shapes) shapes.push_back(p->clone());
    }
    Scene& operator=(const Scene& other) {
        Scene copy(other);          // copy-and-swap: strong guarantee, self-assignment safe
        std::swap(shapes, copy.shapes);
        return *this;
    }
    Scene(Scene&&) noexcept = default;
    Scene& operator=(Scene&&) noexcept = default;
    ~Scene() = default;
};

void print(const char* name, const Scene& s) {
    long long total = 0;
    std::cout << name << ':';
    for (const auto& p : s.shapes) {
        std::cout << ' ' << p->describe();
        total += p->area();
    }
    std::cout << " area " << total << '\n';
}

int main() {
    Scene a, b;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "rect") { long long w, h; std::cin >> w >> h; a.shapes.push_back(std::make_unique<Rect>(w, h)); }
        else if (cmd == "square") { long long s; std::cin >> s; a.shapes.push_back(std::make_unique<Square>(s)); }
        else if (cmd == "snapshot") b = a;
        else if (cmd == "grow") { std::size_t i; long long k; std::cin >> i >> k; a.shapes[i]->grow(k); }
        else if (cmd == "print") { print("A", a); print("B", b); }
    }
}
```

```hint
Add `virtual std::unique_ptr<Shape> clone() const = 0;` and implement it in each class as
`return std::make_unique<Rect>(*this);`: the copy constructor of the **dynamic** type does the work.
```

```hint
Switch the scene to `std::vector<std::unique_ptr<Shape>>` (sole ownership) and write the copy constructor
by cloning each element. Copy assignment via copy-and-swap is the short, exception-safe version. Since you
declared copy operations, also default the moves (rule of five).
```

```checks
must clone\s*\( :: Give Shape a virtual clone().
mustnot shared_ptr :: Use unique ownership and deep copies, not shared_ptr.
```

```stdin
rect 2 3
square 4
snapshot
grow 0 2
print
```

```expected
A: rect(4x6) square(4) area 40
B: rect(2x3) square(4) area 22
```

```stdin
square 1
snapshot
square 2
grow 0 3
print
snapshot
grow 1 10
print
```

```expected hidden
A: square(3) square(2) area 13
B: square(1) area 1
A: square(3) square(20) area 409
B: square(3) square(2) area 13
```
:::
