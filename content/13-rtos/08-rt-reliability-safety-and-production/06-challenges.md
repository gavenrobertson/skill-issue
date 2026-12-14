---
title: "Reliability, Safety and Production: Challenges"
summary: The capstone of the Embedded and RTOS track - build a priority-preemptive kernel simulator with semaphores and priority-inheritance mutexes, a resumable firmware-update receiver with A/B trial boots, an ISR-to-task sensor pipeline with a PI controller and watchdog, and a hierarchical traffic-light controller driven by timers.
---

These four problems pull the whole track together: scheduling and blocking, ISR-to-task handoff and bounded
queues, CRCs and resumable transfers, watchdogs and safe states, timers and hierarchical state machines. Each is
specified exactly; read the rules twice before writing code, and keep the simulation in small functions that
mirror the rules.

:::exercise Mini RTOS kernel {hard}
Simulate a fixed-priority preemptive kernel with counting semaphores and mutexes with **priority inheritance**,
driven by a script of task programs.

**Input** (all declarations come before the simulation starts):

- `config limit L`: simulate at most `L` ticks.
- `sem NAME INIT`: a counting semaphore; `mutex NAME`: a mutex (initially free).
- `task NAME PRIO OPS...`: a task (higher number = higher priority) whose program is a list of operations:
  `run N` (use the CPU for `N >= 1` ticks), `delay N` (sleep `N >= 1` ticks), `take S`, `give S`, `lock M`,
  `unlock M`. When the program ends, the task finishes. Tasks are numbered in input order.

**Readiness:** every task starts ready. Each time a task becomes ready (at the start, on waking from a delay, or on
being unblocked) it receives the next **ready sequence number**. The scheduler always picks the ready task with
the highest **effective priority**, ties broken by the smallest ready sequence number. A task that is preempted
keeps its number. There is no time slicing.

**Each tick `t` = 0, 1, 2, ...:**

1. If every task has finished, or `t == L`, stop.
2. Delayed tasks whose wake time is `t` become ready, in task order.
3. **Dispatch:** pick a task. If its program is complete it finishes (print `t=T NAME finishes`) and you pick
   again. If its next operation is `run`, it runs this tick. Otherwise it performs that zero-time operation and you
   pick again (the operation may have blocked it, or made a higher-priority task ready):
   - `delay N`: sleeps; it becomes ready at tick `t + N`. Print `t=T NAME delays until W`.
   - `take S`: if the count is positive, decrement it and print `t=T NAME takes S`; else block and print
     `t=T NAME blocks on S`.
   - `give S`: print `t=T NAME gives S`. If tasks are blocked on `S`, the highest effective priority one (ties:
     the one that blocked first) becomes ready holding it: print `t=T W takes S`. Otherwise increment the count.
   - `lock M`: if free, the task owns it: `t=T NAME locks M`. Else block: `t=T NAME blocks on M (owner O)`.
   - `unlock M`: print `t=T NAME unlocks M`. Ownership passes to the best waiter as for semaphores, which becomes
     ready: `t=T W locks M`. With no waiters the mutex becomes free.
4. If a task was picked, it uses this tick: record its name in the timeline and decrement its current `run`;
   when that reaches 0 the task moves to its next operation (which it performs at a later dispatch). If no task is
   ready: if every task has finished, stop; else record `-` (idle).

**Priority inheritance:** after every `lock` that blocks and every `unlock`, recompute effective priorities: a task's
effective priority is the maximum of its base priority and the effective priorities of all tasks blocked on
mutexes it owns, repeated until nothing changes (so inheritance passes along chains). For each task whose effective
priority changed, in task order, print `t=T NAME priority OLD -> NEW`.

**Output:** the event lines, then `timeline: ...` (one entry per simulated tick, space-separated) and for each task
`NAME: finished at T`, `NAME: blocked on X`, `NAME: delayed until W` or `NAME: ready`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "timeline:\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Op {
    std::string kind, arg;
    long n = 0;
};

enum class St { Ready, Blocked, Delayed, Done };

struct Task {
    std::string name;
    int base = 0, eff = 0;
    std::vector<Op> ops;
    std::size_t pc = 0;
    long remaining = -1, wake = 0, seq = 0, finish = -1;
    St st = St::Ready;
    std::string on;
};

struct Sem {
    long count = 0;
    std::vector<int> waiters;
};
struct Mutex {
    int owner = -1;
    std::vector<int> waiters;
};

std::vector<Task> tasks;
std::map<std::string, Sem> sems;
std::map<std::string, Mutex> mutexes;
long seqCounter = 0;

void makeReady(int i) {
    tasks[i].st = St::Ready;
    tasks[i].seq = seqCounter++;
}

int pick() {
    int best = -1;
    for (int i = 0; i < static_cast<int>(tasks.size()); ++i) {
        if (tasks[i].st != St::Ready) continue;
        if (best < 0 || tasks[i].eff > tasks[best].eff ||
            (tasks[i].eff == tasks[best].eff && tasks[i].seq < tasks[best].seq))
            best = i;
    }
    return best;
}

int takeBestWaiter(std::vector<int>& w) {
    std::size_t bi = 0;
    for (std::size_t i = 1; i < w.size(); ++i)
        if (tasks[w[i]].eff > tasks[w[bi]].eff) bi = i;
    int r = w[bi];
    w.erase(w.begin() + static_cast<long>(bi));
    return r;
}

