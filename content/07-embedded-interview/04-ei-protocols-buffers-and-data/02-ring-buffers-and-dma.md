---
title: Ring Buffers and DMA
summary: The ring buffer every embedded interview asks you to write - full versus empty, power-of-two masks, free-running counters - the lock-free single-producer single-consumer version between an ISR and a task, DMA with circular and ping-pong buffers, and the cache-coherence questions that come with DMA on Cortex-M7.
---

"Implement a circular buffer" is the single most common embedded coding question. It looks easy, and that's
the trap: the interviewer is watching how you handle full versus empty, wrap-around, integer types, and what
happens when an ISR is on the other side. Then come the DMA questions, which are the same buffer with hardware
as the producer.

## The full/empty ambiguity

A ring buffer is an array with a write position (`head`) and a read position (`tail`). Both move forward and
wrap at the end. The classic problem: if both indices wrap at `N`, then `head == tail` both when the buffer is
**empty** and when it is **full**. Four standard fixes:

| Approach | How | Trade-off |
|---|---|---|
| One-slot gap | Full when `(head + 1) % N == tail` | Wastes one slot; head and tail each written by one side, so ISR-safe |
| Count variable | Keep `count`; full when `count == N` | Uses every slot, but `count` is written by **both** sides: needs a lock or atomics |
| Full flag | A `bool full` set on push, cleared on pop | Same problem as the count |
| Free-running counters | `head`/`tail` never wrap at N; `size = head - tail`; slot is `counter % N` | Uses every slot, single writer per counter; needs `N` to be a power of two |

**Free-running counters** are the interviewer-pleasing answer. The counters are unsigned and only ever
increase, wrapping at `2^32` (or `2^16`, `2^8`). Unsigned subtraction is modular, so `head - tail` is the number
of elements even after a wrap. The index is `counter & (N - 1)`, which requires `N` to be a power of two:
otherwise, when the counter wraps from `2^32 - 1` to `0`, `counter % N` jumps and the ring is corrupted, because
`2^32` isn't a multiple of `N`. The capacity must also be smaller than the counter range.

```cpp run
#include <array>
#include <cstdint>
#include <iostream>
#include <optional>

template <typename T, std::size_t N>
class Ring {
    static_assert(N > 0 && (N & (N - 1)) == 0, "capacity must be a power of two");
public:
    bool push(T v) {
        if (size() == N) return false;              // full: caller decides (drop, count, overwrite)
        buf_[head_ & (N - 1)] = v;
        ++head_;
        return true;
    }
    std::optional<T> pop() {
        if (size() == 0) return std::nullopt;
        T v = buf_[tail_ & (N - 1)];
        ++tail_;
        return v;
    }
    std::size_t size() const { return static_cast<std::uint8_t>(head_ - tail_); }
    std::uint8_t head() const { return head_; }
private:
    std::array<T, N> buf_{};
    std::uint8_t head_ = 0, tail_ = 0;              // 8-bit on purpose, to show the wrap
};

int main() {
    Ring<int, 4> r;
    int pushed = 0, popped = 0;
    for (int round = 0; round < 100; ++round) {     // 300 pushes: the 8-bit counters wrap past 255
        for (int i = 0; i < 3; ++i) pushed += r.push(round * 3 + i);
        for (int i = 0; i < 3; ++i) popped += r.pop().has_value();
    }
    std::cout << "pushed " << pushed << " popped " << popped << " size " << r.size()
              << " head counter " << +r.head() << '\n';
    r.push(7); r.push(8); r.push(9); r.push(10);
    std::cout << "full? " << !r.push(11) << " first out " << *r.pop() << '\n';
}
```

```output
pushed 300 popped 300 size 0 head counter 44
full? 1 first out 7
```

The 8-bit counters wrapped (300 mod 256 = 44) and nothing broke. Note the cast in `size()`: `head_ - tail_` on
two `std::uint8_t` is computed in `int`, so it must be converted back to get the modular result.

:::quiz
A ring buffer uses `head` and `tail` indices that wrap at `N`, and nothing else. Which condition is ambiguous?

