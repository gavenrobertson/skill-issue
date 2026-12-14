---
title: Sharing Data Between ISRs and Tasks
summary: Torn reads and lost updates between an interrupt and a task, what volatile does and does not do, nesting-safe critical sections, std::atomic on microcontrollers, and a lock-free single-producer single-consumer ring buffer tested with scripted interleavings.
---

An interrupt can fire between **any two instructions** of a task. If both touch the same data, you have a
data race just as real as one between two threads, with one twist: the ISR always runs to completion
before the task continues, so the task can be interrupted but the ISR cannot be interrupted *by the task*.
The tools in this lesson exploit that asymmetry.

## Two ways to get it wrong

**Torn reads.** A 32-bit core reads a 64-bit value in two loads. If the ISR updates the value between
them, the task sees the low half of one value and the high half of another:

```cpp
volatile std::uint64_t uptimeUs;             // incremented by a timer ISR

std::uint64_t now() { return uptimeUs; }     // two 32-bit loads: may be torn
// ISR changes 0x0000'0000'FFFF'FFFF -> 0x0000'0001'0000'0000 between the loads:
// the task can read 0x0000'0001'FFFF'FFFF (an hour in the future) or 0 (in the past).
```

**Lost updates.** `flags |= TX_DONE;` in a task is a load, an OR and a store. If the ISR does
`flags |= RX_READY;` between the load and the store, the task's store writes back the old value and
`RX_READY` disappears.

## volatile is necessary, not sufficient

`volatile` tells the compiler that every access in the source must happen, in order relative to other
volatile accesses, and must not be cached in a register. That is exactly what memory-mapped registers
need, and it stops the compiler from turning `while (!flag) {}` into an infinite loop. But it gives:

- **no atomicity**: a `volatile std::uint64_t` is still two loads, and `v++` is still read-modify-write;
- **no ordering** with respect to *non-volatile* accesses: the compiler may move a plain write to a
  buffer after the volatile write of the "ready" flag that publishes it.

For data shared with an ISR, use `std::atomic` (which gives atomicity and ordering) or protect the
access with a critical section.

## Critical sections

On a single core, masking interrupts makes a region atomic with respect to every ISR. The naive version
breaks when nested:

```cpp
void naiveEnter() { __disable_irq(); }
void naiveExit()  { __enable_irq(); }       // BUG if the caller had already disabled interrupts

void helper() { naiveEnter(); /* ... */ naiveExit(); }    // re-enables interrupts!
void caller() { naiveEnter(); helper(); /* now UNPROTECTED */ naiveExit(); }
```

The fix is to **save and restore** the previous state, which makes nesting free. An RAII guard makes it
impossible to forget the exit on an early return:

```cpp
// Target code (CMSIS): nesting-safe critical section.
class CriticalSection {
public:
    CriticalSection() : saved_(__get_PRIMASK()) { __disable_irq(); }
    ~CriticalSection() { __set_PRIMASK(saved_); }       // restore, don't blindly enable
    CriticalSection(const CriticalSection&) = delete;
    CriticalSection& operator=(const CriticalSection&) = delete;
private:
    std::uint32_t saved_;
};

std::uint64_t now() {
    CriticalSection cs;
    return uptimeUs;                         // both halves read with the ISR masked
}
```

FreeRTOS gives you `taskENTER_CRITICAL()`/`taskEXIT_CRITICAL()` (nesting counted, masks up to
`configMAX_SYSCALL_INTERRUPT_PRIORITY` via BASEPRI) and, inside ISRs,
`taskENTER_CRITICAL_FROM_ISR()` which returns the previous mask to restore. Zephyr has `irq_lock()`/
`irq_unlock(key)`, which is save/restore by design.

Keep critical sections **short**: every cycle spent masked adds directly to the worst-case interrupt
latency of everything you masked. Copy data out under the lock, process it outside.

