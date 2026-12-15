---
title: Debugging Scenarios
summary: Day 26 - the "how would you debug this?" round - random resets every few hours, bugs that appear only in release builds, stack overflow, priority inversion, ISR races, an I2C bus stuck low, memory corruption - with the tools (JTAG/SWD, watchpoints, logic analyzer, oscilloscope, UART printf versus ITM/SWO) and 20 scenario questions.
---

At 3-4 years of experience, interviewers expect you to have chased real bugs on real hardware, and the
debugging round tests exactly that. The question is open-ended ("a field unit resets every few hours,
what do you do?") and the grade comes from **method**, not from guessing the right cause first.

## The method to say out loud

1. **Characterize.** How often? All units or some? Since which firmware version or hardware revision?
   Correlated with temperature, load, a feature, uptime? Can I reproduce it on the bench?
2. **Collect evidence before changing anything.** Read the **reset-cause register** (watchdog, brown-out,
   software reset, lockup, pin reset). Capture the fault registers. Check the logs and the last thing the
   device did.
3. **Form hypotheses and rank them** by likelihood and by cost to test. Say two or three, not one.
4. **Test one at a time** with the least intrusive tool: a watchpoint, a GPIO toggle, a counter in RAM
   that survives reset, a logic analyzer capture.
5. **Fix the root cause, then prove it**: a regression test, a soak test of several times the original
   failure interval, and a check that the fix didn't just move the timing.

## The scenarios

**"The device resets every few hours."** First read the reset cause. Then the usual suspects:
- **Watchdog:** a task occasionally blocks too long (a lock, a slow flash erase, a retry loop). Log which
  task last checked in.
- **Stack overflow:** a rare path (deep error handling, a nested interrupt) runs past the stack. Paint the
  stacks with a pattern at boot and check the high-water marks; use the MPU or a stack-limit register
  (`PSPLIM` on Armv8-M) as a guard.
- **Heap exhaustion or fragmentation** if anything allocates after init: log the free and the largest
  free block over time.
- **Timer wraparound:** a 32-bit millisecond counter wraps after 49.7 days; a 16-bit tick counter after
  65.5 seconds at 1 kHz. Compare times with `(int32_t)(now - deadline) >= 0`, never `now >= deadline`.
- **Power:** brown-out when the radio transmits or a motor starts. Scope the supply rail with a trigger on
  the dip.

**"It works in the debug build but not in release."** Optimization exposes bugs that `-O0` hides:
- A flag shared with an ISR without `volatile` (or atomics): the optimizer keeps it in a register and the
  loop never sees the change.
- **Uninitialized variables**: at `-O0` they live in memory that happens to be zero; at `-O2` in a register
  holding garbage.
- **Undefined behavior** the optimizer exploits: signed overflow, out-of-bounds access, strict aliasing
  violations, a missing `return`.
- **Timing:** release code is faster, so a peripheral isn't ready yet, a busy-wait delay loop was deleted
  entirely, or a race window moved.
- **Different memory layout:** a buffer overflow now hits something important.

**Stack overflow symptoms:** random corruption of globals next to the stack, HardFaults with nonsense
stacked PCs, failures only on a rare path. Tools: stack painting and high-water marks
(`uxTaskGetStackHighWaterMark` in FreeRTOS), `-fstack-usage` and a call-graph analysis, an MPU guard
region, and the RTOS's overflow hook.

**Priority inversion symptoms:** a high-priority task occasionally misses its deadline by a large and
variable amount, and only when a low-priority task holds a shared mutex while medium-priority work is
busy. Fix: **priority inheritance** mutexes (FreeRTOS mutexes have it, binary semaphores don't), or a
priority ceiling, or shorter critical sections. The Mars Pathfinder resets in 1997 are the famous case.

**ISR race:** a 32-bit value updated in an ISR and read by the main loop on an 8-bit or 16-bit MCU can be
read half-old, half-new; a 64-bit timestamp on a 32-bit Cortex-M likewise. Read-modify-write of a shared
variable (`count++` in both contexts) loses updates. Fix: disable interrupts around the access, use
atomics (`LDREX`/`STREX` on Armv7-M), or read twice until two reads agree.

**I2C bus stuck low:** a slave was in the middle of sending a byte when the master reset, so it holds
SDA low waiting for clocks. The master can't generate a START. The recovery: switch SCL to a GPIO, clock
it **up to 9 times** until the slave releases SDA, then generate a STOP condition, then re-initialize the
I2C peripheral. Do this at boot as a matter of routine.

**Memory corruption:** a variable changes value and nothing writes it. Set a **data watchpoint**
(the DWT comparators on Cortex-M; `watch var` in GDB) on the address: the debugger halts on the
instruction that writes it. In the field, put canaries around suspicious buffers and check them
periodically; use the MPU to make code and constant regions read-only.

**HardFault:** read the stacked exception frame (`R0-R3, R12, LR, PC, xPSR`) from the stack that was in
use (bit 2 of `EXC_RETURN` in `LR` says MSP or PSP), then the fault status registers (`CFSR`, `HFSR`,
`MMFAR`, `BFAR`). The stacked PC points at (or just after, for imprecise bus faults) the faulting
instruction; look it up in the map file or with `addr2line`.

## The tools, and when each one is right

| Tool | Use it for | Watch out for |
| --- | --- | --- |
| JTAG / SWD debugger | breakpoints, stepping, memory inspection, fault registers | halting the core breaks real-time behavior (motors, comms) |
| Data watchpoint (DWT) | "who writes this address?" | a few comparators only |
| `printf` over UART | quick state dumps | slow (about 87 us per character at 115200 baud), blocking, changes timing (Heisenbugs) |
| ITM / SWO trace, RTT | fast logging through the debug port | needs a debug probe connected |
| GPIO toggle + scope | measuring ISR duration, latency, jitter | needs a spare pin |
| Logic analyzer | decoding I2C, SPI, UART, CAN; timing between many digital lines | shows only logic levels |
| Oscilloscope | analog truth: rise times, ringing, supply dips, noise | few channels |
| Reset-cause and fault registers, crash dump in no-init RAM | post-mortem in the field | must be captured before init code clears them |

Go deeper: [Logging and tracing](#/learn/rt-reliability-safety-and-production/logging-and-tracing),
[Faults, bootloaders and updates](#/learn/rt-reliability-safety-and-production/faults-bootloaders-and-updates),
[Watchdogs and low power](#/learn/rt-memory-timing-and-power/watchdogs-and-low-power).

## Interview answers

**"A field unit resets every few hours. How do you debug it?"**
"First I want data, not guesses: how many units, since which version, any pattern with uptime or load,
and the reset-cause register from an affected unit. If we don't log the reset cause and a crash record, I'd
add that first: reset cause, the stacked PC and fault registers, task high-water marks, written to a
no-init RAM section and reported on the next boot. Then the cause decides the path. Watchdog: which task
stopped checking in. HardFault: decode the PC and CFSR. Brown-out: scope the rail during transmit. With 'every
few hours' I'd also suspect a counter wrapping or a slow leak, so I'd log heap and stack watermarks over
time. Once I have a hypothesis I reproduce it on the bench, maybe by accelerating it, and after the fix I
soak test for several times the original interval."

**"It works in debug but fails in release."**
"Optimization exposes latent bugs, so I'd look for missing `volatile` on ISR-shared variables, uninitialized
locals, undefined behavior like signed overflow or aliasing, and timing assumptions such as a delay loop the
optimizer removed. I'd turn on `-Wall -Wextra`, run the code under sanitizers on the host if it's
portable, and bisect by optimizing individual files at `-O0` to find the module."

**"Explain priority inversion."**
"A high-priority task blocks on a mutex held by a low-priority task, and then medium-priority tasks preempt
the low one, so the high-priority task waits for unrelated work, unboundedly. The fix is priority
inheritance: the mutex holder temporarily runs at the priority of the highest waiter. Or keep critical
sections short, or use a priority ceiling."

## Scenario quizzes

:::quiz
A device in the field resets roughly every 6 hours. What is the most valuable **first** step?

- [ ] Increase the watchdog timeout
- [ ] Add `printf`s everywhere and wait for the next reset
- [x] Read the reset-cause register (and any saved crash record) from an affected unit
- [ ] Rewrite the code that changed most recently

The reset cause separates watchdog, brown-out, HardFault/lockup and software resets, which point to
completely different investigations. Raising the watchdog timeout hides the symptom.
:::

:::quiz
Units reset after exactly 49.7 days of uptime. What is the most likely cause?

- [ ] A memory leak
- [x] A 32-bit millisecond counter wrapping around, with a comparison like `now >= deadline`
- [ ] Flash wear
- [ ] Cosmic rays

`2^32` ms is 49.7 days. Compare with the wrap-safe form `static_cast<std::int32_t>(now - deadline) >= 0`
(valid as long as intervals are under 24.8 days).
:::

:::quiz
```cpp
bool dataReady = false;           // set to true in the UART ISR
void waitForData() { while (!dataReady) {} }
```

It works at `-O0` and hangs at `-O2`. Why?

- [ ] The ISR never runs at `-O2`
- [x] Without `volatile`/atomic, the compiler reads `dataReady` once and turns the loop into an infinite loop
- [ ] `bool` is not allowed in ISRs
- [ ] The stack is too small at `-O2`

Nothing in the loop changes `dataReady` as far as the compiler knows, so hoisting the load is legal.
Declare it `volatile` (or `std::atomic<bool>`).
:::

:::quiz
Which bugs commonly appear only in optimized builds? (Select all that apply.)

- [x] Uninitialized local variables
- [x] Busy-wait delay loops that the optimizer removes
- [x] Signed integer overflow checks that the optimizer deletes
- [ ] Syntax errors

At `-O0` locals often land on zeroed stack memory, empty loops are kept, and UB-based "impossible"
conditions are still tested. Optimization changes all three.
:::

:::quiz
A high-priority control task misses its deadline by a large, variable amount, only while a logging task
(low priority) is writing to an SD card and a network task (medium priority) is busy. Both the control
and logging tasks use a shared SPI mutex. What is this?

- [ ] Deadlock
- [x] Priority inversion
- [ ] Stack overflow
- [ ] Interrupt latency

The control task waits for the low-priority mutex holder, which can't run because the medium task
preempts it. The fix: a mutex with priority inheritance (or a priority ceiling), and short critical
sections.
:::

:::quiz
In FreeRTOS, which primitive gives you priority inheritance?

- [ ] A binary semaphore
- [x] A mutex (`xSemaphoreCreateMutex`)
- [ ] A counting semaphore
- [ ] A queue of length 1

FreeRTOS mutexes implement priority inheritance; binary semaphores don't (they're meant for signaling,
for example from an ISR). Using a binary semaphore as a lock is a classic cause of inversion.
:::

:::quiz
After a watchdog reset during development, the I2C sensor never responds again until power cycling. The
scope shows SDA held low. What's the standard recovery?

- [ ] Reset the I2C peripheral registers only
- [ ] Pull SDA high with a GPIO
- [x] Toggle SCL as a GPIO up to 9 times until SDA is released, then generate a STOP, then re-init I2C
- [ ] Wait for the sensor's internal timeout

The slave was mid-byte when the master reset and is waiting for clocks to finish shifting its data out.
Nine clocks guarantee it completes the byte and sees a NACK; the STOP resets its state machine. (Driving
SDA high against a slave pulling it low is a bus fight, not a recovery.)
:::

:::quiz
A global variable gets corrupted occasionally, and nothing in the code writes it on purpose. Which tool
finds the culprit fastest on the bench?

- [ ] An oscilloscope
- [x] A data watchpoint on the variable's address
- [ ] More `printf`s around every write to the variable
- [ ] Increasing the stack size

A hardware watchpoint (DWT on Cortex-M) halts on the exact instruction that writes the address, including
stray writes through bad pointers that you can't find by reading code.
:::

:::quiz
Adding a `printf` over UART makes an intermittent bug disappear. What does that suggest?

- [ ] The bug was in the UART driver
- [x] A timing-dependent bug (race condition or missing synchronization), and `printf` changed the timing
- [ ] The compiler had a bug that `printf` works around
- [ ] The bug is fixed

At 115200 baud each character takes about 87 us and `printf` may block. Use low-overhead tracing (ITM/SWO,
RTT, a RAM log buffer, or GPIO toggles) to observe without disturbing.
:::

:::quiz
You need to measure how long an ISR takes and how much its start time jitters. What is the simplest,
most accurate approach?

- [ ] Log timestamps with `printf` at entry and exit
- [x] Set a GPIO at ISR entry, clear it at exit, and measure the pulse on an oscilloscope or logic analyzer
- [ ] Step through the ISR with the debugger
- [ ] Estimate from the instruction count

A GPIO write costs a few cycles, and the scope shows duration, period and jitter directly with persistence
mode. Stepping in the debugger destroys timing entirely. (The DWT cycle counter is a good second option.)
:::

:::quiz
An I2C transfer fails intermittently. Which tool answers "are the edges too slow because the pull-ups
are too weak?"

- [ ] A logic analyzer
- [x] An oscilloscope
- [ ] A JTAG debugger
- [ ] A protocol decoder in software

A logic analyzer shows 0s and 1s at a threshold. Rise time, ringing and marginal voltage levels are
analog properties: you need a scope. (I2C rise time is set by the pull-up resistance and bus capacitance.)
:::

:::quiz
On a Cortex-M HardFault, `LR` holds `0xFFFFFFFD`. Where is the stacked exception frame?

- [ ] On the main stack (MSP)
- [x] On the process stack (PSP): the fault happened in thread mode on the process stack, typically in an RTOS task
- [ ] In the vector table
- [ ] It wasn't saved

Bit 2 of `EXC_RETURN` selects the stack: 1 means PSP. `0xFFFFFFF9` would mean thread mode on the MSP and
`0xFFFFFFF1` a fault inside another handler. A fault handler reads the frame from the right stack to get
the stacked PC.
:::

:::quiz
A Cortex-M0 HardFaults when parsing a packet with `uint32_t len = *(uint32_t*)(buf + 1);`. Most likely?

- [ ] Stack overflow
- [x] An unaligned word access, which Cortex-M0 doesn't support
- [ ] `buf` is `volatile`
- [ ] Integer overflow

Armv6-M faults on unaligned `LDR`. Armv7-M tolerates it for normal loads (unless trapping is enabled), so
the same code works on an M4 and fails on an M0. Use `memcpy` or assemble the bytes; this also avoids the
strict-aliasing violation.
:::

:::quiz
A DMA transfer completes, but the CPU reads stale data from the receive buffer on a Cortex-M7. Why?

- [ ] DMA can't write to RAM
- [x] The data cache holds old contents; the buffer must be invalidated after the DMA writes (or placed in non-cacheable memory)
- [ ] The buffer isn't `volatile`
- [ ] The DMA interrupt has the wrong priority

The DMA writes memory behind the cache's back. Invalidate the cache lines (aligned to the 32-byte line
size) before reading, clean them before a transmit DMA, or use an MPU region marked non-cacheable.
:::

:::quiz
How do you find a task's worst-case stack usage on a running RTOS system?

- [ ] Look at the size of its local variables
- [x] Fill the stack with a known pattern at creation and later find how much of the pattern was overwritten (the high-water mark)
- [ ] Count the functions in the task
- [ ] Use `sizeof` on the task function

Stack painting is how `uxTaskGetStackHighWaterMark` works. Combine it with `-fstack-usage`/call-graph
analysis (static worst case) and test the rare paths, since painting only shows what actually ran.
:::

:::quiz
A brown-out reset occurs whenever the cellular modem transmits. What should you check first?

- [ ] The watchdog configuration
- [x] The supply rail on an oscilloscope, triggered on the dip during the transmit burst
- [ ] The modem's AT command log
- [ ] Stack usage in the modem task

Modems draw current bursts of up to around 2 A during transmit. An undersized regulator, battery
internal resistance, or missing bulk capacitance makes the rail sag below the brown-out threshold.
:::

:::quiz
A 64-bit microsecond timestamp is incremented in a timer ISR and read by a task on a Cortex-M4. Rarely,
time appears to jump backwards by about 71 minutes. Why?

- [ ] Clock drift
- [x] The 64-bit read is two 32-bit loads; the ISR can update the value between them (torn read)
- [ ] The ISR priority is too low
- [ ] Integer overflow of the 64-bit value

If the low word wraps between the two loads, you combine a new low with an old high word (2^32 us is
71.6 minutes). Read with interrupts disabled, or read high, low, high again and retry if the high word
changed.
:::

:::quiz
The firmware runs fine with the debugger attached but hangs at startup when the board is powered alone.
Which of these is a likely cause? (Select all that apply.)

- [x] Code waits for something the debugger provided, such as semihosting `printf` or an SWO trace connection
- [x] Clock or power startup timing differs (no debugger reset delay, a crystal that starts slowly)
- [x] A watchdog that is frozen while the core is halted by the debugger but runs standalone
- [ ] The code is compiled differently when a debugger is attached

Semihosting calls trap to the debugger and hang without one. Debug probes also change reset timing, and
many MCUs freeze the watchdog in debug mode by configuration. The binary itself is the same.
:::

:::quiz
After an hour of soak testing, `uxTaskGetStackHighWaterMark` reports 12 words free for the comms task.
What do you conclude?

- [ ] The stack is fine: it didn't overflow
- [x] It's too close: the test may not have exercised the worst path; increase the stack and analyze the worst case
- [ ] The task has a memory leak
- [ ] The value is in bytes, so it's 12 bytes

A small margin under test means a rarer path (an error handler, a nested interrupt using the same stack, a
bigger packet) can overflow. Teams typically aim for a margin of 20-30 percent over the measured
worst case.
:::

:::quiz
An engineer "fixes" a field reset by increasing the watchdog timeout from 1 s to 10 s and the resets
stop. What should you say in a review?

- [ ] Approve it: resets are gone
- [x] The watchdog was reporting a real stall; find out which task blocks and why, or the device will now hang for up to 10 s instead of recovering
- [ ] Disable the watchdog entirely during operation
- [ ] Kick the watchdog from a timer interrupt instead

The watchdog is a symptom detector. Kicking it from a timer ISR is worse still: the ISR keeps running even
when every task is stuck, so the watchdog never fires.
:::

## Exercises

:::exercise Read the crash log {medium}
A device writes a compact event log. Each line is `TIME KIND ARGS`:

- `TIME kick TASK`: task `TASK` checked in with the watchdog supervisor
- `TIME stack TASK FREE`: stack high-water mark of `TASK`, in bytes free
- `TIME heap FREE`: free heap bytes
- `TIME reset CAUSE`: the device reset; `CAUSE` is `WDG`, `HARDFAULT`, `BROWNOUT` or `PIN`
- `TIME log ...`: free text (ignore)

After a reset, all tracking starts again (kicks, stack and heap readings count only since the previous
reset or the start of the log). For each `reset`, print `reset at TIME CAUSE: DIAGNOSIS` where:

- `WDG`: among tasks that kicked since the previous reset, the one whose **last** kick is oldest:
  `TASK starved since T` (`T` = that last kick time; on a tie, the alphabetically first task). If no task
  kicked, `no kicks`.
- `HARDFAULT`: the **earliest** `stack` line since the previous reset with `FREE < 64`:
  `stack TASK low at T (FREE bytes)`; otherwise the earliest `heap` line with `FREE < 256`:
  `heap low at T (FREE bytes)`; otherwise `unknown`.
- `BROWNOUT`: `power`. `PIN`: `manual`.

If the log has no resets, print `no resets`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    bool any = false;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        long t;
        std::string kind;
        in >> t >> kind;
        if (kind == "reset") {
            std::string cause;
            in >> cause;
            std::cout << "reset at " << t << ' ' << cause << ": unknown\n";
            any = true;
        }
    }
    if (!any) std::cout << "no resets\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>

struct Finding {
    bool found = false;
    long t = 0;
    std::string task;
    long free = 0;
};

int main() {
    std::map<std::string, long> lastKick;   // ordered: ties resolve alphabetically
    Finding lowStack, lowHeap;
    std::string line;
    bool any = false;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        long t;
        std::string kind;
        if (!(in >> t >> kind)) continue;
        if (kind == "kick") {
            std::string task;
            in >> task;
            lastKick[task] = t;
        } else if (kind == "stack") {
            std::string task;
            long free;
            in >> task >> free;
            if (free < 64 && !lowStack.found) lowStack = {true, t, task, free};
        } else if (kind == "heap") {
            long free;
            in >> free;
            if (free < 256 && !lowHeap.found) lowHeap = {true, t, "", free};
        } else if (kind == "reset") {
            std::string cause;
            in >> cause;
            any = true;
            std::cout << "reset at " << t << ' ' << cause << ": ";
            if (cause == "WDG") {
                if (lastKick.empty()) {
                    std::cout << "no kicks";
                } else {
                    auto oldest = lastKick.begin();
                    for (auto it = lastKick.begin(); it != lastKick.end(); ++it)
                        if (it->second < oldest->second) oldest = it;
                    std::cout << oldest->first << " starved since " << oldest->second;
                }
            } else if (cause == "HARDFAULT") {
                if (lowStack.found)
                    std::cout << "stack " << lowStack.task << " low at " << lowStack.t << " (" << lowStack.free
                              << " bytes)";
                else if (lowHeap.found)
                    std::cout << "heap low at " << lowHeap.t << " (" << lowHeap.free << " bytes)";
                else
                    std::cout << "unknown";
            } else if (cause == "BROWNOUT") {
                std::cout << "power";
            } else {
                std::cout << "manual";
            }
            std::cout << '\n';
            lastKick.clear();
            lowStack = Finding{};
            lowHeap = Finding{};
        }
    }
    if (!any) std::cout << "no resets\n";
}
```

```hint
Keep three pieces of state between resets: the last kick time per task, the first low-stack reading and
the first low-heap reading. Clear all three after printing a reset.
```

```hint
A `std::map<std::string, long>` iterates alphabetically, so scanning it with a strict `<` picks the
alphabetically first task on a tie.
```

```stdin
0 log boot v1.4.2
10 kick comms
12 kick sensor
20 stack comms 400
30 kick comms
31 kick sensor
40 kick comms
2040 reset WDG
2041 log boot v1.4.2
2050 stack comms 48
2060 heap 100
2070 stack sensor 12
2080 reset HARDFAULT
```

```expected
reset at 2040 WDG: sensor starved since 31
reset at 2080 HARDFAULT: stack comms low at 2050 (48 bytes)
```

```stdin
5 heap 300
6 heap 255
7 heap 10
8 reset HARDFAULT
9 reset HARDFAULT
10 kick b
10 kick a
11 reset WDG
12 reset WDG
13 reset BROWNOUT
14 stack x 64
15 reset PIN
```

```expected hidden
reset at 8 HARDFAULT: heap low at 6 (255 bytes)
reset at 9 HARDFAULT: unknown
reset at 11 WDG: a starved since 10
reset at 12 WDG: no kicks
reset at 13 BROWNOUT: power
reset at 15 PIN: manual
```

```stdin
1 log nothing to see
2 kick main
```

```expected hidden
no resets
```
:::

:::exercise Memory corruption detector {medium}
Simulate a 256-byte RAM region with guarded buffers, the way a debug build hunts corruption.

- `alloc NAME SIZE`: buffers are laid out one after another from address 0: a 4-byte **head canary**,
  `SIZE` data bytes, a 4-byte **tail canary**. Canary bytes are `DE AD BE EF`. Data starts as zeros. (The
  layout always fits.)
- `write NAME OFFSET LEN VALUE`: a (possibly buggy) write of `LEN` bytes of value `VALUE` (decimal 0-255)
  starting at `NAME`'s data address + `OFFSET`. `OFFSET` may be negative. Bytes that fall outside the
  256-byte region are dropped. Count writes from 1.
- `watch NAME`: arm a hardware-style watchpoint on `NAME`'s tail canary (4 bytes). Only one watchpoint
  exists; a new `watch` replaces it. Whenever a later write touches any watched byte, print
  `watchpoint: write #K to NAME2+OFF hit NAME tail` (the write's buffer and offset as given, with `+OFF`
  printed as `+3` or `-2`), once per write.