void recompute(long t) {
    std::vector<int> old;
    for (const Task& k : tasks) old.push_back(k.eff);
    bool changed = true;
    while (changed) {
        changed = false;
        for (std::size_t i = 0; i < tasks.size(); ++i) {
            int e = tasks[i].base;
            for (const auto& [name, m] : mutexes)
                if (m.owner == static_cast<int>(i))
                    for (int w : m.waiters) e = std::max(e, tasks[w].eff);
            if (e != tasks[i].eff) {
                tasks[i].eff = e;
                changed = true;
            }
        }
    }
    for (std::size_t i = 0; i < tasks.size(); ++i)
        if (tasks[i].eff != old[i])
            std::cout << "t=" << t << ' ' << tasks[i].name << " priority " << old[i] << " -> " << tasks[i].eff << '\n';
}

int main() {
    long limit = 100;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "config") {
            std::string w;
            in >> w >> limit;
        } else if (cmd == "sem") {
            std::string name;
            long init;
            in >> name >> init;
            sems[name].count = init;
        } else if (cmd == "mutex") {
            std::string name;
            in >> name;
            mutexes[name];
        } else if (cmd == "task") {
            Task k;
            in >> k.name >> k.base;
            k.eff = k.base;
            std::string kind;
            while (in >> kind) {
                Op op;
                op.kind = kind;
                if (kind == "run" || kind == "delay") in >> op.n;
                else in >> op.arg;
                k.ops.push_back(op);
            }
            tasks.push_back(k);
        }
    }
    for (std::size_t i = 0; i < tasks.size(); ++i) makeReady(static_cast<int>(i));
    std::vector<std::string> timeline;
    long t = 0;
    for (;; ++t) {
        bool allDone = true;
        for (const Task& k : tasks) if (k.st != St::Done) allDone = false;
        if (allDone || t == limit) break;
        for (std::size_t i = 0; i < tasks.size(); ++i)
            if (tasks[i].st == St::Delayed && tasks[i].wake == t) makeReady(static_cast<int>(i));
        int x;
        while ((x = pick()) >= 0) {
            Task& k = tasks[x];
            if (k.pc >= k.ops.size()) {
                k.st = St::Done;
                k.finish = t;
                std::cout << "t=" << t << ' ' << k.name << " finishes\n";
                continue;
            }
            const Op& op = k.ops[k.pc];
            if (op.kind == "run") {
                if (k.remaining < 0) k.remaining = op.n;
                break;
            }
            ++k.pc;
            const std::string pre = "t=" + std::to_string(t) + ' ' + k.name + ' ';
            if (op.kind == "delay") {
                k.st = St::Delayed;
                k.wake = t + op.n;
                std::cout << pre << "delays until " << k.wake << '\n';
            } else if (op.kind == "take") {
                Sem& s = sems[op.arg];
                if (s.count > 0) {
                    --s.count;
                    std::cout << pre << "takes " << op.arg << '\n';
                } else {
                    k.st = St::Blocked;
                    k.on = op.arg;
                    s.waiters.push_back(x);
                    std::cout << pre << "blocks on " << op.arg << '\n';
                }
            } else if (op.kind == "give") {
                Sem& s = sems[op.arg];
                std::cout << pre << "gives " << op.arg << '\n';
                if (!s.waiters.empty()) {
                    int w = takeBestWaiter(s.waiters);
                    makeReady(w);
                    std::cout << "t=" << t << ' ' << tasks[w].name << " takes " << op.arg << '\n';
                } else {
                    ++s.count;
                }
            } else if (op.kind == "lock") {
                Mutex& m = mutexes[op.arg];
                if (m.owner < 0) {
                    m.owner = x;
                    std::cout << pre << "locks " << op.arg << '\n';
                } else {
                    k.st = St::Blocked;
                    k.on = op.arg;
                    m.waiters.push_back(x);
                    std::cout << pre << "blocks on " << op.arg << " (owner " << tasks[m.owner].name << ")\n";
                    recompute(t);
                }
            } else if (op.kind == "unlock") {
                Mutex& m = mutexes[op.arg];
                std::cout << pre << "unlocks " << op.arg << '\n';
                if (!m.waiters.empty()) {
                    int w = takeBestWaiter(m.waiters);
                    m.owner = w;
                    makeReady(w);
                    std::cout << "t=" << t << ' ' << tasks[w].name << " locks " << op.arg << '\n';
                } else {
                    m.owner = -1;
                }
                recompute(t);
            }
        }
        if (x < 0) {
            bool done = true;
            for (const Task& k : tasks) if (k.st != St::Done) done = false;
            if (done) break;
            timeline.push_back("-");
            continue;
        }
        Task& k = tasks[x];
        timeline.push_back(k.name);
        if (--k.remaining == 0) {
            k.remaining = -1;
            ++k.pc;
        }
    }
    std::cout << "timeline:";
    for (const std::string& s : timeline) std::cout << ' ' << s;
    std::cout << '\n';
    for (const Task& k : tasks) {
        std::cout << k.name << ": ";
        switch (k.st) {
            case St::Done: std::cout << "finished at " << k.finish; break;
            case St::Blocked: std::cout << "blocked on " << k.on; break;
            case St::Delayed: std::cout << "delayed until " << k.wake; break;
            case St::Ready: std::cout << "ready"; break;
        }
        std::cout << '\n';
    }
}
```

```hint
Keep per task: base and effective priority, program counter, remaining ticks of the current `run`, state
(ready, blocked, delayed, done), wake time and ready sequence number. A dispatch loop that "picks, performs one
zero-time operation, picks again" handles blocking and preemption by `give`/`unlock` without special cases.
```

```hint
For inheritance, do not try to update priorities incrementally: recompute every task's effective priority from
scratch in a loop until it stops changing, then print the differences against a copy saved beforehand.
```

```stdin
config limit 30
mutex M
task Low 1 lock M run 4 unlock M run 1
task Med 2 delay 2 run 4
task High 3 delay 1 lock M run 2 unlock M
```

```expected
t=0 High delays until 1
t=0 Med delays until 2
t=0 Low locks M
t=1 High blocks on M (owner Low)
t=1 Low priority 1 -> 3
t=4 Low unlocks M
t=4 High locks M
t=4 Low priority 3 -> 1
t=6 High unlocks M
t=6 High finishes
t=10 Med finishes
t=11 Low finishes
timeline: Low Low Low Low High High Med Med Med Med Low
Low: finished at 11
Med: finished at 10
High: finished at 6
```

```stdin
config limit 40
sem Data 0
sem Slots 2
task Consumer 3 take Data run 2 give Slots take Data run 2 give Slots take Data run 2 give Slots
task ProducerA 2 take Slots run 1 give Data take Slots run 1 give Data
task ProducerB 2 take Slots run 1 give Data delay 4 take Slots run 1 give Data
task Logger 1 run 3 delay 2 run 2
```

```expected
t=0 Consumer blocks on Data
t=0 ProducerA takes Slots
t=1 ProducerA gives Data
t=1 Consumer takes Data
t=3 Consumer gives Slots
t=3 Consumer blocks on Data
t=3 ProducerA takes Slots
t=4 ProducerA gives Data
t=4 Consumer takes Data
t=6 Consumer gives Slots
t=6 Consumer blocks on Data
t=6 ProducerA finishes
t=6 ProducerB takes Slots
t=7 ProducerB gives Data
t=7 Consumer takes Data
t=9 Consumer gives Slots
t=9 Consumer finishes
t=9 ProducerB delays until 13
t=12 Logger delays until 14
t=13 ProducerB takes Slots
t=14 ProducerB gives Data
t=14 ProducerB finishes
t=16 Logger finishes
timeline: ProducerA Consumer Consumer ProducerA Consumer Consumer ProducerB Consumer Consumer Logger Logger Logger - ProducerB Logger Logger
Consumer: finished at 9
ProducerA: finished at 6
ProducerB: finished at 14
Logger: finished at 16
```

```stdin
config limit 12
mutex Bus
mutex Cfg
task Low 1 lock Bus run 3 unlock Bus run 1
task Mid 2 delay 1 lock Cfg lock Bus run 2 unlock Bus unlock Cfg
task High 4 delay 2 lock Cfg run 1 unlock Cfg
task Busy 3 delay 3 run 3
task Idle 1 take Never
sem Never 0
```

```expected hidden
t=0 High delays until 2
t=0 Busy delays until 3
t=0 Mid delays until 1
t=0 Low locks Bus
t=1 Mid locks Cfg
t=1 Mid blocks on Bus (owner Low)
t=1 Low priority 1 -> 2
t=2 High blocks on Cfg (owner Mid)
t=2 Low priority 2 -> 4
t=2 Mid priority 2 -> 4
t=3 Low unlocks Bus
t=3 Mid locks Bus
t=3 Low priority 4 -> 1
t=5 Mid unlocks Bus
t=5 Mid unlocks Cfg
t=5 High locks Cfg
t=5 Mid priority 4 -> 2
t=6 High unlocks Cfg
t=6 High finishes
t=9 Busy finishes
t=9 Mid finishes
t=10 Low finishes
t=10 Idle blocks on Never
timeline: Low Low Low Mid Mid High Busy Busy Busy Low - -
Low: finished at 10
Mid: finished at 9
High: finished at 6
Busy: finished at 9
Idle: blocked on Never
```
:::

:::exercise Firmware update over a lossy link {hard}
Implement the device side of a firmware-update protocol: chunked transfer with per-chunk CRC-16, whole-image
CRC-32, resume after power loss, and A/B trial boots.

**Input:** `config slot MAX` (largest image in bytes), `running V` (slot A holds version `V` and boots: print
`boot A vV`), then commands. Hex is uppercase.

- `begin V SIZE CRC32`: start a download of version `V` into the **inactive** slot.
  1. During a trial boot (new image not yet confirmed): `NAK begin: confirm or revert first`.
  2. If a download **record** exists with the same `V`, `SIZE` and `CRC32`: the session restarts where it left off:
     `resume vV at N` (`N` bytes already stored).
  3. If `V` is not greater than the running version: `NAK begin: vV not newer than vR`.
  4. If `SIZE > MAX`: `NAK begin: SIZE bytes exceeds slot size MAX`.
  5. Otherwise erase the inactive slot, store the record (it survives power loss), open a session:
     `ACK begin vV (SIZE bytes) -> slot X`.
- `data OFFSET HEX CRC16`: a chunk with the CRC-16/CCITT-FALSE (poly `0x1021`, init `0xFFFF`, no reflection, no
  final XOR) of its bytes. With `N` bytes stored, in this order: no open session: `NAK data: no session`; wrong CRC:
  `NAK crc at OFFSET`; chunk ends at or before `N` (already received): `ACK N (duplicate)`; `OFFSET != N`:
  `NAK offset OFFSET, expected N`; would exceed `SIZE`: `NAK overflow at OFFSET`; else store it: `ACK N'` with the
  new total.
