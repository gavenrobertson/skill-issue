---
title: Faults, Watchdogs and Updates
summary: Debugging Cortex-M hard faults from the stacked frame and the fault status registers, assert strategies for debug and production, watchdog design that only kicks when every task is healthy, brown-out, bootloaders and A/B firmware updates with rollback and integrity checks, defensive programming, and MISRA/AUTOSAR in brief.
---

Reliability questions are where interviewers find out whether you have shipped firmware. "A device in the
field hard-faults once a week; how do you find out why?", "how do you design the watchdog?", "how do you
update firmware so a power cut can't brick the device?". There is no single right answer to any of them,
but there are clearly **wrong** ones, and a structured answer shows experience.

## Hard faults

On a Cortex-M, illegal operations raise a fault exception. ARMv7-M (Cortex-M3/M4/M7) has three
configurable ones, which escalate to **HardFault** if they're not enabled (in `SHCSR`) or if they happen
inside another fault:

- **MemManage:** MPU violation, or executing from a never-execute region.
- **BusFault:** a bus error on a data or instruction access (an unmapped address, a peripheral whose clock is
  off).
- **UsageFault:** undefined instruction, invalid state (e.g. branching to an address with bit 0 clear, which
  would mean ARM state on a Thumb-only core), unaligned access when trapping is enabled, divide by zero when
  trapping is enabled.

ARMv6-M (Cortex-M0/M0+) has only HardFault and no fault status registers, which makes the stacked frame even
more important there.

**How to debug one** (the structured answer):

1. **Find the stacked frame.** On exception entry the core pushed `R0-R3, R12, LR, PC, xPSR`. The handler's
   `LR` holds an **EXC_RETURN** value; its bit 2 says which stack was in use: `0xFFFFFFFD` means thread mode
   on the process stack (`PSP`, a task under an RTOS), `0xFFFFFFF9` thread mode on `MSP`, `0xFFFFFFF1` handler
   mode (the fault happened in an ISR). A small assembly shim passes the right stack pointer to a C handler.
2. **Read the stacked `PC`** (the 7th word, offset `0x18`): the instruction that faulted (for precise faults).
   The stacked `LR` is the return address of the function it was in. Look them up with `addr2line` or the map
   file.
3. **Read the fault status registers:** `CFSR` at `0xE000ED28` (MemManage status in bits 0-7, BusFault in
   8-15, UsageFault in 16-31), `HFSR` (bit 30 `FORCED` means a configurable fault escalated), and the fault
   address registers `MMFAR`/`BFAR`, which are only valid when `MMARVALID`/`BFARVALID` is set.
4. **In the field:** the handler copies all of this into a RAM section that survives reset (`.noinit`) or to
   flash, then resets. The next boot reports it. A fault you can't capture in production is a fault you'll
   never fix.

`IMPRECISERR` is the awkward one: a buffered write failed **later**, so the stacked PC is past the guilty
store. On Cortex-M3/M4 you can temporarily disable write buffering (the `DISDEFWBUF` bit in `ACTLR`) to make
such faults precise while debugging, at a performance cost.

:::quiz
A HardFault handler finds `CFSR = 0x00008200` and `BFAR = 0x40021000`. What happened?

- [ ] An MPU violation at address 0x40021000
- [x] A precise data bus fault: an access to 0x40021000 failed, and the stacked PC points at the instruction that did it
- [ ] An imprecise bus fault; the address is unknown
- [ ] A divide by zero

Bit 9 is `PRECISERR`, bit 15 `BFARVALID`. An access to a peripheral address faulting like this often means the
peripheral's clock wasn't enabled, or the address is wrong.
:::

:::quiz
In the HardFault handler, `LR` is `0xFFFFFFFD`. Where do you find the stacked registers?

- [ ] On the main stack (`MSP`)
- [x] On the process stack (`PSP`): the fault happened in thread mode, in an RTOS task
- [ ] In the vector table
- [ ] In `R0-R3` of the handler