> **Note:** On a multicore chip (RP2040, dual-core ESP32, Cortex-A), masking interrupts on one core does
> nothing to the other. You then need spinlocks or the hardware's inter-core primitives as well.

## std::atomic on microcontrollers

On ARMv7-M (Cortex-M3/M4/M7) and ARMv8-M Mainline, 8/16/32-bit atomic read-modify-write operations are
lock-free, built from `LDREX`/`STREX` (load-exclusive and store-exclusive, retried if an interrupt or another
master intervened). ARMv6-M (Cortex-M0/M0+) has no exclusive instructions: plain aligned 32-bit loads and
stores are still atomic, but `fetch_add` and friends need a library implementation (typically by masking
interrupts) or are simply unavailable. A 64-bit atomic is generally not lock-free on any Cortex-M. Check
with `static_assert(std::atomic<T>::is_always_lock_free)` so a port to a smaller core fails to compile
instead of silently taking a lock inside an ISR.

## The SPSC ring buffer

The standard way to move a stream of bytes or events from an ISR to a task without any locks is a
**single-producer single-consumer ring buffer**:

- a power-of-two array of `N` slots;
- a `head` index written **only** by the producer (the ISR) and a `tail` index written **only** by the
  consumer (the task). Each side only *reads* the other's index;
- indices are **free-running** unsigned counters: they are never wrapped to `N`; the slot is
  `index & (N - 1)`, the fill level is `head - tail` (correct across overflow thanks to unsigned
  modular arithmetic), empty is `head == tail`, full is `head - tail == N`.

The ordering rule that makes it correct: the producer must **write the slot, then publish** the new head
(release); the consumer must **read head (acquire), then read the slot, then release** the slot by
advancing tail. Reverse either pair and the other side can see a slot that is not yet written, or
overwrite a slot that is not yet read.

```cpp run
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <optional>
#include <thread>

template <typename T, std::size_t N>
class SpscRing {
    static_assert(N >= 2 && (N & (N - 1)) == 0, "N must be a power of two");
public:
    bool push(const T& v) {                                   // producer only (the ISR)
        std::uint32_t h = head_.load(std::memory_order_relaxed);
        std::uint32_t t = tail_.load(std::memory_order_acquire);
        if (h - t == N) return false;                         // full: caller counts the drop
        slots_[h & (N - 1)] = v;                              // 1. write the slot
        head_.store(h + 1, std::memory_order_release);        // 2. then publish it
        return true;
    }
    std::optional<T> pop() {                                  // consumer only (the task)
        std::uint32_t t = tail_.load(std::memory_order_relaxed);
        std::uint32_t h = head_.load(std::memory_order_acquire);
        if (h == t) return std::nullopt;
        T v = slots_[t & (N - 1)];                            // 1. read the slot
        tail_.store(t + 1, std::memory_order_release);        // 2. then free it
        return v;
    }
private:
    std::array<T, N> slots_{};
    std::atomic<std::uint32_t> head_{0}, tail_{0};
};

int main() {
    SpscRing<int, 4> ring;
    for (int i = 1; i <= 5; ++i) std::cout << "push " << i << (ring.push(i) ? " ok\n" : " full\n");
    while (auto v = ring.pop()) std::cout << "pop " << *v << '\n';

    // On the host we can stress the same code with two real threads.
    SpscRing<std::uint32_t, 64> big;
    const std::uint32_t count = 200000;
    std::uint64_t sum = 0;
    std::thread consumer([&] {
        for (std::uint32_t got = 0; got < count;)
            if (auto v = big.pop()) { sum += *v; ++got; }
    });
    for (std::uint32_t i = 1; i <= count;)
        if (big.push(i)) ++i;
    consumer.join();
    std::cout << "sum " << sum << " (expected " << std::uint64_t{count} * (count + 1) / 2 << ")\n";
}
```

```output
push 1 ok
push 2 ok
push 3 ok
push 4 ok
push 5 full
pop 1
pop 2
pop 3
pop 4
sum 20000100000 (expected 20000100000)
```

