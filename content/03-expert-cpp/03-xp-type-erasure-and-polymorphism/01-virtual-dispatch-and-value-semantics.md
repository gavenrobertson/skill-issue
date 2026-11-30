---
title: The Cost of Virtual Dispatch, and Value Semantics
summary: How vtables work, what a virtual call really costs (mostly lost inlining and indirection, not the call), virtual calls during construction, slicing, polymorphic copying with clone, and why value semantics beat reference semantics.
---

## How a virtual call works

The standard doesn't say how virtual functions are implemented, but every mainstream compiler does the
same thing:

- each polymorphic **class** gets a **vtable**: a static array of function pointers, one slot per virtual
  function (plus type information for `dynamic_cast` and `typeid`);
- each polymorphic **object** stores a hidden pointer to its class's vtable, the **vptr**, set by the
  constructors;
- a call `p->area()` compiles to: load the vptr from `*p`, load the slot for `area` from the vtable, call
  through that pointer.

```
 Circle object             Circle's vtable               code
+-------------+           +-------------------+
| vptr  ------+---------> | &Circle::~Circle  |
| double r    |           | &Circle::area   --+------> Circle::area(): return pi * r * r
+-------------+           | &Circle::name     |
                          +-------------------+
```

You can see the vptr in the object size:

```cpp run
#include <iostream>

struct Plain { double x; double get() const { return x; } };
struct Virt  { double x; virtual ~Virt() = default; virtual double get() const { return x; } };

int main() {
    std::cout << "plain " << sizeof(Plain) << " bytes, polymorphic " << sizeof(Virt) << " bytes\n";
}
```

```output
plain 8 bytes, polymorphic 16 bytes
```

(On a 64-bit platform; the vptr is one pointer, regardless of how many virtual functions there are.)

## What it really costs

The indirect call itself is cheap when the CPU's branch predictor guesses the target, which it does well
when the same type is seen repeatedly. The real costs are elsewhere:

1. **No inlining.** The compiler can't inline a call whose target is unknown, so it also loses everything
   inlining enables: constant propagation, dead code elimination, vectorizing a loop over the elements.
   For a tiny function like `area()`, the call overhead plus the lost optimizations can be several times
   the work itself.
2. **Indirection and allocation.** Polymorphic objects are usually used through pointers:
   `std::vector<std::unique_ptr<Shape>>` means one heap allocation per object, objects scattered across
   memory, and a cache miss per element in a loop. Compared with a `std::vector<Circle>` (contiguous,
   prefetchable), this is often the dominant cost.
3. **Size.** One extra pointer per object, which also pushes small objects into a larger size class.
4. **Unpredictable mixes.** A container that alternates types defeats the branch predictor. Sorting by
   type, or keeping one container per type, helps.

Compilers can **devirtualize** a call when they can prove the dynamic type: the object is a local of
known type, or the class or function is marked `final`:

```cpp
struct Circle final : Shape { double area() const override; };
double f(const Circle& c) { return c.area(); }   // no other override can exist: a direct (inlinable) call
```

### Virtual calls during construction and destruction

While a base class constructor runs, the derived part of the object doesn't exist yet, so the vptr points
to the **base** class vtable. Virtual calls in constructors and destructors therefore go to the class
being constructed or destroyed, not to the most derived override:

```cpp run
#include <iostream>

struct Base {
    Base() { std::cout << "Base ctor calls hello(): "; hello(); }
    virtual ~Base() { std::cout << "~Base calls hello(): "; hello(); }
    virtual void hello() const { std::cout << "Base::hello\n"; }
};

struct Derived : Base {
    Derived() { std::cout << "Derived ctor calls hello(): "; hello(); }
    ~Derived() override { std::cout << "~Derived calls hello(): "; hello(); }
    void hello() const override { std::cout << "Derived::hello\n"; }
};

int main() { Derived d; }
```

```output
Base ctor calls hello(): Base::hello
Derived ctor calls hello(): Derived::hello
~Derived calls hello(): Derived::hello
~Base calls hello(): Base::hello
```

