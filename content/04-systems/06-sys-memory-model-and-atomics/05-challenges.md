---
title: "The Memory Model & Atomics: Challenges"
summary: Hard problems on lock-free code and the memory model itself - an SPSC ring buffer, a vector-clock data race detector, an SC versus x86-TSO litmus test explorer, an ABA simulator with tagged heads, and a fair ticket lock built on atomic wait and notify.
---

Two kinds of problems here. Some are real lock-free programs, where correctness depends on choosing the
right memory orders and the output must be identical on every run. The others turn the **theory** into
code: you'll build a tiny data race detector (the algorithm inside ThreadSanitizer), a model checker that
enumerates every behavior of a litmus test on sequentially consistent and on x86 hardware, and a
simulator that shows the ABA problem step by step. Writing the model is the best way to really learn it.

## Warm-up: predict the output

:::quiz
Both threads run at the same time; `x` and `y` are `std::atomic<int>` starting at 0. Which final values
of `(a, b)` are possible?

```cpp
// Thread 1                                   // Thread 2
x.store(1, std::memory_order_relaxed);         int a = y.load(std::memory_order_acquire);
y.store(1, std::memory_order_release);         int b = x.load(std::memory_order_relaxed);
```

- [x] `a == 0, b == 0`
- [x] `a == 0, b == 1`
- [ ] `a == 1, b == 0`
- [x] `a == 1, b == 1`

If `a == 1`, the acquire load read the value of the release store, so the relaxed store to `x` (sequenced
before the release) happens before the load of `x`: `b` must be 1. If `a == 0` there is no
synchronization, so `b` can be either value. The relaxed operations on `x` are fine; the release/acquire
pair on `y` carries them.
:::

:::quiz
A "lock" is implemented as `while (locked.exchange(true, std::memory_order_relaxed)) {}` and
`locked.store(false, std::memory_order_relaxed)`. Is it correct for protecting a plain `int counter`?