- `end`: no session: `NAK end: no session`; fewer than `SIZE` bytes: `NAK end: incomplete (N of SIZE)`; CRC-32
  (standard, as in the CRC lesson) of the stored image wrong: `NAK end: image crc mismatch, slot erased` (session
  and record are discarded); else `ACK end: vV verified, trial boot pending` (session and record are discarded,
  the slot is marked valid and a trial boot is requested).
- `reboot`, and `power_loss` (prints `power loss`, closes the session but keeps the stored bytes and record), both
  run the bootloader: with a trial boot requested, switch to the other slot and print `boot X vV (trial)`; else if
  the running image is an unconfirmed trial, switch back, `revert to X` and `boot X vV`; else `boot X vV`.
- `confirm`: if in a trial, `confirmed vV`; else `nothing to confirm`.

**Output:** the lines above, then `final: running vV from slot X, trial yes|no`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "final: running v0 from slot A, trial no\n";
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::uint32_t crc32(const std::vector<std::uint8_t>& d) {
    std::uint32_t crc = 0xFFFFFFFFu;
    for (std::uint8_t byte : d) {
        crc ^= byte;
        for (int b = 0; b < 8; ++b) crc = (crc & 1) ? (crc >> 1) ^ 0xEDB88320u : crc >> 1;
    }
    return crc ^ 0xFFFFFFFFu;
}