On a single-core MCU the acquire/release orders compile to plain loads and stores plus compiler barriers
(and a `DMB` on cores that need it), so the buffer costs a handful of instructions per byte. Because each
index has exactly one writer, no read-modify-write is needed, which is why it also works on Cortex-M0.

> **Tip:** When a ring buffer between an ISR and a task overflows, **count** the drops in the ISR and
> report the counter. A silent drop is a bug you'll never find; a counter tells you to make the buffer
> bigger or the consumer faster.

:::quiz
A free-running `std::uint8_t` head is 3 and tail is 250 in a 16-slot ring. How many items are stored?

- [x] 9
- [ ] 247
- [ ] It is corrupt: head cannot be less than tail
- [ ] 3

Unsigned arithmetic wraps: `(3 - 250) mod 256 = 9`. That is why the indices may run freely as long as `N`
divides the counter's range (256 here). The subtraction must be done in the index type: cast the result
back to `std::uint8_t`, because `uint8_t - uint8_t` is computed in `int` and would give -247.
:::

:::quiz
The producer in an ISR does `head = h + 1;` **before** `slots[h & mask] = v;`. What can go wrong?

- [x] The consumer can read the slot before it is written and get stale data
- [ ] The producer can overwrite a slot the consumer has not read yet
- [ ] Nothing: the ISR cannot be interrupted by the task
- [ ] The buffer reports full when it is empty

The ISR cannot be interrupted by the task on a single core, but on a multicore system (or a DMA-fed buffer)
it can; and even on one core, the compiler and CPU may reorder plain stores unless the publish is a
release. Publish-after-write is the rule.
:::

:::exercise Nesting-safe critical sections {easy}
Simulate the interrupt mask while code enters and leaves critical sections, comparing the naive
enable/disable pair with save/restore.

**Input:** one command per line; steps are numbered from 1:

- `enter`: save the current mask on a stack, then disable interrupts.
- `exit`: restore the mask popped from that stack (ignore if the stack is empty).
- `naive_enter`: disable interrupts. `naive_exit`: enable interrupts.
- `irq NAME`: if interrupts are enabled, print `S: NAME runs`; otherwise print `S: NAME deferred` and
  remember it (a name already deferred is not added twice).
- `check`: print `S: protected` if interrupts are disabled, else `S: UNPROTECTED`.