- `check`: for every buffer in allocation order, report each damaged canary (any byte differs) as
  `NAME head corrupted` or `NAME tail corrupted`; print `all canaries intact` if none are damaged.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "check") std::cout << "all canaries intact\n";
        else std::cin.ignore(1000, '\n');
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

struct Buffer {
    std::string name;
    int head;     // address of the head canary
    int size;
    int data() const { return head + 4; }
    int tail() const { return head + 4 + size; }
};

const std::uint8_t CANARY[4] = {0xDE, 0xAD, 0xBE, 0xEF};

int main() {
    std::uint8_t ram[256] = {};
    std::vector<Buffer> bufs;
    int nextAddr = 0, writes = 0, watchIdx = -1;
    auto find = [&](const std::string& n) {
        for (std::size_t i = 0; i < bufs.size(); ++i)
            if (bufs[i].name == n) return static_cast<int>(i);
        return -1;
    };
    auto intact = [&](int addr) {
        for (int k = 0; k < 4; ++k)
            if (ram[addr + k] != CANARY[k]) return false;
        return true;
    };
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "alloc") {
            Buffer b;
            std::cin >> b.name >> b.size;
            b.head = nextAddr;
            for (int k = 0; k < 4; ++k) {
                ram[b.head + k] = CANARY[k];
                ram[b.tail() + k] = CANARY[k];
            }
            nextAddr = b.tail() + 4;
            bufs.push_back(b);
        } else if (cmd == "write") {
            std::string name;
            int off, len, value;
            std::cin >> name >> off >> len >> value;
            ++writes;
            const Buffer& b = bufs[static_cast<std::size_t>(find(name))];
            int start = b.data() + off;
            bool hit = false;
            for (int a = start; a < start + len; ++a) {
                if (a < 0 || a >= 256) continue;
                ram[a] = static_cast<std::uint8_t>(value);
                if (watchIdx >= 0) {
                    int wt = bufs[static_cast<std::size_t>(watchIdx)].tail();
                    if (a >= wt && a < wt + 4) hit = true;
                }
            }
            if (hit)
                std::cout << "watchpoint: write #" << writes << " to " << name << (off < 0 ? "" : "+") << off
                          << " hit " << bufs[static_cast<std::size_t>(watchIdx)].name << " tail\n";
        } else if (cmd == "watch") {
            std::string name;
            std::cin >> name;
            watchIdx = find(name);
        } else if (cmd == "check") {
            bool all = true;
            for (const auto& b : bufs) {
                if (!intact(b.head)) { std::cout << b.name << " head corrupted\n"; all = false; }
                if (!intact(b.tail())) { std::cout << b.name << " tail corrupted\n"; all = false; }
            }
            if (all) std::cout << "all canaries intact\n";
        }
    }
}
```

```hint
Keep the RAM as a real `uint8_t[256]` and compute addresses: buffer `i` has its head canary at `head`,
data at `head + 4`, tail canary at `head + 4 + size`, and the next buffer starts 4 bytes after that.
```

```hint
A write can hit the canary of a **different** buffer (writing past the end of `a` lands in `a`'s tail,
then in `b`'s head). Check every byte against the watched range.
```

```stdin
alloc rx 8
alloc tx 4
check
write rx 0 8 65
check
watch rx
write rx 0 9 66
write tx -1 1 0
check
```

```expected
all canaries intact
all canaries intact
watchpoint: write #2 to rx+0 hit rx tail
rx tail corrupted
tx head corrupted
```

```stdin
alloc a 2
alloc b 2
alloc c 2
watch b
write a 0 6 7
write c -12 1 255
write b 2 1 222
write b 3 1 173
check
watch a
write c 100 300 1
check
```

```expected hidden
watchpoint: write #3 to b+2 hit b tail
watchpoint: write #4 to b+3 hit b tail
a tail corrupted
b head corrupted
a tail corrupted
b head corrupted
```
:::
