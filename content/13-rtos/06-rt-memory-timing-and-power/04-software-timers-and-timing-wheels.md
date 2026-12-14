---
title: Software Timers and Timing Wheels
summary: How RTOS software timers work, one-shot versus periodic (auto-reload) timers and drift-free reloading, the FreeRTOS timer service task and command queue, Zephyr timers in interrupt context, and the data structures behind them - sorted lists and hashed timing wheels.
---

Hardware timers are few; firmware needs dozens of timeouts: retransmit after 200 ms, blink every 500 ms,
give up on a sensor after 2 s, debounce for 20 ms. **Software timers** multiplex many logical timers onto
one tick (or one hardware compare channel).

## One-shot and periodic

- A **one-shot** timer fires once, `period` after it was started.
- A **periodic** (auto-reload) timer fires every `period`. The next expiry must be computed from the
  **previous expiry**, not from "now": `next = expiry + period`. If the callback ran 3 ticks late and you
  reload from now, every late callback shifts the whole schedule and the error accumulates (drift).

```cpp
// Target code (FreeRTOS): a periodic 500 ms timer.
void blink(TimerHandle_t) { toggleLed(); }                 // runs in the timer service task

TimerHandle_t t = xTimerCreate("blink", pdMS_TO_TICKS(500), pdTRUE /*auto-reload*/, nullptr, blink);
xTimerStart(t, 0);           // 0: don't block if the timer command queue is full
```

## Where the callbacks run

**FreeRTOS** runs all timer callbacks in one **timer service task** (the "daemon"), created by the
scheduler with priority `configTIMER_TASK_PRIORITY`. API calls like `xTimerStart` do not touch the timer
list; they **send a command** to the daemon over the **timer command queue** (`configTIMER_QUEUE_LENGTH`
entries). Consequences:

- callbacks must be short and **must not block** (they delay every other timer);
- a timer "started" from a task more urgent than the daemon is only really started when the daemon runs;
- `xTimerStartFromISR` and friends exist for ISRs, and `xTimerPendFunctionCallFromISR` uses the same
  daemon to defer arbitrary work.

**Zephyr's** `k_timer` expiry function runs **in the system clock interrupt context**: precise, but subject
to all ISR rules. Zephyr code typically submits a work item from the expiry function if real work is needed.

## Data structure 1: a sorted list

Keep active timers in a list sorted by expiry time. The tick handler only looks at the **head**: if it has
expired, pop and fire it, repeat. Insertion is O(n) (walk to the right place), but checking each tick is
O(1), and n is usually small. This is what FreeRTOS does, with two lists to handle tick counter wraparound
(timers whose expiry wrapped past zero go in an "overflow" list, and the lists swap when the tick count
wraps).

**Ties:** timers with the same expiry should fire in a defined order. Inserting a new timer **after**
existing ones with an equal expiry makes it FIFO, which is what everyone expects.

```cpp run
#include <iostream>
#include <list>
#include <string>

struct Timer { std::string name; long expiry, period; };   // period 0 = one-shot

void insert(std::list<Timer>& timers, const Timer& t) {
    auto it = timers.begin();
    while (it != timers.end() && it->expiry <= t.expiry) ++it;   // after equal expiries: FIFO
    timers.insert(it, t);
}

int main() {
    std::list<Timer> timers;
    insert(timers, {"blink", 5, 5});
    insert(timers, {"timeout", 12, 0});
    insert(timers, {"poll", 4, 4});
    for (long now = 1; now <= 12; ++now) {
        while (!timers.empty() && timers.front().expiry == now) {
            Timer t = timers.front();
            timers.pop_front();
            std::cout << now << ": " << t.name << '\n';
            if (t.period) insert(timers, {t.name, t.expiry + t.period, t.period});   // from the expiry: no drift
        }
    }
}
```

```output
4: poll
5: blink
8: poll
10: blink
12: timeout
12: poll
```

At tick 12 two timers are due. `timeout@12` was inserted at startup; `poll@12` was inserted at tick 8 when
`poll` reloaded, and it went **behind** the existing entry with the same expiry. So `timeout` fires first.
Defining the tie rule (and testing it) matters: "which of two simultaneous timeouts wins" decides real
behaviour, for example whether a reply that arrives exactly at its deadline counts.

