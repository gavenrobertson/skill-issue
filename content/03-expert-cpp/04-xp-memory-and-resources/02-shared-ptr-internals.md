---
title: shared_ptr Internals
summary: The control block and its two counts, make_shared versus new, type-erased deleters, the aliasing constructor, enable_shared_from_this, weak_ptr for observers, caches and breaking cycles, and what is and isn't thread-safe.
---

## Two pointers and a control block

A `std::shared_ptr<T>` object holds **two** pointers:

- the **stored pointer**, returned by `get()` and used by `*` and `->`;
- a pointer to a **control block**, a separate heap object shared by every `shared_ptr` and `weak_ptr`
  that co-own the object.

```
 shared_ptr p1        shared_ptr p2         weak_ptr w
+-----------+        +-----------+        +-----------+
| ptr  -----+---+    | ptr  -----+--+     | ptr       |
| ctrl -----+-+ |    | ctrl -----+-+|     | ctrl -----+--+
+-----------+ | |    +-----------+ ||     +-----------+  |
              v v                  vv                    v
        +--------------------------------------------------+       +--------+
        | control block: strong count = 2, weak count = 1  |       | Widget |
        |   deleter, allocator, (pointer to the Widget)    |  ...  |        |
        +--------------------------------------------------+       +--------+
```

The **strong count** is the number of `shared_ptr`s. When it drops to zero, the **object** is destroyed
(the deleter runs). The **weak count** is the number of `weak_ptr`s (plus one while any strong reference
exists). When both reach zero, the **control block** itself is freed. Copying a `shared_ptr` increments
the strong count **atomically**, which is why copies are not free: pass `const std::shared_ptr<T>&` (or
just `T&`) to functions that don't need to share ownership.

### `make_shared` versus `new`

`std::shared_ptr<T>(new T)` makes two allocations: the object, then the control block.
`std::make_shared<T>()` makes **one**, placing the object inside the control block:

```cpp run
#include <cstdlib>
#include <iostream>
#include <memory>
#include <new>

static int allocations = 0;
[[gnu::noinline]] void* operator new(std::size_t n) {
    ++allocations;
    if (void* p = std::malloc(n ? n : 1)) return p;
    throw std::bad_alloc{};
}
[[gnu::noinline]] void operator delete(void* p) noexcept { std::free(p); }
[[gnu::noinline]] void operator delete(void* p, std::size_t) noexcept { std::free(p); }

struct Widget { int a = 1, b = 2; };

int main() {
    int before = allocations;
    std::shared_ptr<Widget> p1(new Widget);
    std::cout << "shared_ptr(new Widget): " << allocations - before << " allocations\n";
    before = allocations;
    auto p2 = std::make_shared<Widget>();
    std::cout << "make_shared<Widget>():  " << allocations - before << " allocation\n";
    before = allocations;
    auto p3 = p2;
    std::weak_ptr<Widget> w = p2;
    std::cout << "copies and weak_ptrs:   " << allocations - before << " allocations, use_count " << p2.use_count() << '\n';
}
```

```output
shared_ptr(new Widget): 2 allocations
make_shared<Widget>():  1 allocation
copies and weak_ptrs:   0 allocations, use_count 2
```

One allocation is faster and has better locality, so `make_shared` is the default. It has one subtle
downside: since the object lives **inside** the control block, its memory can't be returned until the
last `weak_ptr` is gone too. The object is *destroyed* when the strong count hits zero, but a large
object's bytes stay allocated as long as any `weak_ptr` remembers the block. For big objects observed by
long-lived `weak_ptr`s, `std::shared_ptr<T>(new T)` frees the object's memory earlier. (`make_shared`
also can't use a custom deleter, and before C++20 couldn't create arrays.)

### The deleter is type-erased