- [x] `head == tail`
- [ ] `head == tail + 1`
- [ ] `head == N - 1`
- [ ] `tail == 0`

With indices wrapping at N, an empty buffer and a buffer that has received exactly N more pushes than pops
look identical. You need a gap slot, a count, a flag or free-running counters.
:::

:::quiz
A one-slot-gap ring buffer is backed by `std::array<std::uint8_t, 16>`. How many bytes can it hold at once?

- [ ] 16
- [x] 15
- [ ] 8
- [ ] 14

It reports full when advancing `head` would make it equal to `tail`, so one slot always stays empty.
:::

:::quiz
Free-running `std::uint32_t` counters index a ring of capacity 1000 with `counter % 1000`. What goes wrong?

- [ ] Nothing: the modulo handles the wrap
- [x] When a counter wraps from `2^32 - 1` to 0, the slot index jumps from 295 to 0 instead of continuing to 296, so the two sides disagree on slot positions
- [ ] The buffer can only hold 999 elements
- [ ] `%` is not allowed on unsigned types

`2^32 mod 1000 = 296`. Index continuity across the wrap needs `2^32` to be a multiple of `N`, i.e. N a
power of two. (`size = head - tail` is still correct; it's the slot mapping that breaks.)
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint16_t head = 5, tail = 65533;
    const unsigned N = 16;
    std::uint16_t size = head - tail;
    std::cout << size << ' ' << (head & (N - 1)) << ' ' << (tail & (N - 1)) << '\n';
}
```

- [ ] `65528 5 13`
- [x] `8 5 13`
- [ ] `8 5 3`
- [ ] `-65528 5 13`

`5 - 65533` is `-65528` as an `int`, which becomes 8 modulo 65536: eight elements. `65533 & 15 = 13`, and the
elements occupy slots 13, 14, 15, 0, 1, 2, 3, 4.
:::

## The lock-free SPSC ring between an ISR and a task

With exactly **one producer** (say, the UART RX ISR) and **one consumer** (the parser task), the free-running
ring needs no lock at all: the producer is the only writer of `head`, the consumer the only writer of `tail`.
Each side reads the other's counter to check for space or data. The ordering matters:

- The producer must write the **element first** and publish `head` **after**. If `head` became visible first,
  the consumer could read a slot that hasn't been written yet.
- The consumer must read the element **before** publishing the new `tail`, or the producer could overwrite it.

With `std::atomic` counters, that is a **release store** of the counter after the data write, paired with an
**acquire load** on the other side. On a single-core MCU the hardware won't reorder plain memory accesses this
way, but the **compiler** will; `std::atomic` (or at least a compiler barrier) stops it. A `volatile` `head`
alone is not enough: the compiler may move the non-volatile buffer write after the volatile `head` write.

```cpp
template <typename T, std::size_t N>
class SpscRing {
    static_assert((N & (N - 1)) == 0);
    std::array<T, N> buf_;
    std::atomic<std::uint32_t> head_{0}, tail_{0};
public:
    bool push(const T& v) {                                    // ISR only
        auto h = head_.load(std::memory_order_relaxed);        // our own counter
        if (h - tail_.load(std::memory_order_acquire) == N) return false;
        buf_[h & (N - 1)] = v;
        head_.store(h + 1, std::memory_order_release);         // publish after the write
        return true;
    }
    bool pop(T& out) {                                         // task only
        auto t = tail_.load(std::memory_order_relaxed);
        if (head_.load(std::memory_order_acquire) == t) return false;
        out = buf_[t & (N - 1)];
        tail_.store(t + 1, std::memory_order_release);         // free the slot after the read
        return true;
    }
};
```

The interviewer's follow-ups: "what if there are two producers?" (then they race on `head`: use a lock, a
critical section, or a CAS-based MPSC queue), "what if the ISR should overwrite the oldest data when full?"
(then the producer moves `tail` too, so it's no longer single-writer: you need a critical section), and "why
32-bit counters on a Cortex-M?" (aligned 32-bit loads and stores are atomic there; 64-bit ones are not).

:::quiz
In the SPSC ring, the producer ISR is changed to increment `head` **before** writing the element into the
buffer. What can happen?

- [ ] Nothing: the consumer checks `head != tail` anyway
- [x] The consumer may see the new `head` and read the slot before the ISR has written it, getting stale data
- [ ] The buffer may overflow
- [ ] The producer and consumer deadlock

Publishing the index before the data breaks the handoff. Whenever the consumer can run between the two steps
(on another core, in a higher-priority ISR, or when the producer is a task that a consumer ISR preempts), it
reads a slot that hasn't been written. Even where that can't happen today, the next refactor makes it possible.
:::

:::quiz
Which memory orders does the SPSC ring need for the `head` counter?

- [ ] `relaxed` for both the store and the load: there's only one writer
- [x] `release` on the producer's store, `acquire` on the consumer's load
- [ ] `seq_cst` everywhere, or it is undefined behaviour
- [ ] `acquire` on the store, `release` on the load

Release/acquire makes the element write happen-before the consumer's read of it. `seq_cst` also works but is
stronger than needed; `relaxed` allows the reordering that breaks the queue.
:::

:::quiz
A UART ISR pushes into a ring with a shared `count` variable (`count++` in the ISR, `count--` in the task).
Which statement is true?

- [ ] It's safe because the ISR can't be interrupted by the task
- [x] The task's `count--` is a read-modify-write that the ISR can interrupt, losing an update
- [ ] It's safe if `count` is `volatile`
- [ ] It's safe on Cortex-M because `--` is a single instruction

The ISR side is atomic with respect to the task, but the task side isn't. That's why free-running counters
with one writer each are preferred.
:::

:::quiz
A logging ring should keep the **newest** entries and overwrite the oldest when full. The producer is an ISR.
What changes compared to a drop-when-full SPSC ring?

- [ ] Nothing: it's still lock-free
- [x] The producer now advances `tail` too, so both sides write it and you need a critical section (or a more complex lock-free scheme)
- [ ] The capacity must be odd
- [ ] The consumer must run at a higher priority

Overwriting means moving the read position. As soon as two contexts write the same counter, the simple
single-writer argument no longer holds.
:::

## DMA

A **DMA controller** moves data between peripherals and memory without the CPU: you configure a source, a
destination, a transfer count, data widths and whether each address increments, and the hardware requests a
transfer each time the peripheral is ready (e.g. on every UART RXNE). The CPU gets an interrupt at the end, or
at the halfway point.

Why it matters in interviews: a UART at 1 Mbaud delivers 100,000 bytes per second. One interrupt per byte is
100,000 interrupts per second, a big fraction of a small MCU, and one missed deadline means an overrun. DMA turns
that into a few interrupts per buffer.

**Modes and buffering:**

- **Normal mode:** transfer `N` items once, then stop and interrupt. Good for "send this packet".
- **Circular mode:** at the end, the DMA reloads and starts over at the beginning of the buffer, forever.
  Good for continuous streams (ADC sampling, audio, UART RX).
- **Double (ping-pong) buffering:** with circular mode and the **half-transfer** and **transfer-complete**
  interrupts, the buffer is two halves. While the DMA fills one half, the CPU processes the other. The deadline
  is strict: the processing of a half must finish before the DMA comes back to it, which is one half-buffer
  period. Some DMA controllers have two separate memory pointers for this (STM32 "double-buffer mode").
- **UART RX with idle-line detection:** circular DMA plus the UART's IDLE interrupt lets you process a
  variable-length message as soon as the line goes quiet, without waiting for the buffer to fill.

:::quiz
An ADC samples at 48 kHz into a circular DMA buffer of 512 samples with half-transfer and transfer-complete
interrupts. How long does the CPU have to process each half?

- [ ] 10.7 ms
- [x] About 5.33 ms
- [ ] About 2.67 ms
- [ ] 20.8 us

Each half is 256 samples, and the DMA returns to it after another 256 samples: `256 / 48000 s = 5.33 ms`.
:::

:::quiz
A UART receives continuously at 921,600 baud, 8N1. Roughly how many interrupts per second would a
one-interrupt-per-byte driver take?

- [ ] 9,216
- [x] About 92,000
- [ ] 921,600
- [ ] About 115,000

10 bit times per byte: `921600 / 10 = 92160` bytes, so as many interrupts. With DMA and a 256-byte circular
buffer it's a few hundred half/full interrupts per second instead.
:::

## Cache coherence (Cortex-M7 and bigger)

On parts with a data cache (Cortex-M7, Cortex-A), the CPU and the DMA can see **different contents for the
same address**: the DMA reads and writes RAM directly, while the CPU may be working on a cached copy.

- **DMA receive (peripheral to memory):** after the transfer, the cache may still hold old data for the
  buffer. **Invalidate** the buffer's cache lines before the CPU reads it
  (`SCB_InvalidateDCache_by_Addr`).
- **DMA transmit (memory to peripheral):** the CPU's latest writes may still be only in the cache (write-back).
  **Clean** (flush) the lines before starting the DMA (`SCB_CleanDCache_by_Addr`).
- **Alignment:** cache maintenance works on whole lines (32 bytes on the M7). A DMA buffer must start on a line
  boundary and occupy whole lines; otherwise invalidating it also throws away unrelated variables that share
  its first or last line.
- **Alternatives:** put DMA buffers in a **non-cacheable** region configured with the MPU, or in memory the DMA
  can reach without the cache (check which RAMs each DMA master can access: on some parts DTCM is not reachable by
  all DMA controllers).

On a Cortex-M0/M3/M4 there's no data cache, so none of this applies: there you only need the compiler not to
reorder or cache accesses around the DMA (a barrier, or `volatile` reads of the buffer after the completion flag).

:::quiz
On a Cortex-M7 with the data cache enabled, a DMA transfer writes 64 bytes from SPI into `rx_buf`. The CPU then
reads `rx_buf` and sees old data. What fixes it?

- [ ] Clean the cache lines of `rx_buf` before reading
- [x] Invalidate the cache lines of `rx_buf` after the DMA completes, before reading
- [ ] Declare `rx_buf` as `volatile`
- [ ] Add a `__DSB()` before starting the DMA

The CPU reads stale lines from its cache. Invalidating them forces a reload from RAM. `volatile` doesn't bypass
the hardware cache.
:::

:::quiz
Why must a DMA receive buffer on a Cortex-M7 be aligned to 32 bytes and a multiple of 32 bytes long?

- [ ] The DMA controller can only transfer whole cache lines
- [x] Invalidation discards whole 32-byte lines, so a buffer sharing a line with another variable would destroy that variable's cached updates
- [ ] Unaligned buffers make the DMA slower
- [ ] The MPU requires it for every buffer

Cache maintenance is per line. Sharing a line with unrelated data makes invalidate (and clean) unsafe for that
data.
:::

:::quiz
An interviewer says "implement a circular buffer". What should you ask or state before writing code?

- [x] The element type and capacity, and whether capacity can be a power of two
- [x] What happens when it's full: drop the new item, overwrite the oldest, or block
- [x] Who produces and who consumes: an ISR, one task, several tasks
- [ ] Which compiler optimization level will be used

The policy and concurrency questions change the implementation completely. Asking them shows the experience
the interviewer is looking for.
:::

## Interview answers

**"Write a ring buffer. How do you tell full from empty?"**
"I keep free-running unsigned counters for head and tail and use a power-of-two capacity. The size is
`head - tail`, which works across counter wrap because unsigned arithmetic is modular, and the slot is
`counter & (N - 1)`. That uses every slot and each counter has a single writer. The alternatives are a one-slot
gap, or a count, but a shared count needs locking."

**"Make it safe between a UART ISR and a task."**
"Single producer, single consumer: the ISR only writes head and the task only writes tail. The producer writes
the element and then publishes head with a release store; the consumer loads head with acquire, reads the
element, then publishes tail with release. No locks, and the ISR never waits. If it's full the ISR drops the
byte and increments an overflow counter so we know."

**"Why use DMA, and what's double buffering?"**
"DMA moves the data without the CPU, so a fast stream costs a few interrupts per buffer instead of one per
byte. With circular mode and the half and complete interrupts, I process one half while the DMA fills the
other. The hard deadline is that processing must finish before the DMA wraps around to that half again."

**"Any gotchas with DMA on an M7?"**
"Cache coherence. Clean the buffer before a DMA transmit, invalidate it after a DMA receive, and keep DMA
buffers cache-line aligned and padded, or put them in a non-cacheable MPU region."

:::exercise Power-of-two ring with 8-bit counters {easy}
Implement a ring buffer with a power-of-two capacity and free-running **8-bit** counters, as you would on a
small MCU, and show that it survives counter wrap-around.

**Input:** the first line is `ring N` (`N` is a power of two, `1 <= N <= 128`). Then commands:

- `push X`: push integer `X`; if the ring is full, print `full X`.
- `pop`: print the popped value, or `empty`.
- `pushn K V`: push `V, V+1, ..., V+K-1`, stopping at the first one that doesn't fit; print `pushed P`.
- `popn K`: pop up to `K` values; print `popped P sum S`.
- `state`: print `size S head H tail T` with the raw 8-bit counter values.

`head` and `tail` start at 0 and are `std::uint8_t` counters that only ever increase (wrapping at 256). The
size is `(head - tail)` reduced to 8 bits; the slot of a counter is `counter & (N - 1)`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string w;
    unsigned n;
    std::cin >> w >> n;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") { long x; std::cin >> x; }
        else if (cmd == "pushn") { long k, v; std::cin >> k >> v; std::cout << "pushed 0\n"; }
        else if (cmd == "popn") { long k; std::cin >> k; std::cout << "popped 0 sum 0\n"; }
        else if (cmd == "pop") std::cout << "empty\n";
        else if (cmd == "state") std::cout << "size 0 head 0 tail 0\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

class Ring {
public:
    explicit Ring(unsigned n) : buf_(n), mask_(n - 1) {}
    unsigned size() const { return static_cast<std::uint8_t>(head_ - tail_); }
    bool push(long v) {
        if (size() == buf_.size()) return false;
        buf_[head_ & mask_] = v;
        ++head_;
        return true;
    }
    bool pop(long& v) {
        if (size() == 0) return false;
        v = buf_[tail_ & mask_];
        ++tail_;
        return true;
    }
    unsigned head() const { return head_; }
    unsigned tail() const { return tail_; }
private:
    std::vector<long> buf_;
    unsigned mask_;
    std::uint8_t head_ = 0, tail_ = 0;
};

int main() {
    std::string w;
    unsigned n;
    std::cin >> w >> n;
    Ring r(n);
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            long x;
            std::cin >> x;
            if (!r.push(x)) std::cout << "full " << x << '\n';
        } else if (cmd == "pop") {
            long v;
            if (r.pop(v)) std::cout << v << '\n';
            else std::cout << "empty\n";
        } else if (cmd == "pushn") {
            long k, v;
            std::cin >> k >> v;
            long p = 0;
            while (p < k && r.push(v + p)) ++p;
            std::cout << "pushed " << p << '\n';
        } else if (cmd == "popn") {
            long k, v, p = 0, sum = 0;
            std::cin >> k;
            while (p < k && r.pop(v)) {
                ++p;
                sum += v;
            }
            std::cout << "popped " << p << " sum " << sum << '\n';
        } else if (cmd == "state") {
            std::cout << "size " << r.size() << " head " << r.head() << " tail " << r.tail() << '\n';
        }
    }
}
```