- [ ] Yes: `exchange` is atomic, so only one thread can be inside at a time.
- [x] No: mutual exclusion holds, but without acquire/release the counter updates race (the increments aren't ordered between threads).
- [ ] No: `exchange` can't be used for locks, only `compare_exchange`.
- [ ] Yes, on x86 and on every other CPU.

Atomicity of the flag gives mutual exclusion, but **visibility** needs a happens-before edge from one
critical section to the next. That needs a release in `unlock` and an acquire in `lock`. With relaxed
both, accesses to `counter` in different critical sections are unordered: a data race, so undefined
behavior, regardless of what x86 happens to do.
:::

## Problems

:::exercise SPSC ring buffer {hard}
Implement a single-producer/single-consumer ring buffer of `long long` with a **runtime** power-of-two
capacity, using only atomics (no mutex, no condition variable): two monotonically increasing index
counters, release stores to publish, acquire loads to observe. Bonus (not checked, but it's what fast
implementations do): each side caches the other side's index and only reloads it when the queue looks
full or empty.

A producer thread pushes `n` values (retrying with `std::this_thread::yield()` while full), a consumer
thread pops them (yielding while empty) and computes, **in pop order**:

- `count` and `sum` of the values,
- `hash`: start at 0; for each value `v`, `hash = hash * 1000003 + v`, computed in `std::uint64_t`
  (wrapping; convert `v` with `static_cast<std::uint64_t>`). The hash detects lost, duplicated or
  reordered items.

**Input:** `C n mode` where `C` is the capacity (power of two, `1 <= C <= 1024`) and `n >= 0`. If `mode` is
`list`, `n` integers follow. If `mode` is `lcg`, a seed `s` follows and the producer generates the values
itself: `s = s * 6364136223846793005 + 1442695040888963407` (`std::uint64_t`, wrapping), then the value
is `s >> 33`; repeat for each value.
**Output:** `count N`, `sum S`, `hash H`, one per line.

```cpp starter
#include <atomic>
#include <cstdint>
#include <iostream>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <optional>
#include <string>
#include <thread>
#include <vector>

class SpscRing {
public:
    explicit SpscRing(std::size_t capacity) : slots_(capacity), mask_(capacity - 1) {}

    bool try_push(long long v) {   // producer only
        const std::size_t tail = tail_.load(std::memory_order_relaxed);
        if (tail - cached_head_ == slots_.size()) {             // looks full: refresh the cache
            cached_head_ = head_.load(std::memory_order_acquire);
            if (tail - cached_head_ == slots_.size()) return false;
        }
        slots_[tail & mask_] = v;
        tail_.store(tail + 1, std::memory_order_release);
        return true;
    }
    std::optional<long long> try_pop() {   // consumer only
        const std::size_t head = head_.load(std::memory_order_relaxed);
        if (head == cached_tail_) {                              // looks empty: refresh the cache
            cached_tail_ = tail_.load(std::memory_order_acquire);
            if (head == cached_tail_) return std::nullopt;
        }
        const long long v = slots_[head & mask_];
        head_.store(head + 1, std::memory_order_release);
        return v;
    }

private:
    std::vector<long long> slots_;
    std::size_t mask_;
    alignas(64) std::atomic<std::size_t> head_{0};
    std::size_t cached_tail_ = 0;      // consumer's private copy of tail_
    alignas(64) std::atomic<std::size_t> tail_{0};
    std::size_t cached_head_ = 0;      // producer's private copy of head_
};

int main() {
    std::size_t C = 1, n = 0;
    std::string mode;
    std::cin >> C >> n >> mode;
    std::vector<long long> input;
    std::uint64_t state = 0;
    if (mode == "list") {
        input.resize(n);
        for (auto& x : input) std::cin >> x;
    } else {
        std::cin >> state;
    }

    SpscRing ring(C);
    std::size_t count = 0;
    long long sum = 0;
    std::uint64_t hash = 0;
    std::thread consumer([&] {
        while (count < n) {
            if (auto v = ring.try_pop()) {
                ++count;
                sum += *v;
                hash = hash * 1000003u + static_cast<std::uint64_t>(*v);
            } else {
                std::this_thread::yield();
            }
        }
    });
    std::thread producer([&] {
        for (std::size_t i = 0; i < n; ++i) {
            long long v;
            if (mode == "list") {
                v = input[i];
            } else {
                state = state * 6364136223846793005u + 1442695040888963407u;
                v = static_cast<long long>(state >> 33);
            }
            while (!ring.try_push(v)) std::this_thread::yield();
        }
    });
    producer.join();
    consumer.join();
    std::cout << "count " << count << "\nsum " << sum << "\nhash " << hash << '\n';
}
```

```hint
Size check: `tail - head == capacity` means full, `head == tail` means empty. With `std::size_t`
counters that only grow, the subtraction stays correct even across wrap-around.
```

```hint
The producer writes the slot **before** `tail_.store(tail + 1, release)`; the consumer reads the slot
**before** `head_.store(head + 1, release)`. Swap either pair and the other side can see an index that
claims a slot is ready (or free) before it really is.
```

```hint
With capacity 1 every single item needs a handoff. Make sure both loops yield, or a single-core machine
spends whole time slices spinning.
```

```stdin
4 5 list 1 2 3 4 5
```

```expected
count 5
sum 15
hash 16003839205390896819
```

```stdin
1 3 list -1 0 7
```

```expected
count 3
sum 6
hash 18446743073703551614
```

```stdin
8 0 list
```

```expected hidden
count 0
sum 0
hash 0
```

```stdin
16 1000000 lcg 42
```

```expected hidden
count 1000000
sum 1073899187278715
hash 4995369423188681401
```

```stdin
1 50000 lcg 7
```

```expected hidden
count 50000
sum 53887835473483
hash 17685255849819293217
```

```checks
must memory_order_release :: Publish the indices with release stores.
must memory_order_acquire :: Read the other side's index with acquire loads.
mustnot std::mutex|condition_variable :: The ring buffer must be lock-free.
```
:::

:::exercise Vector-clock race detector {hard}
ThreadSanitizer finds data races by tracking happens-before with **vector clocks**. Build a small version
that analyzes a recorded trace.

Each thread `t` has a vector clock `C_t` (one counter per thread), initially `C_t[t] = 1` and all other
entries 0. The synchronization operations update clocks:

| Event | Effect |
| --- | --- |
| `t unlock m` | `L_m = C_t` (copy), then `C_t[t] += 1` |
| `t lock m` | `C_t = max(C_t, L_m)` element-wise (nothing if `m` was never unlocked) |
| `t store a` (release store to atomic `a`) | `S_a = C_t`, then `C_t[t] += 1` |
| `t load a` (acquire load of atomic `a`) | `C_t = max(C_t, S_a)` (nothing if never stored) |
| `t fork u` (thread `t` starts thread `u`) | `C_u = max(C_u, C_t)`, then `C_t[t] += 1` |
| `t join u` (thread `t` joins thread `u`) | `C_t = max(C_t, C_u)`, then `C_u[u] += 1` |

For each **plain** variable `x`, remember for every thread `u` the clock value `C_u[u]` at its last read
`R_x[u]` and last write `W_x[u]` (0 = never). An access by `t` is ordered after `u`'s last write iff
`W_x[u] <= C_t[u]`. So:

- a `t read x` races with thread `u != t` if `W_x[u] > C_t[u]`;
- a `t write x` races with thread `u != t` if `W_x[u] > C_t[u]` or `R_x[u] > C_t[u]`.

When an access races, report the **lowest-numbered** such thread `u` (if both its write and its read are
unordered, report the write), once per access. Then record the access (`R_x[t] = C_t[t]` or
`W_x[t] = C_t[t]`). Variables, mutexes and atomics have separate name spaces.

**Input:** `T` (`1 <= T <= 8`), then events `t op name`, one per line, in the order they happened.
**Output:** for each racing access, `line L: race on x: KIND by u, OP by t` (`L` counts events from 1,
`KIND` is `write` or `read`, `OP` is the current access), then `races R`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <map>
#include <string>
#include <vector>

using Clock = std::vector<unsigned>;

void join_into(Clock& into, const Clock& from) {
    for (std::size_t i = 0; i < into.size(); ++i) into[i] = std::max(into[i], from[i]);
}

struct Shadow {        // per plain variable: epoch of each thread's last read and last write
    Clock reads, writes;
};

int main() {
    std::size_t T = 0;
    std::cin >> T;
    std::vector<Clock> thread_clock(T, Clock(T, 0));
    for (std::size_t t = 0; t < T; ++t) thread_clock[t][t] = 1;

    std::map<std::string, Clock> lock_clock, atomic_clock;
    std::map<std::string, Shadow> vars;
    int races = 0, line = 0;

    std::size_t t;
    std::string op, name;
    while (std::cin >> t >> op >> name) {
        ++line;
        Clock& C = thread_clock[t];
        if (op == "unlock" || op == "store") {          // release: publish my clock, start a new epoch
            auto& target = op == "unlock" ? lock_clock[name] : atomic_clock[name];
            target = C;
            ++C[t];
        } else if (op == "lock" || op == "load") {      // acquire: learn what the releaser knew
            auto& source = op == "lock" ? lock_clock : atomic_clock;
            auto it = source.find(name);
            if (it != source.end()) join_into(C, it->second);
        } else if (op == "fork") {                      // child starts knowing everything parent did
            const std::size_t u = std::stoul(name);
            join_into(thread_clock[u], C);
            ++C[t];
        } else if (op == "join") {                      // parent learns everything child did
            const std::size_t u = std::stoul(name);
            join_into(C, thread_clock[u]);
            ++thread_clock[u][u];
        } else if (op == "read" || op == "write") {
            Shadow& s = vars[name];
            if (s.reads.empty()) s.reads.assign(T, 0), s.writes.assign(T, 0);
            const bool is_write = op == "write";
            for (std::size_t u = 0; u < T; ++u) {
                if (u == t) continue;
                const bool w = s.writes[u] > C[u];                // u's last write not before this access
                const bool r = is_write && s.reads[u] > C[u];     // reads only conflict with writes
                if (w || r) {
                    std::cout << "line " << line << ": race on " << name << ": " << (w ? "write" : "read")
                              << " by " << u << ", " << op << " by " << t << '\n';
                    ++races;
                    break;
                }
            }
            (is_write ? s.writes : s.reads)[t] = C[t];
        }
    }
    std::cout << "races " << races << '\n';
}
```

```hint
Write a helper `join_into(Clock& into, const Clock& from)` that takes the element-wise maximum. Every
acquire-like event is a `join_into`; every release-like event is a copy followed by incrementing your
own entry, so later events of the releasing thread are **not** covered by the published clock.
```

```hint
Reads don't race with reads. When checking a **read**, look only at the other threads' last writes.
```

```stdin
2
0 write data
0 write flag
1 read flag
1 read data
```

```expected
line 3: race on flag: write by 0, read by 1
line 4: race on data: write by 0, read by 1
races 2
```

```stdin
2
0 write data
0 store flag
1 load flag
1 read data
```

```expected
races 0
```

```stdin
3
0 lock m
0 write x
0 unlock m
1 lock m
1 read x
1 write x
1 unlock m
2 read x
```

```expected
line 8: race on x: write by 0, read by 2
races 1
```

```stdin
3
0 write cfg
0 fork 1
0 fork 2
1 read cfg
2 read cfg
1 write a
2 write b
0 join 1
0 join 2
0 read a
0 read b
0 write cfg
```

```expected hidden
races 0
```

```stdin
2
0 read x
1 read x
1 write x
0 write y
1 read y
0 lock m
0 write z
0 unlock m
1 write z
```

```expected hidden
line 3: race on x: read by 0, write by 1
line 5: race on y: write by 0, read by 1
line 9: race on z: write by 0, write by 1
races 3
```

```stdin
4
0 write p
0 store ready
1 load ready
1 read p
1 write q
1 store done
2 load done
2 read q
2 read p
3 read p
3 load ready
3 read p
```

```expected hidden
line 10: race on p: write by 0, read by 3
races 1
```
:::

:::exercise Litmus test explorer: SC versus x86-TSO {hard}
Write a tiny **model checker** that computes every possible outcome of a litmus test under two memory
models, by exhaustively exploring all executions.

A program has up to 3 threads with up to 4 instructions each:

- `st x v`: store the integer `v` to variable `x`;
- `ld x r`: load `x` into register `r` (register names are unique across threads);
- `fence`: a full memory fence (`mfence`).

All variables start at 0. **Sequential consistency (SC):** an execution is any interleaving of the
threads' instructions, and every instruction acts on a single shared memory.

**x86-TSO:** each thread has a FIFO **store buffer**. `st` appends `(x, v)` to the thread's buffer. `ld x`
returns the value of the **newest** buffered store to `x` in the thread's own buffer if there is one, and
the memory value otherwise. At any moment, the **oldest** entry of any non-empty buffer may be written to
memory (a step of its own). `fence` can only execute when its thread's buffer is empty. An execution ends
when every thread has finished and every buffer is empty.

An **outcome** is the final value of every register. Explore all executions (a depth-first search over
states, remembering visited states so it stays fast).

**Input:** for each thread a line `thread`, followed by its instructions, one per line.
**Output:** `SC:`, then each distinct outcome on its own line as two spaces followed by `r=v` pairs
separated by spaces, registers sorted by name (string order), outcomes sorted by their values in that
register order (numerically, lexicographic over the list). A program without loads has one outcome,
printed as `  (none)`. Then the same for `TSO:`. Finally `TSO-only: k`, the number of TSO outcomes that SC
can't produce.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <deque>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Instr {
    std::string op, var, reg;   // st var value | ld var reg | fence
    int value = 0;
};

struct State {
    std::vector<std::size_t> pc;
    std::vector<std::deque<std::pair<std::string, int>>> buffer;   // TSO store buffers (FIFO)
    std::map<std::string, int> memory;
    std::map<std::string, int> regs;
    bool operator<(const State& o) const {
        return std::tie(pc, buffer, memory, regs) < std::tie(o.pc, o.buffer, o.memory, o.regs);
    }
};

std::vector<std::vector<Instr>> prog;
std::set<std::string> reg_names;

int read_mem(const State& s, const std::string& var) {
    auto it = s.memory.find(var);
    return it == s.memory.end() ? 0 : it->second;
}

void explore(const State& s, bool tso, std::set<State>& seen, std::set<std::vector<int>>& outcomes) {
    if (!seen.insert(s).second) return;
    bool any = false;
    for (std::size_t t = 0; t < prog.size(); ++t) {
        // flush the oldest buffered store of thread t (TSO only)
        if (tso && !s.buffer[t].empty()) {
            State n = s;
            auto [var, val] = n.buffer[t].front();
            n.buffer[t].pop_front();
            n.memory[var] = val;
            explore(n, tso, seen, outcomes);
            any = true;
        }
        if (s.pc[t] == prog[t].size()) continue;
        const Instr& in = prog[t][s.pc[t]];
        State n = s;
        if (in.op == "st") {
            if (tso) n.buffer[t].emplace_back(in.var, in.value);
            else n.memory[in.var] = in.value;
        } else if (in.op == "ld") {
            int v = read_mem(n, in.var);
            for (const auto& [var, val] : n.buffer[t])   // newest buffered store to var wins
                if (var == in.var) v = val;
            n.regs[in.reg] = v;
        } else {   // fence: only when my buffer is empty
            if (!n.buffer[t].empty()) continue;
        }
        ++n.pc[t];
        explore(n, tso, seen, outcomes);
        any = true;
    }
    if (!any) {   // all threads done, all buffers empty
        std::vector<int> out;
        for (const auto& r : reg_names) out.push_back(s.regs.count(r) ? s.regs.at(r) : 0);
        outcomes.insert(out);
    }
}

std::set<std::vector<int>> run(bool tso) {
    State s;
    s.pc.assign(prog.size(), 0);
    s.buffer.resize(prog.size());
    std::set<State> seen;
    std::set<std::vector<int>> outcomes;
    explore(s, tso, seen, outcomes);
    return outcomes;
}

void print(const std::string& title, const std::set<std::vector<int>>& outcomes) {
    std::cout << title << '\n';
    for (const auto& o : outcomes) {
        std::cout << ' ';
        if (reg_names.empty()) std::cout << " (none)";
        std::size_t i = 0;
        for (const auto& r : reg_names) std::cout << ' ' << r << '=' << o[i++];
        std::cout << '\n';
    }
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word;
        if (!(in >> word)) continue;
        if (word == "thread") {
            prog.emplace_back();
            continue;
        }
        Instr ins;
        ins.op = word;
        if (word == "st") in >> ins.var >> ins.value;
        else if (word == "ld") {
            in >> ins.var >> ins.reg;
            reg_names.insert(ins.reg);
        }
        prog.back().push_back(ins);
    }
    const auto sc = run(false), tso = run(true);
    print("SC:", sc);
    print("TSO:", tso);
    int extra = 0;
    for (const auto& o : tso) extra += !sc.count(o);
    std::cout << "TSO-only: " << extra << '\n';
}
```

```hint
Represent a state as the program counters, the store buffers, the memory and the registers, and give it
an `operator<` (`std::tie` over the members) so you can keep a `std::set<State>` of visited states.
From each state, the possible steps are: each thread's next instruction, and (TSO only) flushing each
thread's oldest buffered store.
```

```hint
Collect an outcome only in a state where **no** step is possible: every thread at its end and every buffer
empty. A state where only a fence is blocked always has a flush available, so it's never a dead end.
```

```hint
Store registers in a `std::map<std::string, int>` and the outcome as a `std::vector<int>` in sorted
register-name order. A `std::set<std::vector<int>>` then gives you both de-duplication and the required
output order.
```

```stdin
thread
st x 1
ld y r1
thread
st y 1
ld x r2
```

```expected
SC:
  r1=0 r2=1
  r1=1 r2=0
  r1=1 r2=1
TSO:
  r1=0 r2=0
  r1=0 r2=1
  r1=1 r2=0
  r1=1 r2=1
TSO-only: 1
```

```stdin
thread
st x 1
fence
ld y r1
thread
st y 1
fence
ld x r2
```

```expected
SC:
  r1=0 r2=1
  r1=1 r2=0
  r1=1 r2=1
TSO:
  r1=0 r2=1
  r1=1 r2=0
  r1=1 r2=1
TSO-only: 0
```

```stdin
thread
st x 1
ld x r1
ld y r2
thread
st y 1
ld y r3
ld x r4
```

```expected hidden
SC:
  r1=1 r2=0 r3=1 r4=1
  r1=1 r2=1 r3=1 r4=0
  r1=1 r2=1 r3=1 r4=1
TSO:
  r1=1 r2=0 r3=1 r4=0
  r1=1 r2=0 r3=1 r4=1
  r1=1 r2=1 r3=1 r4=0
  r1=1 r2=1 r3=1 r4=1
TSO-only: 1
```

```stdin
thread
st x 1
thread
ld x r1
ld y r2
thread
st y 1
thread
ld y r3
ld x r4
```

```expected hidden
SC:
  r1=0 r2=0 r3=0 r4=0
  r1=0 r2=0 r3=0 r4=1
  r1=0 r2=0 r3=1 r4=0
  r1=0 r2=0 r3=1 r4=1
  r1=0 r2=1 r3=0 r4=0
  r1=0 r2=1 r3=0 r4=1
  r1=0 r2=1 r3=1 r4=0
  r1=0 r2=1 r3=1 r4=1
  r1=1 r2=0 r3=0 r4=0
  r1=1 r2=0 r3=0 r4=1
  r1=1 r2=0 r3=1 r4=1
  r1=1 r2=1 r3=0 r4=0
  r1=1 r2=1 r3=0 r4=1
  r1=1 r2=1 r3=1 r4=0
  r1=1 r2=1 r3=1 r4=1
TSO:
  r1=0 r2=0 r3=0 r4=0
  r1=0 r2=0 r3=0 r4=1
  r1=0 r2=0 r3=1 r4=0
  r1=0 r2=0 r3=1 r4=1
  r1=0 r2=1 r3=0 r4=0
  r1=0 r2=1 r3=0 r4=1
  r1=0 r2=1 r3=1 r4=0
  r1=0 r2=1 r3=1 r4=1
  r1=1 r2=0 r3=0 r4=0
  r1=1 r2=0 r3=0 r4=1
  r1=1 r2=0 r3=1 r4=1
  r1=1 r2=1 r3=0 r4=0
  r1=1 r2=1 r3=0 r4=1
  r1=1 r2=1 r3=1 r4=0
  r1=1 r2=1 r3=1 r4=1
TSO-only: 0
```

```stdin
thread
st x 1
st x 2
ld x r1
thread
ld x r2
ld x r3
```

```expected hidden
SC:
  r1=2 r2=0 r3=0
  r1=2 r2=0 r3=1
  r1=2 r2=0 r3=2
  r1=2 r2=1 r3=1
  r1=2 r2=1 r3=2
  r1=2 r2=2 r3=2
TSO:
  r1=2 r2=0 r3=0
  r1=2 r2=0 r3=1
  r1=2 r2=0 r3=2
  r1=2 r2=1 r3=1
  r1=2 r2=1 r3=2
  r1=2 r2=2 r3=2
TSO-only: 0
```

```stdin
thread
st x 1
thread
st x 2
```

```expected hidden
SC:
  (none)
TSO:
  (none)
TSO-only: 0
```

```stdin
thread
st x 1
ld y r1
thread
st y 1
fence
ld x r2
```

```expected hidden
SC:
  r1=0 r2=1
  r1=1 r2=0
  r1=1 r2=1
TSO:
  r1=0 r2=0
  r1=0 r2=1
  r1=1 r2=0
  r1=1 r2=1
TSO-only: 1
```
:::

:::exercise ABA simulator {hard}
Simulate a lock-free stack step by step to watch the ABA problem happen, and to watch a version tag
prevent it. Nodes live in a pool and are referred to by index (`0` is null). The stack's head is a pair
`(index, tag)`; **every** change of the head (push, pop or successful CAS) increments the tag.

Freed nodes go to the **back** of a free list; allocation takes the node at the **front** (the one that has
been free the longest), or creates a new node with the next unused index (starting at 1) if the free list
is empty.

Operations, each executed atomically and printed as `T: ...` where `T` is the thread name:

| Operation | Effect and output |
| --- | --- |
| `T push v` | allocate node `k`, set its value `v` and `next` = current head index, make it the head: `push v -> node k` |
| `T pop` | pop the head node `k` and free it: `pop -> v (node k)`, or `pop -> empty` |
| `T read` | first half of a CAS-based pop: remember the head `(k, tag)` and `next` of node `k` as `T`'s pending snapshot: `read head=k tag=g next=m`; on an empty stack print `read -> empty` (no snapshot) |
| `T cas` | second half: compare the current head with `T`'s snapshot (in `plain` mode the **index** only, in `tagged` mode index **and** tag). If equal: head = the snapshot's `next`, free node `k`, print `cas ok -> v (node k)` with node `k`'s current value. Otherwise print `cas fails`. The snapshot is discarded either way. Without a snapshot: `no pending read` |

At the end print the stack from top to bottom: `stack: v1 v2 ...`, or `stack: empty`. Stop with
`corrupted (reached free node k)` if the walk reaches a free node, or `corrupted (cycle at node k)` if it
reaches a node twice (print the values seen before that). Then `free: k1 k2 ...` (front to back) or
`free: none`.

**Input:** the mode (`plain` or `tagged`), then `n v1 ... vn`, values pushed during setup without any
output (`vn` ends up on top), then operations until end of input.

```cpp starter
#include <iostream>
#include <string>

int main() {
}
```

```cpp solution
#include <cstddef>
#include <deque>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

struct Node {
    long long value = 0;
    std::size_t next = 0;
    bool free = false;
};

struct Head {
    std::size_t index = 0;   // 0 = empty
    unsigned tag = 0;
};

struct Snapshot {
    Head head;
    std::size_t next;
};

class Simulator {
public:
    explicit Simulator(bool tagged) : tagged_(tagged), nodes_(1) {}

    std::size_t push(long long v) {
        std::size_t n;
        if (!free_.empty()) {
            n = free_.front();   // the node that has been free the longest
            free_.pop_front();
        } else {
            n = nodes_.size();
            nodes_.emplace_back();
        }
        nodes_[n] = Node{v, head_.index, false};
        set_head(n);
        return n;
    }
    // returns the popped node, or 0
    std::size_t pop() {
        const std::size_t n = head_.index;
        if (n == 0) return 0;
        set_head(nodes_[n].next);
        release(n);
        return n;
    }
    bool read(const std::string& who) {
        if (head_.index == 0) return false;
        pending_[who] = Snapshot{head_, nodes_[head_.index].next};
        return true;
    }
    const Snapshot* pending(const std::string& who) const {
        auto it = pending_.find(who);
        return it == pending_.end() ? nullptr : &it->second;
    }
    // returns the popped node, or 0 if the CAS failed
    std::size_t cas(const std::string& who) {
        const Snapshot snap = pending_.at(who);
        pending_.erase(who);
        const bool match = head_.index == snap.head.index && (!tagged_ || head_.tag == snap.head.tag);
        if (!match) return 0;
        set_head(snap.next);   // the possibly stale next pointer
        release(snap.head.index);
        return snap.head.index;
    }
    const Head& head() const { return head_; }
    const Node& node(std::size_t i) const { return nodes_[i]; }
    const std::deque<std::size_t>& free_list() const { return free_; }

private:
    void set_head(std::size_t idx) {
        head_.index = idx;
        ++head_.tag;   // every change bumps the tag; only tagged mode compares it
    }
    void release(std::size_t n) {
        nodes_[n].free = true;
        free_.push_back(n);
    }

    bool tagged_;
    std::vector<Node> nodes_;   // nodes_[0] is unused (0 means null)
    std::deque<std::size_t> free_;
    Head head_;
    std::map<std::string, Snapshot> pending_;
};

int main() {
    std::string mode;
    std::size_t n;
    std::cin >> mode >> n;
    Simulator sim(mode == "tagged");
    for (std::size_t i = 0; i < n; ++i) {
        long long v;
        std::cin >> v;
        sim.push(v);
    }
    std::string who, op;
    while (std::cin >> who >> op) {
        std::cout << who << ": ";
        if (op == "push") {
            long long v;
            std::cin >> v;
            std::cout << "push " << v << " -> node " << sim.push(v) << '\n';
        } else if (op == "pop") {
            const std::size_t k = sim.pop();
            if (k == 0) std::cout << "pop -> empty\n";
            else std::cout << "pop -> " << sim.node(k).value << " (node " << k << ")\n";
        } else if (op == "read") {
            if (!sim.read(who)) {
                std::cout << "read -> empty\n";
            } else {
                const Snapshot* s = sim.pending(who);
                std::cout << "read head=" << s->head.index << " tag=" << s->head.tag << " next=" << s->next << '\n';
            }
        } else if (op == "cas") {
            if (!sim.pending(who)) {
                std::cout << "no pending read\n";
                continue;
            }
            const std::size_t k = sim.cas(who);
            if (k == 0) std::cout << "cas fails\n";
            else std::cout << "cas ok -> " << sim.node(k).value << " (node " << k << ")\n";
        }
    }

    std::cout << "stack:";
    std::set<std::size_t> visited;
    std::size_t i = sim.head().index;
    if (i == 0) std::cout << " empty";
    while (i != 0) {
        if (sim.node(i).free) {
            std::cout << " corrupted (reached free node " << i << ")";
            break;
        }
        if (!visited.insert(i).second) {
            std::cout << " corrupted (cycle at node " << i << ")";
            break;
        }
        std::cout << ' ' << sim.node(i).value;
        i = sim.node(i).next;
    }
    std::cout << "\nfree:";
    if (sim.free_list().empty()) std::cout << " none";
    for (std::size_t f : sim.free_list()) std::cout << ' ' << f;
    std::cout << '\n';
}
```

```hint
Keep, per node: value, next index and a `free` flag. Keep the free list as a `std::deque<std::size_t>`
(push back on free, pop front on allocate), and the pending snapshots in a
`std::map<std::string, Snapshot>` keyed by thread name.
```

```hint
The setup pushes increment the tag too: after pushing 3 values, the head's tag is 3.
```

```stdin
plain
3 30 20 10
A read
B pop
B pop
B push 99
A cas
```

```expected
A: read head=3 tag=3 next=2
B: pop -> 10 (node 3)
B: pop -> 20 (node 2)
B: push 99 -> node 3
A: cas ok -> 99 (node 3)
stack: corrupted (reached free node 2)
free: 2 3
```

```stdin
tagged
3 30 20 10
A read
B pop
B pop
B push 99
A cas
A read
A cas
```

```expected
A: read head=3 tag=3 next=2
B: pop -> 10 (node 3)
B: pop -> 20 (node 2)
B: push 99 -> node 3
A: cas fails
A: read head=3 tag=6 next=1
A: cas ok -> 99 (node 3)
stack: 30
free: 2 3
```

```stdin
plain
0
A pop
A read
A cas
B push 5
A read
B pop
B push 6
A cas
A push 7
```

```expected hidden
A: pop -> empty
A: read -> empty
A: no pending read
B: push 5 -> node 1
A: read head=1 tag=1 next=0
B: pop -> 5 (node 1)
B: push 6 -> node 1
A: cas ok -> 6 (node 1)
A: push 7 -> node 1
stack: 7
free: none
```

```stdin
tagged
2 1 2
X read
Y read
Y cas
X cas
X read
X cas
Y read
Y pop
```

```expected hidden
X: read head=2 tag=2 next=1
Y: read head=2 tag=2 next=1
Y: cas ok -> 2 (node 2)
X: cas fails
X: read head=1 tag=3 next=0
X: cas ok -> 1 (node 1)
Y: read -> empty
Y: pop -> empty
stack: empty
free: 2 1
```

```stdin
plain
4 1 2 3 4
A read
B read
B pop
B pop
B pop
B push 50
A cas
B cas
C push 70
```

```expected hidden
A: read head=4 tag=4 next=3
B: read head=4 tag=4 next=3
B: pop -> 4 (node 4)
B: pop -> 3 (node 3)
B: pop -> 2 (node 2)
B: push 50 -> node 4
A: cas ok -> 50 (node 4)
B: cas fails
C: push 70 -> node 3
stack: 70 corrupted (cycle at node 3)
free: 2 4
```

```stdin
tagged
4 1 2 3 4
A read
B read
B pop
B pop
B pop
B push 50
A cas
B cas
C push 70
```

```expected hidden
A: read head=4 tag=4 next=3
B: read head=4 tag=4 next=3
B: pop -> 4 (node 4)
B: pop -> 3 (node 3)
B: pop -> 2 (node 2)
B: push 50 -> node 4
A: cas fails
B: cas fails
C: push 70 -> node 3
stack: 70 50 1
free: 2
```
:::

:::exercise Fair ticket lock with atomic wait {hard}
A test-and-set spinlock isn't **fair**: a thread can lose the race for the lock again and again. A
**ticket lock** serves threads in arrival order, like the numbered tickets at a deli counter:

- `next`: the next ticket to hand out; `serving`: the ticket currently allowed in. Both
  `std::atomic<std::uint32_t>`, both start at 0.
- `lock()`: take a ticket with `fetch_add` on `next`; then, while `serving` isn't your ticket, **sleep**
  with `serving.wait(current_value)` (C++20); acquire ordering.
- `unlock()`: increment `serving` (release) and `notify_all()` (every waiter has to check whether it's
  their turn).
- `try_lock()`: succeed only if the lock is free **and** nobody is waiting, i.e. `next == serving`; take
  that ticket with a single `compare_exchange_strong` on `next`.

Test it: first, single-threaded, print the results of `try_lock()` on the free lock and then on the
(now held) lock, and unlock. Then start `T` threads that each enter the critical section `M` times
(alternating between `lock()` and "`try_lock()`, or `lock()` if that fails"); inside, increment a plain
counter and append the ticket being served (read `serving`) to a plain vector. Afterwards check that the
logged tickets are **consecutive** numbers in increasing order: a fair lock serves tickets strictly in
order.

**Input:** `T M` (`1 <= T <= 8`, `0 <= M <= 1000`).
**Output:**

```
try_lock on free lock: yes
try_lock on held lock: no
counter C
tickets K
served in ticket order: yes
```

```cpp starter
#include <atomic>
#include <cstdint>
#include <iostream>
#include <thread>
#include <vector>

int main() {
}
```

```cpp solution
#include <atomic>
#include <cstdint>
#include <iostream>
#include <thread>
#include <vector>

class TicketLock {
public:
    void lock() {
        const std::uint32_t my = next_.fetch_add(1, std::memory_order_relaxed);   // take a number
        std::uint32_t cur = serving_.load(std::memory_order_acquire);
        while (cur != my) {
            serving_.wait(cur, std::memory_order_acquire);   // sleep until "now serving" changes
            cur = serving_.load(std::memory_order_acquire);
        }
    }
    bool try_lock() {
        // succeed only if nobody holds or waits: next == serving, and we take that ticket
        std::uint32_t s = serving_.load(std::memory_order_acquire);
        std::uint32_t expected = s;
        return next_.compare_exchange_strong(expected, s + 1, std::memory_order_acquire, std::memory_order_relaxed);
    }
    void unlock() {
        serving_.fetch_add(1, std::memory_order_release);
        serving_.notify_all();   // every waiter checks whether it's their turn now
    }
    std::uint32_t serving() const { return serving_.load(std::memory_order_relaxed); }

private:
    std::atomic<std::uint32_t> next_{0};
    std::atomic<std::uint32_t> serving_{0};
};

int main() {
    int T, M;
    std::cin >> T >> M;
    TicketLock lock;
    long long counter = 0;            // protected by the lock
    std::vector<std::uint32_t> log;   // tickets in the order they were served
    std::cout << "try_lock on free lock: " << (lock.try_lock() ? "yes" : "no") << '\n';
    std::cout << "try_lock on held lock: " << (lock.try_lock() ? "yes" : "no") << '\n';
    lock.unlock();

    std::vector<std::thread> ts;
    for (int t = 0; t < T; ++t)
        ts.emplace_back([&] {
            for (int i = 0; i < M; ++i) {
                if (i % 2 == 0 || !lock.try_lock()) lock.lock();   // mix both ways of locking
                ++counter;
                log.push_back(lock.serving());   // the ticket being served = ours
                lock.unlock();
            }
        });
    for (auto& th : ts) th.join();

    bool in_order = true;
    for (std::size_t i = 0; i < log.size(); ++i)
        if (log[i] != log[0] + i) in_order = false;   // consecutive tickets, no gaps, no reordering
    std::cout << "counter " << counter << "\ntickets " << log.size() << "\nserved in ticket order: "
              << (in_order ? "yes" : "no") << '\n';
}
```

```hint
`wait(old)` returns when the value is no longer `old`, which may still not be your ticket. Reload and loop:
`while (cur != my) { serving.wait(cur); cur = serving.load(); }`.
```

```hint
`notify_one()` isn't enough: the woken thread might not hold the next ticket, go back to sleep, and leave
the right thread sleeping forever.
```

```hint
In `try_lock`, read `serving` into `s`, then `next.compare_exchange_strong(expected = s, s + 1)`. If `next`
was larger than `s`, someone holds or is waiting for the lock and the CAS fails.
```

```stdin
2 10
```

```expected
try_lock on free lock: yes
try_lock on held lock: no
counter 20
tickets 20
served in ticket order: yes
```

```stdin
1 0
```

```expected
try_lock on free lock: yes
try_lock on held lock: no
counter 0
tickets 0
served in ticket order: yes
```

```stdin
8 1000
```

```expected hidden
try_lock on free lock: yes
try_lock on held lock: no
counter 8000
tickets 8000
served in ticket order: yes
```

```stdin
3 7
```

```expected hidden
try_lock on free lock: yes
try_lock on held lock: no
counter 21
tickets 21
served in ticket order: yes
```

```checks
must \.wait\s*\( :: Sleep with the atomic's wait() instead of spinning.
must notify_all :: Wake all waiters on unlock.
must fetch_add :: Take tickets with fetch_add.
must compare_exchange_strong :: Implement try_lock with compare_exchange_strong.
mustnot std::mutex|condition_variable :: Build the lock from atomics only.
```
:::