Unlike `unique_ptr<T, D>`, the deleter of a `shared_ptr` is **not part of its type**: it lives in the
control block, and the control block is type-erased (a small class hierarchy inside the library, just
like module 3's concept/model). So `shared_ptr`s with different deleters are the same type and can share
a container:

```cpp
std::shared_ptr<std::FILE> log(std::fopen("log.txt", "w"), [](std::FILE* f) { if (f) std::fclose(f); });
std::shared_ptr<std::FILE> out(stdout, [](std::FILE*) {});   // non-owning: a no-op deleter
std::vector<std::shared_ptr<std::FILE>> files = {log, out};
```

The control block also remembers the **original** type. A `std::shared_ptr<Base>` created from
`std::make_shared<Derived>()` calls `~Derived()` even if `Base`'s destructor isn't virtual, and even
`std::shared_ptr<void>` destroys its object correctly. (Don't rely on it: give polymorphic bases a virtual
destructor anyway.)

## The aliasing constructor

The two pointers inside a `shared_ptr` are independent. The **aliasing constructor**
`std::shared_ptr<U>(const std::shared_ptr<T>& owner, U* ptr)` creates a `shared_ptr` that **shares
ownership** with `owner` (same control block, strong count + 1) but **points** at something else,
usually a member or element of the owned object:

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Config {
    std::string name = "prod";
    std::vector<int> ports = {80, 443};
    ~Config() { std::cout << "~Config\n"; }
};

int main() {
    auto cfg = std::make_shared<Config>();
    std::shared_ptr<std::string> name(cfg, &cfg->name);    // points at a member, owns the whole Config
    std::shared_ptr<int> port(cfg, &cfg->ports[1]);
    std::cout << *name << ' ' << *port << " use_count " << cfg.use_count() << '\n';

    cfg.reset();                                            // the Config stays alive...
    std::cout << "after reset: " << *name << ", use_count " << name.use_count() << '\n';
    name.reset();
    port.reset();                                           // ...until the last alias is gone
    std::cout << "done\n";
}
```

```output
prod 443 use_count 3
after reset: prod, use_count 2
~Config
done
```

Typical uses: handing out a pointer to a sub-object while keeping the whole alive (a node of a parsed
document, a column of a shared table), and `std::static_pointer_cast`/`dynamic_pointer_cast`, which are
just the aliasing constructor with a converted pointer.

## `enable_shared_from_this`

An object managed by `shared_ptr` sometimes needs a `shared_ptr` to **itself**, for example to register
itself as a callback target that must stay alive. Writing `std::shared_ptr<T>(this)` is a classic bug:
it creates a **second** control block, so the object will be deleted twice.

```cpp
struct Session {
    void start() { server.register_handler(std::shared_ptr<Session>(this)); }   // BUG: second owner group
};
```

Deriving from `std::enable_shared_from_this<T>` stores a `weak_ptr` to the object inside it, filled in
automatically when the first `shared_ptr` takes ownership. `shared_from_this()` then returns a
`shared_ptr` that joins the **existing** group:

```cpp run
#include <iostream>
#include <memory>

struct Node : std::enable_shared_from_this<Node> {
    std::shared_ptr<Node> self() { return shared_from_this(); }
};

int main() {
    auto n = std::make_shared<Node>();
    auto again = n->self();
    std::cout << n.use_count() << '\n';                     // 2: one control block

    Node local;                                             // not owned by any shared_ptr
    try { auto bad = local.self(); } catch (const std::bad_weak_ptr& e) { std::cout << "bad_weak_ptr: " << e.what() << '\n'; }
    std::cout << std::boolalpha << local.weak_from_this().expired() << '\n';
}
```

```output
2
bad_weak_ptr: bad_weak_ptr
true
```

Since C++17, `shared_from_this()` on an object that isn't owned by a `shared_ptr` throws
`std::bad_weak_ptr`; `weak_from_this()` returns an empty `weak_ptr` instead. Calling either in the
constructor doesn't work yet (no `shared_ptr` owns the object until construction finishes), which is why
such classes often have a private constructor and a static `create()` factory returning `make_shared`.

## `weak_ptr`: observing without owning

A `std::weak_ptr` refers to an object managed by `shared_ptr` without keeping it alive. You can't use it
directly; you ask for a `shared_ptr` with `lock()`, which returns an empty `shared_ptr` if the object is
already gone. `expired()` checks without locking (but the answer can be stale by the time you act on it
in multithreaded code, so prefer `if (auto sp = w.lock())`).

Three classic uses:

1. **Observers**: a subject keeps `weak_ptr`s to its listeners, so a listener being destroyed doesn't
   need to unregister, and the subject skips (and prunes) expired ones.
2. **Caches**: a cache maps keys to `weak_ptr`s. While anyone uses the resource, lookups share it; once
   everyone lets go, it's freed, and the next lookup reloads it. The cache never keeps anything alive by
   itself.
3. **Breaking cycles**: two objects holding `shared_ptr`s to each other never reach a strong count of zero,
   so neither is ever destroyed (a leak). Make one direction (typically child-to-parent, or
   back-pointers in general) a `weak_ptr`:

```cpp
struct Parent { std::vector<std::shared_ptr<Child>> children; };
struct Child  { std::weak_ptr<Parent> parent; };   // a shared_ptr here would form a cycle
```

## Thread safety, precisely

- The **control block** is thread-safe: copying, assigning and destroying *different* `shared_ptr`
  objects that share ownership, from different threads, is fine. Counts are updated atomically.
- A single `shared_ptr` **object** is not: two threads assigning to the same `shared_ptr` variable is a
  data race (use `std::atomic<std::shared_ptr<T>>`, C++20, for that).
- The **pointee** is not protected at all: `shared_ptr<T>` doesn't make `T` thread-safe.

:::quiz
`auto p = std::make_shared<Big>(); std::weak_ptr<Big> w = p; p.reset();` What has happened now?

- [ ] nothing: `w` keeps the `Big` alive
- [x] the `Big` has been destroyed, but the memory block holding it is still allocated
- [ ] the `Big` and its memory have both been released
- [ ] `w.lock()` returns a valid pointer to the destroyed object

The strong count hit zero, so `~Big` ran. With `make_shared`, the object's storage is part of the control
block, which must live until the weak count is zero too, so the bytes are freed only when `w` goes away.
`w.lock()` returns an empty `shared_ptr`.
:::

:::quiz
`std::shared_ptr<int> a = std::make_shared<int>(1);` Which of these create a **second, independent**
control block (and therefore a double delete later)?

- [ ] `std::shared_ptr<int> b = a;`
- [x] `std::shared_ptr<int> c(a.get());`
- [ ] `std::shared_ptr<void> d = a;`
- [ ] `std::shared_ptr<int> e(a, a.get());`

Constructing a `shared_ptr` from a raw pointer always starts a new ownership group. Copying (even to
`shared_ptr<void>`) and the aliasing constructor share `a`'s control block.
:::

:::exercise Observers with weak_ptr {easy}
A `Subject` notifies its observers, but must not keep them alive. Write it with
`std::vector<std::weak_ptr<Observer>>`:

- `void attach(const std::shared_ptr<Observer>&)`;
- `int notify(const std::string& msg)`: calls `on_event(msg)` on every **live** observer in attach order,
  removes expired entries, and returns how many were notified;
- `std::size_t size() const`: entries currently stored (including not-yet-pruned expired ones).

`main` (given) keeps observers in a `std::map<std::string, std::shared_ptr<Observer>>`: `new NAME`
creates and attaches one, `drop NAME` erases it from the map (destroying it), `notify MSG` notifies and
prints `notified N`, `size` prints `stored N`.

```cpp starter
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

struct Observer {
    std::string name;
    explicit Observer(std::string n) : name(std::move(n)) {}
    ~Observer() { std::cout << "(" << name << " destroyed)\n"; }
    void on_event(const std::string& msg) const { std::cout << name << " got " << msg << '\n'; }
};

class Subject {
    std::vector<std::shared_ptr<Observer>> observers_;   // TODO: this keeps them alive
public:
    void attach(const std::shared_ptr<Observer>& o) { observers_.push_back(o); }
    int notify(const std::string& msg) {
        for (const auto& o : observers_) o->on_event(msg);
        return static_cast<int>(observers_.size());
    }
    std::size_t size() const { return observers_.size(); }
};

int main() {
    Subject subject;
    std::map<std::string, std::shared_ptr<Observer>> live;
    std::string cmd, arg;
    while (std::cin >> cmd) {
        if (cmd == "new") {
            std::cin >> arg;
            auto o = std::make_shared<Observer>(arg);
            subject.attach(o);
            live[arg] = o;
        } else if (cmd == "drop") {
            std::cin >> arg;
            live.erase(arg);
        } else if (cmd == "notify") {
            std::cin >> arg;
            int n = subject.notify(arg);
            std::cout << "notified " << n << '\n';
        } else if (cmd == "size") {
            std::cout << "stored " << subject.size() << '\n';
        }
    }
    std::cout << "end\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

struct Observer {
    std::string name;
    explicit Observer(std::string n) : name(std::move(n)) {}
    ~Observer() { std::cout << "(" << name << " destroyed)\n"; }
    void on_event(const std::string& msg) const { std::cout << name << " got " << msg << '\n'; }
};

class Subject {
    std::vector<std::weak_ptr<Observer>> observers_;
public:
    void attach(const std::shared_ptr<Observer>& o) { observers_.push_back(o); }
    int notify(const std::string& msg) {
        int n = 0;
        for (const auto& w : observers_) {
            if (auto o = w.lock()) {
                o->on_event(msg);
                ++n;
            }
        }
        std::erase_if(observers_, [](const std::weak_ptr<Observer>& w) { return w.expired(); });
        return n;
    }
    std::size_t size() const { return observers_.size(); }
};

int main() {
    Subject subject;
    std::map<std::string, std::shared_ptr<Observer>> live;
    std::string cmd, arg;
    while (std::cin >> cmd) {
        if (cmd == "new") {
            std::cin >> arg;
            auto o = std::make_shared<Observer>(arg);
            subject.attach(o);
            live[arg] = o;
        } else if (cmd == "drop") {
            std::cin >> arg;
            live.erase(arg);
        } else if (cmd == "notify") {
            std::cin >> arg;
            int n = subject.notify(arg);
            std::cout << "notified " << n << '\n';
        } else if (cmd == "size") {
            std::cout << "stored " << subject.size() << '\n';
        }
    }
    std::cout << "end\n";
}
```

```hint
`if (auto o = w.lock())` gives you a temporary `shared_ptr` that keeps the observer alive during the
call, or an empty pointer if it's already gone.
```

```hint
Prune with `std::erase_if(observers_, [](const auto& w) { return w.expired(); });` after the loop.
```

```stdin
new ann
new bob
notify hi
drop ann
size
notify bye
size
```

```expected
ann got hi
bob got hi
notified 2
(ann destroyed)
stored 2
bob got bye
notified 1
stored 1
end
(bob destroyed)
```

```stdin
notify nobody
new x
drop x
new y
new z
size
notify ping
size
drop z
drop y
notify last
```

```expected hidden
notified 0
(x destroyed)
stored 3
y got ping
z got ping
notified 2
stored 2
(z destroyed)
(y destroyed)
notified 0
end
```

```checks
must weak_ptr\s*<\s*Observer\s*> :: Store std::weak_ptr<Observer>.
must lock\s*\(\s*\) :: Use lock() to get a usable pointer.
```
:::

:::exercise Pointers into a shared document {medium}
A `Document` holds a title and a list of `Section`s. Callers often need just one section, but the
section must stay valid even if everyone else lets go of the document. Write

```cpp
std::shared_ptr<const Section> section(const std::shared_ptr<const Document>& doc, std::size_t i);
std::shared_ptr<const std::string> title(const std::shared_ptr<const Document>& doc);
```

using the **aliasing constructor**: the returned pointers point **into** the document and keep the whole
document alive. Return an empty pointer when `i` is out of range.

`main` (given) builds a document from the input (`title WORD`, then `section HEADING` lines, until
`end`), then runs commands: `take I` (store `section(doc, I)` in a list and print its heading, or
`no section I`), `title` (store the title pointer, print it), `count` (print `doc.use_count()` and whether
`doc` is still set), `release` (`doc.reset()`), `show` (print every stored heading/title, in order). The
document prints `(document destroyed)` from its destructor.

```cpp starter
#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Section { std::string heading; };

struct Document {
    std::string title;
    std::vector<Section> sections;
    ~Document() { std::cout << "(document destroyed)\n"; }
};

std::shared_ptr<const Section> section(const std::shared_ptr<const Document>& doc, std::size_t i) {
    return std::make_shared<const Section>(doc->sections.at(i));   // TODO: copies, and throws when out of range
}

std::shared_ptr<const std::string> title(const std::shared_ptr<const Document>& doc) {
    return std::make_shared<const std::string>(doc->title);
}

int main() {
    auto d = std::make_shared<Document>();
    std::string kind, word;
    while (std::cin >> kind && kind != "end") {
        std::cin >> word;
        if (kind == "title") d->title = word;
        else d->sections.push_back(Section{word});
    }
    std::shared_ptr<const Document> doc = std::move(d);
    std::vector<std::shared_ptr<const Section>> taken;
    std::shared_ptr<const std::string> kept_title;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "take") {
            std::size_t i;
            std::cin >> i;
            auto s = section(doc, i);
            if (!s) std::cout << "no section " << i << '\n';
            else { std::cout << "took " << s->heading << '\n'; taken.push_back(s); }
        } else if (cmd == "title") {
            kept_title = title(doc);
            std::cout << "title " << *kept_title << '\n';
        } else if (cmd == "count") {
            std::cout << "use_count " << doc.use_count() << '\n';
        } else if (cmd == "release") {
            doc.reset();
            std::cout << "released\n";
        } else if (cmd == "show") {
            for (const auto& s : taken) std::cout << s->heading << ' ';
            if (kept_title) std::cout << '[' << *kept_title << ']';
            std::cout << '\n';
        }
    }
    std::cout << "end\n";
}
```

```cpp solution
#include <iostream>
#include <memory>
#include <string>
#include <vector>