```hint
`head_ - tail_` on two `std::uint8_t` values is computed as `int` and can be negative after a wrap. Cast the
result back to `std::uint8_t` to get the modular difference.
```

```hint
Full is `size() == N`, empty is `size() == 0`. No slot is wasted, and no flag is needed.
```

```stdin
ring 4
push 1
push 2
pop
state
pushn 5 10
state
pop
pop
pop
pop
pop
```

```expected
1
size 1 head 2 tail 1
pushed 3
size 4 head 5 tail 1
2
10
11
12
empty
```

```stdin
ring 128
pushn 200 0
popn 200
pushn 100 1000
popn 50
state
pushn 100 0
state
push 99
popn 128
state
```

```expected hidden
pushed 128
popped 128 sum 8128
pushed 100
popped 50 sum 51225
size 50 head 228 tail 178
pushed 78
size 128 head 50 tail 178
full 99
popped 128 sum 56728
size 0 head 50 tail 50
```

```stdin
ring 1
pop
push 5
push 6
state
pop
pop
```

```expected hidden
empty
full 6
size 1 head 1 tail 0
5
empty
```

```checks
must uint8_t :: Use 8-bit counters (std::uint8_t), as the problem asks.
must & :: Map a counter to a slot with a mask (`counter & (N - 1)`).
```
:::