std::uint16_t crc16(const std::vector<std::uint8_t>& d) {   // CRC-16/CCITT-FALSE
    std::uint16_t crc = 0xFFFF;
    for (std::uint8_t byte : d) {
        crc = static_cast<std::uint16_t>(crc ^ (byte << 8));
        for (int b = 0; b < 8; ++b)
            crc = static_cast<std::uint16_t>((crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1);
    }
    return crc;
}

std::vector<std::uint8_t> parseHex(const std::string& h) {
    std::vector<std::uint8_t> out;
    for (std::size_t i = 0; i + 1 < h.size(); i += 2)
        out.push_back(static_cast<std::uint8_t>(std::stoul(h.substr(i, 2), nullptr, 16)));
    return out;
}

struct Slot {
    long version = 0;
    bool valid = false;
};

int main() {
    long maxSize = 0;
    Slot slot[2];
    int active = 0;
    bool pending = false, trial = false;
    // Download record: persisted in flash (survives power loss).
    bool haveRecord = false;
    long recVersion = 0, recSize = 0;
    std::uint32_t recCrc = 0;
    std::vector<std::uint8_t> flash;
    bool session = false;   // RAM state: lost on power loss
    auto name = [](int s) { return s == 0 ? 'A' : 'B'; };
    auto boot = [&] {
        if (pending) {
            pending = false;
            active = 1 - active;
            trial = true;
            std::cout << "boot " << name(active) << " v" << slot[active].version << " (trial)\n";
        } else if (trial) {
            trial = false;
            active = 1 - active;
            std::cout << "revert to " << name(active) << '\n';
            std::cout << "boot " << name(active) << " v" << slot[active].version << '\n';
        } else {
            std::cout << "boot " << name(active) << " v" << slot[active].version << '\n';
        }
    };
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "config") {
            std::string w;
            in >> w >> maxSize;
        } else if (cmd == "running") {
            in >> slot[0].version;
            slot[0].valid = true;
            boot();
        } else if (cmd == "begin") {
            long v, size;
            std::string crcHex;
            in >> v >> size >> crcHex;
            std::uint32_t c = static_cast<std::uint32_t>(std::stoul(crcHex, nullptr, 16));
            if (trial) {
                std::cout << "NAK begin: confirm or revert first\n";
            } else if (haveRecord && v == recVersion && size == recSize && c == recCrc) {
                session = true;
                std::cout << "resume v" << v << " at " << flash.size() << '\n';
            } else if (v <= slot[active].version) {
                std::cout << "NAK begin: v" << v << " not newer than v" << slot[active].version << '\n';
            } else if (size > maxSize) {
                std::cout << "NAK begin: " << size << " bytes exceeds slot size " << maxSize << '\n';
            } else {
                haveRecord = true;
                recVersion = v;
                recSize = size;
                recCrc = c;
                flash.clear();
                slot[1 - active] = Slot{};
                pending = false;
                session = true;
                std::cout << "ACK begin v" << v << " (" << size << " bytes) -> slot " << name(1 - active) << '\n';
            }
        } else if (cmd == "data") {
            std::size_t off;
            std::string hex, crcHex;
            in >> off >> hex >> crcHex;
            std::vector<std::uint8_t> d = parseHex(hex);
            std::size_t have = flash.size();
            if (!session) std::cout << "NAK data: no session\n";
            else if (crc16(d) != std::stoul(crcHex, nullptr, 16)) std::cout << "NAK crc at " << off << '\n';
            else if (off + d.size() <= have) std::cout << "ACK " << have << " (duplicate)\n";
            else if (off != have) std::cout << "NAK offset " << off << ", expected " << have << '\n';
            else if (have + d.size() > static_cast<std::size_t>(recSize)) std::cout << "NAK overflow at " << off << '\n';
            else {
                flash.insert(flash.end(), d.begin(), d.end());
                std::cout << "ACK " << flash.size() << '\n';
            }
        } else if (cmd == "end") {
            if (!session) {
                std::cout << "NAK end: no session\n";
            } else if (static_cast<long>(flash.size()) != recSize) {
                std::cout << "NAK end: incomplete (" << flash.size() << " of " << recSize << ")\n";
            } else if (crc32(flash) != recCrc) {
                std::cout << "NAK end: image crc mismatch, slot erased\n";
                session = haveRecord = false;
                flash.clear();
            } else {
                slot[1 - active] = Slot{recVersion, true};
                pending = true;
                session = haveRecord = false;
                flash.clear();
                std::cout << "ACK end: v" << recVersion << " verified, trial boot pending\n";
            }
        } else if (cmd == "power_loss") {
            std::cout << "power loss\n";
            session = false;
            boot();
        } else if (cmd == "reboot") {
            boot();
        } else if (cmd == "confirm") {
            if (trial) {
                trial = false;
                std::cout << "confirmed v" << slot[active].version << '\n';
            } else {
                std::cout << "nothing to confirm\n";
            }
        }
    }
    std::cout << "final: running v" << slot[active].version << " from slot " << name(active)
              << ", trial " << (trial ? "yes" : "no") << '\n';
}
```

```hint
Separate what lives in RAM (the open session) from what lives in flash (the stored bytes, the download record,
the slot contents). `power_loss` clears only the first.
```

```hint
The duplicate check comes before the offset check: a retransmitted chunk that the device already has must be
acknowledged again, or a sender whose ACK was lost would retry forever.
```

```stdin
config slot 64
running 1
data 0 00 0000
begin 2 24 01B59223
data 0 6C4E74921325222E 2B04
data 8 31A1CD13BE12ED42 2644
data 16 6966CE24FC23D7DA A1FF
data 8 31A1CD13BE12ED42 2744
data 0 6C4E74921325222E 2B04
end
data 16 6966CE24FC23D7DA A1FF
end
reboot
confirm
reboot
```

```expected
boot A v1
NAK data: no session
ACK begin v2 (24 bytes) -> slot B
ACK 8
NAK crc at 8
NAK offset 16, expected 8
ACK 16
ACK 16 (duplicate)
NAK end: incomplete (16 of 24)
ACK 24
ACK end: v2 verified, trial boot pending
boot B v2 (trial)
confirmed v2
boot B v2
final: running v2 from slot B, trial no
```

```stdin
config slot 32
running 3
begin 4 20 D3912D52
data 0 B0BDA4E80955 6327
data 6 4CEB0ED36C78 9756
power_loss
data 12 6870AA219DBF8AF6 B5AF
begin 4 20 D3912D52
data 12 6870AA219DBF8AF6 B5AF
end
power_loss
confirm
begin 5 20 D3912D52
data 0 B0BDA4E809454CEB0ED3 6C7D
data 10 6C786870AA219DBF8AF6 4BE5
end
end
begin 5 20 D3912D52
data 0 B0BDA4E809554CEB0ED3 6827
data 10 6C786870AA219DBF8AF6 4BE5
data 20 00 E1F0
end
reboot
confirm
```

```expected
boot A v3
ACK begin v4 (20 bytes) -> slot B
ACK 6
ACK 12
power loss
boot A v3
NAK data: no session
resume v4 at 12
ACK 20
ACK end: v4 verified, trial boot pending
power loss
boot B v4 (trial)
confirmed v4
ACK begin v5 (20 bytes) -> slot A
ACK 10
ACK 20
NAK end: image crc mismatch, slot erased
NAK end: no session
ACK begin v5 (20 bytes) -> slot A
ACK 10
ACK 20
NAK overflow at 20
ACK end: v5 verified, trial boot pending
boot A v5 (trial)
confirmed v5
final: running v5 from slot A, trial no
```

```stdin
config slot 16
running 7
begin 7 10 23D23BE0
begin 8 17 83BAD7DF
begin 8 10 23D23BE0
data 0 53C37D78 941A
data 4 8EB44DB748000000 E7FA
data 4 8EB44DB7482F 8036
end
reboot
begin 9 10 23D23BE0
reboot
confirm
begin 9 10 23D23BE0
data 0 53C37D788EB44DB7482F 04D7
end
reboot
reboot
confirm
```

```expected hidden
boot A v7
NAK begin: v7 not newer than v7
NAK begin: 17 bytes exceeds slot size 16
ACK begin v8 (10 bytes) -> slot B
ACK 4
NAK overflow at 4
ACK 10
ACK end: v8 verified, trial boot pending
boot B v8 (trial)
NAK begin: confirm or revert first
revert to A
boot A v7
nothing to confirm
ACK begin v9 (10 bytes) -> slot B
ACK 10
ACK end: v9 verified, trial boot pending
boot B v9 (trial)
revert to A
boot A v7
nothing to confirm
final: running v7 from slot A, trial no
```
:::

:::exercise Sensor pipeline with PI control and a watchdog {hard}
An ADC interrupt pushes samples into a bounded queue; a control task drains it, runs a PI controller and kicks the
watchdog. Simulate it tick by tick, including stalls of the control task.

**Input:** `config queue Q batch B wdt W setpoint S kp KP ki KI imax IM`, then `stall FROM TO` lines (the task does
not run at ticks `FROM..TO`), `adc T V` lines (a sample `V` at tick `T`, in nondecreasing `T`), and `end E`.

**Each tick `t` = 0..E:**

1. **ISR:** each sample of tick `t` (input order) is appended to the queue, or, if it holds `Q` samples, dropped:
   `t: queue full, dropped V`.
2. **Task:** unless stalled, take up to `B` samples from the front, and for each compute
   `e = S - v`, `i = clamp(i + e, -IM, IM)`, `u = clamp((KP*e + KI*i) / 16, 0, 1000)` (C++ integer division) and
   print `t: v=V e=E i=I u=U`. A task that is not stalled **kicks the watchdog** (even with an empty queue).
3. **Watchdog:** if `t - lastKick >= W` (the first kick counts as tick 0), reset: print
   `t: watchdog reset (N queued samples lost)`, clear the queue, set `i` and the output to 0, and count this tick as
   a kick. The reset restarts the task: a stall whose `FROM` is at or before the reset tick no longer applies.

**Output:** the lines above, then `summary: N samples, P processed, D dropped, R resets, output U` where `U` is the
latest output (0 if none).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "summary: 0 samples, 0 processed, 0 dropped, 0 resets, output 0\n";
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int main() {
    long qcap = 1, batch = 1, wdt = 1, setpoint = 0, kp = 0, ki = 0, imax = 0, endT = 0;
    std::vector<std::pair<long, long>> stalls, adc;   // stalls: (from, to); adc: (t, value)
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, w;
        if (!(in >> cmd)) continue;
        if (cmd == "config") {
            in >> w >> qcap >> w >> batch >> w >> wdt >> w >> setpoint >> w >> kp >> w >> ki >> w >> imax;
        } else if (cmd == "stall") {
            long a, b;
            in >> a >> b;
            stalls.push_back({a, b});
        } else if (cmd == "adc") {
            long t, v;
            in >> t >> v;
            adc.push_back({t, v});
        } else if (cmd == "end") {
            in >> endT;
        }
    }
    std::deque<long> queue;
    std::size_t next = 0;
    long integral = 0, output = 0, lastKick = 0, resetAt = -1;
    long samples = 0, processed = 0, dropped = 0, resets = 0;
    for (long t = 0; t <= endT; ++t) {
        // 1. ADC interrupts at this tick.
        for (; next < adc.size() && adc[next].first == t; ++next) {
            ++samples;
            if (static_cast<long>(queue.size()) >= qcap) {
                ++dropped;
                std::cout << t << ": queue full, dropped " << adc[next].second << '\n';
            } else {
                queue.push_back(adc[next].second);
            }
        }
        // 2. Control task, unless stalled.
        bool stalled = false;
        for (const auto& [a, b] : stalls)
            if (a <= t && t <= b && a > resetAt) stalled = true;
        if (!stalled) {
            for (long k = 0; k < batch && !queue.empty(); ++k) {
                long v = queue.front();
                queue.pop_front();
                long e = setpoint - v;
                integral = std::clamp(integral + e, -imax, imax);
                long u = std::clamp((kp * e + ki * integral) / 16, 0L, 1000L);
                output = u;
                ++processed;
                std::cout << t << ": v=" << v << " e=" << e << " i=" << integral << " u=" << u << '\n';
            }
            lastKick = t;
        }
        // 3. Watchdog.
        if (t - lastKick >= wdt) {
            ++resets;
            std::cout << t << ": watchdog reset (" << queue.size() << " queued samples lost)\n";
            queue.clear();
            integral = 0;
            output = 0;
            lastKick = t;
            resetAt = t;
        }
    }
    std::cout << "summary: " << samples << " samples, " << processed << " processed, " << dropped << " dropped, "
              << resets << " resets, output " << output << '\n';
}
```

