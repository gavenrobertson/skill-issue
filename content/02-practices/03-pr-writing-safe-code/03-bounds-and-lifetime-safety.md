---
title: Bounds and Lifetime Safety
summary: Stop indexing out of bounds with range-for, algorithms, std::span, at() and hardened library modes, and stop using dead objects - dangling references, views and iterators, iterator invalidation, and pointers that silently stop pointing where you think.
---

## Bounds safety

Out-of-bounds reads and writes are the single most exploited class of C++ bugs. The cures, from best to
last resort:

1. **Don't index at all.** Range-for and algorithms can't go out of bounds:

```cpp
for (const auto& order : orders) total += order.amount;               // instead of for (int i = 0; i <= n; ...)
const auto it = std::ranges::find(orders, id, &Order::id);            // instead of a search loop
std::ranges::transform(in, std::back_inserter(out), normalize);       // output grows as needed
```

2. **Pass ranges as `std::span`**, not pointer + length (I.13). The size travels with the pointer, and
   `first(n)`, `last(n)` and `subspan(offset, count)` slice without arithmetic you can get wrong.
3. **Use `.at(i)` when an index comes from outside** (user input, a file, the network). It throws
   `std::out_of_range` instead of reading garbage.
4. **Turn on a hardened standard library** in debug and test builds, and increasingly in production:
   - libstdc++ (GCC): `-D_GLIBCXX_ASSERTIONS` makes `operator[]`, `front()`, `back()`, `pop_back()` and
     many more check their preconditions and abort with a message. Cheap enough that several Linux
     distributions build their packages with it.
   - libc++ (Clang): `-D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_FAST` (or `_EXTENSIVE`, `_DEBUG`).
   - MSVC: `_CONTAINER_DEBUG_LEVEL` / checked iterators.
   - C++26 standardizes this as the **hardened standard library**.

```cpp run
#include <iostream>
#include <span>
#include <stdexcept>
#include <vector>

int sum(std::span<const int> values) {
    int total = 0;
    for (int v : values) total += v;
    return total;
}

int main() {
    const std::vector<int> v{1, 2, 3, 4, 5, 6};
    std::cout << sum(v) << ' ' << sum(std::span(v).first(2)) << ' ' << sum(std::span(v).subspan(4))
              << '\n';
    try {
        std::cout << v.at(6) << '\n';
    } catch (const std::out_of_range&) {
        std::cout << "index 6 is out of range\n";
    }
}
```

```output
21 3 11
index 6 is out of range
```

> **Note:** `std::span::operator[]` is unchecked (C++26 adds `.at()` to span). Its main value is keeping
> pointer and size together so loops and slices are right by construction.

## Lifetime safety

A **dangling** reference, pointer, iterator or view refers to an object that no longer exists. Using it
is undefined behavior, and the symptom is often "works on my machine". The common shapes:

```cpp
// 1. Returning a reference or pointer to a local
const std::string& name() {
    std::string n = "ada";
    return n;                       // n dies here; GCC warns: -Wreturn-local-addr
}

// 2. A view of a temporary
std::string_view sv = std::string("hello") + " world";   // the temporary string dies at the ;
std::span<const int> s = std::vector<int>{1, 2, 3};      // same with span

// 3. Storing a view in a member that outlives the viewed object
struct Request {
    std::string_view path;          // whose string is this, and how long does it live?
};

// 4. A lambda capturing locals by reference, called later
std::function<int()> make_counter() {
    int count = 0;
    return [&count] { return ++count; };   // count is dead when the lambda runs
}

// 5. Range-for over a member of a temporary (fixed in C++23 by P2718)
for (int x : make_config().values()) { }   // C++20: make_config()'s result dies before the loop
```

Rules of thumb that prevent almost all of these:

- **Return by value.** It's cheap (move semantics, copy elision) and can't dangle.
- **Views (`string_view`, `span`, ranges views) are for parameters and short-lived locals,** not for
  members or return values, unless the function obviously returns a view *into its argument* (like
  `std::string_view::substr`).
- **Lambdas that escape the current scope capture by value** (F.53).
- GCC 13+ warns about some of these with `-Wdangling-reference`; Clang has `-Wdangling` and
  `[[clang::lifetimebound]]`; AddressSanitizer catches the rest at run time.

## Iterator invalidation

Modifying a container can invalidate iterators, pointers and references to its elements. Each container
documents exactly when:

| Container | `push_back`/`insert` | `erase` |
| --- | --- | --- |
| `std::vector`, `std::string` | **all** invalidated if it reallocates; otherwise those at/after the insertion point | at/after the erased element |
| `std::deque` | all iterators (references stay valid at the ends) | all, unless erasing at an end |
| `std::list`, `std::map`, `std::set` | none | only the erased element |
| `std::unordered_map`/`set` | all iterators on rehash (references stay valid) | only the erased element |

Two everyday traps and their fixes:

```cpp
// Trap 1: a reference to an element, then push_back
std::vector<Order> orders = load();
Order& first = orders.front();
orders.push_back(extra);         // may reallocate: first now dangles
first.status = Status::shipped;  // UB

// Trap 2: erasing while iterating
for (auto it = v.begin(); it != v.end(); ++it)
    if (bad(*it)) v.erase(it);   // it is invalid after erase; ++it is UB

// Fixes
std::erase_if(v, bad);                          // C++20: one line, linear time
for (auto it = v.begin(); it != v.end();)      // or use erase's return value
    it = bad(*it) ? v.erase(it) : std::next(it);
```

A subtler relative of invalidation needs no UB at all: a pointer into a `vector` keeps pointing at the
same **slot**, not the same **element**. After `std::sort`, `erase` or `insert`, it may point at a
different object, still alive, so no tool will complain. When elements need stable identities, store
**IDs or indices into a stable container**, or use node-based containers or `std::unique_ptr` elements.

:::quiz
Which of these are dangling (undefined behavior to use)?

- [x] `std::string_view s = std::string("abc");` and then `std::cout << s;`
- [ ] `std::string_view s = "abc";` and then `std::cout << s;`
- [x] `int& r = v[0]; v.push_back(1); r = 5;` (where the push_back reallocates)
- [ ] `std::list<int> l{1, 2}; int& r = l.front(); l.push_back(3); r = 5;`

A string literal lives for the whole program, so viewing it is fine; the `std::string` temporary dies at
the end of the statement. `std::list` never invalidates references to other elements on insertion; a
reallocating `vector` invalidates them all.
:::

:::quiz
`for (std::size_t i = 0; i < v.size(); ++i) if (v[i] < 0) v.erase(v.begin() + i);` removes negatives from
`{-1, -2, 3}`. What is left?

- [ ] `{3}`
- [x] `{-2, 3}`
- [ ] `{-1, 3}`
- [ ] It's undefined behavior.

After erasing `-1` at index 0, `-2` moves to index 0, but `i` becomes 1 and skips it. Every erase in an
index loop skips the next element. No UB here, just a wrong answer: use `std::erase_if`.
:::

## Exercises

:::exercise Slice with a span {easy}
`average(const double* data, int n)` takes a pointer and a count. The caller computes the "second half"
as `average(v.data() + n / 2, n / 2)`, which silently drops the last element when `n` is odd.

Change `average` to take a `std::span<const double>`, and compute the second half with
`subspan` so it is correct by construction. The second half starts at index `n / 2` and runs to the end.

**Input:** decimal readings until the end of input.
**Output:** `all: A` and `second half: B` with two decimals, or `no data` for empty input.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

double average(const double* data, int n) {
    double sum = 0;
    for (int i = 0; i < n; ++i) sum += data[i];
    return sum / n;
}