## Data structure 2: the hashed timing wheel

With thousands of timers (network stacks, protocol retransmissions), O(n) insertion hurts. The **timing
wheel** (Varghese and Lauck, 1987) trades a little memory for O(1) insert and cancel:

- an array of `W` **slots**, each holding a list of timers; a cursor advances one slot per tick;
- a timer expiring at absolute tick `e` goes into slot `e % W`, with a **rounds** counter for how many full
  revolutions remain before it is due;
- each tick, walk only the current slot: timers with `rounds == 0` fire, the others decrement `rounds`.

Insert and cancel are O(1) (append to a slot list, unlink from it). The per-tick cost is the length of one
slot, which stays small when `W` is comparable to the number of timers. **Hierarchical** wheels (the Linux
kernel's timer wheel is one) use several wheels with coarser granularity so long timeouts don't cost many
rounds.

:::quiz
A periodic timer with a 10-tick period expired at tick 100, but its callback ran at tick 103 because the
daemon was busy. With correct drift-free reloading, when does it fire next?

- [x] Tick 110
- [ ] Tick 113
- [ ] Tick 103
- [ ] Tick 120

The next expiry is computed from the previous **expiry** (100 + 10), not from when the callback happened to
run.
:::

:::quiz
In a hashed timing wheel with 8 slots, at tick 21 a timer is added with a delay of 20 ticks. Assuming slots
are processed before additions at each tick, which slot does it go into and with how many rounds?

- [x] Slot 1, rounds 2
- [ ] Slot 4, rounds 2
- [ ] Slot 1, rounds 3
- [ ] Slot 5, rounds 2

It expires at tick 41, and `41 % 8 = 1`. The wheel next visits slot 1 at tick 25 and again at 33 and 41:
two visits pass (rounds 2 -> 1 -> 0) before the one where it fires. In general `rounds = (delay - 1) / W`.
:::

:::exercise Sorted timer list {medium}
Implement an RTOS-style software timer list: create, start, stop, one-shot and periodic timers, with
deterministic ordering.

**Input:** commands with non-decreasing tick `T`, then a final `T end`:

- `T create NAME oneshot|periodic PERIOD`: define a stopped timer (`PERIOD >= 1`).
- `T start NAME`: (re)start it: remove it if active, then insert with expiry `T + PERIOD`.
- `T stop NAME`: remove it if active.
- `T end`: stop processing after tick `T`'s expiries.

**Processing,** for each tick `t` from 0 to the end tick: first fire every active timer whose expiry is `t`
(print `t fire NAME`), in list order; a periodic timer is re-inserted with expiry `+ PERIOD` (from its
expiry). Then apply the commands at `t` in input order. The list is sorted by expiry; a timer inserted with
the same expiry as existing ones goes **after** them. (A periodic timer re-inserted during firing at `t` has an
expiry greater than `t`, so it cannot fire twice in one tick.)

**Output:** the `fire` lines, then `active:` followed by ` NAME@EXPIRY` for each active timer in list order
(or `active: none`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    long t;
    std::string cmd;
    while (std::cin >> t >> cmd) {
        if (cmd == "end") break;
    }
    std::cout << "active: none\n";
}
```

```cpp solution
#include <iostream>
#include <list>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Def { bool periodic; long period; };
struct Active { std::string name; long expiry; };
struct Cmd { long t; std::string op, name, mode; long period; };

int main() {
    std::vector<Cmd> cmds;
    long t, endTick = 0;
    std::string op;
    while (std::cin >> t >> op) {
        if (op == "end") { endTick = t; break; }
        Cmd c{t, op, "", "", 0};
        std::cin >> c.name;
        if (op == "create") std::cin >> c.mode >> c.period;
        cmds.push_back(c);
    }
    std::map<std::string, Def> defs;
    std::list<Active> list;
    auto remove = [&](const std::string& name) {
        for (auto it = list.begin(); it != list.end(); ++it)
            if (it->name == name) { list.erase(it); return; }
    };
    auto insert = [&](const std::string& name, long expiry) {
        auto it = list.begin();
        while (it != list.end() && it->expiry <= expiry) ++it;
        list.insert(it, {name, expiry});
    };
    std::size_t next = 0;
    for (long now = 0; now <= endTick; ++now) {
        while (!list.empty() && list.front().expiry == now) {
            Active a = list.front();
            list.pop_front();
            std::cout << now << " fire " << a.name << '\n';
            const Def& d = defs[a.name];
            if (d.periodic) insert(a.name, a.expiry + d.period);
        }
        for (; next < cmds.size() && cmds[next].t == now; ++next) {
            const Cmd& c = cmds[next];
            if (c.op == "create") defs[c.name] = {c.mode == "periodic", c.period};
            else if (c.op == "start") { remove(c.name); insert(c.name, now + defs[c.name].period); }
            else if (c.op == "stop") remove(c.name);
        }
    }
    std::cout << "active:";
    if (list.empty()) std::cout << " none";
    for (const Active& a : list) std::cout << ' ' << a.name << '@' << a.expiry;
    std::cout << '\n';
}
```

```hint
Fires happen before commands at the same tick, so a timer started at tick `t` with period `p` can first fire
at `t + p`, never at `t`.
```

```hint
"Restart" = remove then insert. A restarted timer goes behind other timers with the same new expiry, even if
it was ahead of them before.
```

```stdin
0 create blink periodic 5
0 create poll periodic 4
0 create timeout oneshot 12
0 start blink
0 start timeout
0 start poll
13 end
```

```expected
4 fire poll
5 fire blink
8 fire poll
10 fire blink
12 fire timeout
12 fire poll
active: blink@15 poll@16
```

```stdin
0 create wd oneshot 10
0 create led periodic 3
0 start wd
1 start led
6 start wd
7 stop led
9 start led
20 end
```

```expected
4 fire led
7 fire led
12 fire led
15 fire led
16 fire wd
18 fire led
active: led@21
```

```stdin
0 create a oneshot 2
0 create b oneshot 2
0 create c periodic 1
0 start a
0 start b
0 start a
2 start c
3 stop c
3 start c
5 stop c
6 end
```

```expected hidden
2 fire b
2 fire a
3 fire c
4 fire c
5 fire c
active: none
```
:::

:::exercise Hashed timing wheel {hard}
Implement a hashed timing wheel with O(1) add and cancel, one-shot and periodic timers, and work
statistics.

**Input:** the first line is `wheel W` (slots). Then commands with non-decreasing tick `T`, and a final
`T end`:

- `T add NAME DELAY` or `T add NAME DELAY periodic` (`DELAY >= 1`): the timer expires at `T + DELAY`; it
  goes at the **end** of slot `(T + DELAY) % W`'s list with `rounds = (DELAY - 1) / W`. If `NAME` is already
  active, print `T add NAME: already active` instead.
- `T cancel NAME`: remove it; print `T cancel NAME: not active` if it is not active.

**Each tick `t` from 1 to the end tick:**

1. Process slot `t % W`: go through the timers that were in it when processing started, in order. Each one
   counts as one unit of **work**. If its `rounds` is 0 it fires (print `t fire NAME`) and is removed;
   otherwise `rounds` decreases by 1.
2. Fired periodic timers are re-added with the same `DELAY` from `t` (same rule as `add`), in firing order,
   after the slot has been processed.
3. Apply the commands at `t` in input order.

Commands at tick 0 are applied before tick 1.

**Output:** the lines above, then `work total X max Y` (total units over all ticks, and the maximum in one
tick) and `pending:` followed by ` NAME` for each active timer sorted by name (or `pending: none`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long slots;
    std::cin >> w >> slots;
    std::cout << "work total 0 max 0\npending: none\n";
}
```

```cpp solution
#include <iostream>
#include <list>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Entry {
    std::string name;
    long rounds, delay;
    bool periodic;
};

int main() {
    std::string w;
    long slots;
    std::cin >> w >> slots;
    std::getline(std::cin, w);
    struct Cmd { long t; std::string op, name; long delay; bool periodic; };
    std::vector<Cmd> cmds;
    long endTick = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Cmd c{0, "", "", 0, false};
        if (!(in >> c.t >> c.op)) continue;
        if (c.op == "end") { endTick = c.t; break; }
        in >> c.name;
        if (c.op == "add") {
            std::string p;
            in >> c.delay >> p;
            c.periodic = p == "periodic";
        }
        cmds.push_back(c);
    }
    std::vector<std::list<Entry>> wheel(slots);
    std::map<std::string, std::pair<long, std::list<Entry>::iterator>> active;   // name -> (slot, position)
    auto add = [&](long now, const std::string& name, long delay, bool periodic) {
        long slot = (now + delay) % slots;
        auto it = wheel[slot].insert(wheel[slot].end(), {name, (delay - 1) / slots, delay, periodic});
        active[name] = {slot, it};
    };
    std::size_t next = 0;
    auto apply = [&](long now) {
        for (; next < cmds.size() && cmds[next].t == now; ++next) {
            const Cmd& c = cmds[next];
            if (c.op == "add") {
                if (active.count(c.name)) std::cout << now << " add " << c.name << ": already active\n";
                else add(now, c.name, c.delay, c.periodic);
            } else if (c.op == "cancel") {
                auto a = active.find(c.name);
                if (a == active.end()) {
                    std::cout << now << " cancel " << c.name << ": not active\n";
                } else {
                    wheel[a->second.first].erase(a->second.second);
                    active.erase(a);
                }
            }
        }
    };
    apply(0);
    long total = 0, maxWork = 0;
    for (long now = 1; now <= endTick; ++now) {
        std::list<Entry>& slot = wheel[now % slots];
        long work = 0;
        std::vector<Entry> fired;
        for (auto it = slot.begin(); it != slot.end();) {
            ++work;
            if (it->rounds == 0) {
                std::cout << now << " fire " << it->name << '\n';
                fired.push_back(*it);
                active.erase(it->name);
                it = slot.erase(it);
            } else {
                --it->rounds;
                ++it;
            }
        }
        total += work;
        if (work > maxWork) maxWork = work;
        for (const Entry& e : fired)
            if (e.periodic) add(now, e.name, e.delay, true);
        apply(now);
    }
    std::cout << "work total " << total << " max " << maxWork << '\n';
    std::cout << "pending:";
    if (active.empty()) std::cout << " none";
    for (const auto& [name, pos] : active) std::cout << ' ' << name;
    std::cout << '\n';
}
```

```hint
Store, per active timer, which slot it is in and an iterator to its list node: `std::list` iterators stay
valid while other nodes are inserted or erased, which makes cancel O(1).
```

```hint
Collect the fired periodic timers during the slot walk and re-add them **after** the walk. If you re-add while
iterating and the delay is a multiple of `W`, the timer lands in the slot you are walking.
```

```stdin
wheel 4
0 add a 3
0 add b 5
0 add c 9 periodic
2 add d 4
6 cancel b
7 cancel zz
8 add c 1
20 end
```

```expected
3 fire a
5 fire b
6 fire d
6 cancel b: not active
7 cancel zz: not active
8 add c: already active
9 fire c
18 fire c
work total 11 max 2
pending: c
```

```stdin
wheel 8
0 add long 20
0 add tick 1 periodic
21 add x 20
41 cancel tick
41 end
```

```expected
1 fire tick
2 fire tick
3 fire tick
4 fire tick
5 fire tick
6 fire tick
7 fire tick
8 fire tick
9 fire tick
10 fire tick
11 fire tick
12 fire tick
13 fire tick
14 fire tick
15 fire tick
16 fire tick
17 fire tick
18 fire tick
19 fire tick
20 fire long
20 fire tick
21 fire tick
22 fire tick
23 fire tick
24 fire tick
25 fire tick
26 fire tick
27 fire tick
28 fire tick
29 fire tick
30 fire tick
31 fire tick
32 fire tick
33 fire tick
34 fire tick
35 fire tick
36 fire tick
37 fire tick
38 fire tick
39 fire tick
40 fire tick
41 fire x
41 fire tick
work total 47 max 2
pending: none
```

```stdin
wheel 2
0 add p 2 periodic
0 add q 2 periodic
0 add r 4
3 cancel q
5 cancel r
8 end
```

```expected hidden
2 fire p
2 fire q
4 fire r
4 fire p
5 cancel r: not active
6 fire p
8 fire p
work total 7 max 3
pending: p
```
:::