Interrupts start **enabled**. Whenever a command enables interrupts (`exit` restoring "enabled", or
`naive_exit`), every deferred IRQ runs immediately in the order it was deferred: print
`S: NAME runs (late)` for each.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        // TODO: track the ring state and print what each step does
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string cmd;
    int step = 0;
    bool enabled = true;
    std::vector<bool> saved;
    std::vector<std::string> deferred;
    auto setEnabled = [&](bool on) {
        bool wasOff = !enabled;
        enabled = on;
        if (on && wasOff) {
            for (const std::string& name : deferred) std::cout << step << ": " << name << " runs (late)\n";
            deferred.clear();
        }
    };
    while (std::cin >> cmd) {
        ++step;
        if (cmd == "enter") {
            saved.push_back(enabled);
            setEnabled(false);
        } else if (cmd == "exit") {
            if (saved.empty()) continue;
            bool prev = saved.back();
            saved.pop_back();
            setEnabled(prev);
        } else if (cmd == "naive_enter") {
            setEnabled(false);
        } else if (cmd == "naive_exit") {
            setEnabled(true);
        } else if (cmd == "irq") {
            std::string name;
            std::cin >> name;
            if (enabled) {
                std::cout << step << ": " << name << " runs\n";
            } else {
                std::cout << step << ": " << name << " deferred\n";
                if (std::find(deferred.begin(), deferred.end(), name) == deferred.end()) deferred.push_back(name);
            }
        } else if (cmd == "check") {
            std::cout << step << ": " << (enabled ? "UNPROTECTED" : "protected") << '\n';
        }
    }
}
```

```hint
`enter` pushes the *current* state (enabled or not) before disabling; `exit` pops it and restores that
exact state. A nested `exit` therefore restores "disabled" and nothing runs.
```

```stdin
irq uart
enter
irq timer
enter
check
exit
check
exit
check
```

```expected
1: uart runs
3: timer deferred
5: protected
7: protected
8: timer runs (late)
9: UNPROTECTED
```

```stdin
naive_enter
irq adc
naive_enter
irq adc
irq gpio
naive_exit
check
naive_exit
exit
```

```expected
2: adc deferred
4: adc deferred
5: gpio deferred
6: adc runs (late)
6: gpio runs (late)
7: UNPROTECTED
```

```stdin
exit
enter
naive_enter
irq x
naive_exit
enter
irq y
exit
exit
check
```

```expected hidden
4: x deferred
5: x runs (late)
7: y deferred
8: y runs (late)
10: UNPROTECTED
```
:::

:::exercise SPSC ring with 8-bit indices {medium}
Implement a single-producer single-consumer ring buffer whose head and tail are free-running
`std::uint8_t` counters, and drive it with a script.

**Input:** the first line is `capacity N`. If `N` is not a power of two between 2 and 128, print
`invalid capacity` and stop. Then commands:

- `push V`: print `push V ok` or `push V full`.
- `pop`: print `pop V` or `pop empty`.
- `pushn K V`: push the values `V, V+1, ..., V+K-1` one by one (stop trying after the first that does not
  fit), then print `pushn accepted A of K`.
- `popn K`: pop up to `K` values, then print `popn got G sum S`.
- `state`: print `head H tail T size Z` (the raw 8-bit counters).

Values are 64-bit integers. Compute the size as `std::uint8_t(head - tail)`.

**Output:** the lines above, and finally `pushed P dropped D popped Q` (`D` counts failed pushes, including
the first failing push of a `pushn`).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string word;
    int n;
    std::cin >> word >> n;
    std::cout << "pushed 0 dropped 0 popped 0\n";
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

class Ring {
public:
    explicit Ring(unsigned n) : slots_(n), mask_(static_cast<std::uint8_t>(n - 1)), n_(n) {}
    bool push(long long v) {
        if (size() == n_) return false;
        slots_[head_ & mask_] = v;
        ++head_;                     // uint8_t: wraps 255 -> 0
        return true;
    }
    std::optional<long long> pop() {
        if (head_ == tail_) return std::nullopt;
        long long v = slots_[tail_ & mask_];
        ++tail_;
        return v;
    }
    unsigned size() const { return static_cast<std::uint8_t>(head_ - tail_); }
    unsigned head() const { return head_; }
    unsigned tail() const { return tail_; }
private:
    std::vector<long long> slots_;
    std::uint8_t mask_;
    unsigned n_;
    std::uint8_t head_ = 0, tail_ = 0;
};

int main() {
    std::string word;
    int n;
    std::cin >> word >> n;
    if (n < 2 || n > 128 || (n & (n - 1)) != 0) {
        std::cout << "invalid capacity\n";
        return 0;
    }
    Ring ring(static_cast<unsigned>(n));
    long long pushed = 0, dropped = 0, popped = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            long long v;
            std::cin >> v;
            bool ok = ring.push(v);
            ok ? ++pushed : ++dropped;
            std::cout << "push " << v << (ok ? " ok\n" : " full\n");
        } else if (cmd == "pop") {
            auto v = ring.pop();
            if (v) {
                ++popped;
                std::cout << "pop " << *v << '\n';
            } else {
                std::cout << "pop empty\n";
            }
        } else if (cmd == "pushn") {
            long long k, v, accepted = 0;
            std::cin >> k >> v;
            for (long long i = 0; i < k; ++i) {
                if (!ring.push(v + i)) {
                    ++dropped;
                    break;
                }
                ++accepted;
            }
            pushed += accepted;
            std::cout << "pushn accepted " << accepted << " of " << k << '\n';
        } else if (cmd == "popn") {
            long long k, got = 0, sum = 0;
            std::cin >> k;
            for (; got < k; ++got) {
                auto v = ring.pop();
                if (!v) break;
                sum += *v;
            }
            popped += got;
            std::cout << "popn got " << got << " sum " << sum << '\n';
        } else if (cmd == "state") {
            std::cout << "head " << ring.head() << " tail " << ring.tail() << " size " << ring.size() << '\n';
        }
    }
    std::cout << "pushed " << pushed << " dropped " << dropped << " popped " << popped << '\n';
}
```

