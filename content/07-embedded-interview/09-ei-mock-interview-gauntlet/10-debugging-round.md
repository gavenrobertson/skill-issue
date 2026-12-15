---
title: "Mock: The Live Debugging Round"
summary: A 60-minute scenario-driven debugging interview - the interviewer reveals symptoms, logs, register dumps and logic-analyzer traces step by step and you choose the next step or the root cause (22 questions across five incidents), then decode a captured UART trace with framing and parity errors (medium) and find priority inversion and starvation in a task-switch trace (hard), with a scorecard of what methodical debugging looks like.
---

In a live debugging round there's no code to write at first. The interviewer describes a failure and
answers your questions with evidence: a log line, a register value, a scope screenshot described in
words. What's graded is your **method**: do you gather evidence before guessing, narrow the search
space, form one hypothesis at a time and test it, and know which tool answers which question?

How to run this mock: read each step, say out loud what you'd do next and why, *then* answer the
question. Don't scroll ahead: the next step is the interviewer's answer to the right question.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | Mention the hardest bug you've found and how |
| 3-30 | Five incidents | For each: clarify, gather evidence, hypothesize, test, fix, prevent |
| 30-42 | Coding 1 (medium) | Decode a UART capture; list the error cases first |
| 42-57 | Coding 2 (hard) | Analyze a scheduler trace for inversion and starvation |
| 57-60 | Your questions | Ask what their worst field bug was |

## Incident 1: resets in the field

"Our data logger resets every few hours at some customer sites, never on our bench."

:::quiz
What's your first move?

- [ ] Increase the watchdog timeout so it stops resetting
- [x] Find out *why* it reset: read and log the MCU's reset-cause flags on every boot (watchdog, brown-out, software, pin, power-on) and collect them from the field units
- [ ] Rewrite the main loop
- [ ] Ask the customer to stop using it

The reset-cause register splits the problem space in one step: a brown-out points at power, a watchdog
reset at a hang, a software reset at a fault handler or an assert. Many teams log it plus a small
"last breadcrumb" record in RAM that survives the reset.
:::

**Evidence:** every reset is flagged as the independent watchdog. A breadcrumb in a no-init RAM section
shows the last task to check in with the supervisor was `storageTask`, inside `flushLog()`.

:::quiz
What does this tell you, and what's next?

- [ ] The watchdog hardware is faulty
- [x] Something stalls or crashes during `flushLog()`; next, add finer breadcrumbs inside it and check whether it can block forever (an unbounded wait on the SD card or flash) or corrupt memory
- [ ] The supervisor's check-in interval is wrong, so just increase it
- [ ] `storageTask` must have the highest priority

A watchdog reset says "a hang happened", not where. Breadcrumbs narrow it down; then you look for waits
without timeouts and for corruption that leads to a fault loop.
:::

**Evidence:** finer breadcrumbs show the stall happens in a rarely used path that formats a long error
message into a 512-byte local buffer. `uxTaskGetStackHighWaterMark` on the bench shows `storageTask`
normally has 180 bytes of stack left.

:::quiz
What's the most likely root cause?

- [ ] The SD card is slow
- [x] A stack overflow: the 512-byte local buffer in the rare path needs more stack than the task has, corrupting a neighboring task's stack or the TCB, and the system hangs
- [ ] The watchdog is fed too often
- [ ] A compiler bug

180 bytes left in the common path says nothing about the rare path. Stack overflows often corrupt
something else and show up as a hang or a fault somewhere unrelated.
:::

:::quiz
Which changes fix it *and* prevent the class of bug? (Select all that apply.)

- [x] Move the buffer to static storage (or a smaller buffer with bounded formatting) in the rare path
- [x] Enable the RTOS stack overflow check (for example FreeRTOS `configCHECK_FOR_STACK_OVERFLOW`) and an MPU stack guard where available, and log a specific fault code
- [x] Measure worst-case stack per task (static analysis with `-fstack-usage` plus call-graph tools, and high-water marks under a test that exercises the error paths)
- [ ] Double every task's stack and move on

Doubling stacks hides the problem until the next feature. Detection plus measurement turns a mystery
reset into a logged, specific fault.
:::

:::quiz
Why did it never happen on the bench?

- [ ] The bench units have more RAM
- [x] The error path that formats the long message only runs on errors that the customer sites trigger (for example a full or flaky storage card), which the bench never exercised
- [ ] The watchdog is disabled on the bench
- [ ] Field units run a different compiler