Calling a **pure** virtual function this way is undefined behavior (typically a crash with "pure virtual
method called"). If a base needs derived-specific behavior during construction, pass it in as a
constructor argument or use a two-phase `create()` factory.

## Reference semantics and its problems

Inheritance-based polymorphism pushes you toward **reference semantics**: you handle objects through
pointers or references to the base, because a `Shape` by value can't hold a `Circle`. That brings a set
of problems that have nothing to do with the domain you're modeling:

- **Slicing.** Copying a derived object into a base object copies only the base part:

  ```cpp
  Circle c(2);
  Shape s = c;          // s is a Shape, not a Circle: the radius is gone
  void draw(Shape s);   // every call slices; virtual calls on s go to Shape's versions
  ```

  A common defense is to make polymorphic bases non-copyable (`Shape(const Shape&) = delete;`), or
  protected-copyable.

- **No copying.** To copy a `std::vector<std::unique_ptr<Shape>>`, you must copy each pointee without
  knowing its type. The answer is a virtual `clone()`:

  ```cpp
  class Shape {
  public:
      virtual ~Shape() = default;
      std::unique_ptr<Shape> clone() const { return do_clone(); }   // non-virtual interface (NVI)
  private:
      virtual std::unique_ptr<Shape> do_clone() const = 0;
  };
  class Circle : public Shape {
      std::unique_ptr<Shape> do_clone() const override { return std::make_unique<Circle>(*this); }
  };
  ```

  Covariant return types (`Circle* clone() const override` overriding `Shape* clone() const`) only work
  with raw pointers, which is one reason the NVI form above is popular.

- **Shared mutable state.** Two pointers to one object mean a change through one is visible through the
  other. In single-threaded code that's a source of action-at-a-distance bugs; across threads it's a data
  race.

- **Lifetime and nullability.** Someone must own each object, every pointer can be null, and every
  reference can dangle.

## Value semantics

A type has **value semantics** when copies are independent: after `b = a`, modifying `b` doesn't affect
`a`, and `a == b` until one of them changes. `int`, `std::string` and `std::vector<int>` behave this
way. Value types compose: a `std::vector` of value types is a value type, a struct of value types is a
value type, and you can reason about each variable locally.

The rest of this module is about getting **runtime polymorphism without giving up value semantics**:
wrapping polymorphic objects in value types (this lesson's exercises), type erasure (`std::function`, and
your own wrappers in lesson 3), and closed sets of types with `std::variant` (lesson 4). As Sean Parent
put it, polymorphism is a property of *how a type is used*, not something the type itself must inherit.

:::quiz
`struct Animal { virtual std::string sound() const { return "..."; } };` and
`struct Dog : Animal { std::string sound() const override { return "woof"; } };`.
What does `void speak(Animal a) { std::cout << a.sound(); }` print for `speak(Dog{})`?

- [ ] `woof`
- [x] `...`
- [ ] it doesn't compile: a `Dog` can't be passed as an `Animal`
- [ ] undefined behavior

The parameter is an `Animal` **object**, copy-constructed from the `Animal` part of the dog: the argument
is sliced. `a`'s dynamic type is `Animal`, so the virtual call goes to `Animal::sound`. Take the
parameter as `const Animal&` to keep the dog a dog.
:::

:::quiz
Which is usually the biggest performance cost of iterating over a `std::vector<std::unique_ptr<Shape>>` and
calling a small virtual `area()` on each element?

- [ ] the extra instructions to load the vptr and the vtable slot
- [x] lost inlining plus scattered heap objects (cache misses), compared with a contiguous array of a concrete type
- [ ] `std::unique_ptr`'s reference counting
- [ ] virtual functions are always slower than `std::function`

With a well-predicted target the indirect call is cheap. What hurts is that the compiler can't inline or
vectorize the loop, and that every element is a separate allocation somewhere in memory. (`unique_ptr`
has no reference count; that's `shared_ptr`.)
:::

:::exercise Stop the slicing {easy}
The zoo program below prints the wrong sounds: `announce` takes its `Animal` **by value**, so every
animal is sliced into a plain `Animal`. Fix it so each animal speaks with its own voice:

- take the parameter by `const Animal&`;
- make `sound()` virtual in `Animal`, mark the overrides `override`, and give `Animal` a virtual
  destructor.

**Input:** animal names (`dog`, `cat`, `cow`, anything else is a generic animal). **Output:** one line per
animal: `NAME says SOUND`.

```cpp starter
#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Animal {
    std::string name;
    explicit Animal(std::string n) : name(std::move(n)) {}
    std::string sound() const { return "..."; }
};
struct Dog : Animal { Dog() : Animal("dog") {} std::string sound() const { return "woof"; } };
struct Cat : Animal { Cat() : Animal("cat") {} std::string sound() const { return "meow"; } };
struct Cow : Animal { Cow() : Animal("cow") {} std::string sound() const { return "moo"; } };

void announce(Animal a) {
    std::cout << a.name << " says " << a.sound() << '\n';
}

int main() {
    std::vector<std::unique_ptr<Animal>> zoo;
    std::string w;
    while (std::cin >> w) {
        if (w == "dog") zoo.push_back(std::make_unique<Dog>());
        else if (w == "cat") zoo.push_back(std::make_unique<Cat>());
        else if (w == "cow") zoo.push_back(std::make_unique<Cow>());
        else zoo.push_back(std::make_unique<Animal>(w));
    }
    for (const auto& a : zoo) announce(*a);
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
    virtual ~Animal() = default;
    virtual std::string sound() const { return "..."; }
};
struct Dog : Animal { Dog() : Animal("dog") {} std::string sound() const override { return "woof"; } };
struct Cat : Animal { Cat() : Animal("cat") {} std::string sound() const override { return "meow"; } };
struct Cow : Animal { Cow() : Animal("cow") {} std::string sound() const override { return "moo"; } };

void announce(const Animal& a) {
    std::cout << a.name << " says " << a.sound() << '\n';
}

int main() {
    std::vector<std::unique_ptr<Animal>> zoo;
    std::string w;
    while (std::cin >> w) {
        if (w == "dog") zoo.push_back(std::make_unique<Dog>());
        else if (w == "cat") zoo.push_back(std::make_unique<Cat>());
        else if (w == "cow") zoo.push_back(std::make_unique<Cow>());
        else zoo.push_back(std::make_unique<Animal>(w));
    }
    for (const auto& a : zoo) announce(*a);
}
```

```hint
Two separate bugs: `sound()` isn't virtual (so even a reference would call `Animal::sound`), and
`announce` copies the animal into an `Animal` object (so even a virtual call would go to `Animal`).
```

```hint
Deleting a `Dog` through a `std::unique_ptr<Animal>` requires a virtual destructor in `Animal`;
without one, it's undefined behavior.
```

```stdin
dog
cat
cow
```

```expected
dog says woof
cat says meow
cow says moo
```

```stdin
cow
fox
dog
dog
```

```expected hidden
cow says moo
fox says ...
dog says woof
dog says woof
```

```checks
must virtual\s+std::string\s+sound :: Make sound() virtual.
must override :: Mark the overrides with override.
must virtual\s+~Animal :: Give Animal a virtual destructor.
mustnot announce\s*\(\s*Animal\s+\w+ :: Don't take Animal by value: that slices.
```
:::

:::exercise A value-semantic shape handle {medium}
`Shape` is a polymorphic base. Wrap it in a **value type** `ShapeHandle` holding a
`std::unique_ptr<Shape>` whose copies are **deep** (independent), so that a `std::vector<ShapeHandle>`
can be copied like any vector:

- give `Shape` a public non-virtual `clone()` returning `std::unique_ptr<Shape>`, implemented by a private
  pure virtual `do_clone()` (the NVI idiom); `Circle` and `Square` implement it;
- `ShapeHandle` has a constructor from `std::unique_ptr<Shape>`, copy constructor and copy assignment
  (using `clone`), defaulted moves, and forwards `area()`, `name()` and `scale(double)`;
- count clones with `Shape::clones` (a `static inline int`, incremented in `clone()`).

`main` (given) runs commands on a "current" vector and a saved snapshot: `add circle R`, `add square S`,
`save` (snapshot = current), `scale K` (scales every shape in current), `show` (current), `saved`
(snapshot), `restore` (current = snapshot). Shapes print as `NAME(AREA)` with 2 decimals, followed by the
clone count.

```cpp starter
#include <iomanip>
#include <iostream>
#include <memory>
#include <numbers>
#include <string>
#include <vector>

class Shape {
public:
    virtual ~Shape() = default;
    virtual double area() const = 0;
    virtual std::string name() const = 0;
    virtual void scale(double k) = 0;
};

class Circle : public Shape {
    double r_;
public:
    explicit Circle(double r) : r_(r) {}
    double area() const override { return std::numbers::pi * r_ * r_; }
    std::string name() const override { return "circle"; }
    void scale(double k) override { r_ *= k; }
};

class Square : public Shape {
    double s_;
public:
    explicit Square(double s) : s_(s) {}
    double area() const override { return s_ * s_; }
    std::string name() const override { return "square"; }
    void scale(double k) override { s_ *= k; }
};

class ShapeHandle {
    std::shared_ptr<Shape> p_;   // shared: copies alias the same shape (the bug to fix)
public:
    explicit ShapeHandle(std::unique_ptr<Shape> p) : p_(std::move(p)) {}
    double area() const { return p_->area(); }
    std::string name() const { return p_->name(); }
    void scale(double k) { p_->scale(k); }
};

int clone_count() { return 0; }

void print(const std::vector<ShapeHandle>& v) {
    for (const auto& s : v) std::cout << s.name() << '(' << std::fixed << std::setprecision(2) << s.area() << ") ";
    std::cout << "clones=" << clone_count() << '\n';
}

int main() {
    std::vector<ShapeHandle> current, snapshot;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::string kind;
            double x;
            std::cin >> kind >> x;
            if (kind == "circle") current.emplace_back(std::make_unique<Circle>(x));
            else current.emplace_back(std::make_unique<Square>(x));
        } else if (cmd == "save") snapshot = current;
        else if (cmd == "restore") current = snapshot;
        else if (cmd == "scale") {
            double k;
            std::cin >> k;
            for (auto& s : current) s.scale(k);
        } else if (cmd == "show") print(current);
        else if (cmd == "saved") print(snapshot);
    }
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <memory>
#include <numbers>
#include <string>
#include <vector>

class Shape {
public:
    static inline int clones = 0;
    virtual ~Shape() = default;
    virtual double area() const = 0;
    virtual std::string name() const = 0;
    virtual void scale(double k) = 0;
    std::unique_ptr<Shape> clone() const {
        ++clones;
        return do_clone();
    }
private:
    virtual std::unique_ptr<Shape> do_clone() const = 0;
};

class Circle : public Shape {
    double r_;
    std::unique_ptr<Shape> do_clone() const override { return std::make_unique<Circle>(*this); }
public:
    explicit Circle(double r) : r_(r) {}
    double area() const override { return std::numbers::pi * r_ * r_; }
    std::string name() const override { return "circle"; }
    void scale(double k) override { r_ *= k; }
};

class Square : public Shape {
    double s_;
    std::unique_ptr<Shape> do_clone() const override { return std::make_unique<Square>(*this); }
public:
    explicit Square(double s) : s_(s) {}
    double area() const override { return s_ * s_; }
    std::string name() const override { return "square"; }
    void scale(double k) override { s_ *= k; }
};

class ShapeHandle {
    std::unique_ptr<Shape> p_;
public:
    explicit ShapeHandle(std::unique_ptr<Shape> p) : p_(std::move(p)) {}
    ShapeHandle(const ShapeHandle& o) : p_(o.p_->clone()) {}
    ShapeHandle& operator=(const ShapeHandle& o) {
        if (this != &o) p_ = o.p_->clone();
        return *this;
    }
    ShapeHandle(ShapeHandle&&) noexcept = default;
    ShapeHandle& operator=(ShapeHandle&&) noexcept = default;

    double area() const { return p_->area(); }
    std::string name() const { return p_->name(); }
    void scale(double k) { p_->scale(k); }
};

int clone_count() { return Shape::clones; }

void print(const std::vector<ShapeHandle>& v) {
    for (const auto& s : v) std::cout << s.name() << '(' << std::fixed << std::setprecision(2) << s.area() << ") ";
    std::cout << "clones=" << clone_count() << '\n';
}

int main() {
    std::vector<ShapeHandle> current, snapshot;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::string kind;
            double x;
            std::cin >> kind >> x;
            if (kind == "circle") current.emplace_back(std::make_unique<Circle>(x));
            else current.emplace_back(std::make_unique<Square>(x));
        } else if (cmd == "save") snapshot = current;
        else if (cmd == "restore") current = snapshot;
        else if (cmd == "scale") {
            double k;
            std::cin >> k;
            for (auto& s : current) s.scale(k);
        } else if (cmd == "show") print(current);
        else if (cmd == "saved") print(snapshot);
    }
}
```

```hint
The starter's `std::shared_ptr` makes copies **share** their shapes: scaling the current vector also
scales the snapshot. Switch to `std::unique_ptr<Shape>` and write the copy operations with `clone()`.
```

```hint
Make the moves `noexcept` (`= default` is fine for a `unique_ptr` member). `std::vector` moves its
elements on reallocation only if the move constructor is `noexcept`; otherwise it copies them, and the
clone count goes up.
```

```stdin
add circle 1
add square 2
save
scale 2
show
saved
```

```expected
circle(12.57) square(16.00) clones=2
circle(3.14) square(4.00) clones=2
```

```stdin
add square 1
save
save
scale 3
show
restore
show
saved
add circle 0
show
```

```expected hidden
square(9.00) clones=2
square(1.00) clones=3
square(1.00) clones=3
square(1.00) circle(0.00) clones=3
```

```stdin
show
save
saved
```

```expected hidden
clones=0
clones=0
```

```checks
must virtual\s+std::unique_ptr\s*<\s*Shape\s*>\s+do_clone :: Add a private virtual do_clone().
must ShapeHandle\s*\(\s*const\s+ShapeHandle\s*& :: Write a deep-copying copy constructor.
mustnot shared_ptr :: Copies must be independent: don't share the shapes.
```
:::
