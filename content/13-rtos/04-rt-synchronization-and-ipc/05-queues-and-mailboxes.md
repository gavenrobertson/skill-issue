---
title: Queues and Mailboxes
summary: Message queues as the default way for tasks to talk, copy versus pointer semantics, blocking senders and receivers, sending to the front, single-slot mailboxes that keep only the latest value, the FreeRTOS and Zephyr APIs, and how to size a queue.
---

## Share by communicating

Mutexes protect shared data; **message queues** avoid sharing it in the first place. A producer packs what
it knows into a message and sends it; a consumer receives it and owns its copy. No lock is held while either
side works on the data, so there is nothing to invert and nothing to deadlock on (as long as no task waits on
two queues in a cycle). For most task-to-task and interrupt-to-task communication, a queue is the first tool
to reach for.

An RTOS queue is a fixed-capacity FIFO with blocking on both ends:

- **send** puts a message at the back. If the queue is full, the sender blocks (up to a timeout) until there
  is room. From an interrupt it must not block, so the ISR variant fails immediately instead.
- **receive** takes the message at the front. If the queue is empty, the receiver blocks (up to a timeout).
- Waiting senders and waiting receivers are each kept in **priority order**, like semaphore waiters. When a
  message arrives and receivers are waiting, the highest-priority receiver gets it.

```c
// FreeRTOS: a queue of 8 readings, each copied in and out by value
typedef struct { uint16_t channel; int32_t millivolts; uint32_t tick; } reading_t;
static QueueHandle_t readings;                          // xQueueCreate(8, sizeof(reading_t))

void adc_task(void *arg) {
    for (;;) {
        reading_t r = { .channel = 3, .millivolts = sample(3), .tick = xTaskGetTickCount() };
        if (xQueueSend(readings, &r, pdMS_TO_TICKS(5)) != pdTRUE) dropped++;  // full for 5 ms
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}

void control_task(void *arg) {
    reading_t r;
    for (;;) {
        xQueueReceive(readings, &r, portMAX_DELAY);    // r is our own copy now
        update_loop(&r);
    }
}
```

The Zephyr equivalent is a **message queue**, `k_msgq`: `K_MSGQ_DEFINE(readings, sizeof(reading_t), 8, 4)`
(the last argument is the alignment of the buffer), then `k_msgq_put(&readings, &r, K_MSEC(5))` and
`k_msgq_get(&readings, &r, K_FOREVER)`, which return 0 on success and a negative error code on timeout.

## Copy or pointer?

FreeRTOS queues and Zephyr message queues **copy** each message into storage that belongs to the queue, and
copy it out again on receive. Copying is what makes them safe: the sender can reuse its local variable
immediately, and the receiver's copy can't change under it. The cost is two `memcpy`s per message and
storage for `capacity × size` bytes, which is fine for messages of a few dozen bytes.