EXC_RETURN bit 2 set means the process stack. `0xFFFFFFF9` would be thread mode on MSP (bare-metal main), and
`0xFFFFFFF1` an exception taken from handler mode (an ISR faulted). With the FPU's extended frame the low
byte is `0xE1`, `0xE9` or `0xED` instead.
:::

:::quiz
Which word of the basic 8-word exception frame is the stacked PC?

- [ ] The 1st (offset 0x00)
- [ ] The 6th (offset 0x14)
- [x] The 7th (offset 0x18)
- [ ] The 8th (offset 0x1C)

The order from the lowest address is `R0, R1, R2, R3, R12, LR, PC, xPSR`. Offset 0x14 is the stacked LR, and
0x1C is `xPSR`.
:::

:::quiz
On a Cortex-M4 with default settings, what does an integer division by zero (`SDIV`) do?

- [ ] It always raises a UsageFault
- [x] It returns 0 and carries on, unless divide-by-zero trapping (`DIV_0_TRP` in `CCR`) is enabled
- [ ] It returns `INT_MAX`
- [ ] It raises a HardFault

The hardware divide instructions return 0 for a zero divisor unless trapping is on. In C++ the division is
undefined behaviour either way; enabling the trap during development turns a silent wrong answer into a
fault you can see.
:::

:::quiz
On many Cortex-M parts, flash (holding the vector table) is mapped at address 0. What does reading through a
null `std::uint32_t*` typically do?

- [ ] Always raises a fault, like on a desktop OS
- [x] Silently returns the first vector table word (the initial stack pointer value), unless an MPU region is set up to trap it
- [ ] Returns 0
- [ ] Resets the chip

There's no OS page protection. Address 0 is often valid memory, so null-pointer reads quietly return garbage.
A common trick is an MPU region making the first bytes inaccessible during development. (It's still undefined
behaviour in C++, so the compiler may do something else entirely.)
:::

## Asserts and defensive programming

Use asserts for **programmer errors** (states that should be impossible), not for expected runtime errors
like a CRC mismatch on a received packet, which need real handling.

A typical strategy:

- **Compile time** first: `static_assert` on sizes, alignments, enum ranges, register layouts.
- **Development builds:** an assert halts at a breakpoint (`__BKPT`) with the debugger attached, or logs file,
  line and the stacked PC.
- **Production:** you can't just remove every check. A failed assert records its location and context into a
  `.noinit` crash record, puts outputs into a **safe state** (motor off, valve closed), and resets; the next boot
  reports it. Whether to reset or to degrade gracefully is a product decision.

Defensive habits interviewers like to hear: check every return value (`[[nodiscard]]` helps), range-check
inputs from outside (packets, sensors, config), protect stored configuration with a CRC and keep a default
copy, initialize all variables, have a `default:` in every `switch` on external data, and make illegal states
unrepresentable with strong types and `enum class`.

:::quiz
A received radio packet fails its CRC check. Which handling is right?

- [ ] `assert(crcOk)`, so the bug gets noticed
- [x] Count it, drop the packet (or request a retransmit), and carry on: corrupted packets are an expected runtime condition, not a programming error
- [ ] Reset the device
- [ ] Ignore the CRC and process the packet anyway

Asserts are for "this can't happen unless the code is wrong". Noise on a radio link is guaranteed to happen,
so it needs real error handling and a statistic you can monitor.
:::

## Watchdogs

A **watchdog** is a hardware timer that resets the chip unless software "kicks" (refreshes) it before it
expires. The interview question is never "what is a watchdog" but "**how do you use it in a multi-task
system?**", and the classic wrong answer is "kick it from a timer interrupt" (or from the idle task alone):
the timer ISR keeps running while every task is deadlocked, so the watchdog never fires.

The standard design:

1. Each monitored task **checks in** periodically (sets its bit in an event group, increments a counter) from
   the point in its main loop that proves it's making progress.
2. A **supervisor** (a task or a timer callback) runs periodically and kicks the hardware watchdog **only if
   every monitored task checked in** since the last kick; then it clears the flags.
