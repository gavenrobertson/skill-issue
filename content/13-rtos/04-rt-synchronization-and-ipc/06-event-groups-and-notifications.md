---
title: Event Groups and Task Notifications
summary: Waiting for combinations of events with event groups (any or all, clear on exit, why every waiter sees the same value), barriers, FreeRTOS direct-to-task notifications as a lightweight semaphore, event group or mailbox, Zephyr's k_event and k_poll, and a map of equivalent primitives across RTOSes.
---

## Waiting for more than one thing

A semaphore or queue lets a task wait for *one* kind of event. Real tasks often wait for combinations:
"the network is up **and** the configuration is loaded", or "a button press **or** a serial command **or** a
low-battery warning". An **event group** (FreeRTOS) or **event object** (Zephyr's `k_event`) is a word of
flag bits that tasks set and clear, and that other tasks wait on:

```c
#define EV_NET_UP     (1u << 0)
#define EV_CONFIG_OK  (1u << 1)
#define EV_SHUTDOWN   (1u << 2)

static EventGroupHandle_t sys_events;        // xEventGroupCreate()

void app_task(void *arg) {
    // wait for BOTH bits, don't clear them (others may wait for them too), at most 5 s
    EventBits_t bits = xEventGroupWaitBits(sys_events, EV_NET_UP | EV_CONFIG_OK,
                                           pdFALSE /* clear on exit */, pdTRUE /* wait for all */,
                                           pdMS_TO_TICKS(5000));
    if ((bits & (EV_NET_UP | EV_CONFIG_OK)) != (EV_NET_UP | EV_CONFIG_OK)) enter_offline_mode();
    ...
}

void net_task(void *arg) { /* ... link comes up ... */ xEventGroupSetBits(sys_events, EV_NET_UP); }
```

The two flags of `xEventGroupWaitBits` choose **any** versus **all** of the requested bits, and whether the
requested bits are **cleared on exit** when the wait succeeds. The return value is the group's value at the
moment the wait ended (before any clear on exit), so on a timeout you can see which bits were missing.

Details that matter:

- **Width.** In FreeRTOS the top 8 bits of an `EventBits_t` are reserved for the kernel, so with 32-bit ticks
  a group has **24** usable bits (8 when 16-bit ticks are configured). Zephyr's `k_event` uses all 32 bits.
- **Bits are levels, not counts.** Setting a bit that is already set does nothing; two events of the same
  kind before anyone looks merge into one, as with a binary semaphore.
- **Every waiter sees the same value.** When a set wakes several tasks, the kernel checks all waiters against
  the value *after the set*, and only then clears the bits that the woken waiters asked to clear. A task that
  clears on exit can't steal the bits from another task woken by the same set. (In FreeRTOS this check walks
  every waiting task inside a scheduler-suspended section, so the cost grows with the number of waiters;
  `xEventGroupSetBitsFromISR` therefore defers the work to the timer service task instead of doing it in
  the interrupt.)
- **Barriers.** `xEventGroupSync(group, my_bit, all_bits, timeout)` sets the caller's bit and waits until all
  bits in `all_bits` are set, atomically, then clears them: a rendezvous point where N tasks meet before any
  continues.

Zephyr's `k_event` offers the same idea: `k_event_post` sets bits, `k_event_set` replaces the whole value,
`k_event_clear` clears, and `k_event_wait` / `k_event_wait_all` wait for any or all of a mask, with a flag to
reset the events before waiting. For waiting on *different kinds* of objects at once (a semaphore, a FIFO, a
signal), Zephyr has `k_poll`.

The example shows the "same value" rule with two waiters that both clear on exit:

```cpp run
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

struct Waiter { std::string name; std::uint32_t mask; bool all; bool clearOnExit; };

int main() {
    std::uint32_t bits = 0;
    std::vector<Waiter> waiting = {
        {"logger", 0x1, false, true},    // any of bit 0, clear it
        {"uplink", 0x3, true, true},     // bits 0 AND 1, clear them
        {"ui",     0x4, false, false},   // bit 2: not set below
    };
    bits |= 0x3;                          // one set: bits 0 and 1 together
    std::uint32_t toClear = 0;
    for (const Waiter& w : waiting) {
        bool ok = w.all ? (bits & w.mask) == w.mask : (bits & w.mask) != 0;
        std::cout << w.name << (ok ? " wakes, sees 0x" : " keeps waiting, 0x") << std::hex << bits
                  << std::dec << '\n';
        if (ok && w.clearOnExit) toClear |= w.mask;
    }
    bits &= ~toClear;                     // cleared only after every waiter was checked
    std::cout << "after the set: 0x" << std::hex << bits << '\n';
}
```