struct Section { std::string heading; };

struct Document {
    std::string title;
    std::vector<Section> sections;
    ~Document() { std::cout << "(document destroyed)\n"; }
};

std::shared_ptr<const Section> section(const std::shared_ptr<const Document>& doc, std::size_t i) {
    if (!doc || i >= doc->sections.size()) return nullptr;
    return std::shared_ptr<const Section>(doc, &doc->sections[i]);   // shares doc's ownership
}

std::shared_ptr<const std::string> title(const std::shared_ptr<const Document>& doc) {
    return std::shared_ptr<const std::string>(doc, &doc->title);
}

int main() {
    auto d = std::make_shared<Document>();
    std::string kind, word;
    while (std::cin >> kind && kind != "end") {
        std::cin >> word;
        if (kind == "title") d->title = word;
        else d->sections.push_back(Section{word});
    }
    std::shared_ptr<const Document> doc = std::move(d);
    std::vector<std::shared_ptr<const Section>> taken;
    std::shared_ptr<const std::string> kept_title;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "take") {
            std::size_t i;
            std::cin >> i;
            auto s = section(doc, i);
            if (!s) std::cout << "no section " << i << '\n';
            else { std::cout << "took " << s->heading << '\n'; taken.push_back(s); }
        } else if (cmd == "title") {
            kept_title = title(doc);
            std::cout << "title " << *kept_title << '\n';
        } else if (cmd == "count") {
            std::cout << "use_count " << doc.use_count() << '\n';
        } else if (cmd == "release") {
            doc.reset();
            std::cout << "released\n";
        } else if (cmd == "show") {
            for (const auto& s : taken) std::cout << s->heading << ' ';
            if (kept_title) std::cout << '[' << *kept_title << ']';
            std::cout << '\n';
        }
    }
    std::cout << "end\n";
}
```

```hint
`std::shared_ptr<const Section>(doc, &doc->sections[i])` shares `doc`'s control block (its use count goes
up) but stores the address of the section. No copy of the section is made.
```

```hint
`main` only calls `take` and `title` while `doc` is set. `use_count()` of an empty `shared_ptr` is 0.
```

```stdin
title Guide
section Intro
section Usage
end
take 1
title
count
release
show
```

```expected
took Usage
title Guide
use_count 3
released
Usage [Guide]
end
(document destroyed)
```

```stdin
title T
section A
end
take 5
take 0
take 0
count
release
count
show
```

```expected hidden
no section 5
took A
took A
use_count 3
released
use_count 0
A A 
end
(document destroyed)
```

```stdin
title Solo
end
count
release
show
```

```expected hidden
use_count 1
(document destroyed)
released