```hint
Read all input first, then loop over ticks with three clearly separated phases. The order matters: samples
arrive before the task runs in the same tick, and the watchdog checks after the task had its chance to kick.
```

```hint
`std::clamp` from `<algorithm>` keeps the integrator and output limits readable; make sure both bounds have the same
type (`0L, 1000L` with `long` values).
```

```stdin
config queue 3 batch 1 wdt 4 setpoint 500 kp 32 ki 4 imax 150
adc 0 400
adc 1 450
adc 2 470
adc 3 490
adc 3 495
adc 4 505
adc 5 520
end 7
```

```expected
0: v=400 e=100 i=100 u=225
1: v=450 e=50 i=150 u=137
2: v=470 e=30 i=150 u=97
3: v=490 e=10 i=150 u=57
4: v=495 e=5 i=150 u=47
5: v=505 e=-5 i=145 u=26
6: v=520 e=-20 i=125 u=0
summary: 7 samples, 7 processed, 0 dropped, 0 resets, output 0
```

```stdin
config queue 2 batch 1 wdt 3 setpoint 1000 kp 16 ki 2 imax 500
stall 2 9
adc 0 900
adc 1 950
adc 2 980
adc 3 990
adc 4 1000
adc 5 1010
adc 6 700
adc 7 800
adc 8 900
end 9
```