"Works on the bench" usually means "the bench doesn't exercise that path". Fault injection tests (fill
the card, unplug it, corrupt a file) are how you catch this before customers do.
:::

## Incident 2: an I2C sensor reads 0xFF

"After we added a second sensor board on a 30 cm cable, reads from the original sensor sometimes
return 0xFF bytes. The bus runs at 400 kHz."

:::quiz
What evidence do you ask for first?

- [ ] The source code of the sensor driver
- [x] A logic analyzer capture of SDA/SCL during a failing read, and an oscilloscope look at the edges (rise times, levels)
- [ ] A new sensor
- [ ] The compiler version

A logic analyzer shows the protocol (ACK/NACK, addresses, data); a scope shows the analog side. A
change in wiring points at the analog side, so look at both.
:::

**Evidence** (logic analyzer, decoded):

```text
S 0x48 W ACK  0x00 ACK  Sr 0x48 R ACK  0xFF ACK  0xFF NACK  P      <- failing
S 0x48 W ACK  0x00 ACK  Sr 0x48 R ACK  0x1A ACK  0x40 NACK  P      <- good
```

The scope shows SDA and SCL rising edges taking about 1 us to reach the high threshold.

:::quiz
What's the most likely root cause?

- [ ] The sensor's address changed
- [x] The pull-up resistors are too weak for the added bus capacitance of the cable and second board, so edges rise too slowly for 400 kHz and bits are sampled before the line reaches high (or a low bit isn't driven in time)
- [ ] The firmware reads the wrong register
- [ ] The second sensor has the same address

Fast-mode I2C limits rise time to 300 ns. Pull-up resistance times bus capacitance sets the rise time,
and a cable adds a lot of capacitance. A 0xFF read is a typical symptom of a slave that didn't drive
data correctly, while the analyzer may decode a "clean" looking ACK at a lower threshold.
:::

:::quiz
Which fixes are reasonable? (Select all that apply.)

- [x] Stronger (lower value) pull-ups, within the devices' sink current limits
- [x] Lower the bus speed to 100 kHz
- [x] An I2C bus buffer or extender for the cable segment
- [ ] Add a retry loop that reads until the value isn't 0xFF

Retrying hides a marginal analog problem that will get worse with temperature and production
variation. Fix the electrical cause, then consider retries as defense in depth.
:::

:::quiz
How do you prove the fix worked?

- [ ] Run it once and see a good value
- [x] Re-measure rise times on the scope against the limit, then run a long soak test that counts failed reads (zero over, say, a million transactions) including at temperature extremes
- [ ] Ask the hardware team if it's fixed
- [ ] Check that the code compiles

Intermittent bugs need a measured failure rate before and after. "It worked once" proves nothing.
:::

:::quiz
Before touching hardware, which question to the hardware team is the most useful?

- [ ] "Is the sensor broken?"
- [x] "What pull-up values are fitted, and what's the estimated bus capacitance now that the cable and second board are attached?"
- [ ] "Can we use SPI instead?"
- [ ] "Which I2C library do we use?"

Rise time is roughly proportional to R × C. Knowing both lets you check against the I2C limits on
paper before measuring.
:::

## Incident 3: a HardFault after turning on optimization

"Release builds (`-O2`) HardFault at startup; debug builds (`-O0`) work. Here's the fault handler's
output."

```text
CFSR  = 0x00008200
BFAR  = 0x00000004
PC    = 0x08001A3C   (in Sensor::begin())
LR    = 0x08000F11
```

:::quiz
What do CFSR bits 9 and 15 (0x8200) tell you?

- [ ] An undefined instruction
- [x] A precise data bus fault (PRECISERR), and BFAR holds the faulting address (BFARVALID)
- [ ] A stack overflow
- [ ] A divide by zero

Precise bus faults are reported at the exact instruction that caused them, so the stacked PC points at
it. BFAR = 4 is the key clue.
:::

:::quiz
A load from address 0x00000004 inside `Sensor::begin()`. What's the most likely bug?

- [ ] The flash is corrupted
- [x] A null pointer dereference: code reads a member at offset 4 through a pointer that is null (for example `bus_->config` with `bus_ == nullptr`)
- [ ] An unaligned access
- [ ] The vector table is wrong

A small faulting address is almost always "null plus a member offset". (On many Cortex-M parts address
0 is mapped to flash or boot memory, so a read of address 4 may even succeed silently; here the memory
map makes it fault, which is the lucky case.)
:::

:::quiz
Why would it work at `-O0` but fault at `-O2`?

- [x] It's probably undefined behavior or an initialization-order issue that optimization exposes, such as a global `Sensor` constructed before the global bus object it points to (static initialization order across files)
- [ ] `-O2` is buggy for ARM
- [ ] `-O0` disables the bus fault
- [ ] The stack is larger at `-O2`

Optimization changes inlining, ordering and timing. A global object whose constructor uses another
global from a different translation unit has unspecified initialization order. Fix: construct in a
defined order inside `main` (or use function-local statics), and run with the debugger to confirm.
:::

:::quiz
What do you do with the `PC` and `LR` values?

- [ ] Nothing, they are random
- [x] Look them up in the map file or with `addr2line -e firmware.elf 0x08001A3C` (and the LR, with bit 0 cleared) to get the exact source lines of the fault and the caller
- [ ] Write them into the vector table
- [ ] Compare them with the debug build's values

Keep the ELF of every release build: without it, field crash dumps can't be decoded.
:::

## Incident 4: UART overruns at 921600 baud

"A module streams data to our MCU at 921600 baud. Every few seconds we get an overrun error and lose
bytes. The RX interrupt is short."

:::quiz
How long do you have to read each byte at 921600 baud (8N1, no FIFO)?

- [ ] About 1 ms
- [ ] About 100 us
- [x] About 10.9 us (10 bits per byte)
- [ ] About 1 us

921600 / 10 = 92160 bytes/s, so a byte every ~10.9 us. Any code that blocks the RX interrupt longer
than that (minus the shift time of the next byte, depending on the receiver) causes an overrun.
:::

:::quiz
Before blaming anything, how do you measure the RX interrupt's latency and duration on the real board?

- [ ] Add `printf` timestamps inside the ISR
- [x] Set a GPIO at ISR entry and clear it at exit, and watch it on a scope or logic analyzer together with the RX line (or use the core's cycle counter, `DWT->CYCCNT`, and log the worst case)
- [ ] Read the datasheet's interrupt latency figure
- [ ] Single-step the ISR in the debugger

A GPIO toggle costs a few cycles and shows latency, duration and gaps against the real traffic.
`printf` changes the timing you're trying to measure, and single-stepping removes timing entirely.
:::

**Evidence:** the GPIO trace shows the ISR normally runs within 2 us of each byte. Logging overrun events against other activity shows the
overruns line up exactly with the moments the firmware erases a sector of internal flash to store
settings.

:::quiz
What's the mechanism?

- [ ] Erasing flash corrupts the UART registers
- [x] On many MCUs, erasing or programming a flash bank stalls instruction fetches from that bank, so no code from it (including the ISR and the vector table) runs for milliseconds
- [ ] The flash erase disables interrupts by design in every MCU
- [ ] The erase changes the baud rate

Sector erases take milliseconds to seconds. If the code executes from the bank being erased, the CPU
waits. Dual-bank parts allow read-while-write from the other bank.
:::

:::quiz
Which fixes work? (Select all that apply.)

- [x] Receive with DMA into a circular buffer, so bytes land in RAM without the CPU
- [x] Run the time-critical ISR (and the vector table) from RAM during erases, or erase the other bank on a dual-bank part
- [x] Schedule erases when the stream is idle, or use flow control (RTS/CTS) so the sender pauses
- [ ] Raise the UART interrupt priority

Priority doesn't help when the CPU can't fetch any instruction. DMA is the standard answer for high
baud rates anyway.
:::

## Incident 5: corrupted readings

"Once a day or so, a reported temperature is wildly wrong, like 6553.5 °C. The value comes from a
16-bit ADC sample that an ISR stores in a struct together with a timestamp; a task reads the struct."

```cpp
struct Sample { std::uint16_t raw; std::uint32_t timestampMs; };
Sample g_last;                                 // written by the ADC ISR
void reportTask() { Sample s = g_last; send(convert(s.raw), s.timestampMs); }
```

:::quiz
What's the most likely cause?

- [ ] ADC noise
- [x] A torn read: the ISR updates `g_last` while the task is copying it, so the task gets a mix of old and new fields (or the conversion sees a partially updated value)
- [ ] The struct is too large for the stack
- [ ] `convert` uses floating point

The copy of an 8-byte struct isn't atomic. Rare corruption that correlates with nothing else is the
signature of a race. 6553.5 is 65535 / 10, a hint of an all-ones or uninitialized value.
:::

:::quiz
How would you confirm it before fixing it?

- [x] Make it reproducible: raise the ADC interrupt rate in a test build, or add a sequence counter written before and after the fields and check it in the reader, and count mismatches
- [ ] Wait for another day
- [ ] Add `volatile` and see if it goes away
- [ ] Replace the sensor

Turning a once-a-day bug into a once-a-second bug makes the fix verifiable. A sequence counter (a
seqlock) is also one of the fixes.
:::

:::quiz
Which fixes are correct on a single-core Cortex-M? (Select all that apply.)

- [x] Copy the struct with the ADC interrupt briefly disabled (a short critical section)
- [x] A double buffer: the ISR writes the inactive slot and then atomically publishes its index
- [x] A seqlock: the ISR increments a counter before and after writing; the reader retries if the counter changed or was odd
- [ ] Mark `g_last` `volatile` only

`volatile` makes each access happen but doesn't make an 8-byte copy indivisible. Any of the three
correct options gives the task a consistent snapshot.
:::

:::quiz
The bug never showed up in the unit tests of `reportTask`. Why not?

- [ ] Unit tests can't test C++
- [x] Host unit tests run the reader without a concurrent interrupt, so the interleaving that tears the copy never happens; races need stress tests on target, or a test that deliberately injects the interrupt mid-copy
- [ ] The tests used the wrong temperature range
- [ ] The tests were compiled at `-O0`

Unit tests check logic; races are about interleavings. Name both kinds of tests in the prevention step.
:::

## Coding 1 (medium): decode a UART capture

"We captured the RX line with a logic analyzer sampling at a fixed rate. Decode the bytes and flag the
errors." Ask: samples per bit? Which frame format? What happens when the trace starts with the line low,
or ends mid-frame?

:::exercise Decode a UART capture {medium}
The input is a UART line sampled at exactly `SPB` samples per bit (`SPB >= 2`): `1` is high (idle),
`0` is low.

**Input:** first line `SPB FORMAT` with `FORMAT` one of `8N1`, `8E1`, `8O1` (8 data bits, no/even/odd
parity, 1 stop bit). Then the samples as one or more whitespace-separated strings of `0`/`1`;
concatenate them. Sample indices start at 0.

**Decoding:**

- The receiver starts **unarmed**: it ignores samples until it sees a `1` (the line must be idle before a
  start bit counts). After seeing a `1`, the first `0` at index `S` is a candidate start bit.
- Bit `k` of the frame (0 = start, 1-8 = data LSB first, then parity if any, then stop) is sampled at
  `S + k*SPB + SPB/2` (integer division).
- If the last (stop) sample index is past the end of the trace, print `incomplete frame at S` and stop
  decoding.
- If the start bit's sample is `1`, print `glitch at S` and continue scanning at the sample after it.
- If the stop bit is `0`: print `break at S` if all data bits and the parity bit (if any) are `0`,
  otherwise `framing error 0xHH at S`. Then the receiver becomes **unarmed** again.
- Else if the parity is wrong (even: the number of `1`s in data plus parity is even; odd: it's odd):
  `parity error 0xHH at S`.
- Else print `0xHH 'c' at S`, with `c` the character if it's printable ASCII (32-126) or `.` otherwise.
- After a frame, scanning continues at the sample after the stop bit's sample.

Finally print `bytes=<good bytes> errors=<framing + parity + break> glitches=<glitches>`. Hex is two
uppercase digits.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int spb;
    std::string format;
    std::cin >> spb >> format;
    std::string s, chunk;
    while (std::cin >> chunk) s += chunk;
    // TODO: find start bits, sample each bit in its middle, check parity and stop bit.
    std::cout << "bytes=0 errors=0 glitches=0\n";
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    int spb;
    std::string format;
    std::cin >> spb >> format;
    const char parity = format[1];   // 'N', 'E' or 'O'
    const int nbits = parity == 'N' ? 10 : 11;   // start + 8 data (+ parity) + stop
    std::string s, chunk;
    while (std::cin >> chunk) s += chunk;
    const long n = static_cast<long>(s.size());

    auto at = [&](long i) { return s[static_cast<std::size_t>(i)] == '1'; };
    auto mid = [&](long start, int bit) { return start + static_cast<long>(bit) * spb + spb / 2; };

    int bytes = 0, errors = 0, glitches = 0;
    bool armed = false;   // the line must be idle (high) before a start bit counts
    long i = 0;
    while (i < n) {
        if (!armed) { armed = at(i); ++i; continue; }
        if (at(i)) { ++i; continue; }
        const long start = i;   // falling edge: candidate start bit
        if (mid(start, nbits - 1) >= n) {
            std::cout << "incomplete frame at " << start << '\n';
            break;
        }
        if (at(mid(start, 0))) {   // high again at mid-bit: a glitch, not a start bit
            std::cout << "glitch at " << start << '\n';
            ++glitches;
            i = mid(start, 0) + 1;
            continue;
        }
        unsigned value = 0;
        int ones = 0;
        for (int b = 0; b < 8; ++b)
            if (at(mid(start, 1 + b))) { value |= 1u << b; ++ones; }   // LSB first
        bool parityBit = parity != 'N' && at(mid(start, 9));
        bool parityOk = parity == 'N' || ((ones + parityBit) % 2 == (parity == 'E' ? 0 : 1));
        bool stop = at(mid(start, nbits - 1));
        char hex[8];
        std::snprintf(hex, sizeof hex, "0x%02X", value);
        if (!stop) {
            if (value == 0 && !parityBit) std::cout << "break at " << start << '\n';
            else std::cout << "framing error " << hex << " at " << start << '\n';
            ++errors;
            armed = false;   // wait for the line to go idle before the next frame
        } else if (!parityOk) {
            std::cout << "parity error " << hex << " at " << start << '\n';
            ++errors;
        } else {
            char c = value >= 32 && value <= 126 ? static_cast<char>(value) : '.';
            std::cout << hex << " '" << c << "' at " << start << '\n';
            ++bytes;
        }
        i = mid(start, nbits - 1) + 1;
    }
    std::cout << "bytes=" << bytes << " errors=" << errors << " glitches=" << glitches << '\n';
}
```

```hint
Write a helper `mid(S, k)` that returns the sample index of bit `k` of a frame starting at `S`. Then the
whole frame is about ten lookups.
```

```hint
Only a framing error or break makes the receiver wait for idle again. After a glitch or a good frame
the line is already high at the next scan position.
```

```stdin
4 8N1
1111111100000000000000001111000000001111000011110000111100000000
1111000011111111000011111111100000000111100001111000000000000000
011111111
```

```expected
0x48 'H' at 8
0x69 'i' at 48
0x0A '.' at 93
bytes=3 errors=0 glitches=0
```

```stdin
8 8E1
1111111111000000001111111111111111111111111111111100000000000000
0011111111000000001111111111111111110011111111000000001111111111
1111110000000011111111000000000000000011111111000000001111111111
1111111110000000011111111000000001111111100000000111111110000000
0111111110000000000000000000000000000011111111100000000000000000
0000000000000000000000000000000000000000000000000000000000000000
0000000000000000000000000001111111111111111000000001111111111111
1111111111111111111111111111111111111111111111111110000000011111
1110000000000000000000000000000000000000000000000000000000000000
00000000000000000001111111111111111
```

```expected hidden
0x4F 'O' at 10
glitch at 100
parity error 0x4B at 110
framing error 0x55 at 201
break at 303
0xFF '.' at 427
0x00 '.' at 515
bytes=3 errors=3 glitches=1
```

```stdin
3 8O1
0001110001110000000001111110000000001110001111111111111111111110
00000111100000000000000000000
```

```expected hidden
0x31 '1' at 6
0x7F '.' at 39
incomplete frame at 73
bytes=2 errors=0 glitches=0
```
:::

In an interview, say why mid-bit sampling matters: it tolerates clock mismatch between sender and
receiver. With 10 bits per frame and sampling in the middle, the two clocks can differ by a few percent
in total before the last bit is sampled in the wrong bit period. Real UARTs oversample (often 16x) and
vote over several samples.

## Coding 2 (hard): find the inversion in a scheduler trace

"Here's a trace exported from our RTOS's trace recorder. The high-priority task misses deadlines. Write
the analyzer that finds out why."

:::exercise Scheduler trace analyzer {hard}
**Input:** declarations, then events in time order, ending with `T end`:

- `task NAME PRIO`: a task (higher number = higher priority, `PRIO >= 1`), initially blocked. A task
  named `idle` with priority 0 exists implicitly and is running at time 0.
- `starve LIMIT`: report ready-waits longer than `LIMIT` (default: never report).
- `T run NAME`: context switch to `NAME` (may be `idle`).
- `T ready NAME`: `NAME` becomes ready (this also ends any wait on a mutex).
- `T block NAME`: `NAME` blocks (for a delay, a queue, ...).
- `T wait NAME M`: `NAME` blocks waiting for mutex `M`.
- `T lock NAME M` / `T unlock NAME M`: `NAME` becomes / stops being the owner of `M`.

The trace is consistent (for example `wait` happens only while the task runs).

**Rules:**

- **CPU time:** the time between consecutive `run` events (and up to `end`) belongs to the task that
  was switched in.
- **Preemption:** at `run X`, if the previous task is not `idle`, is not `X`, and is still in the
  running state (it didn't block or wait), it becomes ready at that time.
- **Latency:** at `run X`, if `X` (not `idle`) was ready, its latency is `T - readySince`; track the
  maximum. If it exceeds `LIMIT`, print `starved: X ready at R ran at T (waited W)`.
- **Inversion:** at any moment, task `H` suffers inversion when `H` waits for mutex `M`, `M` is owned by
  `L` with `prio(L) < prio(H)`, and the running task `X` has `prio(L) < prio(X) < prio(H)`. After each
  event, re-evaluate this for every task. An interval ends when the condition stops holding or the
  running task or the owner changes; print it then (if it lasted longer than 0) as
  `inversion: H waited on M held by L while X ran T1-T2`, and add its length to `H`'s total.
- Within one event, the `starved` line comes before any `inversion` lines; several `inversion` lines
  are printed in task declaration order.

**At `T end`:** close open inversion intervals at `T` (task declaration order); then for each task
still ready with `T - readySince > LIMIT`, print `starved: NAME ready at R still waiting at end (waited W)`
(declaration order); then for each task by priority descending (ties: declaration order)
`NAME prio=P cpu=C maxlat=L inversion=I`; then `idle cpu=C`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    while (std::cin >> first) {
        // TODO: task / starve declarations, then timestamped events until "T end".
    }
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <limits>
#include <map>
#include <string>
#include <vector>

using Time = std::int64_t;

enum class State { Blocked, Ready, Running, Waiting };

struct Task {
    std::string name;
    int prio = 0;
    State state = State::Blocked;
    Time readySince = 0;
    Time cpu = 0;
    Time maxLatency = 0;
    Time inversionTotal = 0;
    std::string waitingOn;
    // open inversion interval: who ran while this task waited
    int invRunner = -1;
    Time invStart = 0;
    std::string invMutex;
    int invOwner = -1;
};

class TraceAnalyzer {
    std::vector<Task> tasks_;            // tasks_[0] is idle
    std::map<std::string, int> index_;
    std::map<std::string, int> owner_;   // mutex -> task index
    int running_ = 0;
    Time runStart_ = 0;
    Time starveLimit_ = std::numeric_limits<Time>::max();

    void closeInversion(Task& h, Time t) {
        if (h.invRunner < 0) return;
        if (t > h.invStart) {
            std::cout << "inversion: " << h.name << " waited on " << h.invMutex << " held by "
                      << tasks_[h.invOwner].name << " while " << tasks_[h.invRunner].name << " ran " << h.invStart
                      << "-" << t << '\n';
            h.inversionTotal += t - h.invStart;
        }
        h.invRunner = -1;
    }
    // Re-evaluate the inversion condition for every task after each event.
    void updateInversions(Time t) {
        for (auto& h : tasks_) {
            int runner = -1, low = -1;
            if (h.state == State::Waiting) {
                auto it = owner_.find(h.waitingOn);
                if (it != owner_.end()) {
                    const Task& l = tasks_[it->second];
                    const Task& x = tasks_[running_];
                    if (l.prio < h.prio && x.prio > l.prio && x.prio < h.prio) {
                        runner = running_;
                        low = it->second;
                    }
                }
            }
            if (h.invRunner >= 0 && (runner != h.invRunner || low != h.invOwner)) closeInversion(h, t);
            if (runner >= 0 && h.invRunner < 0) {
                h.invRunner = runner;
                h.invOwner = low;
                h.invMutex = h.waitingOn;
                h.invStart = t;
            }
        }
    }

public:
    TraceAnalyzer() {
        tasks_.push_back({});
        tasks_[0].name = "idle";
        tasks_[0].state = State::Running;
        index_["idle"] = 0;
    }
    void addTask(const std::string& n, int prio) {
        index_[n] = static_cast<int>(tasks_.size());
        tasks_.push_back({});
        tasks_.back().name = n;
        tasks_.back().prio = prio;
    }
    void setStarveLimit(Time l) { starveLimit_ = l; }

    void event(Time t, const std::string& kind, const std::string& name, const std::string& mutex) {
        int id = index_.at(name);
        Task& k = tasks_[id];
        if (kind == "run") {
            Task& prev = tasks_[running_];
            prev.cpu += t - runStart_;
            if (id != running_ && running_ != 0 && prev.state == State::Running) {
                prev.state = State::Ready;   // preempted: still wants the CPU
                prev.readySince = t;
            }
            if (id != 0 && k.state == State::Ready) {
                Time lat = t - k.readySince;
                k.maxLatency = std::max(k.maxLatency, lat);
                if (lat > starveLimit_)
                    std::cout << "starved: " << k.name << " ready at " << k.readySince << " ran at " << t << " (waited "
                              << lat << ")\n";
            }
            k.state = State::Running;
            running_ = id;
            runStart_ = t;
        } else if (kind == "ready") {
            k.state = State::Ready;
            k.readySince = t;
        } else if (kind == "block") {
            k.state = State::Blocked;
        } else if (kind == "wait") {
            k.state = State::Waiting;
            k.waitingOn = mutex;
        } else if (kind == "lock") {
            owner_[mutex] = id;
        } else if (kind == "unlock") {
            owner_.erase(mutex);
        }
        updateInversions(t);
    }

    void finish(Time t) {
        tasks_[running_].cpu += t - runStart_;
        for (auto& h : tasks_) closeInversion(h, t);
        for (auto& k : tasks_)
            if (k.state == State::Ready && t - k.readySince > starveLimit_)
                std::cout << "starved: " << k.name << " ready at " << k.readySince << " still waiting at end (waited "
                          << t - k.readySince << ")\n";
        std::vector<const Task*> order;
        for (std::size_t i = 1; i < tasks_.size(); ++i) order.push_back(&tasks_[i]);
        std::stable_sort(order.begin(), order.end(), [](const Task* a, const Task* b) { return a->prio > b->prio; });
        for (const Task* k : order)
            std::cout << k->name << " prio=" << k->prio << " cpu=" << k->cpu << " maxlat=" << k->maxLatency
                      << " inversion=" << k->inversionTotal << '\n';
        std::cout << "idle cpu=" << tasks_[0].cpu << '\n';
    }
};

int main() {
    TraceAnalyzer a;
    std::string first;
    while (std::cin >> first) {
        if (first == "task") {
            std::string n;
            int p;
            std::cin >> n >> p;
            a.addTask(n, p);
        } else if (first == "starve") {
            Time l;
            std::cin >> l;
            a.setStarveLimit(l);
        } else {
            Time t = std::stoll(first);
            std::string kind, name, mutex;
            std::cin >> kind;
            if (kind == "end") { a.finish(t); break; }
            std::cin >> name;
            if (kind == "wait" || kind == "lock" || kind == "unlock") std::cin >> mutex;
            a.event(t, kind, name, mutex);
        }
    }
}
```

```hint
Keep, per task: state (blocked, ready, running, waiting), `readySince`, the mutex it waits on, CPU time,
max latency, inversion total, and the open inversion interval (runner, owner, start). Keep a map from
mutex name to owner and the index of the running task.
```

```hint
Evaluate the inversion condition in one function called after every event. If an interval is open and
the (runner, owner) pair changed or the condition is false, close it; then, if the condition holds and
no interval is open, open one starting now.
```

```stdin
task bus 3
task comms 2
task meteo 1
starve 40
0 ready meteo
0 run meteo
5 lock meteo info
10 ready bus
10 run bus
12 wait bus info
12 run meteo
15 ready comms
15 run comms
60 block comms
60 run meteo
62 unlock meteo info
62 ready bus
62 run bus
63 lock bus info
66 unlock bus info
70 block bus
70 run meteo
80 block meteo
80 run idle
100 end
```

```expected
starved: meteo ready at 15 ran at 60 (waited 45)
inversion: bus waited on info held by meteo while comms ran 15-60
bus prio=3 cpu=10 maxlat=0 inversion=45
comms prio=2 cpu=45 maxlat=0 inversion=0
meteo prio=1 cpu=25 maxlat=45 inversion=0
idle cpu=20
```

```stdin
task ctrl 5
task net 4
task ui 3
task log 2
task backup 1
starve 100
0 ready ctrl
0 ready net
0 ready ui
0 ready log
0 ready backup
0 run ctrl
10 block ctrl
10 run net
30 block net
30 run ui
40 block ui
40 run log
45 lock log flash
50 ready ctrl
50 run ctrl
51 ready ui
52 wait ctrl flash
52 run ui
60 ready net
60 run net
75 block net
75 run ui
90 block ui
90 run log
93 unlock log flash
93 ready ctrl
93 run ctrl
94 lock ctrl flash
95 unlock ctrl flash
99 block ctrl
99 run log
150 ready net
150 run net
300 block net
300 run log
310 block log
310 run backup
320 ready ui
320 run ui
400 end
```

```expected hidden
inversion: ctrl waited on flash held by log while ui ran 52-60
inversion: ctrl waited on flash held by log while net ran 60-75
inversion: ctrl waited on flash held by log while ui ran 75-90
starved: log ready at 150 ran at 300 (waited 150)
starved: backup ready at 0 ran at 310 (waited 310)
ctrl prio=5 cpu=18 maxlat=0 inversion=38
net prio=4 cpu=185 maxlat=10 inversion=0
ui prio=3 cpu=113 maxlat=30 inversion=0
log prio=2 cpu=74 maxlat=150 inversion=0
backup prio=1 cpu=10 maxlat=310 inversion=0
idle cpu=0
```

```stdin
task hi 9
task mid1 5
task mid2 6
task lo 2
starve 10
0 ready lo
0 run lo
1 lock lo spi
2 ready hi
2 run hi
3 wait hi spi
3 run lo
4 ready mid1
4 run mid1
8 ready mid2
8 run mid2
20 block mid2
20 run mid1
25 run lo
26 ready mid2
26 run mid2
27 block mid2
27 run lo
28 unlock lo spi
28 ready hi
28 run hi
29 lock hi spi
30 block hi
30 run lo
31 lock lo i2c
32 run mid2
40 end
```

```expected hidden
inversion: hi waited on spi held by lo while mid1 ran 4-8
starved: mid1 ready at 8 ran at 20 (waited 12)
inversion: hi waited on spi held by lo while mid2 ran 8-20
starved: lo ready at 4 ran at 25 (waited 21)
inversion: hi waited on spi held by lo while mid1 ran 20-25
inversion: hi waited on spi held by lo while mid2 ran 26-27
starved: mid1 ready at 25 still waiting at end (waited 15)
hi prio=9 cpu=3 maxlat=0 inversion=22
mid2 prio=6 cpu=21 maxlat=0 inversion=0
mid1 prio=5 cpu=9 maxlat=12 inversion=0
lo prio=2 cpu=7 maxlat=21 inversion=0
idle cpu=0
```
:::

The first test is shaped like the well-known Mars Pathfinder incident (1997): a high-priority bus task
blocked on a mutex held by a low-priority task while medium-priority communications work ran, until a
watchdog reset the system. The fix there was enabling priority inheritance on that mutex, done by
uploading a configuration change to the spacecraft. Telling that story briefly, with the mechanism,
is a good interview answer.

## Scorecard

What interviewers write down after a debugging round:

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Evidence first | Asks for reset causes, captures, dumps and logs before guessing | Jumps to "it's probably the compiler" |
| Narrowing | Splits the problem space (hardware vs software, which task, which path) step by step | Changes several things at once |
| Hypotheses | States one hypothesis, predicts what evidence would confirm it, then tests | Keeps guessing without testing |
| Tools | Knows what a scope, logic analyzer, fault registers, map file and trace recorder each answer | One tool for everything (printf) |
| Fix quality | Fixes the root cause and adds detection so it can't silently return | Increases a timeout or adds a retry and moves on |
| Communication | Narrates the reasoning; summarizes the root cause in one sentence | Silent, or long monologues without a conclusion |

A good closing summary for each incident has four parts: **symptom, root cause, fix, prevention**.
"Resets at customer sites; stack overflow in a rarely used error path; buffer moved to static storage;
stack overflow detection enabled and worst-case stack measured in CI."