For large data (a 1500-byte network frame, a camera line), copying wastes time and RAM, so you send a
**pointer** (or a buffer index) through the queue instead. Now the queue no longer protects you: both sides
can reach the same buffer, so you need a rule about who owns it. The usual rule is **ownership transfer**:
after sending the pointer, the sender must not touch the buffer; the receiver returns it to a pool when done.
Zephyr's `k_fifo` and `k_lifo` are built around this style: they link the caller's own items together
without copying (the first word of each item is reserved for the kernel's link pointer), so the item must stay
valid, and untouched by the sender, until it is taken out.

The cost of getting this wrong is the same as any data race, which is why "copy small things, pass ownership
of big things through a pool" is the common rule. A zero-copy pool with reference counts is one of this
module's challenges.

Here is the difference in a few lines, with a small statically allocated queue that stores copies:

```cpp run
#include <array>
#include <cstddef>
#include <iostream>

template <typename T, std::size_t N>
class Queue {
public:
    bool send(const T& item) {                 // copies the item in
        if (count_ == N) return false;
        slots_[(head_ + count_) % N] = item;
        ++count_;
        return true;
    }
    bool receive(T& out) {                     // copies the item out
        if (count_ == 0) return false;
        out = slots_[head_];
        head_ = (head_ + 1) % N;
        --count_;
        return true;
    }
private:
    std::array<T, N> slots_{};
    std::size_t head_ = 0, count_ = 0;
};

struct Reading { int channel; int millivolts; };

int main() {
    Queue<Reading, 4> byValue;
    Queue<Reading*, 4> byPointer;

    Reading r{3, 1200};
    byValue.send(r);
    byPointer.send(&r);
    r.millivolts = 9999;          // the producer reuses its variable for the next sample

    Reading copy{};
    Reading* shared = nullptr;
    byValue.receive(copy);
    byPointer.receive(shared);
    std::cout << "by value:   " << copy.millivolts << '\n';
    std::cout << "by pointer: " << shared->millivolts << '\n';
}
```

```output
by value:   1200
by pointer: 9999
```

## Mailboxes: only the latest value

Some data is a **state**, not a stream of events: the current setpoint, the latest temperature. A consumer
that falls behind should get the newest value, not a backlog of stale ones, and the producer should never
block. The pattern is a queue of length 1 that is **overwritten**:

```c
static QueueHandle_t setpoint;                  // xQueueCreate(1, sizeof(int32_t))

void ui_task(void *arg)   { int32_t sp = read_knob(); xQueueOverwrite(setpoint, &sp); }   // never blocks
void ctrl_task(void *arg) { int32_t sp; xQueuePeek(setpoint, &sp, 0); /* use without removing */ }
```

`xQueueOverwrite` is intended only for queues of length 1: if the slot is full it replaces the value, and
otherwise it behaves like a send. `xQueuePeek` copies the front message without removing it, so several
readers can see the same latest value. (The word "mailbox" is overloaded: Zephyr's `k_mbox` is something
else, a synchronous exchange where the sender can wait until a receiver has taken the message, with
optional filtering by thread.)

Two more FreeRTOS variants are worth knowing: `xQueueSendToFront` puts an urgent message at the front (it is
then received next, LIFO style), and **stream buffers** and **message buffers** are lighter structures meant
for exactly one writer and one reader (typically an ISR and a task), carrying a byte stream or
variable-length messages.

## Sizing a queue

A queue absorbs **bursts**: if the producer can send `B` messages faster than the consumer can take them,
the queue must hold the difference, or the producer blocks (bad for a task with its own deadline) or drops
(bad for data). The capacity follows from the same worst-case thinking as the rest of this course:

- The longest the consumer can go without running is its worst-case response time under interference from
  higher-priority tasks. Every message the producer can send during that window must fit.
- With a sporadic producer of minimum interarrival time `T_p` and a consumer whose worst-case response time
  is `R_c`, the queue needs at least `ceil(R_c / T_p) + 1` slots, more if the producer sends bursts.
- Then **measure**: record the queue's high-water mark (`uxQueueMessagesWaiting` sampled at the right
  moments, or a counter in a wrapper) during stress tests, and alarm on drops.

:::quiz
A task sends a local `struct` through a FreeRTOS queue created with `xQueueCreate(8, sizeof(msg_t))`, then
immediately modifies the local variable. What does the receiver get?

- [x] The values at the time of the send, because the queue stored a copy
- [ ] The modified values, because the queue holds a reference to the variable
- [ ] Undefined behaviour, because the variable was still in use
- [ ] It depends on whether the receiver was already waiting

FreeRTOS queues copy `sizeof(msg_t)` bytes into their own storage during `xQueueSend`. Only when you send a
pointer (so the item is the pointer) do the two sides share the data.
:::

:::quiz
A display task should always show the latest sensor value and the sensor task must never block. Which
design fits?

- [ ] A queue of length 32, so nothing is lost
- [x] A length-1 queue written with `xQueueOverwrite` and read with `xQueuePeek` or a receive
- [ ] A binary semaphore given by the sensor task
- [ ] A mutex around a global, held while the display redraws

The value is a state, not a stream: old readings are worthless once a new one exists. The overwrite never
blocks, and a long queue would only make the display lag behind. The mutex would work but makes the sensor
task wait for the whole redraw.
:::