```expected
0: v=900 e=100 i=100 u=112
1: v=950 e=50 i=150 u=68
4: queue full, dropped 1000
4: watchdog reset (2 queued samples lost)
5: v=1010 e=-10 i=-10 u=0
6: v=700 e=300 i=290 u=336
7: v=800 e=200 i=490 u=261
8: v=900 e=100 i=500 u=162
summary: 9 samples, 6 processed, 1 dropped, 1 resets, output 162
```

```stdin
config queue 4 batch 2 wdt 3 setpoint 300 kp 48 ki 8 imax 200
stall 1 2
stall 6 8
adc 0 100
adc 1 150
adc 1 180
adc 2 200
adc 2 220
adc 3 260
adc 5 280
adc 6 290
adc 6 300
adc 7 310
adc 8 330
adc 8 340
adc 9 320
end 10
```

```expected hidden
0: v=100 e=200 i=200 u=700
3: queue full, dropped 260
3: v=150 e=150 i=200 u=550
3: v=180 e=120 i=200 u=460
4: v=200 e=100 i=200 u=400
4: v=220 e=80 i=200 u=340
5: v=280 e=20 i=200 u=160
8: queue full, dropped 340
8: watchdog reset (4 queued samples lost)
9: v=320 e=-20 i=-20 u=0
summary: 13 samples, 7 processed, 2 dropped, 1 resets, output 0
```
:::