3. The watchdog timeout must be comfortably longer than the supervisor period plus worst-case jitter, and each
   task's check-in interval must fit inside the supervisor window (a task that blocks for 5 s waiting for a
   message needs a timeout on that wait, or a different health check).
4. After reset, read the **reset cause** register to distinguish watchdog, brown-out, software and power-on
   resets, and log it.

Hardware variants: an **independent** watchdog runs from its own oscillator and often can't be stopped once
started (good: a runaway program can't disable it). A **window** watchdog also resets if kicked **too early**,
which catches code stuck in a tight loop that happens to include the kick.

:::quiz
Where should the hardware watchdog be kicked in an RTOS application with five tasks?

- [ ] In the SysTick interrupt, so it's never late
- [ ] In the idle task
- [x] In a supervisor that kicks only after every monitored task has reported progress since the last kick
- [ ] In each of the five tasks, whenever they run

A kick from an ISR or the idle task proves only that interrupts or the idle task are running, not that the
application works. Kicking from every task means any single live task keeps a hung system alive.
:::

:::quiz
The supervisor checks task flags every 100 ms. Which hardware watchdog timeout is the most sensible?

- [ ] 50 ms
- [ ] 100 ms
- [x] About 300-500 ms
- [ ] 60 s

The timeout must exceed the supervisor period plus jitter (otherwise healthy systems reset, exactly what the
simulator exercise's third test shows), but not so long that a hung device stays hung for a minute.
:::

:::quiz
A **window** watchdog is kicked by a loop that, because of a bug, now kicks it every 10 µs instead of every
10 ms. What happens?

- [ ] Nothing, more kicks are always fine
- [x] The device resets, because a kick arrived before the window opened
- [ ] The watchdog slows down
- [ ] The kicks are ignored until the window opens

That's the point of a window watchdog: a refresh is valid only within a time window, so code that runs too
fast (stuck in a loop around the kick) is detected as well as code that runs too slowly.
:::

## Brown-out

A **brown-out** is a supply voltage dip that's not a full power-off: the CPU may execute garbage, and flash
writes or erases in progress may be corrupted. The defences:

- Enable the **brown-out reset** (BOR) so the chip is held in reset below a safe threshold instead of
  running unreliably.
- Use the power-voltage-detector interrupt (where available) to get an early warning and stop starting new
  flash writes.
- Make every persistent write **power-fail safe**: write a new copy, verify it, then switch over (never
  update the only copy in place); use sequence numbers and CRCs so the reader picks the newest **valid** copy.

## Bootloaders and A/B updates

A field update must survive a power cut at **any** instant, and a bad image must not brick the device. The
pieces of a good answer:

- A small, **immutable bootloader** that never updates itself in the field (or does so very carefully).
- Images carry a **header**: magic, version, length, and a **CRC or hash**; with **secure boot**, a signature
  checked against a public key in the bootloader.
- **A/B slots:** the running image stays untouched in one slot while the new one is written to the other.
  A power cut during download just leaves a half-written inactive slot, which fails its check and is ignored.
- **Trial boot and confirm:** the bootloader boots the new image in a "pending" state; the application runs its
  self-tests and **confirms** it. If it doesn't confirm (a crash, a watchdog reset) within N attempts, the
  bootloader **rolls back** to the old slot. MCUboot's "test" swaps and its image confirmation work this way.
- **Anti-rollback:** refuse images older than the current version (a monotonic security counter), or an
  attacker can install an old, vulnerable firmware.
- Variants: on a single-bank part, images are swapped through a scratch area (more flash wear, slower) instead of
  executing from either slot; executing from either slot requires building the image for both addresses or
  position-independent code.

:::quiz
Why does an A/B update scheme boot a new image as a **trial** that the application must confirm?

- [ ] To save flash wear
- [x] An image can pass its CRC and still be broken (crashes on start-up, can't reach the server); without a confirm step the device would keep booting it
- [ ] Because the CRC is computed only after the first boot
- [ ] To let the user choose

The CRC proves the bytes arrived intact, not that the firmware works. The confirm is the application saying
"I started, passed my self-tests and can be updated again". No confirm within N boots means rollback.
:::

:::quiz
What's the purpose of anti-rollback protection in a bootloader?

- [ ] Preventing a power cut from corrupting the image
- [ ] Rolling back automatically when an update fails
- [x] Refusing to install firmware older than the current version, so a signed but vulnerable old image can't be reinstalled
- [ ] Making updates faster

A signature only says "we built this". Old builds with known vulnerabilities are validly signed too, so the
bootloader compares a version or security counter that only increases.
:::

## MISRA and AUTOSAR in brief

- **MISRA C** (2012 plus amendments) and **MISRA C++** (the 2023 edition, for C++17) are coding guidelines
  for safety-related software: subsets of the language that avoid undefined, unspecified and
  implementation-defined behaviour and error-prone constructs. MISRA C++:2023 incorporates much of the
  earlier **AUTOSAR C++14** guidelines.
- Typical rules: no dynamic memory after initialization, no recursion, no `goto` into blocks, a single
  definition of each object, explicit conversions, every `switch` with a `default`, no unchecked return values,
  limited use of the preprocessor. Exceptions and RTTI are often banned by **project** policy.
- Compliance is checked with static analysis tools, and **deviations** are documented and justified rule by
  rule. Saying that compliance doesn't make code correct, only avoids classes of bugs, shows judgment.

:::quiz
Which statement about MISRA is accurate?

- [ ] MISRA-compliant code is free of bugs
- [x] It's a set of coding guidelines that restrict risky language features, checked with static analysis, with documented deviations where a rule must be broken
- [ ] It's a certification standard like ISO 26262
- [ ] It applies only to C, not C++

MISRA is a coding standard used **within** safety processes such as ISO 26262 (automotive) or IEC 61508; it
isn't a certification by itself. MISRA C++:2023 covers modern C++.
:::

## Common wrong answers

- "Kick the watchdog in a timer interrupt."
- "On a hard fault, just reset." Reset, yes, but after saving the stacked frame and fault registers.
- "Write the new firmware over the old one, it's faster." One power cut and the device is a brick.
- "CRC proves the image is authentic." A CRC detects accidental corruption; authenticity needs a signature.
- "Asserts are compiled out in release, so they don't matter." Decide what a failed check does in the field.

## Interview answers

**"A device hard-faults in the field about once a week. How do you debug it?"**
"First I'd make sure the fault handler captures evidence: the stacked registers from the right stack (from
EXC_RETURN), especially PC and LR, plus CFSR, HFSR and the fault address registers if they're valid, the
current task, and maybe the top of the stack, saved to a no-init RAM area or flash before resetting. Then
the PC and LR with the map file or addr2line tell me where. CFSR tells me what kind: a precise bus fault with
a valid BFAR at a bad address, a stack overflow from MSTKERR or STKERR, an invalid PC from a corrupted function
pointer or return address. If it's imprecise I'd reproduce with write buffering disabled. And I'd check the
stack high-water marks, since overflows are a common root cause."

**"How do you design the watchdog?"**
"An independent hardware watchdog that can't be disabled, with a timeout a few times longer than my supervisor
period. Each important task checks in from its main loop, and a supervisor kicks the watchdog only if all
of them did since the last kick. Tasks that wait on events use timeouts so they can still check in. On boot I
read the reset cause and log watchdog resets, ideally with which task failed to check in, saved just before
the reset."

**"How would you implement safe firmware updates?"**
"An immutable bootloader and two slots. The new image is downloaded into the inactive slot while the old one
keeps running, then verified: CRC for integrity and a signature for authenticity, plus an anti-rollback
version check. The bootloader boots it in trial mode; the application confirms after its self-tests. If it
crashes or doesn't confirm within a few boots, the bootloader rolls back to the old slot. A power cut at any
point leaves at least one valid image."

:::exercise Decode the fault status register {easy}
Decode Cortex-M3/M4/M7 (ARMv7-M) `CFSR` values into their flag names.

**Input:** one or more hex values (with or without `0x`), whitespace-separated.

**Bits:** MemManage (bits 0-7): `IACCVIOL` 0, `DACCVIOL` 1, `MUNSTKERR` 3, `MSTKERR` 4, `MLSPERR` 5,
`MMARVALID` 7. BusFault (bits 8-15): `IBUSERR` 8, `PRECISERR` 9, `IMPRECISERR` 10, `UNSTKERR` 11, `STKERR` 12,
`LSPERR` 13, `BFARVALID` 15. UsageFault (bits 16-31): `UNDEFINSTR` 16, `INVSTATE` 17, `INVPC` 18, `NOCP` 19,
`UNALIGNED` 24, `DIVBYZERO` 25. All other bits are reserved here.

**Output:** for each value, two lines:

```text
0x<value as 8 upper-case hex digits>: <names of set bits in increasing bit order>
  MemManage: yes|no, BusFault: yes|no, UsageFault: yes|no
```

The first line has ` none` instead of names when the value is 0, and ends with
` (reserved bits 0x<8 hex digits>)` if any reserved bits are set. A group is `yes` when any of **its named**
bits is set.

```cpp starter
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::string text;
    while (std::cin >> text) {
        std::uint32_t v = static_cast<std::uint32_t>(std::stoul(text, nullptr, 16));
        std::printf("0x%08X:\n", static_cast<unsigned>(v));
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

struct Bit {
    int bit;
    const char* name;
};

// Cortex-M3/M4/M7 Configurable Fault Status Register (CFSR) bits.
constexpr Bit kBits[] = {
    {0, "IACCVIOL"},   {1, "DACCVIOL"},   {3, "MUNSTKERR"},   {4, "MSTKERR"},   {5, "MLSPERR"},
    {7, "MMARVALID"},  {8, "IBUSERR"},    {9, "PRECISERR"},   {10, "IMPRECISERR"}, {11, "UNSTKERR"},
    {12, "STKERR"},    {13, "LSPERR"},    {15, "BFARVALID"},  {16, "UNDEFINSTR"},  {17, "INVSTATE"},
    {18, "INVPC"},     {19, "NOCP"},      {24, "UNALIGNED"},  {25, "DIVBYZERO"},
};

int main() {
    std::string text;
    while (std::cin >> text) {
        std::uint32_t v = static_cast<std::uint32_t>(std::stoul(text, nullptr, 16));
        std::printf("0x%08X:", static_cast<unsigned>(v));
        std::uint32_t known = 0;
        for (const Bit& b : kBits) known |= 1u << b.bit;
        bool mem = v & known & 0xFFu, bus = v & known & 0xFF00u, usage = v & known & 0xFFFF0000u;
        if (!v) std::printf(" none");
        for (const Bit& b : kBits)
            if (v >> b.bit & 1u) std::printf(" %s", b.name);
        if (v & ~known) std::printf(" (reserved bits 0x%08X)", static_cast<unsigned>(v & ~known));
        std::printf("\n  MemManage: %s, BusFault: %s, UsageFault: %s\n", mem ? "yes" : "no", bus ? "yes" : "no",
                    usage ? "yes" : "no");
    }
}
```

```hint
A table of `{bit, name}` pairs keeps the decoding to one loop. `std::stoul(text, nullptr, 16)` accepts an
optional `0x` prefix.
```

```stdin
0x00008200
```

```expected
0x00008200: PRECISERR BFARVALID
  MemManage: no, BusFault: yes, UsageFault: no
```

```stdin
0x02000000
0x00000082
0x00010000
```

```expected
0x02000000: DIVBYZERO
  MemManage: no, BusFault: no, UsageFault: yes
0x00000082: DACCVIOL MMARVALID
  MemManage: yes, BusFault: no, UsageFault: no
0x00010000: UNDEFINSTR
  MemManage: no, BusFault: no, UsageFault: yes
```

```stdin
0
0x00000400
0x00040000
```

```expected hidden
0x00000000: none
  MemManage: no, BusFault: no, UsageFault: no
0x00000400: IMPRECISERR
  MemManage: no, BusFault: yes, UsageFault: no
0x00040000: INVPC
  MemManage: no, BusFault: no, UsageFault: yes
```

```stdin
FFFFFFFF
0x00000014
0x00000004
```

```expected hidden
0xFFFFFFFF: IACCVIOL DACCVIOL MUNSTKERR MSTKERR MLSPERR MMARVALID IBUSERR PRECISERR IMPRECISERR UNSTKERR STKERR LSPERR BFARVALID UNDEFINSTR INVSTATE INVPC NOCP UNALIGNED DIVBYZERO (reserved bits 0xFCF04044)
  MemManage: yes, BusFault: yes, UsageFault: yes
0x00000014: MSTKERR (reserved bits 0x00000004)
  MemManage: yes, BusFault: no, UsageFault: no
0x00000004: (reserved bits 0x00000004)
  MemManage: no, BusFault: no, UsageFault: no
```
:::

:::exercise Watchdog supervisor {medium}
Simulate a task-health watchdog supervisor in front of a hardware watchdog.

**Input:** `timeout W` (the hardware resets if not kicked for `W` ticks), `check P` (the supervisor runs at
every tick that is a multiple of `P`), `run H` (simulate ticks 1 to `H`), `task NAME` lines (monitored tasks),
and `checkin T NAME` lines (the task reports progress at tick `T`).

**Each tick `t`** from 1 to `H`:

1. Record this tick's check-ins.
2. If `t - lastKick >= W`: print `t=T: watchdog reset`. After the reset, `lastKick = t` and all check-ins are
   forgotten. Nothing else happens this tick.
3. Otherwise, if `t` is a multiple of `P`, the supervisor runs. If every monitored task has checked in since
   the last kick (or reset), it kicks: `t=T: kick`, `lastKick = t`, and the check-ins are cleared. Otherwise
   `t=T: no kick, missing A B` (missing tasks in declaration order) and the check-ins are kept.

`lastKick` starts at 0. **Output:** the lines above, then `kicks K, resets R`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
        // timeout / check / run / task / checkin
    }
    std::cout << "kicks 0, resets 0\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

int main() {
    long timeout = 0, period = 0, horizon = 0;
    std::vector<std::string> tasks;
    std::multimap<long, std::string> checkins;   // time -> task
    std::string word;
    while (std::cin >> word) {
        if (word == "timeout") std::cin >> timeout;
        else if (word == "check") std::cin >> period;
        else if (word == "run") std::cin >> horizon;
        else if (word == "task") {
            std::string n;
            std::cin >> n;
            tasks.push_back(n);
        } else if (word == "checkin") {
            long t;
            std::string n;
            std::cin >> t >> n;
            checkins.insert({t, n});
        }
    }
    std::set<std::string> seen;
    long lastKick = 0, kicks = 0, resets = 0;
    for (long t = 1; t <= horizon; ++t) {
        auto [b, e] = checkins.equal_range(t);
        for (auto it = b; it != e; ++it) seen.insert(it->second);
        if (t - lastKick >= timeout) {
            std::cout << "t=" << t << ": watchdog reset\n";
            ++resets;
            lastKick = t;
            seen.clear();
            continue;
        }
        if (t % period != 0) continue;
        std::vector<std::string> missing;
        for (const std::string& n : tasks)
            if (!seen.count(n)) missing.push_back(n);
        if (missing.empty()) {
            std::cout << "t=" << t << ": kick\n";
            ++kicks;
            lastKick = t;
            seen.clear();
        } else {
            std::cout << "t=" << t << ": no kick, missing";
            for (const std::string& n : missing) std::cout << ' ' << n;
            std::cout << '\n';
        }
    }
    std::cout << "kicks " << kicks << ", resets " << resets << '\n';
}
```

```stdin
timeout 25
check 10
run 40
task comms
task control
checkin 3 control
checkin 7 comms
checkin 12 control
checkin 18 comms
checkin 22 control
checkin 35 comms
checkin 36 control
```

```expected
t=10: kick
t=20: kick
t=30: no kick, missing comms
t=40: kick
kicks 3, resets 0
```

```stdin
timeout 15
check 5
run 50
task a
task b
checkin 1 a
checkin 2 b
checkin 6 a
checkin 7 b
checkin 11 a
checkin 16 a
checkin 21 a
checkin 26 a
checkin 31 a
checkin 33 b
checkin 36 a
checkin 37 b
checkin 41 a
checkin 42 b
```

```expected
t=5: kick
t=10: kick
t=15: no kick, missing b
t=20: no kick, missing b
t=25: watchdog reset
t=30: no kick, missing b
t=35: kick
t=40: kick
t=45: kick
t=50: no kick, missing a b
kicks 5, resets 1
```

```stdin
timeout 10
check 10
run 30
task solo
checkin 9 solo
checkin 19 solo
checkin 29 solo
```

```expected hidden
t=10: watchdog reset
t=20: watchdog reset
t=30: watchdog reset
kicks 0, resets 3
```

```stdin
timeout 20
check 4
run 12
checkin 5 ghost
```

```expected hidden
t=4: kick
t=8: kick
t=12: kick
kicks 3, resets 0
```
:::

The third test is a misconfiguration: the watchdog timeout equals the supervisor period, so the device
resets even though the task is perfectly healthy.

:::exercise A/B bootloader {hard}
Implement the decision logic of an A/B bootloader with trial boots, confirmation, rollback and anti-rollback.

**State:** two slots, `A` and `B`, each empty or holding an image (version, CRC good or bad). One slot is
**active** (the confirmed image), one slot may be **pending** (a new image on trial), and one slot is
**running**. A trial counter counts boots of the pending image. At most 3 trial boots are allowed.

**Input commands:**

- `factory V`: slot A holds version `V` with a good CRC; A is active and running. Always the first command.
- `install V ok|corrupt`: write version `V` (whose CRC will be good or bad) into the slot that isn't active.
  Refuse with `install refused: trial of slot S pending` if a slot is pending, or
  `install refused: vV is not newer than vX` if `V` isn't greater than the active version. Otherwise print
  `installed vV in slot S`; that slot becomes pending with a trial count of 0.
- `reboot`: print `boot: ` followed by the decision:
  - pending image with a bad CRC: `slot S vV fails CRC, booting slot A vX` (the active slot); the pending slot
    is erased (empty) and no longer pending; the active slot runs.
  - pending image whose trial count, after adding 1, exceeds 3: `slot S vV failed 3 trial boots, rolling back
    to slot A vX`; erased and no longer pending; the active slot runs.
  - pending image otherwise: `slot S vV (trial N of 3)`; it runs.
  - no pending image: `slot S vV` for the active slot, which runs.
- `confirm`: if the running slot is the pending one, it becomes active and is no longer pending:
  `confirmed slot S vV`. Otherwise `confirm ignored: not in a trial boot`.

(The slot letters in the messages are whichever slots are involved, not always A.)

**Output:** the lines above, then `active: slot S vV, running: slot R vW`, `slot A: vV` or `slot A: empty`,
and the same for slot B.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        // factory / install / reboot / confirm
    }
}
```

```cpp solution
#include <iostream>
#include <string>

struct Slot {
    bool present = false;
    long version = 0;
    bool crcOk = false;
};

int main() {
    const int kMaxTrials = 3;
    Slot slots[2];
    int active = 0, running = 0, pending = -1, trials = 0;
    auto label = [](int s) { return std::string("slot ") + (s == 0 ? "A" : "B"); };
    auto describe = [&](int s) { return label(s) + " v" + std::to_string(slots[s].version); };
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "factory") {
            std::cin >> slots[0].version;
            slots[0].present = slots[0].crcOk = true;
        } else if (cmd == "install") {
            long version;
            std::string status;
            std::cin >> version >> status;
            int target = 1 - active;
            if (pending >= 0) {
                std::cout << "install refused: trial of " << label(pending) << " pending\n";
            } else if (version <= slots[active].version) {
                std::cout << "install refused: v" << version << " is not newer than v" << slots[active].version << '\n';
            } else {
                slots[target] = {true, version, status == "ok"};
                pending = target;
                trials = 0;
                std::cout << "installed v" << version << " in " << label(target) << '\n';
            }
        } else if (cmd == "reboot") {
            std::cout << "boot: ";
            if (pending >= 0 && !slots[pending].crcOk) {
                std::cout << describe(pending) << " fails CRC, booting " << describe(active) << '\n';
                slots[pending] = Slot{};
                pending = -1;
                running = active;
            } else if (pending >= 0 && ++trials > kMaxTrials) {
                std::cout << describe(pending) << " failed " << kMaxTrials << " trial boots, rolling back to "
                          << describe(active) << '\n';
                slots[pending] = Slot{};
                pending = -1;
                running = active;
            } else if (pending >= 0) {
                std::cout << describe(pending) << " (trial " << trials << " of " << kMaxTrials << ")\n";
                running = pending;
            } else {
                std::cout << describe(active) << '\n';
                running = active;
            }
        } else if (cmd == "confirm") {
            if (pending >= 0 && running == pending) {
                active = pending;
                pending = -1;
                std::cout << "confirmed " << describe(active) << '\n';
            } else {
                std::cout << "confirm ignored: not in a trial boot\n";
            }
        }
    }
    std::cout << "active: " << describe(active) << ", running: " << describe(running) << '\n';
    for (int s = 0; s < 2; ++s)
        std::cout << label(s) << ": " << (slots[s].present ? "v" + std::to_string(slots[s].version) : std::string("empty")) << '\n';
}
```

```hint
Store the slots in an array of two and keep `active`, `running` and `pending` as indices (`-1` for no
pending). "The slot that isn't active" is `1 - active`.
```

```stdin
factory 1
install 2 ok
reboot
confirm
reboot
```

```expected
installed v2 in slot B
boot: slot B v2 (trial 1 of 3)
confirmed slot B v2
boot: slot B v2
active: slot B v2, running: slot B v2
slot A: v1
slot B: v2
```

```stdin
factory 3
install 4 ok
reboot
reboot
reboot
reboot
install 4 ok
reboot
confirm
```

```expected
installed v4 in slot B
boot: slot B v4 (trial 1 of 3)
boot: slot B v4 (trial 2 of 3)
boot: slot B v4 (trial 3 of 3)
boot: slot B v4 failed 3 trial boots, rolling back to slot A v3
installed v4 in slot B
boot: slot B v4 (trial 1 of 3)
confirmed slot B v4
active: slot B v4, running: slot B v4
slot A: v3
slot B: v4
```

```stdin
factory 5
install 5 ok
install 4 ok
install 6 corrupt
install 7 ok
reboot
confirm
install 8 ok
```

```expected hidden
install refused: v5 is not newer than v5
install refused: v4 is not newer than v5
installed v6 in slot B
install refused: trial of slot B pending
boot: slot B v6 fails CRC, booting slot A v5
confirm ignored: not in a trial boot
installed v8 in slot B
active: slot A v5, running: slot A v5
slot A: v5
slot B: v8
```

```stdin
factory 1
confirm
install 2 ok
confirm
reboot
confirm
install 3 ok
reboot
confirm
reboot
```

```expected hidden
confirm ignored: not in a trial boot
installed v2 in slot B
confirm ignored: not in a trial boot
boot: slot B v2 (trial 1 of 3)
confirmed slot B v2
installed v3 in slot A
boot: slot A v3 (trial 1 of 3)
confirmed slot A v3
boot: slot A v3
active: slot A v3, running: slot A v3
slot A: v3
slot B: v2
```
:::

Go deeper: [Faults, bootloaders and updates](#/learn/rt-reliability-safety-and-production/faults-bootloaders-and-updates),
[Watchdogs and low power](#/learn/rt-memory-timing-and-power/watchdogs-and-low-power),
[Standards, safety, testing and RTOS choice](#/learn/rt-reliability-safety-and-production/standards-safety-testing-and-rtos-choice).