```hint
With `std::uint8_t head, tail`, `++head` wraps from 255 to 0 by itself. `head - tail` is computed in `int`
(integer promotion), so convert the difference back to `std::uint8_t` before comparing it with `N`.
```

```hint
The slot index is `index & (N - 1)`. That stays correct across the 255 -> 0 wrap only because `N` divides
256, which is why the capacity must be a power of two.
```

```stdin
capacity 4
push 1
push 2
pop
push 3
push 4
push 5
push 6
state
pop
pop
pop
pop
pop
```

```expected
push 1 ok
push 2 ok
pop 1
push 3 ok
push 4 ok
push 5 ok
push 6 full
head 5 tail 1 size 4
pop 2
pop 3
pop 4
pop 5
pop empty
pushed 5 dropped 1 popped 5
```

```stdin
capacity 8
pushn 100 0
popn 100
pushn 100 0
popn 100
state
pushn 1000 1
popn 6
state
```

```expected
pushn accepted 8 of 100
popn got 8 sum 28
pushn accepted 8 of 100
popn got 8 sum 28
head 16 tail 16 size 0
pushn accepted 8 of 1000
popn got 6 sum 21
head 24 tail 22 size 2
pushed 24 dropped 3 popped 22
```

```stdin
capacity 12
push 1
```

```expected
invalid capacity
```

```stdin
capacity 128
pushn 128 1000
popn 100
pushn 200 5000
state
popn 200
state
pushn 90 1
popn 30
pushn 90 1
state
```

```expected hidden
pushn accepted 128 of 128
popn got 100 sum 104950
pushn accepted 100 of 200
head 228 tail 100 size 128
popn got 128 sum 536128
head 228 tail 228 size 0
pushn accepted 90 of 90
popn got 30 sum 465
pushn accepted 68 of 90
head 130 tail 2 size 128
pushed 386 dropped 2 popped 258
```

```checks
must uint8_t :: Use std::uint8_t free-running indices.
```
:::

:::exercise Interleaving the SPSC steps {hard}
Model the producer (ISR) and consumer (task) of an SPSC ring at the level of individual memory
operations, run them under a scripted interleaving, and see what reordering the steps breaks.

**Input:**

- `ring N order ORDER`: `N` slots (power of two), all initially `0`; `head = tail = 0` (unbounded
  counters; slot of index `i` is `i % N`). `ORDER` is `correct`, `buggy-producer` or `buggy-consumer`.
- `values V1 V2 ...`: the values the producer will push, in order.
- Then any number of lines of step tokens `p` (one producer step) and `c` (one consumer step).

**Operations.** A step on a side with no operation in progress starts a new one (the producer takes the
next value; if no values remain, a `p` step does nothing). Each operation runs these steps:

| ORDER | producer `push v` | consumer `pop` |
| --- | --- | --- |
| `correct` | 1: `h = head`, `t = tail`; if `h - t == N`: done, **full**. 2: `slot[h] = v`. 3: `head = h + 1`, done. | 1: `t = tail`, `h = head`; if `h == t`: done, **empty**. 2: `x = slot[t]`. 3: `tail = t + 1`, done. |
| `buggy-producer` | as correct, but step 2 is `head = h + 1` and step 3 is `slot[h] = v` | as correct |
| `buggy-consumer` | as correct | as correct, but step 2 is `tail = t + 1` and step 3 is `x = slot[t]` |