:::exercise Pedestrian-crossing controller as a hierarchical state machine {hard}
Implement a traffic-light controller for a pedestrian crossing as a hierarchical state machine with timers.

**States:**

```text
operational
  cars_green
    green_min    (timer: green)
    green_idle
  yellow         (timer: yellow)
  cars_red
    red_walk     (timer: walk)
    red_flash    (timer: flash)
fault
```

**Input:** `config green G yellow Y walk W flash F faultmin M`, then events `T button|fault|clear` (nondecreasing
`T`), then `end E`.

**Transitions** print `T: ` followed by the exits (innermost first) and entries (outermost first), comma-separated,
between the source leaf and the target leaf, using their lowest common ancestor (as in the state-machine lesson).
At tick 0 the controller enters `green_min`: `0: enter operational, enter cars_green, enter green_min`.

- Entering a state with a timer starts it, to expire `duration` ticks later; leaving the state cancels it.
- Timeouts: `green_min` goes to `yellow` if a request is **pending**, else to `green_idle`; `yellow` to `red_walk`;
  `red_walk` to `red_flash`; `red_flash` to `green_min`. Entering `red_walk` clears the pending request and counts a
  walk cycle.
- `button`: in `green_idle` go to `yellow`; in `fault` print `T: button ignored`; otherwise set pending and print
  `T: button latched`.
- `fault`: from any operational state go to `fault` (clears pending; a `clear` is accepted from tick `T + M`); in
  `fault`, print `T: fault ignored`.
- `clear`: outside `fault`, `T: clear ignored`; in `fault` before it is allowed, `T: clear too early`; otherwise go
  to `green_min`.

**Each tick `t` = 0..E:** first the current timer, if it expires at `t`, then the events of tick `t` in input order.

**Output:** the transition and event lines, then `final: LEAF, pending yes|no, walk cycles N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "final: green_min, pending no, walk cycles 0\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

const std::map<std::string, std::string> parent{
    {"operational", ""}, {"fault", ""},
    {"cars_green", "operational"}, {"yellow", "operational"}, {"cars_red", "operational"},
    {"green_min", "cars_green"}, {"green_idle", "cars_green"},
    {"red_walk", "cars_red"}, {"red_flash", "cars_red"}};

std::vector<std::string> pathFromRoot(const std::string& s) {
    std::vector<std::string> p;
    for (std::string x = s; !x.empty(); x = parent.at(x)) p.insert(p.begin(), x);
    return p;
}

struct Controller {
    long gmin = 1, yellowT = 1, walkT = 1, flashT = 1, faultMin = 0;
    std::string leaf;
    long timerAt = -1;          // expiry of the current leaf's timer, -1 if none
    long clearAllowedAt = 0;
    bool pending = false;
    long cycles = 0;

    void transition(long t, const std::string& target) {
        std::vector<std::string> from = leaf.empty() ? std::vector<std::string>{} : pathFromRoot(leaf);
        std::vector<std::string> to = pathFromRoot(target);
        std::size_t common = 0;
        while (common < from.size() && common < to.size() && from[common] == to[common]) ++common;
        std::cout << t << ':';
        bool first = true;
        auto sep = [&] { std::cout << (first ? " " : ", "); first = false; };
        for (std::size_t i = from.size(); i-- > common;) { sep(); std::cout << "exit " << from[i]; }
        for (std::size_t i = common; i < to.size(); ++i) { sep(); std::cout << "enter " << to[i]; }
        std::cout << '\n';
        leaf = target;
        timerAt = -1;
        if (leaf == "green_min") timerAt = t + gmin;
        else if (leaf == "yellow") timerAt = t + yellowT;
        else if (leaf == "red_walk") { timerAt = t + walkT; pending = false; ++cycles; }
        else if (leaf == "red_flash") timerAt = t + flashT;
        else if (leaf == "fault") { clearAllowedAt = t + faultMin; pending = false; }
    }

    void timeout(long t) {
        if (leaf == "green_min") transition(t, pending ? "yellow" : "green_idle");
        else if (leaf == "yellow") transition(t, "red_walk");
        else if (leaf == "red_walk") transition(t, "red_flash");
        else if (leaf == "red_flash") transition(t, "green_min");
    }

    void event(long t, const std::string& e) {
        if (e == "button") {
            if (leaf == "fault") std::cout << t << ": button ignored\n";
            else if (leaf == "green_idle") transition(t, "yellow");
            else { pending = true; std::cout << t << ": button latched\n"; }
        } else if (e == "fault") {
            if (leaf == "fault") std::cout << t << ": fault ignored\n";
            else transition(t, "fault");
        } else if (e == "clear") {
            if (leaf != "fault") std::cout << t << ": clear ignored\n";
            else if (t < clearAllowedAt) std::cout << t << ": clear too early\n";
            else transition(t, "green_min");
        }
    }
};

int main() {
    Controller c;
    std::vector<std::pair<long, std::string>> events;
    long endT = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first, w;
        if (!(in >> first)) continue;
        if (first == "config") {
            in >> w >> c.gmin >> w >> c.yellowT >> w >> c.walkT >> w >> c.flashT >> w >> c.faultMin;
        } else if (first == "end") {
            in >> endT;
        } else {
            std::string e;
            in >> e;
            events.push_back({std::stol(first), e});
        }
    }
    c.transition(0, "green_min");
    std::size_t next = 0;
    for (long t = 0; t <= endT; ++t) {
        if (c.timerAt == t) c.timeout(t);
        for (; next < events.size() && events[next].first == t; ++next) c.event(t, events[next].second);
    }
    std::cout << "final: " << c.leaf << ", pending " << (c.pending ? "yes" : "no") << ", walk cycles " << c.cycles << '\n';
}
```