int main() {
    std::vector<double> v;
    double x;
    while (std::cin >> x) v.push_back(x);
    if (v.empty()) {
        std::cout << "no data\n";
        return 0;
    }
    const int n = static_cast<int>(v.size());
    std::cout << std::fixed << std::setprecision(2);
    std::cout << "all: " << average(v.data(), n) << '\n';
    std::cout << "second half: " << average(v.data() + n / 2, n / 2) << '\n';
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <numeric>
#include <span>
#include <vector>

double average(std::span<const double> values) {
    const double sum = std::accumulate(values.begin(), values.end(), 0.0);
    return sum / static_cast<double>(values.size());
}

int main() {
    std::vector<double> v;
    double x;
    while (std::cin >> x) v.push_back(x);
    if (v.empty()) {
        std::cout << "no data\n";
        return 0;
    }
    const std::span<const double> all(v);
    std::cout << std::fixed << std::setprecision(2);
    std::cout << "all: " << average(all) << '\n';
    std::cout << "second half: " << average(all.subspan(all.size() / 2)) << '\n';
}
```

```hint
`std::span<const double> all(v);` then `all.subspan(all.size() / 2)` is "from the middle to the end",
whatever the parity of the size.
```

```stdin
1 2 3 4
```

```expected
all: 2.50
second half: 3.50
```

```stdin
1 2 3 4 5
```

```expected
all: 3.00
second half: 4.00
```

```stdin
7
```

```expected hidden
all: 7.00
second half: 7.00
```

```checks
must std::span :: Take a std::span<const double>.
mustnot const\s+double\s*\* :: No pointer parameter.
must \bsubspan\b :: Slice with subspan.
```
:::

:::exercise Erase without skipping {medium}
A sensor log removes invalid readings (negative values) with an index loop that calls `erase`. Every
erase shifts the next element into the current index, which the loop then skips, so consecutive invalid
readings survive.

Fix it with C++20's `std::erase_if`, which also reports how many elements it removed.

**Input:** integers until the end of input.
**Output:** the remaining readings separated by spaces on one line (an empty line if none remain), then
`removed: N`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    std::vector<int> readings;
    int r;
    while (std::cin >> r) readings.push_back(r);
    std::size_t removed = 0;
    for (std::size_t i = 0; i < readings.size(); ++i) {
        if (readings[i] < 0) {
            readings.erase(readings.begin() + static_cast<long>(i));
            ++removed;
        }
    }
    for (std::size_t i = 0; i < readings.size(); ++i) std::cout << (i ? " " : "") << readings[i];
    std::cout << "\nremoved: " << removed << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    std::vector<int> readings;
    int r;
    while (std::cin >> r) readings.push_back(r);
    const auto removed = std::erase_if(readings, [](int value) { return value < 0; });
    bool first = true;
    for (int value : readings) {
        std::cout << (first ? "" : " ") << value;
        first = false;
    }
    std::cout << "\nremoved: " << removed << '\n';
}
```

```hint
`std::erase_if(container, predicate)` (C++20, declared in `<vector>` for vectors) removes every matching
element and returns the number removed.
```

```stdin
5 -1 7 -2 9
```

```expected
5 7 9
removed: 2
```

```stdin
-1 -2 -3 4
```

```expected
4
removed: 3
```

```stdin
-5 -5
```

```expected hidden

removed: 2
```

```checks
must \berase_if\b :: Use std::erase_if.
mustnot \.erase\s*\( :: Let std::erase_if do the erasing.
```
:::

:::exercise IDs, not pointers {medium}
A task tracker records, for each task, which task blocks it. It stores the blocker as a `Task*` into the
`tasks` vector, then **sorts** the vector by priority. Sorting moves the *values* between slots, so each
pointer now points at whatever task landed in that slot. No crash, no sanitizer report: just wrong
answers.

Store the blocker by **ID** instead (tasks are numbered from 1 in input order), and look it up when
printing.

**Input:** a count `n`, then `n` lines `NAME PRIORITY` (task IDs are 1 to `n` in this order), then lines
`TASK_ID BLOCKER_ID` until the end of input.
**Output:** the tasks sorted by priority (highest first, ties by name), one per line: `NAME (P)`, followed
by ` blocked by BLOCKER_NAME` if it has a blocker (if a task is listed several times, the last blocker
wins).

```cpp starter
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    int priority = 0;
    Task* blocker = nullptr;
};

int main() {
    int n = 0;
    std::cin >> n;
    std::vector<Task> tasks(static_cast<std::size_t>(n));
    for (Task& t : tasks) std::cin >> t.name >> t.priority;
    int task_id = 0, blocker_id = 0;
    while (std::cin >> task_id >> blocker_id) {
        tasks[static_cast<std::size_t>(task_id - 1)].blocker = &tasks[static_cast<std::size_t>(blocker_id - 1)];
    }
    std::sort(tasks.begin(), tasks.end(), [](const Task& a, const Task& b) {
        if (a.priority != b.priority) return a.priority > b.priority;
        return a.name < b.name;
    });
    for (const Task& t : tasks) {
        std::cout << t.name << " (" << t.priority << ")";
        if (t.blocker) std::cout << " blocked by " << t.blocker->name;
        std::cout << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Task {
    int id = 0;
    std::string name;
    int priority = 0;
    int blocker_id = 0;   // 0 = not blocked
};

int main() {
    int n = 0;
    std::cin >> n;
    std::vector<Task> tasks;
    std::map<int, std::string> names_by_id;
    for (int id = 1; id <= n; ++id) {
        Task t;
        t.id = id;
        std::cin >> t.name >> t.priority;
        names_by_id[id] = t.name;
        tasks.push_back(t);
    }
    int task_id = 0, blocker_id = 0;
    while (std::cin >> task_id >> blocker_id) {
        tasks.at(static_cast<std::size_t>(task_id - 1)).blocker_id = blocker_id;
    }
    std::sort(tasks.begin(), tasks.end(), [](const Task& a, const Task& b) {
        if (a.priority != b.priority) return a.priority > b.priority;
        return a.name < b.name;
    });
    for (const Task& t : tasks) {
        std::cout << t.name << " (" << t.priority << ")";
        if (t.blocker_id != 0) std::cout << " blocked by " << names_by_id.at(t.blocker_id);
        std::cout << '\n';
    }
}
```

```hint
Before sorting, `tasks[id - 1]` is the task with that ID, so you can still record blockers by index. Keep
a separate `std::map<int, std::string>` (or a copy of the names in input order) for the lookup after
sorting.
```

```stdin
3
deploy 1
test 5
build 9
1 2
2 3
```

```expected
build (9)
test (5) blocked by build
deploy (1) blocked by test
```

```stdin
2
alpha 1
beta 1
```

```expected
alpha (1)
beta (1)
```

```stdin
4
docs 2
api 7
db 7
ui 3
4 2
4 3
1 4
```

```expected hidden
api (7)
db (7)
ui (3) blocked by db
docs (2) blocked by ui
```

```checks
mustnot Task\s*\* :: Don't store pointers into the vector.
```
:::