:::exercise Overwrite mailbox {easy}
Simulate a length-1 queue used as a mailbox.

**Input:** commands, one per line:

- `write V`: if the slot is empty, store `V` (print `stored V`); otherwise replace it (print
  `overwrote OLD with V`).
- `read`: print `read V` and empty the slot, or `read: empty`.
- `peek`: print `peek V` without emptying the slot, or `peek: empty`.

At the end, print `writes W, reads R, lost L`: the number of `write` commands, of successful `read`s, and of
values that were overwritten before anyone read or peeked them. A value that was peeked counts as seen, so
overwriting it afterwards does not count as lost.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    long writes = 0, reads = 0, lost = 0;
    while (std::cin >> cmd) {
        if (cmd == "write") {
            long v;
            std::cin >> v;
            ++writes;
            std::cout << "stored " << v << '\n';
        } else if (cmd == "read") {
            std::cout << "read: empty\n";
        } else {
            std::cout << "peek: empty\n";
        }
    }
    std::cout << "writes " << writes << ", reads " << reads << ", lost " << lost << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    long writes = 0, reads = 0, lost = 0;
    bool full = false, seen = false;
    long value = 0;
    while (std::cin >> cmd) {
        if (cmd == "write") {
            long v;
            std::cin >> v;
            ++writes;
            if (full) {
                std::cout << "overwrote " << value << " with " << v << '\n';
                if (!seen) ++lost;
            } else {
                std::cout << "stored " << v << '\n';
            }
            full = true;
            seen = false;
            value = v;
        } else if (cmd == "read") {
            if (!full) {
                std::cout << "read: empty\n";
                continue;
            }
            std::cout << "read " << value << '\n';
            ++reads;
            full = false;
        } else {
            if (!full) {
                std::cout << "peek: empty\n";
                continue;
            }
            std::cout << "peek " << value << '\n';
            seen = true;
        }
    }
    std::cout << "writes " << writes << ", reads " << reads << ", lost " << lost << '\n';
}
```

```hint
Besides the value and whether the slot is full, keep a flag saying whether the current value has been
peeked. Reset it on every write.
```

```stdin
read
write 20
write 21
peek
write 22
read
read
write 23
```

```expected
read: empty
stored 20
overwrote 20 with 21
peek 21
overwrote 21 with 22
read 22
read: empty
stored 23
writes 4, reads 1, lost 1
```

```stdin
write -5
peek
peek
read
peek
write 7
write 8
write 9
read
```

```expected hidden
stored -5
peek -5
peek -5
read -5
peek: empty
stored 7
overwrote 7 with 8
overwrote 8 with 9
read 9
writes 4, reads 2, lost 2
```
:::

:::exercise Blocking message queue {medium}
Simulate a FreeRTOS-style queue with blocking senders and receivers.

**Input:** the first line is `queue CAPACITY`. Then events with non-decreasing times `T`:

- `T send TASK PRIO MSG TIMEOUT` (to the back) and `T front TASK PRIO MSG TIMEOUT` (to the front);
- `T recv TASK PRIO TIMEOUT`;
- `T end`, the last line.

`TIMEOUT` is a number of ticks (0 means don't wait) or `forever`. Messages are single words.

**Rules.** At each time `T`, first expire timeouts: every waiting sender or receiver whose deadline (the time
it started waiting plus its timeout) is at most `T` gives up, printing `D: TASK timed out` with its deadline
`D`, in order of deadline, then senders before receivers, then wait order. Then process the events of time
`T` in order:

- `send`/`front`: if a receiver is waiting (then the queue is empty), the first waiting receiver gets the
  message directly: `T: RECEIVER got MSG from TASK`. Else if there is room, the message goes to the back (or
  the front): `T: TASK queued MSG (N in queue)`. Else, with timeout 0, `T: TASK failed to send MSG`;
  otherwise the sender waits: `T: TASK waits to send MSG`.
- `recv`: if the queue is not empty, the task takes the front message: `T: TASK got MSG`. Then, if a sender
  is waiting, the first waiting sender's message enters the queue (back or front, as that sender asked):
  `T: TASK queued MSG (N in queue)`, with the sender's name. If the queue is empty, with timeout 0,
  `T: TASK got nothing`; otherwise the receiver waits: `T: TASK waits to receive`.
- Waiting senders, and waiting receivers, are each ordered by priority (higher first), then by when they
  started waiting.
- `end`: print `queue: MSGS` front to back (space-separated), or `queue: empty`, then
  `waiting senders: NAMES` and `waiting receivers: NAMES` in wait order (or `none`).

```cpp starter
#include <deque>
#include <iostream>
#include <string>