```hint
Store the tree as a child-to-parent map and compute transitions generically: build both root-to-leaf paths, skip
the common prefix, print the exits of the source path backwards and the entries of the target path forwards.
```

```hint
Only leaf states have timers here, so one "expires at" value for the current leaf is enough; every transition
overwrites it.
```

```stdin
config green 5 yellow 2 walk 4 flash 2 faultmin 3
3 button
7 button
9 button
14 button
end 22
```

```expected
0: enter operational, enter cars_green, enter green_min
3: button latched
5: exit green_min, exit cars_green, enter yellow
7: exit yellow, enter cars_red, enter red_walk
7: button latched
9: button latched
11: exit red_walk, enter red_flash
13: exit red_flash, exit cars_red, enter cars_green, enter green_min
14: button latched
18: exit green_min, exit cars_green, enter yellow
20: exit yellow, enter cars_red, enter red_walk
final: red_walk, pending no, walk cycles 2
```

```stdin
config green 4 yellow 1 walk 3 flash 2 faultmin 5
2 clear
6 button
8 fault
9 button
10 fault
11 clear
13 clear
13 button
end 21
```

```expected
0: enter operational, enter cars_green, enter green_min
2: clear ignored
4: exit green_min, enter green_idle
6: exit green_idle, exit cars_green, enter yellow
7: exit yellow, enter cars_red, enter red_walk
8: exit red_walk, exit cars_red, exit operational, enter fault
9: button ignored
10: fault ignored
11: clear too early
13: exit fault, enter operational, enter cars_green, enter green_min
13: button latched
17: exit green_min, exit cars_green, enter yellow
18: exit yellow, enter cars_red, enter red_walk
21: exit red_walk, enter red_flash
final: red_flash, pending no, walk cycles 2
```

```stdin
config green 3 yellow 2 walk 2 flash 1 faultmin 0
3 button
3 fault
3 clear
3 button
6 fault
7 clear
8 button
9 button
end 16
```

```expected hidden
0: enter operational, enter cars_green, enter green_min
3: exit green_min, enter green_idle
3: exit green_idle, exit cars_green, enter yellow
3: exit yellow, exit operational, enter fault
3: exit fault, enter operational, enter cars_green, enter green_min
3: button latched
6: exit green_min, exit cars_green, enter yellow
6: exit yellow, exit operational, enter fault
7: exit fault, enter operational, enter cars_green, enter green_min
8: button latched
9: button latched
10: exit green_min, exit cars_green, enter yellow
12: exit yellow, enter cars_red, enter red_walk
14: exit red_walk, enter red_flash
15: exit red_flash, exit cars_red, enter cars_green, enter green_min
final: green_min, pending no, walk cycles 1
```
:::

:::quiz
What does this print?

```cpp
#include <iostream>
#include <queue>
#include <utility>

int main() {
    std::priority_queue<std::pair<int, int>> q;   // (priority, arrival order)
    q.push({2, 1});
    q.push({5, 2});
    q.push({2, 3});
    q.push({5, 4});
    while (!q.empty()) {
        std::cout << q.top().second << ' ';
        q.pop();
    }
}
```

- [ ] `2 4 1 3`
- [x] `4 2 3 1`
- [ ] `2 4 3 1`
- [ ] `1 2 3 4`

`std::pair` compares lexicographically and `priority_queue` pops the **largest** element, so among equal priorities
the **latest** arrival wins. A ready queue that should be FIFO within a priority needs the arrival order negated
(or a custom comparator).
:::

:::quiz
What does this print? (C++20 defines `>>` on negative signed values as an arithmetic shift.)

```cpp
#include <iostream>

int main() {
    int product = -3 * 128;              // a Q8 fixed-point product
    std::cout << (product >> 8) << ' ' << (product / 256) << '\n';
}
```

- [ ] `-1 -1`
- [x] `-2 -1`
- [ ] `-2 -2`
- [ ] `-1 -2`

`-384 / 256` is `-1.5`. The shift rounds toward negative infinity (`-2`); integer division truncates toward zero
(`-1`). Fixed-point code must pick one deliberately, and the asymmetry causes slow drift in control loops.
:::
