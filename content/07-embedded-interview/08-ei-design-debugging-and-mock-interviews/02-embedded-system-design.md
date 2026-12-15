---
title: Embedded System Design
summary: Day 27 - how to run an embedded design round (requirements, constraints on power, memory, real time and cost, block diagram, task breakdown, data flow, failure modes, testing), three worked designs - a battery-powered sensor logger, a motor controller and OTA updates for a fleet - and the trade-off questions interviewers ask, with a CPU-budget and a battery-life calculator to build.
---

The design round for a mid-level embedded engineer is not "design Twitter". It is "design the firmware
for this device": a sensor logger, a motor controller, a smart lock, an update system. There is no single
right answer. You are graded on whether you **drive the conversation with structure**, ask about the
constraints that matter, make trade-offs explicitly and think about failure.

## The framework (about 45 minutes)

1. **Requirements (5-8 min).** What does it do, for whom, how often? Ask for numbers: sample rates,
   latencies, data sizes, battery life, unit cost, volume, certification (medical, automotive,
   industrial), connectivity, lifetime in the field.
2. **Constraints.** Write them as a short list on the board:
   - **Power:** mains or battery? Target life? That decides sleep strategy, MCU choice and radio.
   - **Memory:** flash and RAM budget; how much data must be stored and for how long.
   - **Real time:** which deadlines are hard (motor commutation, a safety cutoff) and which are soft
     (UI, logging)?
   - **Cost:** at 100k units, every 10 cents counts; at 100 units, engineering time does.
3. **Block diagram.** MCU, sensors, actuators, storage, radio, power path, debug port. Label the
   buses (I2C, SPI, UART, CAN) and the interrupts.
4. **Software architecture.** Superloop, superloop plus interrupts, or an RTOS with tasks? Name the
   tasks or modules with their periods and priorities; draw the **data flow** (ISR -> ring buffer ->
   task -> queue -> storage).
5. **Failure modes.** Power loss mid-write, sensor failure, radio down for a week, flash full, watchdog
   reset, corrupted update, clock drift. Say what the device does in each.
6. **Testing and production.** Unit tests on the host with the hardware layer mocked, hardware-in-the-loop
   tests, manufacturing test mode, logging and field diagnostics, update strategy.

Say the trade-off whenever you pick something: "I'd use an RTOS here because there are three
independent timing domains; for a single sensor and a sleep loop, a superloop would be simpler and
smaller."

## Worked design 1: battery-powered sensor logger

*"A temperature and humidity logger in a shipping container. Sample every minute, store 90 days, upload
when in range of a gateway. Must last two years on a coin cell."*

**Clarify:** accuracy needed? Upload over BLE or LoRa? How much data per upload? Is the clock important
(timestamps)? Temperature range (a cold container hurts battery capacity)?

**Budget the energy first**, because it dominates every other choice. A CR2032 is about 220 mAh; with
derating for temperature and self-discharge, plan on maybe 150 mAh usable. Two years is 17 520 hours, so the
**average current must be under about 8.5 uA**. That rules out anything that isn't asleep 99.9% of the time:

- MCU in deep sleep with RTC running: about 1-3 uA.
- Wake once a minute, power the sensor, measure (tens of ms at around 1 mA), store, sleep.
- Radio: advertise or connect rarely; a BLE connection event costs a few mA for a few ms.

**Storage:** 90 days x 1440 samples x 4 bytes (packed temperature and humidity, timestamps implied
by the sample index plus a periodic absolute timestamp) is about 520 KB: external SPI NOR flash, or fewer
bytes per sample with delta encoding. Write in a **log-structured** way: append records with a sequence
number and CRC, erase whole sectors ahead of the write pointer, and on boot scan for the newest valid
record. That survives power loss mid-write and spreads wear.