int main() {
    std::string w;
    std::size_t capacity;
    std::cin >> w >> capacity;
    std::deque<std::string> q;
    long t;
    std::string ev;
    while (std::cin >> t >> ev) {
        if (ev == "end") break;
        std::string task, msg, timeout;
        int prio;
        if (ev == "recv") {
            std::cin >> task >> prio >> timeout;
            if (!q.empty()) {
                std::cout << t << ": " << task << " got " << q.front() << '\n';
                q.pop_front();
            }
        } else {
            std::cin >> task >> prio >> msg >> timeout;
            q.push_back(msg);
            std::cout << t << ": " << task << " queued " << msg << " (" << q.size() << " in queue)\n";
        }
    }
    std::cout << "queue: empty\nwaiting senders: none\nwaiting receivers: none\n";
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <string>
#include <vector>

struct Waiter {
    std::string task;
    int prio;
    long deadline;      // -1 = forever
    long seq;
    std::string msg;    // senders only
    bool toFront;       // senders only
};

void enqueueWaiter(std::vector<Waiter>& list, const Waiter& w) {
    auto pos = std::find_if(list.begin(), list.end(), [&](const Waiter& o) { return o.prio < w.prio; });
    list.insert(pos, w);
}

void printNames(const char* label, const std::vector<Waiter>& list) {
    std::cout << label;
    if (list.empty()) std::cout << " none";
    for (const auto& w : list) std::cout << ' ' << w.task;
    std::cout << '\n';
}

int main() {
    std::string word;
    std::size_t capacity;
    std::cin >> word >> capacity;
    std::deque<std::string> q;
    std::vector<Waiter> senders, receivers;
    long t, seq = 0;
    std::string ev;
    while (std::cin >> t >> ev) {
        // expire timeouts: (deadline, senders first, wait order)
        struct Expired { long deadline; int kind; std::size_t order; std::string task; };
        std::vector<Expired> expired;
        auto expire = [&](std::vector<Waiter>& list, int kind) {
            std::vector<Waiter> keep;
            for (std::size_t i = 0; i < list.size(); ++i) {
                if (list[i].deadline >= 0 && list[i].deadline <= t)
                    expired.push_back({list[i].deadline, kind, i, list[i].task});
                else
                    keep.push_back(list[i]);
            }
            list = keep;
        };
        expire(senders, 0);
        expire(receivers, 1);
        std::sort(expired.begin(), expired.end(), [](const Expired& a, const Expired& b) {
            if (a.deadline != b.deadline) return a.deadline < b.deadline;
            if (a.kind != b.kind) return a.kind < b.kind;
            return a.order < b.order;
        });
        for (const auto& e : expired) std::cout << e.deadline << ": " << e.task << " timed out\n";

        if (ev == "end") {
            std::cout << "queue:";
            if (q.empty()) std::cout << " empty";
            for (const auto& m : q) std::cout << ' ' << m;
            std::cout << '\n';
            printNames("waiting senders:", senders);
            printNames("waiting receivers:", receivers);
            break;
        }
        std::string task, msg, timeout;
        int prio;
        if (ev == "recv") std::cin >> task >> prio >> timeout;
        else std::cin >> task >> prio >> msg >> timeout;
        long deadline = timeout == "forever" ? -1 : t + std::stol(timeout);
        bool noWait = timeout == "0";

        if (ev == "recv") {
            if (!q.empty()) {
                std::cout << t << ": " << task << " got " << q.front() << '\n';
                q.pop_front();
                if (!senders.empty()) {
                    Waiter s = senders.front();
                    senders.erase(senders.begin());
                    if (s.toFront) q.push_front(s.msg);
                    else q.push_back(s.msg);
                    std::cout << t << ": " << s.task << " queued " << s.msg << " (" << q.size() << " in queue)\n";
                }
            } else if (noWait) {
                std::cout << t << ": " << task << " got nothing\n";
            } else {
                enqueueWaiter(receivers, {task, prio, deadline, seq++, "", false});
                std::cout << t << ": " << task << " waits to receive\n";
            }
            continue;
        }
        bool toFront = ev == "front";
        if (!receivers.empty()) {
            Waiter r = receivers.front();
            receivers.erase(receivers.begin());
            std::cout << t << ": " << r.task << " got " << msg << " from " << task << '\n';
        } else if (q.size() < capacity) {
            if (toFront) q.push_front(msg);
            else q.push_back(msg);
            std::cout << t << ": " << task << " queued " << msg << " (" << q.size() << " in queue)\n";
        } else if (noWait) {
            std::cout << t << ": " << task << " failed to send " << msg << '\n';
        } else {
            enqueueWaiter(senders, {task, prio, deadline, seq++, msg, toFront});
            std::cout << t << ": " << task << " waits to send " << msg << '\n';
        }
    }
}
```

```hint
Keep the waiting senders and receivers in two vectors already sorted in wait order: insert a new waiter
before the first one with a lower priority. Then "the first waiter" is always `front()`.
```

```hint
Both lists may have waiters expiring at the same tick. Collect them all with (deadline, kind, position) and
sort before printing.
```

```stdin
queue 2
0 recv ctrl 5 forever
1 send adc 3 a1 0
2 send adc 3 a2 0
3 send adc 3 a3 0
4 send adc 3 a4 0
5 send log 1 l1 2
6 front alarm 4 urgent 10
7 recv ctrl 5 0
8 recv ctrl 5 0
9 recv ctrl 5 0
10 recv ctrl 5 0
11 end
```

```expected
0: ctrl waits to receive
1: ctrl got a1 from adc
2: adc queued a2 (1 in queue)
3: adc queued a3 (2 in queue)
4: adc failed to send a4
5: log waits to send l1
6: alarm waits to send urgent
7: log timed out
7: ctrl got a2
7: alarm queued urgent (2 in queue)
8: ctrl got urgent
9: ctrl got a3
10: ctrl got nothing
queue: empty
waiting senders: none
waiting receivers: none
```

```stdin
queue 1
0 send a 1 m1 0
0 send b 2 m2 3
0 send c 3 m3 5
1 recv x 1 0
2 recv y 1 0
3 send d 1 m4 1
3 recv z 1 0
4 recv w 7 2
5 end
```

```expected
0: a queued m1 (1 in queue)
0: b waits to send m2
0: c waits to send m3
1: x got m1
1: c queued m3 (1 in queue)
2: y got m3
2: b queued m2 (1 in queue)
3: d waits to send m4
3: z got m2
3: d queued m4 (1 in queue)
4: w got m4
queue: empty
waiting senders: none
waiting receivers: none
```

```stdin
queue 3
0 recv r1 2 4
0 recv r2 6 4
0 recv r3 4 forever
1 send p 1 x 0
4 send p 1 y 0
4 send p 1 z 0
5 send p 1 w 0
5 front q 2 v 0
5 front q 2 u 0
5 send q 2 t 0
5 send s 9 k 2
6 send s2 9 j 1
7 recv r4 1 0
9 recv r4 1 0
9 recv r4 1 0
9 recv r4 1 0
9 recv r4 1 3
12 end
```

```expected hidden
0: r1 waits to receive
0: r2 waits to receive
0: r3 waits to receive
1: r2 got x from p
4: r1 timed out
4: r3 got y from p
4: p queued z (1 in queue)
5: p queued w (2 in queue)
5: q queued v (3 in queue)
5: q failed to send u
5: q failed to send t
5: s waits to send k
6: s2 waits to send j
7: s timed out
7: s2 timed out
7: r4 got v
9: r4 got z
9: r4 got w
9: r4 got nothing
9: r4 waits to receive
12: r4 timed out
queue: empty
waiting senders: none
waiting receivers: none
```
:::

:::exercise Queue sizing by simulation {medium}
A producer sends bursts of messages into a queue; a consumer takes one message every `S` ticks when it can.
Find the smallest capacity that loses nothing, and what a given capacity would lose.

**Input:** the first line is `S CAPACITY`. Then lines `T N`: at tick `T` the producer sends `N` messages
(times strictly increasing). The simulation runs from tick 0 until the queue is empty and no bursts remain.

**Rules, per tick `t`:** first, if `t` is a multiple of `S` and the queue is not empty, the consumer removes
one message. Then, if a burst arrives at `t`, its messages enter the queue one by one; a message that finds
the queue full (at `CAPACITY`) is dropped. (The producer uses a zero timeout.)

**Output:**

- `capacity C: dropped D, peak P`: for the given capacity, the number of dropped messages and the highest
  number of messages that were in the queue at the end of a tick;
- `needed: K`: the smallest capacity with no drops (with unlimited capacity, this is the peak);
- `last message out at tick L` for the unlimited-capacity run: the tick when the queue became empty for the
  last time. If no messages are sent at all, print `last message out at tick 0`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    long s, capacity;
    std::cin >> s >> capacity;
    long t, n, total = 0;
    while (std::cin >> t >> n) total += n;
    std::cout << "capacity " << capacity << ": dropped 0, peak " << total << '\n';
    std::cout << "needed: " << total << '\n';
    std::cout << "last message out at tick 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <utility>

struct Result { long dropped = 0, peak = 0, lastOut = 0; };

Result simulate(const std::map<long, long>& bursts, long s, long capacity) {   // capacity < 0: unlimited
    Result r;
    long inQueue = 0;
    long lastBurst = bursts.empty() ? 0 : bursts.rbegin()->first;
    for (long t = 0; t <= lastBurst || inQueue > 0; ++t) {
        if (t % s == 0 && inQueue > 0) {
            --inQueue;
            if (inQueue == 0) r.lastOut = t;
        }
        auto it = bursts.find(t);
        if (it != bursts.end()) {
            for (long i = 0; i < it->second; ++i) {
                if (capacity >= 0 && inQueue >= capacity) ++r.dropped;
                else ++inQueue;
            }
        }
        r.peak = std::max(r.peak, inQueue);
    }
    return r;
}

int main() {
    long s, capacity;
    std::cin >> s >> capacity;
    std::map<long, long> bursts;
    long t, n;
    while (std::cin >> t >> n) bursts[t] = n;
    Result limited = simulate(bursts, s, capacity);
    Result unlimited = simulate(bursts, s, -1);
    std::cout << "capacity " << capacity << ": dropped " << limited.dropped << ", peak " << limited.peak << '\n';
    std::cout << "needed: " << unlimited.peak << '\n';
    std::cout << "last message out at tick " << unlimited.lastOut << '\n';
}
```

```hint
Write one simulation function with the capacity as a parameter, and use a negative capacity for
"unlimited". Run it twice.
```

```hint
With unlimited capacity, nothing is dropped, so the capacity needed is exactly the peak occupancy measured at
the end of each tick.
```

```stdin
3 4
0 3
1 2
9 4
10 1
```

```expected
capacity 4: dropped 3, peak 4
needed: 7
last message out at tick 30
```

```stdin
1 2
0 1
1 1
2 1
```

```expected
capacity 2: dropped 0, peak 1
needed: 1
last message out at tick 3
```

```stdin
5 3
2 6
20 2
21 2
22 2
23 2
40 0
```

```expected hidden
capacity 3: dropped 8, peak 3
needed: 10
last message out at tick 70
```
:::