The local copies `h`, `t` taken in step 1 are used by the later steps of the same operation.

**Output:** when an operation completes, print `push V ok`, `push V full`, `pop X` or `pop empty`.
After the script, print `head H tail T slots S0 S1 ...`.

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
#include <deque>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string word, order;
    long n;
    std::cin >> word >> n >> word >> order;
    std::string line;
    std::getline(std::cin, line);
    std::getline(std::cin, line);
    std::istringstream vin(line);
    vin >> word;
    std::deque<long> values;
    for (long v; vin >> v;) values.push_back(v);

    std::vector<long> slot(n, 0);
    long head = 0, tail = 0;
    // Producer state
    int pStep = 0;              // 0 = idle, else the next step to run
    long ph = 0, pt = 0, pv = 0;
    // Consumer state
    int cStep = 0;
    long ch = 0, ct = 0, cx = 0;

    auto producer = [&] {
        if (pStep == 0) {
            if (values.empty()) return;
            pv = values.front();
            values.pop_front();
            pStep = 1;
        }
        bool buggy = order == "buggy-producer";
        if (pStep == 1) {
            ph = head;
            pt = tail;
            if (ph - pt == n) {
                std::cout << "push " << pv << " full\n";
                pStep = 0;
            } else {
                pStep = 2;
            }
        } else if (pStep == 2) {
            if (buggy) head = ph + 1;
            else slot[ph % n] = pv;
            pStep = 3;
        } else {
            if (buggy) slot[ph % n] = pv;
            else head = ph + 1;
            std::cout << "push " << pv << " ok\n";
            pStep = 0;
        }
    };
    auto consumer = [&] {
        if (cStep == 0) cStep = 1;
        bool buggy = order == "buggy-consumer";
        if (cStep == 1) {
            ct = tail;
            ch = head;
            if (ch == ct) {
                std::cout << "pop empty\n";
                cStep = 0;
            } else {
                cStep = 2;
            }
        } else if (cStep == 2) {
            if (buggy) tail = ct + 1;
            else cx = slot[ct % n];
            cStep = 3;
        } else {
            if (buggy) cx = slot[ct % n];
            else tail = ct + 1;
            std::cout << "pop " << cx << '\n';
            cStep = 0;
        }
    };
    for (std::string tok; std::cin >> tok;) {
        if (tok == "p") producer();
        else if (tok == "c") consumer();
    }
    std::cout << "head " << head << " tail " << tail << " slots";
    for (long s : slot) std::cout << ' ' << s;
    std::cout << '\n';
}
```

```hint
Give each side a tiny state machine: the step it will run next (0 = no operation in progress) plus its
local copies `h`, `t` and the value. One token = run exactly one step of that side.
```

```hint
In `buggy-producer`, look for a consumer step 1 that runs between the producer's steps 2 and 3: it sees
the new head and reads a slot that has not been written yet.
```

```stdin
ring 4 order correct
values 10 20 30
p p c c c p p p c c c
c
```

```expected
pop empty
pop empty
pop empty
push 10 ok
pop 10
pop empty
head 1 tail 1 slots 10 20 0 0
```

```stdin
ring 4 order buggy-producer
values 10 20
p p c c c p p p
p p p c c c
```

```expected
pop 0
push 10 ok
push 20 ok
pop 20
head 2 tail 2 slots 10 20 0 0
```

```stdin
ring 2 order buggy-consumer
values 1 2 3 4
p p p p p p
c c p p p c
c c c
```

```expected
push 1 ok
push 2 ok
push 3 ok
pop 3
pop 2
head 3 tail 2 slots 3 2
```

```stdin
ring 2 order correct
values 1 2 3 4
p p p p p p
c c p c
p p p c c c p p p
```

```expected hidden
push 1 ok
push 2 ok
push 3 full
pop 1
push 4 ok
pop 2
head 3 tail 2 slots 4 2
```
:::