```output
logger wakes, sees 0x3
uplink wakes, sees 0x3
ui keeps waiting, 0x3
after the set: 0x0
```

If the kernel cleared the logger's bit 0 right when it woke the logger, the uplink task would never see both
bits and would miss the event.

## Direct-to-task notifications

Many uses of a semaphore or event group have exactly **one** receiving task. FreeRTOS optimizes that case
with **task notifications**: every task has a 32-bit notification value and a pending state in its own task
control block (since FreeRTOS 10.4 an array of them, sized by `configTASK_NOTIFICATION_ARRAY_ENTRIES`). Sending
a notification needs no separate kernel object, so it uses less RAM and is faster than going through a
semaphore or queue.

A sender updates the receiver's value with one of five actions:

| `xTaskNotify` action          | Effect on the value                       | Acts like               |
| ----------------------------- | ----------------------------------------- | ----------------------- |
| `eNoAction`                   | unchanged, only marks it pending          | a pure wake-up          |
| `eSetBits`                    | `value |= v`                              | an event group          |
| `eIncrement`                  | `value += 1` (this is `xTaskNotifyGive`)  | a counting semaphore    |
| `eSetValueWithOverwrite`      | `value = v`                               | a length-1 mailbox      |
| `eSetValueWithoutOverwrite`   | `value = v`, but fails if one is pending  | a length-1 queue        |

The receiver uses one of two calls:

- `ulTaskNotifyTake(xClearCountOnExit, timeout)`: the semaphore-style receive. If the value is zero it blocks;
  then it returns the value it found and either clears it (`pdTRUE`, a binary semaphore) or decrements it
  (`pdFALSE`, a counting semaphore). It returns 0 if it timed out.
- `xTaskNotifyWait(bitsToClearOnEntry, bitsToClearOnExit, &value, timeout)`: the general receive. If no
  notification is pending, it clears `bitsToClearOnEntry` and blocks until one arrives. Then it reports the
  value and clears `bitsToClearOnExit`. It returns `pdFALSE` on timeout.

```c
// The classic replacement for a binary semaphore given by an ISR
static TaskHandle_t spi_task_handle;

void SPI_IRQHandler(void) {
    BaseType_t woken = pdFALSE;
    vTaskNotifyGiveFromISR(spi_task_handle, &woken);
    portYIELD_FROM_ISR(woken);
}

void spi_task(void *arg) {
    for (;;) {
        if (ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(20)) == 0) handle_spi_timeout();
        else finish_transfer();
    }
}
```

The limits come from the design: only the one task can wait for its notification, a sender can't block
waiting for room (it fails or overwrites instead), and there is one value per array slot, so unrelated
senders must agree on how to share it (different bits, for instance).

## The same ideas under other names

| Purpose                          | FreeRTOS                                  | Zephyr                        | CMSIS-RTOS2                 |
| -------------------------------- | ----------------------------------------- | ----------------------------- | --------------------------- |
| Exclusive access with inheritance | mutex (`xSemaphoreCreateMutex`)          | `k_mutex`                     | `osMutexNew` (`osMutexPrioInherit`) |
| Count events or pool slots       | counting semaphore                        | `k_sem`                       | `osSemaphoreNew`            |
| Copying message queue            | queue (`xQueueCreate`)                    | `k_msgq`                      | `osMessageQueueNew`         |
| Pass pointers without copying    | queue of pointers                         | `k_fifo`, `k_lifo`            | queue of pointers           |
| Combinations of flags            | event group                               | `k_event`                     | event flags (`osEventFlagsNew`) |
| Lightweight signal to one task   | task notification                         | (a `k_sem` or `k_event` per thread) | thread flags (`osThreadFlagsSet`) |
| Byte stream, one writer/one reader | stream buffer                           | `k_pipe`                      | (none)                      |

The names differ but the questions to ask of each primitive are the same as in this whole module: does it
copy or share, does it count or merge, who can wait on it and in what order, can an ISR use it, and what
happens on timeout.

