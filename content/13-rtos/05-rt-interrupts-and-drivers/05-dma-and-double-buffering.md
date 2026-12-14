---
title: DMA and Double Buffering
summary: What a DMA controller does, half-transfer and transfer-complete interrupts, circular mode and ping-pong buffers, cache coherency on Cortex-M7, and how to choose between polling, interrupt-driven and DMA transfers with numbers.
---

Moving a byte from a peripheral's data register into RAM is trivial work, but at a megabit per second it
is 100,000 trivial pieces of work per second. A **DMA controller** (direct memory access) is a small bus
master that does those copies by itself, triggered by the peripheral, while the CPU runs something else.

## What you configure

A DMA *channel* (STM32 calls them *streams*) is a little state machine with:

| Setting | Meaning |
| --- | --- |
| source / destination address | e.g. `&USART2->DR` and a buffer in RAM |
| increment flags | memory address increments after each item, peripheral address stays fixed |
| item size | 8, 16 or 32 bits |
| count | number of items to move (`NDTR` on STM32: counts **down** as it goes) |
| request line | which peripheral event triggers one item (UART RXNE, ADC end-of-conversion, timer update...) |
| mode | normal (stop at the end) or **circular** (reload the count and start over) |
| interrupts | **half-transfer** (HT), **transfer-complete** (TC), transfer-error (TE) |

```cpp
// Target code (STM32 HAL): continuous ADC sampling into a circular buffer.
static std::uint16_t adcBuf[2 * 256];                 // two halves of 256 samples

void start() {
    HAL_ADC_Start_DMA(&hadc1, reinterpret_cast<std::uint32_t*>(adcBuf), 2 * 256);   // DMA in circular mode
}
extern "C" void HAL_ADC_ConvHalfCpltCallback(ADC_HandleTypeDef*) { notify(0); }  // first half is full
extern "C" void HAL_ADC_ConvCpltCallback(ADC_HandleTypeDef*)     { notify(1); }  // second half is full
```

## Double buffering

With one buffer, the CPU must finish with the data before the DMA overwrites it, which in circular mode is
*immediately*. The standard fix is **ping-pong** (double) buffering:

- the DMA fills half A while the software processes half B, then they swap;
- in circular mode on a single buffer, the **HT** interrupt says "first half ready" and **TC** says
  "second half ready", so one buffer of `2H` items behaves as two halves of `H`;
- some controllers have a true double-buffer mode with two address registers (STM32's `DBM` with
  `M0AR`/`M1AR`), which allows swapping in buffers from a pool.

The **deadline** is simple and hard: processing one half must finish before the DMA comes back to it,
that is within `H` sample periods. If it doesn't, the DMA writes over data being read: an **overrun**, which
in audio sounds like a click and in a control loop is a wrong measurement. Detect it, count it, never
ignore it.

```text
DMA writes:   [ half 0 ][ half 1 ][ half 0 ][ half 1 ] ...
                        ^HT       ^TC       ^HT
task:                   [proc 0 ]  [proc 1 ] [proc 0 ]       ok: each finishes before the DMA returns
task (slow):            [proc 0 ......... ]                  overrun: DMA re-enters half 0 while it is read
```

For variable-length input (UART packets), DMA alone doesn't know when a message ended. The usual answer is
circular DMA plus the UART's **IDLE line** interrupt (or a receiver timeout): on idle, read how far the DMA
has written (from `NDTR`) and hand that slice to the protocol layer.

## Caches and DMA

On cores with a data cache (Cortex-M7, Cortex-A) the CPU and the DMA can disagree about memory:

- before a DMA **transmit** from RAM, **clean** the cache lines (write dirty data to RAM), or the DMA sends
  stale bytes;
- after a DMA **receive** into RAM, **invalidate** the cache lines before reading, or the CPU reads stale
  cached bytes;
- buffers must be aligned to and sized in whole **cache lines** (32 bytes on Cortex-M7), or invalidating
  one buffer destroys a neighbour's dirty data.

The alternative is to put DMA buffers in a region the MPU marks non-cacheable. Cortex-M0/M3/M4 have no data
cache, which is why code ported from an M4 to an M7 sometimes breaks only there.

> **Pitfall:** A DMA buffer must outlive the transfer. Starting a transfer from a local array and returning
> from the function lets the DMA write into whatever reuses that stack memory later. Use static buffers,
> or buffers owned by an object that lives as long as the driver.

## Polling, interrupts or DMA?

| Strategy | CPU cost | Latency | Use when |
| --- | --- | --- | --- |
| **Polling** (busy-wait on a status flag) | 100% while waiting | as low as it gets | bring-up, very short waits, or a bootloader that has nothing else to do |
| **Interrupt per item** | a fixed overhead per byte (entry, handler, exit: often 50-200 cycles) | low | low to moderate rates, irregular traffic |
| **DMA** | a setup and an interrupt per *block* | one block (or an idle timeout) | high rates, streaming, large transfers |