**Software:** a superloop with an RTC alarm, not an RTOS: one wake source, short work, back to sleep.
Interrupts: RTC alarm, radio events. **Failure modes:** sensor doesn't answer (log an error code and
continue), flash full (overwrite the oldest, like a ring), brown-out at low battery (stop writing below a
voltage threshold to avoid corrupting flash), radio never connects (keep the data, it's a ring).

## Worked design 2: motor controller

*"A BLDC motor controller with speed control commanded over CAN. 20 kHz PWM, field-oriented control."*

**Timing is the design.** The current loop runs at the PWM rate (20 kHz = 50 us per cycle), triggered by
the PWM timer, with the ADC sampling phase currents synchronized to the middle of the PWM period (via a
hardware trigger, then DMA). The speed loop runs at around 1 kHz. CAN commands and telemetry are soft
real time.

- **Current loop in a high-priority ISR** (or the ADC-complete interrupt): read currents, Clarke/Park
  transforms, two PI controllers, inverse transforms, write the PWM compare registers. Budget: it must
  finish in well under 50 us, say under 25 us to leave headroom; measure with a GPIO toggle. Use an MCU
  with an FPU (Cortex-M4F/M7) or fixed-point math.
- **Speed loop** in a lower-priority timer ISR or the highest-priority RTOS task.
- **CAN, telemetry, diagnostics** in normal tasks.
- **Safety:** overcurrent detected by a hardware comparator that kills the PWM outputs directly (the
  timer's break input), independent of software; a watchdog; a CAN command timeout that ramps the motor
  down; dead time in the PWM to prevent shoot-through.

**Failure modes:** a stalled rotor (current limit, then fault), loss of position sensor (stop, report),
bus overvoltage during braking (brake resistor or limit regeneration), CAN bus-off (recover, stop on
timeout).

## Worked design 3: OTA updates for a fleet

*"Ship firmware updates to 50 000 devices in the field over cellular. An update must never brick a
device."*

- **Partitioning:** bootloader (small, rarely updated, never written over the air) plus **two application
  slots (A/B)**. Download into the inactive slot while the current firmware keeps running. If flash is
  too small for two slots, an external flash staging area works, with the swap done by the bootloader.
- **Integrity and authenticity:** the image carries a header with version, length, hash, and a
  **signature** (for example ECDSA P-256 or Ed25519) verified by the bootloader with a public key in
  protected flash. A CRC detects corruption but not tampering.
- **Atomic switch and rollback:** the bootloader boots the new slot in "trial" state; the new firmware
  must **confirm itself** (after it has connected to the server, say); if it resets before confirming,
  or fails `N` boot attempts, the bootloader rolls back to the old slot. **Anti-rollback**: a monotonic
  version counter refuses older, vulnerable images.
- **Transport:** resumable downloads in chunks, each chunk CRC-checked; the device can lose power or
  connectivity at any point and resume.
- **Fleet rollout:** staged (1%, 10%, 100%), with health metrics reported after the update and the ability
  to pause the rollout. Never update all devices at once.
- **Power:** don't start an update below a battery threshold; the bootloader's copy or swap step must
  survive power loss (journal the progress).

Go deeper: [Faults, bootloaders and updates](#/learn/rt-reliability-safety-and-production/faults-bootloaders-and-updates),
[Watchdogs and low power](#/learn/rt-memory-timing-and-power/watchdogs-and-low-power),
[Embedded state machines](#/learn/rt-reliability-safety-and-production/embedded-state-machines).

## Checking a schedule: utilization and response time

When the design has periodic tasks, interviewers like to see you check feasibility. For tasks with
compute time `C` and period `T` (deadline = period), the CPU **utilization** is `U = sum(C/T)`. With
**rate-monotonic** priorities (shorter period, higher priority), Liu and Layland showed that the set is
schedulable if `U <= n(2^(1/n) - 1)`: 1.0 for one task, about 0.828 for two, approaching 0.693. That test
is sufficient, not necessary. The exact test is **response-time analysis**: the worst-case response time
of task `i` is the smallest `R` with

```
R = C_i + sum over higher-priority tasks j of ceil(R / T_j) * C_j
```

found by iterating from `R = C_i`. The task meets its deadline if `R <= T_i`. In practice also budget
headroom: designs commonly target well under 70% CPU so that later features and interrupt overhead fit.

## Interview answers

**"Superloop or RTOS?"**
"It depends on the number of independent timing requirements. A superloop with interrupts is smaller,
simpler to reason about and great when there's one main activity, like a sensor that wakes, measures and
sleeps. An RTOS earns its cost when there are several activities with different periods and priorities,
blocking I/O, or a communication stack that needs its own thread; then preemption makes the timing of the
critical task independent of the others. The costs are RAM for stacks, new failure modes like priority
inversion, and the need to reason about shared data."

**"How do you make sure an OTA update can't brick a device?"**
"A bootloader that's never updated over the air, two application slots so the old image is intact while
the new one downloads, signature verification in the bootloader, a trial boot where the new image must
confirm itself, and automatic rollback after a failed boot or watchdog reset. Plus staged rollouts across
the fleet so a bad image only reaches a few devices."

## Quizzes

:::quiz
What should you do first in an embedded design round?

- [ ] Pick the microcontroller
- [ ] Draw the RTOS task diagram
- [x] Ask for requirements and numbers: rates, latencies, power source and life, cost, volume, environment
- [ ] Start writing the driver interfaces

Every later choice depends on the constraints. "Two years on a coin cell" and "mains powered" lead to
completely different designs.
:::

:::quiz
A logger must run two years on a battery with 150 mAh usable capacity. What average current can it draw
at most?

- [ ] About 85 uA
- [x] About 8.5 uA
- [ ] About 0.85 uA
- [ ] About 850 uA

Two years is about 17 520 hours; 150 mAh / 17 520 h = 0.0086 mA = 8.6 uA. That number drives the sleep
strategy, the MCU and the radio choice.
:::

:::quiz
An ADC must be sampled at exactly 10 kHz with low jitter while the CPU does other work. What's the best
approach?

- [ ] Sample in the main loop with a busy-wait delay
- [ ] Start each conversion from a software timer callback in a task
- [x] Trigger conversions from a hardware timer and move results with DMA into a double buffer
- [ ] Poll the ADC from the idle hook

A hardware trigger gives jitter-free sampling regardless of software load; DMA removes per-sample
interrupts. The CPU processes one half of the buffer while DMA fills the other (half-transfer and
transfer-complete interrupts).
:::

:::quiz
In a BLDC controller, the overcurrent protection should be:

- [ ] Checked in the 1 kHz speed loop
- [ ] Checked in the CAN task
- [x] Done in hardware (a comparator into the PWM timer's break input), with software reporting the fault
- [ ] Left to the motor's thermal fuse

Software can be late or crashed; shoot-through or a short destroys the power stage in microseconds. A
hardware path disables the outputs independent of the CPU.
:::

:::quiz
Why does an OTA design use two application slots (A/B)?

- [ ] To run both images at once for redundancy
- [x] So the running image stays intact while the new one downloads, and the bootloader can roll back if the new one fails
- [ ] To double the flash endurance
- [ ] Because bootloaders can't erase flash

With a single slot, a power loss or a bad image during the update leaves nothing bootable (unless a
recovery image exists). The cost is twice the flash for the application.
:::

:::quiz
Which protects an update against a **malicious** image?

- [ ] A CRC-32 over the image
- [ ] Downloading over TLS only
- [x] A signature over the image verified by the bootloader with a public key stored on the device
- [ ] Checking the version number

A CRC detects accidental corruption; anyone can compute a valid CRC. TLS protects the transport, not an
image that is malicious at the source or injected elsewhere. Signature verification at boot is the root
of trust.
:::

:::quiz
After an update, the new firmware boots but crashes when it tries to connect to the server. What should
the update design do?

- [ ] Nothing: the update was verified, so it's correct
- [x] Roll back: the new image boots in a trial state and only confirms itself after a health check; resets before confirmation count as failed attempts
- [ ] Erase both slots and wait for a new download
- [ ] Keep retrying the new image forever

Verification proves the image is authentic and intact, not that it works on this device. Trial boot plus
self-confirmation plus a boot-attempt counter gives automatic recovery.
:::

:::quiz
The logger writes one record per minute to flash. Which design survives power loss at any moment?

- [ ] Overwrite a fixed "latest data" sector each minute
- [x] Append records with a sequence number and CRC; on boot, scan for the last valid record
- [ ] Keep data in RAM and write it all at shutdown
- [ ] Write to a file system without journaling

A power loss mid-append leaves one invalid record (bad CRC) that is ignored. Rewriting a fixed sector
requires erasing it first: power loss between erase and write loses everything. A battery-powered device
may never get a clean shutdown.
:::

:::quiz
Two periodic tasks: `C1 = 2 ms, T1 = 5 ms` and `C2 = 4 ms, T2 = 10 ms`, rate-monotonic priorities.
What do the utilization tests say?

- [ ] `U = 0.6`, below the bound: schedulable
- [x] `U = 0.8`, which is below the two-task bound of 0.828, so it's schedulable
- [ ] `U = 0.8`, above 0.693, so it's not schedulable
- [ ] `U = 1.2`: not schedulable

`2/5 + 4/10 = 0.8 <= 2(sqrt(2) - 1) = 0.828`. The 0.693 limit is for many tasks. Response-time analysis
agrees: task 2's response is `4 + ceil(R/5) * 2`: iterating gives `R = 8 <= 10`.
:::

:::quiz
A utilization of 0.88 with three tasks exceeds the Liu-Layland bound (0.780). What can you conclude?

- [ ] The task set is definitely not schedulable
- [x] Nothing definite: the bound is sufficient but not necessary; run response-time analysis
- [ ] It's schedulable with any priority assignment
- [ ] Switch to a superloop

Many task sets above the bound are schedulable, notably harmonic periods (each period divides the next),
which are schedulable up to `U = 1` under rate-monotonic priorities.
:::

:::quiz
Which interface fits a motor controller receiving commands from a vehicle's main ECU over a 5 m harness
in an electrically noisy environment?

- [ ] I2C
- [ ] SPI
- [x] CAN
- [ ] A raw 3.3 V UART

CAN is differential, has arbitration, CRC, automatic retransmission and error confinement, and is designed
for multi-node vehicle networks. I2C and SPI are board-level buses; single-ended UART is noise-sensitive
over long cables (RS-485 would be the UART-style alternative).
:::

:::quiz
A sensor node has one sensor, wakes once a minute, takes a reading, stores it and sleeps. Which software
architecture fits best?

- [x] A superloop driven by an RTC wake-up interrupt
- [ ] An RTOS with a task per peripheral
- [ ] Embedded Linux
- [ ] A cooperative multitasking framework with 10 tasks

One activity with one wake source: an RTOS adds RAM for stacks, complexity and possibly power (tick
interrupts, unless tickless) without buying anything. Choose the RTOS when several independent timing
domains appear.
:::

## Exercises

:::exercise CPU budget and response times {medium}
Check a periodic task set the way you would on the whiteboard. Tasks have a worst-case compute time
`C` and period `T` in microseconds (deadline = period). Priorities are **rate-monotonic**: shorter period
means higher priority; equal periods keep input order (earlier is higher).

**Input:** `n` (1-10), then `n` lines `NAME C T`.

**Output:**

1. `U=X bound=Y` with the utilization `sum(C/T)` and the Liu-Layland bound `n(2^(1/n) - 1)`, both with 3
   decimals.
2. For each task in priority order: `NAME R=X ok` if its worst-case response time `R <= T`, or
   `NAME R>T miss` if the iteration exceeds `T`. Compute `R` by response-time analysis: start with
   `R = C`, then repeat `R = C + sum over higher-priority j of ceil(R / T_j) * C_j` until it stops
   changing or exceeds `T`. Use integer arithmetic for `R`.
3. `schedulable` if every task is ok, otherwise `not schedulable`.

```cpp starter
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    long c, t;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<Task> tasks(static_cast<std::size_t>(n));
    for (auto& t : tasks) std::cin >> t.name >> t.c >> t.t;
    double u = 0;
    for (auto& t : tasks) u += static_cast<double>(t.c) / static_cast<double>(t.t);
    std::printf("U=%.3f bound=%.3f\n", u, 1.0);
    std::cout << "schedulable\n";
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

struct Task {
    std::string name;
    long c, t;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<Task> tasks(static_cast<std::size_t>(n));
    for (auto& t : tasks) std::cin >> t.name >> t.c >> t.t;
    // Rate-monotonic: shorter period first; stable keeps input order on ties.
    std::stable_sort(tasks.begin(), tasks.end(), [](const Task& a, const Task& b) { return a.t < b.t; });

    double u = 0;
    for (auto& t : tasks) u += static_cast<double>(t.c) / static_cast<double>(t.t);
    double bound = n * (std::pow(2.0, 1.0 / n) - 1.0);
    std::printf("U=%.3f bound=%.3f\n", u, bound);

    bool all = true;
    for (std::size_t i = 0; i < tasks.size(); ++i) {
        long r = tasks[i].c, prev = -1;
        while (r != prev && r <= tasks[i].t) {
            prev = r;
            r = tasks[i].c;
            for (std::size_t j = 0; j < i; ++j) r += (prev + tasks[j].t - 1) / tasks[j].t * tasks[j].c;
        }
        if (r <= tasks[i].t) {
            std::cout << tasks[i].name << " R=" << r << " ok\n";
        } else {
            std::cout << tasks[i].name << " R>T miss\n";
            all = false;
        }
    }
    std::cout << (all ? "schedulable" : "not schedulable") << '\n';
}
```

```hint
Sort with `std::stable_sort` by period so that equal periods keep input order.
```

```hint
`ceil(R / T)` in integers is `(R + T - 1) / T`. Iterate until the value repeats (converged) or exceeds the
period (miss).
```

```stdin
2
ctrl 2000 5000
log 4000 10000
```

```expected
U=0.800 bound=0.828
ctrl R=2000 ok
log R=8000 ok
schedulable
```

```stdin
3
a 1000 4000
b 2000 6000
c 3000 12000
```

```expected hidden
U=0.833 bound=0.780
a R=1000 ok
b R=3000 ok
c R=10000 ok
schedulable
```

```stdin
3
comms 3000 10000
adc 100 1000
ui 5000 20000
```

```expected hidden
U=0.650 bound=0.780
adc R=100 ok
comms R=3400 ok
ui R=8900 ok
schedulable
```

```stdin
3
fast 3 5
slow 1 100
mid 3 7
```

```expected hidden
U=1.039 bound=0.780
fast R=3 ok
mid R>T miss
slow R>T miss
not schedulable
```

```stdin
1
solo 7 7
```

```expected hidden
U=1.000 bound=1.000
solo R=7 ok
schedulable
```
:::

:::exercise Battery life estimate {easy}
Estimate the battery life of a duty-cycled device. Each cycle of `PERIOD` milliseconds consists of
active phases (each with a current and a duration) and sleep for the rest of the period.

**Input:**

```
CAPACITY_mAh USABLE_PERCENT
SLEEP_uA
PERIOD_ms
K
NAME CURRENT_uA DURATION_ms     (K lines)
```

**Output:** if the active phases last longer than the period, print `invalid`. Otherwise:

1. `average X uA` with 2 decimals: `(sum(I * d) + SLEEP * (PERIOD - sum(d))) / PERIOD`
2. `life D days`: usable charge in uAh (`CAPACITY * 1000 * USABLE / 100`) divided by the average, in
   hours, divided by 24, **rounded down**
3. `dominant NAME P%`: the phase (or `sleep`) that uses the most charge per cycle and its share of
   the total with 1 decimal; on a tie, the earlier one, with `sleep` last.

```cpp starter
#include <iostream>

int main() {
    double cap, usable, sleepUa, period;
    int k;
    std::cin >> cap >> usable >> sleepUa >> period >> k;
    std::cout << "average " << sleepUa << " uA\n";
}
```

```cpp solution
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    double cap, usable, sleepUa, period;
    int k;
    std::cin >> cap >> usable >> sleepUa >> period >> k;
    std::vector<std::string> names;
    std::vector<double> charge;          // uA * ms per cycle
    double active = 0;
    for (int i = 0; i < k; ++i) {
        std::string name;
        double cur, dur;
        std::cin >> name >> cur >> dur;
        names.push_back(name);
        charge.push_back(cur * dur);
        active += dur;
    }
    if (active > period) {
        std::cout << "invalid\n";
        return 0;
    }
    names.push_back("sleep");
    charge.push_back(sleepUa * (period - active));
    double total = 0;
    for (double q : charge) total += q;
    double avg = total / period;
    double hours = cap * 1000.0 * usable / 100.0 / avg;
    std::size_t best = 0;
    for (std::size_t i = 1; i < charge.size(); ++i)
        if (charge[i] > charge[best]) best = i;
    std::printf("average %.2f uA\n", avg);
    std::printf("life %ld days\n", static_cast<long>(std::floor(hours / 24.0)));
    std::printf("dominant %s %.1f%%\n", names[best].c_str(), 100.0 * charge[best] / total);
}
```

```hint
Work in charge per cycle (current times duration) for every phase including sleep; the average current
is the total divided by the period.
```

```stdin
220 70
2
60000
3
sense 1200 30
store 3000 5
radio 8000 3
```

```expected
average 3.25 uA
life 1975 days
dominant sleep 61.5%
```

```stdin
1000 80
5
1000
1
tx 20000 1001
```

```expected hidden
invalid
```

```stdin
2400 85
50
1000
2
adc 1500 10
cpu 4000 2
```

```expected hidden
average 72.40 uA
life 1174 days
dominant sleep 68.2%
```

```stdin
100 100
10
100
1
idle 10 0
```

```expected hidden
average 10.00 uA
life 416 days
dominant sleep 100.0%
```
:::