end
```

```checks
must shared_ptr\s*<\s*const\s+Section\s*>\s*\(\s*doc\s*, :: Use the aliasing constructor shared_ptr<const Section>(doc, ...).
mustnot make_shared\s*<\s*const\s+(Section|std::string) :: Don't copy the section or title into a new object.
```
:::

:::exercise A cache that never keeps things alive {medium}
Loading textures is expensive, so a `TextureCache` shares them: `get(name)` returns the cached texture if
someone is still using it, and loads it otherwise. The cache itself must **never** keep a texture alive,
so it stores `std::weak_ptr<Texture>`s in a `std::map<std::string, ...>`.

- `std::shared_ptr<Texture> get(const std::string& name)`: lock the cached entry; if that fails (missing
  or expired), create a new texture (whose constructor prints `load NAME`), cache it and return it;
- `std::size_t live() const`: how many cached entries are currently alive;
- `void purge()`: remove expired entries.

`main` (given) keeps named handles: `use H NAME` (handle `H` = `cache.get(NAME)`), `drop H`, `live`
(print `live N`), `purge` (then print `entries N`), `who H` (print the texture name of `H` and its
`use_count`, or `H empty`).

```cpp starter
#include <iostream>
#include <map>
#include <memory>
#include <string>

struct Texture {
    std::string name;
    explicit Texture(std::string n) : name(std::move(n)) { std::cout << "load " << name << '\n'; }
    ~Texture() { std::cout << "unload " << name << '\n'; }
};

class TextureCache {
public:
    std::shared_ptr<Texture> get(const std::string& name) { return std::make_shared<Texture>(name); }
    std::size_t live() const { return 0; }
    void purge() {}
    std::size_t entries() const { return 0; }
};

int main() {
    TextureCache cache;
    std::map<std::string, std::shared_ptr<Texture>> handles;
    std::string cmd, h, name;
    while (std::cin >> cmd) {
        if (cmd == "use") { std::cin >> h >> name; handles[h] = cache.get(name); }
        else if (cmd == "drop") { std::cin >> h; handles.erase(h); }
        else if (cmd == "live") std::cout << "live " << cache.live() << '\n';
        else if (cmd == "purge") { cache.purge(); std::cout << "entries " << cache.entries() << '\n'; }
        else if (cmd == "who") {
            std::cin >> h;
            auto it = handles.find(h);
            if (it == handles.end()) std::cout << h << " empty\n";
            else std::cout << h << " -> " << it->second->name << " (use_count " << it->second.use_count() << ")\n";
        }
    }
    std::cout << "end\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <memory>
#include <string>

struct Texture {
    std::string name;
    explicit Texture(std::string n) : name(std::move(n)) { std::cout << "load " << name << '\n'; }
    ~Texture() { std::cout << "unload " << name << '\n'; }
};

class TextureCache {
    std::map<std::string, std::weak_ptr<Texture>> cache_;
public:
    std::shared_ptr<Texture> get(const std::string& name) {
        std::weak_ptr<Texture>& slot = cache_[name];
        if (auto t = slot.lock()) return t;
        auto t = std::make_shared<Texture>(name);
        slot = t;
        return t;
    }
    std::size_t live() const {
        std::size_t n = 0;
        for (const auto& [name, w] : cache_) n += !w.expired();
        return n;
    }
    void purge() {
        std::erase_if(cache_, [](const auto& kv) { return kv.second.expired(); });
    }
    std::size_t entries() const { return cache_.size(); }
};

int main() {
    TextureCache cache;
    std::map<std::string, std::shared_ptr<Texture>> handles;
    std::string cmd, h, name;
    while (std::cin >> cmd) {
        if (cmd == "use") { std::cin >> h >> name; handles[h] = cache.get(name); }
        else if (cmd == "drop") { std::cin >> h; handles.erase(h); }
        else if (cmd == "live") std::cout << "live " << cache.live() << '\n';
        else if (cmd == "purge") { cache.purge(); std::cout << "entries " << cache.entries() << '\n'; }
        else if (cmd == "who") {
            std::cin >> h;
            auto it = handles.find(h);
            if (it == handles.end()) std::cout << h << " empty\n";
            else std::cout << h << " -> " << it->second->name << " (use_count " << it->second.use_count() << ")\n";
        }
    }
    std::cout << "end\n";
}
```

```hint
`cache_[name].lock()` returns the texture if it's still alive. Otherwise create it with `make_shared`,
store it into the `weak_ptr` slot, and return the `shared_ptr`.
```

```hint
Reassigning a handle (`use a grass` when `a` already holds `stone`) releases the old texture. If that was
its last user, it unloads right there, **after** the new one was obtained.
```

```stdin
use a grass
use b grass
who a
drop a
drop b
use c grass
live
```

```expected
load grass
a -> grass (use_count 2)
unload grass
load grass
live 1
end
unload grass
```

```stdin
use a stone
use b water
use a water
live
purge
who a
use a sand
drop b
live
purge
who b
```

```expected hidden
load stone
load water
unload stone
live 1
entries 1
a -> water (use_count 2)
load sand
unload water
live 1
entries 1
b empty
end
unload sand
```

```checks
must weak_ptr\s*<\s*Texture\s*> :: Cache std::weak_ptr<Texture>, not shared_ptr.
must lock\s*\(\s*\) :: Use lock() to reuse a live texture.
```
:::