The interrupt cost scales with the byte rate; DMA's cost scales with the number of blocks. A quick
calculation tells you when interrupts stop being acceptable:

```cpp run
#include <iostream>

// CPU load in tenths of a percent: (events/s * cycles per event) / (cycles/s) * 1000.
long loadPermille(long eventsPerSec, long cyclesPerEvent, long cpuHz) {
    return eventsPerSec * cyclesPerEvent * 1000 / cpuHz;
}

int main() {
    const long cpuHz = 72'000'000;
    const long irqCycles = 120, dmaCyclesPerBlock = 400, block = 64;
    for (long baud : {9600L, 115200L, 1000000L, 4000000L}) {
        long bytesPerSec = baud / 10;                             // 8N1: 10 bits per byte
        long irq = loadPermille(bytesPerSec, irqCycles, cpuHz);
        long dma = loadPermille((bytesPerSec + block - 1) / block, dmaCyclesPerBlock, cpuHz);
        std::cout << baud << " baud: interrupt " << irq / 10 << '.' << irq % 10
                  << "%, DMA " << dma / 10 << '.' << dma % 10 << "%\n";
    }
}
```

```output
9600 baud: interrupt 0.1%, DMA 0.0%
115200 baud: interrupt 1.9%, DMA 0.1%
1000000 baud: interrupt 16.6%, DMA 0.8%
4000000 baud: interrupt 66.6%, DMA 3.4%
```

At 115200 baud interrupts are fine; at a few megabaud they eat most of the CPU, and the per-byte deadline
(one byte time is 2.5 µs at 4 Mbaud) makes any longer critical section lose data. DMA turns a per-byte
deadline into a per-block one.

:::quiz
A DMA channel fills a 512-sample circular buffer with HT and TC interrupts enabled, one sample every
20 µs. How long does the software have to process each half?

- [ ] 20 µs
- [x] 5.12 ms
- [ ] 10.24 ms
- [ ] Unlimited, as long as it eventually finishes

Each half is 256 samples, so the DMA comes back to a half 256 x 20 µs = 5.12 ms after it was handed over.
:::

:::quiz
On a Cortex-M7 with the data cache enabled, a UART receives a packet by DMA into a buffer the CPU then
parses. What must the driver do before parsing?

- [ ] Clean the cache lines covering the buffer
- [x] Invalidate the cache lines covering the buffer
- [ ] Nothing: DMA always goes through the cache
- [ ] Disable interrupts while parsing

The DMA wrote RAM behind the cache's back. Invalidating discards stale cached copies so the CPU reloads the
new data. Cleaning is for the opposite direction (CPU-written data the DMA will read).
:::

:::exercise Transfer strategy calculator {easy}
Compute the CPU load of interrupt-driven and DMA reception for several links and pick a strategy.

**Input:** the first line is `cpu HZ irq I dma B block S`: CPU clock in Hz, cycles per interrupt (one per
byte), cycles per DMA block (setup + completion interrupt) and the DMA block size in bytes. Then lines
`NAME BAUD` (8N1 framing: 10 bits per byte, so `BAUD / 10` bytes per second, integer division).

**Rules,** all in integer arithmetic:

- interrupt load (per-mille) = `bytes * I * 1000 / HZ`
- DMA load (per-mille) = `ceil(bytes / S) * B * 1000 / HZ`
- choice: `interrupt` if the interrupt load is below 50 per-mille (5.0%), otherwise `dma`.