:::exercise Contiguous DMA chunks from a ring {medium}
A UART transmit driver keeps outgoing bytes in a ring buffer and sends them by DMA. A DMA transfer needs a
**contiguous** block of memory, so the driver can only hand it the bytes up to the end of the array, and must
send the rest (from index 0) in a second transfer.

**Input:** the first line is `ring N` (any `N >= 1`). The ring has a read index `r`, a write index `w` (both
start at 0 and wrap at `N`) and a count `c`. Then commands:

- `put TEXT`: append the characters of `TEXT` (no spaces) one by one; characters that don't fit are dropped.
  If any were dropped, print `dropped K`.
- `dma K`: start a DMA transfer of up to `K` bytes from the read side: it takes `min(K, c, N - r)` bytes starting
  at index `r`. Print `dma "BYTES" from I` (the bytes and the start index), or `dma idle` if it takes 0 bytes.
  The bytes are consumed.
- `state`: print `r R w W count C`.

**Output:** as above.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int n;
    std::cin >> w >> n;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "put") { std::string t; std::cin >> t; }
        else if (cmd == "dma") { int k; std::cin >> k; std::cout << "dma idle\n"; }
        else if (cmd == "state") std::cout << "r 0 w 0 count 0\n";
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>

int main() {
    std::string w;
    std::size_t n;
    std::cin >> w >> n;
    std::string buf(n, '\0');
    std::size_t r = 0, wr = 0, c = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "put") {
            std::string t;
            std::cin >> t;
            std::size_t dropped = 0;
            for (char ch : t) {
                if (c == n) {
                    ++dropped;
                    continue;
                }
                buf[wr] = ch;
                wr = (wr + 1) % n;
                ++c;
            }
            if (dropped) std::cout << "dropped " << dropped << '\n';
        } else if (cmd == "dma") {
            std::size_t k;
            std::cin >> k;
            std::size_t take = std::min({k, c, n - r});
            if (take == 0) {
                std::cout << "dma idle\n";
                continue;
            }
            std::cout << "dma \"" << buf.substr(r, take) << "\" from " << r << '\n';
            r = (r + take) % n;
            c -= take;
        } else if (cmd == "state") {
            std::cout << "r " << r << " w " << wr << " count " << c << '\n';
        }
    }
}
```

```hint
The contiguous run starting at `r` ends either at the end of the data (`c` bytes) or at the end of the array
(`N - r` bytes), whichever comes first.
```

```hint
After a transfer that reaches the end of the array, `r` wraps to 0 and the next `dma` sends the part at the
start of the array.
```

```stdin
ring 8
put hello
dma 10
put world!
state
dma 10
dma 10
dma 10
state
```

```expected
dma "hello" from 0
r 5 w 3 count 6
dma "wor" from 5
dma "ld!" from 0
dma idle
r 3 w 3 count 0
```

```stdin
ring 5
dma 3
put abcdefg
dma 2
put xyz
state
dma 9
dma 9
dma 9
```

```expected hidden
dma idle
dropped 2
dma "ab" from 0
dropped 1
r 2 w 2 count 5
dma "cde" from 2
dma "xy" from 0
dma idle
```
:::

:::exercise Ping-pong and triple buffering {hard}
Simulate a DMA stream that fills `K` buffers in rotation while a processing task consumes them, and find which
blocks are processed in time, processed too late, or lost.

**Input:** one line: `buffers K half H blocks B costs C1 C2 ...` (`K >= 2`, `H >= 1`, `B >= 1`, at least one
cost). The DMA writes one sample per tick into block after block: block `b` (0-based) is written during ticks
`b*H .. (b+1)*H - 1` into buffer `b % K`, so it is **ready** at tick `(b+1)*H`, and its buffer starts being
**overwritten** by block `b + K` at tick `(b+K)*H`. Processing block `b` takes `C[b % (number of costs)]` ticks.

**Task:** processes blocks in order, one at a time. It starts block `b` at `S = max(ready(b), time the previous
processed block finished)` (the first block: `ready(0)`).

- If `S >= overwrite(b)`, the block is already being overwritten: print `block b dropped` and move on (no time is
  spent).
- Otherwise it finishes at `D = S + cost`. If `D <= overwrite(b)` print `block b ok start S done D`, else
  `block b late start S done D` (the DMA overwrote data while it was being processed).

**Output:** the block lines, then `ok A late L dropped X max_latency M`, where the latency of a processed block
(ok or late) is `D - ready(b)` and `M` is the largest one (0 if none).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long k, h, b;
    std::cin >> w >> k >> w >> h >> w >> b >> w;
    std::cout << "ok 0 late 0 dropped 0 max_latency 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string w;
    long k, h, blocks;
    std::cin >> w >> k >> w >> h >> w >> blocks >> w;
    std::vector<long> costs;
    long c;
    while (std::cin >> c) costs.push_back(c);
    long freeAt = 0, ok = 0, late = 0, dropped = 0, maxLat = 0;
    for (long b = 0; b < blocks; ++b) {
        long ready = (b + 1) * h;
        long overwrite = (b + k) * h;
        long start = std::max(ready, freeAt);
        if (start >= overwrite) {
            std::cout << "block " << b << " dropped\n";
            ++dropped;
            continue;
        }
        long done = start + costs[b % costs.size()];
        freeAt = done;
        maxLat = std::max(maxLat, done - ready);
        bool inTime = done <= overwrite;
        std::cout << "block " << b << (inTime ? " ok" : " late") << " start " << start << " done " << done << '\n';
        ++(inTime ? ok : late);
    }
    std::cout << "ok " << ok << " late " << late << " dropped " << dropped << " max_latency " << maxLat << '\n';
}
```