:::quiz
Two tasks wait on the same FreeRTOS event group: A waits for bit 0 with clear on exit, B waits for bits 0
and 1 (all) without clearing. One `xEventGroupSetBits(g, 0x3)` is made. What happens?

- [x] Both wake; afterwards only bit 1 is set
- [ ] A wakes and clears bit 0, so B keeps waiting
- [ ] B wakes, then A finds bit 0 still set and wakes too; both bits remain
- [ ] Only the higher-priority of the two wakes

All waiters are checked against the value after the set (0x3), so both conditions hold. The clears requested
by woken waiters (bit 0, from A) are applied afterwards, leaving 0x2.
:::

:::quiz
An ISR calls `vTaskNotifyGiveFromISR` three times before the task calls `ulTaskNotifyTake(pdFALSE, ...)`.
What does the call return, and what is left?

- [ ] Returns 1, value left at 0
- [x] Returns 3, value left at 2
- [ ] Returns 3, value left at 0
- [ ] Returns 1, value left at 2

`vTaskNotifyGiveFromISR` increments the value each time (3). With `pdFALSE` the take behaves like a counting
semaphore: it returns the value it found and decrements it by one. With `pdTRUE` it would return 3 and clear
it to 0.
:::

:::exercise Event group waits {medium}
Simulate a 24-bit event group with tasks waiting for any or all of a set of bits.

**Input:** events with non-decreasing times `T`:

- `T wait TASK BITS MODE CLEAR TIMEOUT`: `BITS` in hex (like `0x5`, never 0), `MODE` is `any` or `all`,
  `CLEAR` is `clear` or `keep` (clear the requested bits on success), `TIMEOUT` is a number of ticks (0 means
  don't wait) or `forever`.
- `T set BITS`, `T clear BITS` (hex);
- `T end`, the last line.

All bit values are printed as `0x` followed by 6 uppercase hex digits.

**Rules.** Before each event, waiters whose deadline (the time they started waiting plus the timeout) is at
most `T` give up, in order of deadline, then of when they started waiting: `D: TASK timed out (bits V)` with
`D` their deadline and `V` the current value. Then:

- `wait`: if the condition already holds (any: at least one requested bit set; all: every requested bit
  set), print `T: TASK passes (bits V)` with the value before clearing, then clear the requested bits if
  `CLEAR` is `clear`. Otherwise, with timeout 0, `T: TASK failed (bits V)`; else `T: TASK waits`.
- `set`: OR the bits in and print `T: set -> V`. Then check every waiter, in the order they started waiting,
  against this new value; each one whose condition holds wakes: `T: TASK woke (bits V)`. After all of them
  were checked, clear the union of the bits requested by woken waiters that use `clear`; if that union is not
  empty, print `T: cleared on exit -> V` with the new value.
- `clear`: clear the bits and print `T: clear -> V`.
- `end`: print `bits V` and `waiting: NAMES` in the order they started waiting, or `waiting: none`.

```cpp starter
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>

std::string hex(unsigned long v) {
    std::ostringstream out;
    out << "0x" << std::uppercase << std::hex << std::setw(6) << std::setfill('0') << v;
    return out.str();
}

int main() {
    unsigned long bits = 0;
    long t;
    std::string ev;
    while (std::cin >> t >> ev) {
        if (ev == "end") break;
        // TODO
    }
    std::cout << "bits " << hex(bits) << "\nwaiting: none\n";
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::string hex(unsigned long v) {
    std::ostringstream out;
    out << "0x" << std::uppercase << std::hex << std::setw(6) << std::setfill('0') << v;
    return out.str();
}

struct Waiter {
    std::string task;
    unsigned long mask;
    bool all, clear;
    long deadline;   // -1 = forever
};

bool satisfied(unsigned long bits, const Waiter& w) {
    return w.all ? (bits & w.mask) == w.mask : (bits & w.mask) != 0;
}

int main() {
    unsigned long bits = 0;
    std::vector<Waiter> waiting;   // in the order they started waiting
    long t;
    std::string ev;
    while (std::cin >> t >> ev) {
        // timeouts, by deadline then wait order (a stable sort keeps the wait order)
        std::vector<Waiter> expired, keep;
        for (const auto& w : waiting) (w.deadline >= 0 && w.deadline <= t ? expired : keep).push_back(w);
        std::stable_sort(expired.begin(), expired.end(),
                         [](const Waiter& a, const Waiter& b) { return a.deadline < b.deadline; });
        for (const auto& w : expired)
            std::cout << w.deadline << ": " << w.task << " timed out (bits " << hex(bits) << ")\n";
        waiting = keep;

        if (ev == "end") break;
        std::string text;
        if (ev == "wait") {
            Waiter w;
            std::string mode, clear, timeout;
            std::cin >> w.task >> text >> mode >> clear >> timeout;
            w.mask = std::stoul(text, nullptr, 16);
            w.all = mode == "all";
            w.clear = clear == "clear";
            if (satisfied(bits, w)) {
                std::cout << t << ": " << w.task << " passes (bits " << hex(bits) << ")\n";
                if (w.clear) bits &= ~w.mask;
            } else if (timeout == "0") {
                std::cout << t << ": " << w.task << " failed (bits " << hex(bits) << ")\n";
            } else {
                w.deadline = timeout == "forever" ? -1 : t + std::stol(timeout);
                waiting.push_back(w);
                std::cout << t << ": " << w.task << " waits\n";
            }
        } else if (ev == "set") {
            std::cin >> text;
            bits |= std::stoul(text, nullptr, 16) & 0xFFFFFFul;
            std::cout << t << ": set -> " << hex(bits) << '\n';
            unsigned long toClear = 0;
            std::vector<Waiter> still;
            for (const auto& w : waiting) {
                if (satisfied(bits, w)) {
                    std::cout << t << ": " << w.task << " woke (bits " << hex(bits) << ")\n";
                    if (w.clear) toClear |= w.mask;
                } else {
                    still.push_back(w);
                }
            }
            waiting = still;
            if (toClear) {
                bits &= ~toClear;
                std::cout << t << ": cleared on exit -> " << hex(bits) << '\n';
            }
        } else {
            std::cin >> text;
            bits &= ~std::stoul(text, nullptr, 16);
            std::cout << t << ": clear -> " << hex(bits) << '\n';
        }
    }
    std::cout << "bits " << hex(bits) << "\nwaiting:";
    if (waiting.empty()) std::cout << " none";
    for (const auto& w : waiting) std::cout << ' ' << w.task;
    std::cout << '\n';
}
```

```hint
`std::stoul(text, nullptr, 16)` parses `0x5` (it accepts the `0x` prefix with base 16).
```

```hint
During a set, don't modify the bits until every waiter has been checked: collect the bits to clear in a
separate mask and apply it at the end.
```

```stdin
0 wait app 0x3 all keep 50
0 wait log 0x1 any clear forever
3 set 0x1
5 wait ui 0x4 any keep 2
7 set 0x2
7 wait late 0x3 all clear 0
8 clear 0x1
60 end
```

```expected
0: app waits
0: log waits
3: set -> 0x000001
3: log woke (bits 0x000001)
3: cleared on exit -> 0x000000
5: ui waits
7: ui timed out (bits 0x000000)
7: set -> 0x000002
7: late failed (bits 0x000002)
8: clear -> 0x000002
50: app timed out (bits 0x000002)
bits 0x000002
waiting: none
```

```stdin
0 wait a 0x10 any clear 10
0 wait b 0x30 all clear 10
0 wait c 0x20 any keep 5
5 set 0x20
10 set 0x100
12 end
```

```expected
0: a waits
0: b waits
0: c waits
5: c timed out (bits 0x000000)
5: set -> 0x000020
10: a timed out (bits 0x000020)
10: b timed out (bits 0x000020)
10: set -> 0x000120
bits 0x000120
waiting: none
```

```stdin
1 wait w1 0xF0 any clear 4
1 wait w2 0x0F any clear 4
2 wait w3 0xFF all keep forever
3 set 0x81
3 wait w4 0x01 any clear 0
4 set 0x7E
5 set 0xFFFFFF
5 wait w5 0x800000 all clear 0
6 clear 0xF0F0F0
6 wait w6 0x0F0F0F all keep 0
6 wait w7 0x0F0F0F any keep 1
9 end
```

```expected hidden
1: w1 waits
1: w2 waits
2: w3 waits
3: set -> 0x000081
3: w1 woke (bits 0x000081)
3: w2 woke (bits 0x000081)
3: cleared on exit -> 0x000000
3: w4 failed (bits 0x000000)
4: set -> 0x00007E
5: set -> 0xFFFFFF
5: w3 woke (bits 0xFFFFFF)
5: w5 passes (bits 0xFFFFFF)
6: clear -> 0x0F0F0F
6: w6 passes (bits 0x0F0F0F)
6: w7 passes (bits 0x0F0F0F)
bits 0x0F0F0F
waiting: none
```
:::

:::exercise Task notification semantics {medium}
Model one FreeRTOS task's notification slot: a 32-bit value and a pending flag, plus whether the task is
blocked in a take or a wait.

**Input:** commands, one per line (hex values like `0xFF`):

- `notify ACTION [V]` from another task, with `ACTION` one of `none`, `bits V`, `inc`, `overwrite V`,
  `nooverwrite V`;
- `take clear` or `take dec`: the task calls `ulTaskNotifyTake(pdTRUE / pdFALSE, ...)`;
- `wait ENTRY EXIT`: the task calls `xTaskNotifyWait(ENTRY, EXIT, ...)`;
- `timeout`: the block time of the task's current call runs out.

**Rules** (values are `uint32_t`; print them as `0x` and 8 uppercase hex digits, and print take results in
decimal):

- `notify`: apply the action. `nooverwrite` fails if a notification is already pending, leaving the value
  alone; `inc` wraps around at 2^32. Every action (even a failed `nooverwrite`, and `none`) leaves the
  notification pending. Print `notify ACTION: value V` or `notify nooverwrite: failed, value V`. Then, if the
  task was blocked, it wakes and completes its call as described below, printing that result.
- `take`: if the value is 0, the task blocks: print `take blocks`. (It blocks even if a notification is
  pending, as `eNoAction` can leave the value at 0.) Otherwise (or when woken) it returns the
  value: `take -> N`, then clears it (`clear`) or subtracts 1 (`dec`), and the notification stops being
  pending. A woken take that finds the value 0 prints `take -> 0`.
- `wait`: if a notification is pending, return it right away; otherwise clear the `ENTRY` bits and block:
  `wait blocks (value V)`.
- Blocking (in a take or a wait) clears the pending flag: FreeRTOS marks the task as *waiting for* a
  notification instead, so a `nooverwrite` sent while it is blocked succeeds. Returning (now or when woken) prints `wait -> V`, then clears the `EXIT` bits and
  the pending flag.
- `timeout`: if the task is blocked, the call ends: `take timed out -> 0` or `wait timed out` (the value
  stays as it is, and nothing is pending). Otherwise `timeout: not blocked`.
- A `take` or `wait` while the task is blocked prints `task is blocked`.
- At the end print `value V, pending` or `value V, not pending`.

```cpp starter
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>

std::string hex(std::uint32_t v) {
    std::ostringstream out;
    out << "0x" << std::uppercase << std::hex << std::setw(8) << std::setfill('0') << v;
    return out.str();
}

int main() {
    std::uint32_t value = 0;
    bool pending = false;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "notify") {
            std::string action;
            std::cin >> action;
            if (action == "inc") ++value;
            pending = true;
            std::cout << "notify " << action << ": value " << hex(value) << '\n';
        }
        // TODO: take, wait, timeout and the other actions
    }
    std::cout << "value " << hex(value) << (pending ? ", pending\n" : ", not pending\n");
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>

std::string hex(std::uint32_t v) {
    std::ostringstream out;
    out << "0x" << std::uppercase << std::hex << std::setw(8) << std::setfill('0') << v;
    return out.str();
}

std::uint32_t parse(const std::string& s) { return static_cast<std::uint32_t>(std::stoul(s, nullptr, 16)); }

enum class Blocked { no, take, wait };

int main() {
    std::uint32_t value = 0;
    bool pending = false;
    Blocked blocked = Blocked::no;
    bool takeClears = false;
    std::uint32_t exitBits = 0;

    auto finishTake = [&] {
        std::cout << "take -> " << value << '\n';
        if (value != 0) value = takeClears ? 0 : value - 1;
        pending = false;
        blocked = Blocked::no;
    };
    auto finishWait = [&] {
        std::cout << "wait -> " << hex(value) << '\n';
        value &= ~exitBits;
        pending = false;
        blocked = Blocked::no;
    };

    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "notify") {
            std::string action, arg;
            std::cin >> action;
            if (action != "none" && action != "inc") std::cin >> arg;
            bool failed = false;
            if (action == "bits") value |= parse(arg);
            else if (action == "inc") ++value;   // unsigned: wraps at 2^32
            else if (action == "overwrite") value = parse(arg);
            else if (action == "nooverwrite") {
                if (pending) failed = true;
                else value = parse(arg);
            }
            pending = true;
            if (failed) std::cout << "notify nooverwrite: failed, value " << hex(value) << '\n';
            else std::cout << "notify " << action << ": value " << hex(value) << '\n';
            if (blocked == Blocked::take) finishTake();
            else if (blocked == Blocked::wait) finishWait();
        } else if (cmd == "take") {
            std::string mode;
            std::cin >> mode;
            if (blocked != Blocked::no) { std::cout << "task is blocked\n"; continue; }
            takeClears = mode == "clear";
            if (value == 0) {
                blocked = Blocked::take;
                pending = false;   // the task is now waiting for a notification
                std::cout << "take blocks\n";
            } else {
                finishTake();
            }
        } else if (cmd == "wait") {
            std::string entry, exit;
            std::cin >> entry >> exit;
            if (blocked != Blocked::no) { std::cout << "task is blocked\n"; continue; }
            exitBits = parse(exit);
            if (pending) {
                finishWait();
            } else {
                value &= ~parse(entry);
                blocked = Blocked::wait;
                pending = false;
                std::cout << "wait blocks (value " << hex(value) << ")\n";
            }
        } else if (cmd == "timeout") {
            if (blocked == Blocked::take) std::cout << "take timed out -> 0\n";
            else if (blocked == Blocked::wait) std::cout << "wait timed out\n";
            else std::cout << "timeout: not blocked\n";
            blocked = Blocked::no;
        }
    }
    std::cout << "value " << hex(value) << (pending ? ", pending\n" : ", not pending\n");
}
```

```hint
Read the argument only for the actions that have one (`bits`, `overwrite`, `nooverwrite`).
```

```hint
Write the two "finish" steps (of a take and of a wait) as lambdas: they run either immediately or when a
later `notify` wakes the task.
```

```stdin
notify inc
notify inc
notify inc
take dec
take clear
take clear
notify none
timeout
notify bits 0x10
wait 0x0 0xFFFFFFFF
wait 0xFF 0x0
notify nooverwrite 0x5
```

```expected
notify inc: value 0x00000001
notify inc: value 0x00000002
notify inc: value 0x00000003
take -> 3
take -> 2
take blocks
notify none: value 0x00000000
take -> 0
timeout: not blocked
notify bits: value 0x00000010
wait -> 0x00000010
wait blocks (value 0x00000000)
notify nooverwrite: value 0x00000005
wait -> 0x00000005
value 0x00000005, not pending
```

```stdin
take clear
timeout
notify overwrite 0xFFFFFFFF
notify inc
notify nooverwrite 0x7
take dec
notify nooverwrite 0x7
notify nooverwrite 0x8
wait 0x0 0x1
```

```expected
take blocks
take timed out -> 0
notify overwrite: value 0xFFFFFFFF
notify inc: value 0x00000000
notify nooverwrite: failed, value 0x00000000
take blocks
notify nooverwrite: value 0x00000007
take -> 7
notify nooverwrite: value 0x00000008
wait -> 0x00000008
value 0x00000008, not pending
```

```stdin
wait 0x0 0x0
take dec
notify none
notify bits 0xF0
wait 0xFF 0x30
wait 0xC0 0x0
notify bits 0x3
timeout
timeout
take clear
notify nooverwrite 0xA
take dec
notify bits 0x1
wait 0x0 0x0
```

```expected hidden
wait blocks (value 0x00000000)
task is blocked
notify none: value 0x00000000
wait -> 0x00000000
notify bits: value 0x000000F0
wait -> 0x000000F0
wait blocks (value 0x00000000)
notify bits: value 0x00000003
wait -> 0x00000003
timeout: not blocked
timeout: not blocked
take -> 3
notify nooverwrite: value 0x0000000A
take -> 10
notify bits: value 0x00000009
wait -> 0x00000009
value 0x00000009, not pending
```
:::