**Output:** `NAME: interrupt X.Y%, dma X.Y%, use CHOICE` where `X.Y` is the per-mille value divided by 10
with one decimal (e.g. 166 per-mille prints `16.6`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long hz, irq, dma, block;
    std::cin >> w >> hz >> w >> irq >> w >> dma >> w >> block;
    std::string name;
    long baud;
    while (std::cin >> name >> baud) {
        std::cout << name << ": interrupt 0.0%, dma 0.0%, use interrupt\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

std::string pct(long permille) { return std::to_string(permille / 10) + '.' + std::to_string(permille % 10); }

int main() {
    std::string w;
    long hz, irq, dma, block;
    std::cin >> w >> hz >> w >> irq >> w >> dma >> w >> block;
    std::string name;
    long baud;
    while (std::cin >> name >> baud) {
        long bytes = baud / 10;
        long irqLoad = bytes * irq * 1000 / hz;
        long dmaLoad = (bytes + block - 1) / block * dma * 1000 / hz;
        std::cout << name << ": interrupt " << pct(irqLoad) << "%, dma " << pct(dmaLoad) << "%, use "
                  << (irqLoad < 50 ? "interrupt" : "dma") << '\n';
    }
}
```

```hint
`ceil(a / b)` for positive integers is `(a + b - 1) / b`. Multiply before dividing by `HZ`, or small loads
round down to zero.
```

```stdin
cpu 72000000 irq 120 dma 400 block 64
gps 9600
console 115200
sensor 1000000
radio 4000000
```

```expected
gps: interrupt 0.1%, dma 0.0%, use interrupt
console: interrupt 1.9%, dma 0.1%, use interrupt
sensor: interrupt 16.6%, dma 0.8%, use dma
radio: interrupt 66.6%, dma 3.4%, use dma
```

```stdin
cpu 16000000 irq 200 dma 1000 block 16
slow 300
edge 40000
fast 2000000
```

```expected hidden
slow: interrupt 0.0%, dma 0.0%, use interrupt
edge: interrupt 5.0%, dma 1.5%, use dma
fast: interrupt 250.0%, dma 78.1%, use dma
```
:::

:::exercise Ping-pong overrun detector {hard}
Simulate circular DMA into a two-half buffer with a processing task, detect overruns, and report what the
task actually read.

**Input:** one line `half H cost P samples N`: each half holds `H` samples, the task needs `P` ticks to
process one half, and the DMA writes `N` samples in total.

**Model:** the buffer has `2H` slots, initially 0. At tick `t` (from 0 to `N - 1`) the DMA writes the value
`t` into slot `t % 2H`. When it writes the last slot of a half (slot `H - 1` or `2H - 1`), that half is
**complete**: it is handed to the task. The task processes completed halves in order, one at a time; it
reads the half's `H` slots at the **end** of processing (so it sees whatever is in them then) and prints
`T processed half X sum S` (`S` is the sum of the slots).

**At each tick `t`, in this order:**

1. If the task's current half finishes at `t` (it started at `t - P`), it prints and becomes idle.
2. Overrun check: if the DMA is about to write the **first** slot of a half that is complete and not yet
   finished processing (queued or in progress), print `t overrun half X`.
3. The DMA writes slot `t % 2H`; if that completes a half, queue it.
4. If the task is idle and a half is queued, it starts on the oldest one (finishing at `t + P`).

After tick `N - 1`, no more samples arrive; let the task finish everything queued (time keeps advancing in
whole ticks, steps 1 and 4 only).

**Output:** the lines above in order, then `halves H2 overruns O`, where `H2` is the number of halves
processed.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long h, p, n;
    std::cin >> w >> h >> w >> p >> w >> n;
    std::cout << "halves 0 overruns 0\n";
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string w;
    long h, p, n;
    std::cin >> w >> h >> w >> p >> w >> n;
    std::vector<long> buf(2 * h, 0);
    std::deque<long> queued;               // complete halves waiting for the task
    long current = -1, finishAt = 0;       // half being processed, -1 = idle
    long processed = 0, overruns = 0;
    auto busyWith = [&](long half) {
        if (current == half) return true;
        for (long q : queued)
            if (q == half) return true;
        return false;
    };
    for (long t = 0; t < n || current >= 0 || !queued.empty(); ++t) {
        if (current >= 0 && finishAt == t) {
            long sum = 0;
            for (long i = 0; i < h; ++i) sum += buf[current * h + i];
            std::cout << t << " processed half " << current << " sum " << sum << '\n';
            ++processed;
            current = -1;
        }
        if (t < n) {
            long slot = t % (2 * h);
            long half = slot / h;
            if (slot % h == 0 && busyWith(half)) {
                std::cout << t << " overrun half " << half << '\n';
                ++overruns;
            }
            buf[slot] = t;
            if (slot % h == h - 1) queued.push_back(half);
        }
        if (current < 0 && !queued.empty()) {
            current = queued.front();
            queued.pop_front();
            finishAt = t + p;
        }
    }
    std::cout << "halves " << processed << " overruns " << overruns << '\n';
}
```

```hint
Track the task's state as "current half and finish tick" plus a FIFO of complete halves. A half is "in
use" if it is the current one or in the FIFO.
```

```hint
With a fast enough task the sum of a half is easy to predict (the values are the tick numbers). When the
sum is larger than expected, the task read samples the DMA wrote after the overrun.
```

```stdin
half 4 cost 3 samples 16
```

```expected
6 processed half 0 sum 6
10 processed half 1 sum 22
14 processed half 0 sum 38
18 processed half 1 sum 54
halves 4 overruns 0
```

```stdin
half 4 cost 6 samples 16
```

```expected
8 overrun half 0
9 processed half 0 sum 14
12 overrun half 1
15 processed half 1 sum 46
21 processed half 0 sum 38
27 processed half 1 sum 54
halves 4 overruns 2
```

```stdin
half 2 cost 5 samples 12
```

```expected hidden
4 overrun half 0
6 processed half 0 sum 9
6 overrun half 1
8 overrun half 0
10 overrun half 1
11 processed half 1 sum 17
16 processed half 0 sum 17
21 processed half 1 sum 21
26 processed half 0 sum 17
31 processed half 1 sum 21
halves 6 overruns 4
```
:::