```hint
You don't need a tick-by-tick simulation: the ready and overwrite times of block `b` are formulas, and the task
is a single "free at" time that moves forward.
```

```hint
A dropped block doesn't advance the task's free time. That's what lets the task catch up after an overload.
```

```stdin
buffers 2 half 10 blocks 6 costs 8 8 15 25 8 8
```

```expected
block 0 ok start 10 done 18
block 1 ok start 20 done 28
block 2 late start 30 done 45
block 3 late start 45 done 70
block 4 dropped
block 5 dropped
ok 2 late 2 dropped 2 max_latency 30
```

```stdin
buffers 3 half 10 blocks 6 costs 8 8 15 25 8 8
```

```expected
block 0 ok start 10 done 18
block 1 ok start 20 done 28
block 2 ok start 30 done 45
block 3 late start 45 done 70
block 4 dropped
block 5 ok start 70 done 78
ok 4 late 1 dropped 1 max_latency 30
```

```stdin
buffers 2 half 4 blocks 8 costs 4 9 1 13 2
```

```expected hidden
block 0 ok start 4 done 8
block 1 late start 8 done 17
block 2 dropped
block 3 late start 17 done 30
block 4 dropped
block 5 dropped
block 6 late start 30 done 39
block 7 dropped
ok 1 late 3 dropped 4 max_latency 14
```

```stdin
buffers 2 half 5 blocks 3 costs 100
```

```expected hidden
block 0 late start 5 done 105
block 1 dropped
block 2 dropped
ok 0 late 1 dropped 2 max_latency 100
```
:::

Go deeper: [DMA and double buffering](#/learn/rt-interrupts-and-drivers/dma-and-double-buffering),
[Sharing data with ISRs](#/learn/rt-interrupts-and-drivers/sharing-data-with-isrs) and
[Pools, ring buffers and cache layout](#/learn/iv-systems-and-low-level-rounds/pools-ring-buffers-and-cache-layout).
