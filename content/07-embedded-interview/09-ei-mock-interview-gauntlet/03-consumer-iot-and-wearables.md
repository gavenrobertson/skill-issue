---
title: "Mock: Consumer IoT and Wearables"
summary: A 60-minute mock for a consumer IoT or wearables firmware team - BLE, power budgets, sensors, OTA and flash in the screening round, a sensor FIFO reader with timestamp reconstruction (medium), a power-fail-safe wear-leveled key-value log on simulated flash (hard), and a coin-cell fitness band design with a model answer.
---

This loop is modeled on a team that ships battery-powered connected products: trackers, wearables,
smart-home sensors. Their questions come back to two things again and again: **microamps** and
**what happens when power disappears halfway through**. Bring numbers: an interviewer here will ask
"how long does the battery last?" and expect arithmetic, not adjectives.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | Mention any low-power, BLE or sensor work, with a number (current, battery life) |
| 3-12 | Screening questions | 10 answers; do the power arithmetic out loud |
| 12-27 | Coding 1 (medium) | FIFO reader: ask about the timer width and the FIFO overflow flag first |
| 27-45 | Coding 2 (hard) | Flash key-value log: decide the on-flash format and the commit point before coding |
| 45-57 | Design | Fitness band on a coin cell: a current budget table, then the pipeline |
| 57-60 | Your questions | Ask how they measure power in CI and how OTA failures are handled in the field |

## Screening round

:::quiz
What does a BLE peripheral do while advertising?

- [ ] Keeps a connection open to every nearby phone
- [x] Periodically broadcasts short advertising packets on the three advertising channels (37, 38, 39) so scanners can find it and, if connectable, connect
- [ ] Scans for phones on all 40 channels
- [ ] Streams sensor data continuously

Each advertising event sends a packet on each of the three advertising channels, then the radio sleeps
until the next interval (20 ms to 10.24 s for legacy advertising, plus a small random delay). A longer interval saves
power but makes discovery slower.
:::

:::quiz
Which statements about the BLE connection interval are true? (Select all that apply.)

- [x] It is the time between connection events, where the two devices exchange packets; it ranges from 7.5 ms to 4 s in 1.25 ms steps
- [x] Peripheral latency (slave latency) lets the peripheral skip a number of connection events when it has nothing to send, saving power
- [x] The central decides the final parameters; the peripheral can only request them
- [ ] A shorter interval always uses less power

Short intervals give throughput and low latency at a power cost. A typical wearable uses a long interval
when idle and asks for a short one during a bulk sync.
:::

:::quiz
In GATT, what's the difference between a notification and an indication?

- [ ] Notifications are encrypted, indications aren't
- [x] An indication must be confirmed by the client at the attribute protocol level before the next one; a notification isn't confirmed, so it has higher throughput
- [ ] Indications are sent by the central, notifications by the peripheral
- [ ] There's no difference

Both push a characteristic's value from server to client once the client enables them in the
characteristic's CCCD descriptor. The link layer still retransmits lost packets for both; an
indication's confirmation proves the application layer received it.
:::

:::quiz
A CR2032 coin cell has about 220 mAh usable. What average current lasts one year?

- [ ] About 250 uA
- [x] About 25 uA
- [ ] About 2.5 uA
- [ ] About 2.5 mA

220 mAh / 8760 h = 25 uA. In practice you'd budget lower (say 15 to 20 uA) for self-discharge, cold
temperatures and capacity lost to pulse loads.
:::

:::quiz
A device sleeps at 2 uA and wakes once per second for 2 ms at 5 mA. What's the average current?

- [ ] About 5 mA
- [ ] About 2 uA
- [x] About 12 uA
- [ ] About 100 uA

5 mA x 2 ms / 1000 ms = 10 uA, plus about 2 uA of sleep: about 12 uA. Notice the active part dominates:
halving the wake time saves more than halving the sleep current. Interviewers love this calculation.
:::

:::quiz
What does this print?

```cpp
std::uint8_t lo = 0xF0, hi = 0xFF;
std::int16_t s = static_cast<std::int16_t>(lo | (hi << 8));
std::uint16_t u = static_cast<std::uint16_t>(lo | (hi << 8));
std::cout << (s >> 4) << ' ' << (u >> 4);
```

- [x] `-1 4095`
- [ ] `4095 4095`
- [ ] `-1 -1`
- [ ] `65535 4095`

Many accelerometers return 12-bit data left-justified in a 16-bit two's complement register. Assemble it
as a **signed** 16-bit value and shift right: C++20 guarantees an arithmetic shift for negative values,
so `0xFFF0` becomes -1. Shifting the unsigned value gives 4095, a classic "the sensor reads 4 g when it's
upside down" bug.
:::

:::quiz
Why read a sensor's multi-byte output registers in one burst (auto-increment) rather than one register at a time?

- [ ] It uses fewer pull-up resistors
- [x] It's faster, and with block data update the sensor won't change the high byte between your reads of the low and high bytes
- [ ] Single-register reads aren't allowed on I2C
- [ ] It enables the FIFO

Reading `X_L` then, a moment later, `X_H` can mix two samples (a torn read). Sensors offer a "block data
update" mode or latch the output on the first byte read; a burst read is also far fewer bus transactions.
:::

:::quiz
Which are true of NOR flash in a microcontroller? (Select all that apply.)

- [x] Erasing sets every bit of a page or sector to 1
- [x] Programming can only change bits from 1 to 0, so rewriting a value requires an erase (or writing it somewhere else)
- [x] Each sector survives a limited number of erase cycles (often 10k to 100k)
- [ ] You can erase a single byte

That's why you append records to a log and erase whole pages rarely, spreading erases across pages:
wear leveling. Erases are also slow (milliseconds) and often stall code execution from the same bank.
:::

:::quiz
Which belong in a robust OTA firmware update? (Select all that apply.)

- [x] Verify the image's signature before booting it (not just a CRC)
- [x] Keep the previous image (A/B slots) and roll back if the new one doesn't confirm itself after boot
- [x] Make the "which slot to boot" switch a single atomic step
- [ ] Erase the running image first to make room

A CRC catches corruption; a signature also stops someone installing their own firmware. The new image
runs a self-test and marks itself confirmed; a bootloader that sees an unconfirmed image after a reset
goes back to the old one.
:::

:::quiz
Why configure an accelerometer FIFO with a watermark interrupt instead of reading every sample?

- [ ] The FIFO makes the samples more accurate
- [x] The MCU can sleep while the sensor collects, say, 25 samples, then wake once and read them in one burst, cutting wake-ups by 25x
- [ ] Watermarks are required by I2C
- [ ] It removes the need for timestamps

Wake-ups cost energy (clock start-up, flash, bus setup), so batching is a big win. The cost: you get
samples late, and you must reconstruct each sample's time, which is the next coding problem.
:::

## Coding 1 (medium): sensor FIFO batch reader

"The accelerometer fills its FIFO and raises a watermark interrupt. We timestamp the interrupt with a
free-running 32-bit microsecond timer. Give every sample a timestamp." Ask out loud: does the timer wrap
(yes, every 71.6 minutes)? Is the sensor's clock exact (no: a few percent off, so measure the real
period)? What does an overflow mean for the timing?

:::exercise Sensor FIFO with timestamp reconstruction {medium}
Each batch has the interrupt time `T` (a `uint32_t` microsecond timer that wraps), the number of samples
`N`, an overflow flag and `N * 6` bytes: `XL XH YL YH ZL ZH` per sample, oldest sample first.

Implement `toMg` and `FifoReader::onBatch`:

- **Values:** each axis is a 16-bit little-endian two's complement value holding 12-bit data,
  left-justified; at this range 1 LSB of the 12-bit value is 1 mg. So mg = the signed 16-bit value
  shifted right by 4 (arithmetic shift).
- **Timestamps:** the last sample was taken at `T`. If there's a previous batch and this batch has no
  overflow, the `N` samples span exactly `span = T - Tprev` (modulo 2^32), and sample `i` (0-based) is at
  `T - ((N - 1 - i) * span) / N` (integer division of the product, using 64-bit arithmetic), and the
  period to print is `span / N`. Otherwise (first batch, or overflow: samples were lost, so the span is
  meaningless) use the nominal period `P`: sample `i` is at `T - (N - 1 - i) * P`. All timestamps wrap
  modulo 2^32 like the timer.
- A batch with `N > 0` becomes the previous batch. A batch with `N == 0` (a spurious interrupt) prints
  `T empty` and changes nothing.

**Input:** `nominal P`, then lines `irq T N OVF BYTES...` (bytes in hex).

**Output:** for an overflow, `T overflow` first. Then `batch T n=N period=PERIOD` and one line per
sample: `TIMESTAMP X Y Z` (mg, decimal).

```cpp starter
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Batch {
    std::uint32_t t = 0;               // timer value (us) when the watermark interrupt fired
    int n = 0;                         // samples read from the FIFO
    bool overflow = false;             // FIFO overflowed before this read
    std::vector<std::uint8_t> bytes;   // n * 6 bytes: XL XH YL YH ZL ZH per sample
};

// ---- your code ----
// 12-bit left-justified two's complement in 16 bits, 1 mg per LSB.
int toMg(std::uint8_t lo, std::uint8_t hi) {
    return lo | (hi << 8);
}

class FifoReader {
    std::uint32_t nominal_;

public:
    explicit FifoReader(std::uint32_t nominalPeriodUs) : nominal_(nominalPeriodUs) {}

    void onBatch(const Batch& b) {
        // TODO: reconstruct timestamps
        for (int i = 0; i < b.n; ++i) {
            const std::uint8_t* s = &b.bytes[static_cast<std::size_t>(i) * 6];
            std::cout << b.t << ' ' << toMg(s[0], s[1]) << ' ' << toMg(s[2], s[3]) << ' '
                      << toMg(s[4], s[5]) << '\n';
        }
    }
};
// ---- end of your code ----

int main() {
    std::string line, cmd;
    std::getline(std::cin, line);
    std::istringstream first(line);
    std::uint32_t nominal = 0;
    first >> cmd >> nominal;
    FifoReader reader(nominal);
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Batch b;
        int ovf = 0;
        if (!(in >> cmd >> b.t >> b.n >> ovf)) continue;
        b.overflow = ovf != 0;
        std::string hex;
        while (in >> hex) b.bytes.push_back(static_cast<std::uint8_t>(std::stoul(hex, nullptr, 16)));
        b.bytes.resize(static_cast<std::size_t>(b.n) * 6, 0);
        reader.onBatch(b);
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Batch {
    std::uint32_t t = 0;               // timer value (us) when the watermark interrupt fired
    int n = 0;                         // samples read from the FIFO
    bool overflow = false;             // FIFO overflowed before this read
    std::vector<std::uint8_t> bytes;   // n * 6 bytes: XL XH YL YH ZL ZH per sample
};

// ---- your code ----
// 12-bit left-justified two's complement in 16 bits, 1 mg per LSB.
int toMg(std::uint8_t lo, std::uint8_t hi) {
    const auto raw = static_cast<std::int16_t>(static_cast<std::uint16_t>(lo | (hi << 8)));
    return raw >> 4;   // arithmetic shift (defined since C++20)
}

class FifoReader {
    std::uint32_t nominal_;
    bool havePrev_ = false;
    std::uint32_t prev_ = 0;

public:
    explicit FifoReader(std::uint32_t nominalPeriodUs) : nominal_(nominalPeriodUs) {}

    void onBatch(const Batch& b) {
        if (b.n == 0) {
            std::cout << b.t << " empty\n";
            return;
        }
        if (b.overflow) std::cout << b.t << " overflow\n";
        const bool measured = havePrev_ && !b.overflow;
        const std::uint32_t span = b.t - prev_;   // unsigned: correct across timer wrap
        const std::uint64_t n = static_cast<std::uint64_t>(b.n);
        std::cout << "batch " << b.t << " n=" << b.n << " period="
                  << (measured ? span / n : nominal_) << '\n';
        for (int i = 0; i < b.n; ++i) {
            const std::uint64_t back = static_cast<std::uint64_t>(b.n - 1 - i);
            const std::uint64_t offset = measured ? back * span / n : back * nominal_;
            const auto ts = static_cast<std::uint32_t>(b.t - offset);   // wraps like the timer
            const std::uint8_t* s = &b.bytes[static_cast<std::size_t>(i) * 6];
            std::cout << ts << ' ' << toMg(s[0], s[1]) << ' ' << toMg(s[2], s[3]) << ' '
                      << toMg(s[4], s[5]) << '\n';
        }
        prev_ = b.t;
        havePrev_ = true;
    }
};
// ---- end of your code ----

int main() {
    std::string line, cmd;
    std::getline(std::cin, line);
    std::istringstream first(line);
    std::uint32_t nominal = 0;
    first >> cmd >> nominal;
    FifoReader reader(nominal);
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Batch b;
        int ovf = 0;
        if (!(in >> cmd >> b.t >> b.n >> ovf)) continue;
        b.overflow = ovf != 0;
        std::string hex;
        while (in >> hex) b.bytes.push_back(static_cast<std::uint8_t>(std::stoul(hex, nullptr, 16)));
        b.bytes.resize(static_cast<std::size_t>(b.n) * 6, 0);
        reader.onBatch(b);
    }
}
```

```hint
`T - Tprev` computed in `std::uint32_t` is correct across the wrap: `29704 - 4294960000` is `37000`.
Convert to 64-bit before multiplying by `N - 1 - i`.
```

```hint
Build the value as `static_cast<std::int16_t>(static_cast<std::uint16_t>(lo | (hi << 8)))` and then
`>> 4`. Shifting the unsigned value loses the sign.
```

```stdin
nominal 10000
irq 1000000 4 0 00 00 00 00 80 3E 50 00 D0 FF 60 3E A0 00 A0 FF A0 3E C0 FE 40 00 90 3E
irq 1041000 4 0 10 00 10 00 80 3E 20 00 20 00 70 3E 30 00 30 00 80 3E 40 00 40 00 80 3E
irq 1051250 1 0 00 80 F0 7F 00 00
```

```expected
batch 1000000 n=4 period=10000
970000 0 0 1000
980000 5 -3 998
990000 10 -6 1002
1000000 -20 4 1001
batch 1041000 n=4 period=10250
1010250 1 1 1000
1020500 2 2 999
1030750 3 3 1000
1041000 4 4 1000
batch 1051250 n=1 period=10250
1051250 -2048 2047 0
```

```stdin
nominal 20000
irq 4294920000 2 0 40 06 00 00 00 00 50 06 00 00 00 00
irq 4294960000 2 0 60 06 00 00 00 00 70 06 00 00 00 00
irq 29704 3 0 80 06 00 00 00 00 90 06 00 00 00 00 A0 06 00 00 00 00
irq 50000 0 0
irq 90000 2 1 10 00 20 00 30 00 40 00 50 00 60 00
irq 130001 2 0 70 00 80 00 90 00 A0 00 B0 00 C0 00
```

```expected hidden
batch 4294920000 n=2 period=20000
4294900000 100 0 0
4294920000 101 0 0
batch 4294960000 n=2 period=20000
4294940000 102 0 0
4294960000 103 0 0
batch 29704 n=3 period=12333
5038 104 0 0
17371 105 0 0
29704 106 0 0
50000 empty
90000 overflow
batch 90000 n=2 period=20000
70000 1 2 3
90000 4 5 6
batch 130001 n=2 period=20000
110001 7 8 9
130001 10 11 12
```

```stdin
nominal 1000
irq 5 0 0
irq 3 3 0 00 00 00 00 F0 FF F0 FF F0 FF F0 FF 00 00 00 00 00 00
irq 3003 3 0 00 FF 00 01 F0 FE 00 FF 00 01 F0 FE 00 FF 00 01 F0 FE
```

```expected hidden
5 empty
batch 3 n=3 period=1000
4294965299 0 0 -1
4294966299 -1 -1 -1
3 0 0 0
batch 3003 n=3 period=1000
1003 -16 16 -17
2003 -16 16 -17
3003 -16 16 -17
```
:::

## Coding 2 (hard): wear-leveled key-value log

"Settings and counters live in internal flash. Write a tiny key-value store that survives power loss
at any moment and spreads erases across pages." This is the problem where interviewers find out whether
you really understand flash. Say the invariants before coding: only write erased slots; there's exactly
one valid page; the header write is the commit point; mount must clean up any interrupted compaction.

:::exercise Power-safe wear-leveled key-value log {hard}
The simulated flash has `PAGES` pages of `SLOTS` slots. A slot is either erased or holds a record `(key:
uint8, value: uint32)`. You may only `write` an erased slot (writing a programmed one prints a violation)
and `erase` whole pages. Keys are 1 to 255; values are 0 to 4294967294.

Implement `KvStore` with exactly this format and algorithm, so the erase counts match:

- **Header:** slot 0 of a page holds key `0` with value `seq` (a sequence number). The **active** page is
  the page with a header and the highest `seq`. Records go in slots 1 and up, in order; a later record
  for a key overrides earlier ones; value `0xFFFFFFFF` is a deletion (tombstone).
- **put / del:** compute the key-value map after the change. `put` of a new key fails (`error: full`) if
  the map would then have more than `SLOTS - 1` keys; `del` of an absent key prints `missing`. If the
  active page has a free slot, append the record (`put`: the value; `del`: a tombstone). Otherwise
  **compact**: target page = `(active + 1) % PAGES`; write the new map's records in ascending key order
  to target slots 1, 2, ...; then write the target's header with `seq + 1`; then erase the old active
  page. (No tombstones are copied, and the change itself needs no extra record.)
- **Mount** (at construction, so after every reboot): find the active page; erase every **other** page
  that isn't fully erased, in ascending page order; rebuild the map by scanning the active page's
  records until the first erased slot. If no page has a header, write a header with `seq = 1` to page 0.

`cut N` arms a power cut: the next command's flash operations stop after `N` operations (writes or
erases), then the harness prints `power lost` and mounts a new `KvStore`. Your format must give either
the old or the new state after any cut.

**Input:** `flash PAGES SLOTS`, then `put K V`, `get K`, `del K`, `reboot`, `cut N`, `stats`.

**Output:** `get` prints the value or `missing`; `stats` prints the erase count of each page and
`active=PAGE seq=SEQ used=NEXT_FREE_SLOT`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

// ---- simulated NOR-style flash (given) ----
struct Slot {
    bool erased = true;
    std::uint8_t key = 0;
    std::uint32_t value = 0;
};

class Flash {
    int pages_, slots_;
    std::vector<std::vector<Slot>> mem_;
    std::vector<int> erases_;
    long budget_ = -1;   // operations left before the power cut (-1: no cut armed)
    bool dead_ = false;

    bool spend() {
        if (dead_) return false;
        if (budget_ == 0) { dead_ = true; return false; }
        if (budget_ > 0) --budget_;
        return true;
    }

public:
    Flash(int pages, int slots)
        : pages_(pages), slots_(slots), mem_(pages, std::vector<Slot>(slots)), erases_(pages, 0) {}
    int pages() const { return pages_; }
    int slots() const { return slots_; }
    int eraseCount(int page) const { return erases_[page]; }
    Slot read(int page, int slot) const { return mem_[page][slot]; }
    void write(int page, int slot, std::uint8_t key, std::uint32_t value) {
        if (!spend()) return;
        Slot& s = mem_[page][slot];
        if (!s.erased) {
            std::cout << "violation: write to programmed slot " << page << ':' << slot << '\n';
            return;
        }
        s = Slot{false, key, value};
    }
    void erase(int page) {
        if (!spend()) return;
        for (Slot& s : mem_[page]) s = Slot{};
        ++erases_[page];
    }
    void armCut(long ops) { budget_ = ops; }
    bool takePowerLoss() {   // returns true if power was lost; restores power
        bool lost = dead_;
        dead_ = false;
        budget_ = -1;
        return lost;
    }
};
// ---- end of simulated flash ----

// ---- your code ----
// Keys are 1..255, values 0..0xFFFFFFFE. Design your record and header format.
class KvStore {
    Flash& f_;
    std::map<std::uint8_t, std::uint32_t> ram_;   // TODO: this forgets everything on reboot

public:
    explicit KvStore(Flash& f) : f_(f) {}

    bool put(std::uint8_t key, std::uint32_t value) {
        ram_[key] = value;
        return true;
    }
    bool del(std::uint8_t key) { return ram_.erase(key) > 0; }
    bool get(std::uint8_t key, std::uint32_t& value) const {
        auto it = ram_.find(key);
        if (it == ram_.end()) return false;
        value = it->second;
        return true;
    }
    int activePage() const { return 0; }
    std::uint32_t sequence() const { return 0; }
    int used() const { return 0; }
};
// ---- end of your code ----

int main() {
    std::string cmd;
    int pages = 0, slots = 0;
    std::cin >> cmd >> pages >> slots;
    Flash flash(pages, slots);
    auto store = std::make_unique<KvStore>(flash);
    while (std::cin >> cmd) {
        if (cmd == "cut") {
            long n;
            std::cin >> n;
            flash.armCut(n);
            continue;
        }
        if (cmd == "put") {
            unsigned k;
            std::uint32_t v;
            std::cin >> k >> v;
            if (!store->put(static_cast<std::uint8_t>(k), v)) std::cout << "error: full\n";
        } else if (cmd == "del") {
            unsigned k;
            std::cin >> k;
            if (!store->del(static_cast<std::uint8_t>(k))) std::cout << "missing\n";
        } else if (cmd == "get") {
            unsigned k;
            std::cin >> k;
            std::uint32_t v;
            if (store->get(static_cast<std::uint8_t>(k), v)) std::cout << v << '\n';
            else std::cout << "missing\n";
        } else if (cmd == "reboot") {
            store = std::make_unique<KvStore>(flash);
        } else if (cmd == "stats") {
            std::cout << "erases:";
            for (int p = 0; p < flash.pages(); ++p) std::cout << ' ' << flash.eraseCount(p);
            std::cout << " active=" << store->activePage() << " seq=" << store->sequence()
                      << " used=" << store->used() << '\n';
        }
        if (flash.takePowerLoss()) {
            std::cout << "power lost\n";
            store = std::make_unique<KvStore>(flash);
        } else {
            flash.armCut(-1);
        }
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

// ---- simulated NOR-style flash (given) ----
struct Slot {
    bool erased = true;
    std::uint8_t key = 0;
    std::uint32_t value = 0;
};

class Flash {
    int pages_, slots_;
    std::vector<std::vector<Slot>> mem_;
    std::vector<int> erases_;
    long budget_ = -1;   // operations left before the power cut (-1: no cut armed)
    bool dead_ = false;

    bool spend() {
        if (dead_) return false;
        if (budget_ == 0) { dead_ = true; return false; }
        if (budget_ > 0) --budget_;
        return true;
    }

public:
    Flash(int pages, int slots)
        : pages_(pages), slots_(slots), mem_(pages, std::vector<Slot>(slots)), erases_(pages, 0) {}
    int pages() const { return pages_; }
    int slots() const { return slots_; }
    int eraseCount(int page) const { return erases_[page]; }
    Slot read(int page, int slot) const { return mem_[page][slot]; }
    void write(int page, int slot, std::uint8_t key, std::uint32_t value) {
        if (!spend()) return;
        Slot& s = mem_[page][slot];
        if (!s.erased) {
            std::cout << "violation: write to programmed slot " << page << ':' << slot << '\n';
            return;
        }
        s = Slot{false, key, value};
    }
    void erase(int page) {
        if (!spend()) return;
        for (Slot& s : mem_[page]) s = Slot{};
        ++erases_[page];
    }
    void armCut(long ops) { budget_ = ops; }
    bool takePowerLoss() {   // returns true if power was lost; restores power
        bool lost = dead_;
        dead_ = false;
        budget_ = -1;
        return lost;
    }
};
// ---- end of simulated flash ----

// ---- your code ----
class KvStore {
    static constexpr std::uint8_t kHeader = 0;
    static constexpr std::uint32_t kTomb = 0xFFFFFFFFu;

    Flash& f_;
    int active_ = 0;
    std::uint32_t seq_ = 0;
    int next_ = 1;                                 // next free slot in the active page
    std::map<std::uint8_t, std::uint32_t> live_;   // RAM index, rebuilt at mount

    bool pageErased(int p) const {
        for (int s = 0; s < f_.slots(); ++s)
            if (!f_.read(p, s).erased) return false;
        return true;
    }

    // Copy `m` into the next page, commit it with a header, then erase the old page.
    void compact(const std::map<std::uint8_t, std::uint32_t>& m) {
        const int target = (active_ + 1) % f_.pages();
        int s = 1;
        for (const auto& [k, v] : m) f_.write(target, s++, k, v);
        f_.write(target, 0, kHeader, seq_ + 1);   // the header is the commit point
        f_.erase(active_);
        active_ = target;
        ++seq_;
        next_ = s;
    }

    void apply(std::uint8_t key, std::uint32_t value) {   // value kTomb deletes
        auto after = live_;
        if (value == kTomb) after.erase(key);
        else after[key] = value;
        if (next_ < f_.slots()) f_.write(active_, next_++, key, value);
        else compact(after);
        live_ = std::move(after);
    }

public:
    explicit KvStore(Flash& f) : f_(f) { mount(); }

    void mount() {
        int best = -1;
        for (int p = 0; p < f_.pages(); ++p) {
            Slot h = f_.read(p, 0);
            if (!h.erased && h.key == kHeader && (best < 0 || h.value > f_.read(best, 0).value)) best = p;
        }
        for (int p = 0; p < f_.pages(); ++p)   // stale copies and half-written pages
            if (p != best && !pageErased(p)) f_.erase(p);
        live_.clear();
        if (best < 0) {                         // blank flash: format
            active_ = 0;
            seq_ = 1;
            next_ = 1;
            f_.write(0, 0, kHeader, seq_);
            return;
        }
        active_ = best;
        seq_ = f_.read(best, 0).value;
        next_ = 1;
        while (next_ < f_.slots()) {
            Slot r = f_.read(best, next_);
            if (r.erased) break;
            if (r.value == kTomb) live_.erase(r.key);
            else live_[r.key] = r.value;
            ++next_;
        }
    }

    bool put(std::uint8_t key, std::uint32_t value) {
        if (!live_.count(key) && static_cast<int>(live_.size()) + 1 > f_.slots() - 1) return false;
        apply(key, value);
        return true;
    }
    bool del(std::uint8_t key) {
        if (!live_.count(key)) return false;
        apply(key, kTomb);
        return true;
    }
    bool get(std::uint8_t key, std::uint32_t& value) const {
        auto it = live_.find(key);
        if (it == live_.end()) return false;
        value = it->second;
        return true;
    }
    int activePage() const { return active_; }
    std::uint32_t sequence() const { return seq_; }
    int used() const { return next_; }
};
// ---- end of your code ----

int main() {
    std::string cmd;
    int pages = 0, slots = 0;
    std::cin >> cmd >> pages >> slots;
    Flash flash(pages, slots);
    auto store = std::make_unique<KvStore>(flash);
    while (std::cin >> cmd) {
        if (cmd == "cut") {
            long n;
            std::cin >> n;
            flash.armCut(n);
            continue;
        }
        if (cmd == "put") {
            unsigned k;
            std::uint32_t v;
            std::cin >> k >> v;
            if (!store->put(static_cast<std::uint8_t>(k), v)) std::cout << "error: full\n";
        } else if (cmd == "del") {
            unsigned k;
            std::cin >> k;
            if (!store->del(static_cast<std::uint8_t>(k))) std::cout << "missing\n";
        } else if (cmd == "get") {
            unsigned k;
            std::cin >> k;
            std::uint32_t v;
            if (store->get(static_cast<std::uint8_t>(k), v)) std::cout << v << '\n';
            else std::cout << "missing\n";
        } else if (cmd == "reboot") {
            store = std::make_unique<KvStore>(flash);
        } else if (cmd == "stats") {
            std::cout << "erases:";
            for (int p = 0; p < flash.pages(); ++p) std::cout << ' ' << flash.eraseCount(p);
            std::cout << " active=" << store->activePage() << " seq=" << store->sequence()
                      << " used=" << store->used() << '\n';
        }
        if (flash.takePowerLoss()) {
            std::cout << "power lost\n";
            store = std::make_unique<KvStore>(flash);
        } else {
            flash.armCut(-1);
        }
    }
}
```

```hint
Keep a RAM index (a `std::map`) plus `active`, `seq` and the next free slot. Flash is only read in
`mount`; everything else uses the index and appends.
```

```hint
Why is the header written last? Until it exists, the half-copied target page is garbage that mount
erases, and the old page is still complete. After it exists, the new page wins even if the old page
wasn't erased yet. There's no moment when neither page is valid.
```

```stdin
flash 3 4
put 1 10
put 2 20
put 1 11
put 2 21
stats
get 1
reboot
get 2
del 1
get 1
reboot
get 1
put 3 30
stats
put 4 40
put 5 50
del 9
get 3
```

```expected
erases: 1 0 0 active=1 seq=2 used=3
11
21
missing
missing
erases: 1 1 0 active=2 seq=3 used=3
error: full
missing
30
```

```stdin
flash 2 4
put 1 1
put 2 2
put 3 3
cut 2
put 1 100
get 1
stats
cut 4
put 1 100
get 1
get 2
stats
cut 0
put 2 200
get 2
cut 5
del 3
get 3
reboot
get 3
stats
cut 1
put 4 4
get 4
stats
```

```expected hidden
power lost
1
erases: 0 1 active=0 seq=1 used=4
power lost
100
2
erases: 1 1 active=1 seq=2 used=4
power lost
2
missing
missing
erases: 1 2 active=0 seq=3 used=3
4
erases: 1 2 active=0 seq=3 used=4
```

```stdin
flash 4 3
put 1 1
put 1 2
put 1 3
put 1 4
put 1 5
put 1 6
put 1 7
put 1 8
put 1 9
put 1 10
put 1 11
put 1 12
put 1 13
put 1 14
put 1 15
put 1 16
put 1 17
put 1 18
put 1 19
put 1 20
stats
put 255 4294967294
stats
reboot
get 1
get 255
cut 1
del 255
get 2
get 255
stats
reboot
get 1
stats
```

```expected hidden
erases: 3 2 2 2 active=1 seq=10 used=3
erases: 3 3 2 2 active=2 seq=11 used=3
20
4294967294
power lost
missing
4294967294
erases: 3 3 2 3 active=2 seq=11 used=3
20
erases: 3 3 2 3 active=2 seq=11 used=3
```
:::

## Design (12 minutes): a coin-cell fitness band

"Design the firmware for a step-counting band that runs on a non-rechargeable CR2032 for six months,
shows nothing (just an LED), and syncs step history to a phone app over BLE once or twice a day." Start
with a current budget table. Then the data pipeline from accelerometer to phone. Then what happens on
power loss and failed syncs.

### Model answer

**Clarifying questions:** How much history must the band hold if the phone is away (a week)? Step
resolution (per minute or per hour)? Is a time of day needed on the band (yes, for daily totals)? Any
OTA updates on a coin cell (risky: a low cell can brown out mid-flash)? Water resistance (no USB, no
buttons)?

**Budget:** 220 mAh over 4380 h (six months) is 50 uA average; budget 35 uA for margin (self-discharge,
cold, pulse losses). A rough table:

| Consumer | Average |
| --- | --- |
| Accelerometer, low-power mode at 25 Hz with FIFO | 3-10 uA |
| MCU sleep with RTC and RAM retention | 2-4 uA |
| MCU wake per FIFO watermark (1 s batches), process 25 samples | 3-5 uA |
| BLE advertising every 2 s when sync is due, plus two daily syncs | 5-10 uA |
| LED blinks, flash writes | 1-2 uA |

That fits, and it shows where to look first if measurements disagree. Some accelerometers have a
built-in pedometer: then the MCU wakes only to read a counter, which is the lowest-power option.

**Coin-cell physics:** a CR2032 has a high internal resistance (tens of ohms, rising in the cold and as
it ages). A 10 mA radio burst can drop the voltage enough to brown out. Use a bulk capacitor to supply
the peaks, limit TX power, space out radio and flash activity, and measure the cell voltage **under
load** to decide when it's "low".

**Pipeline:** accelerometer FIFO (watermark every 1 s) -> step detector on the MCU (magnitude, band-pass
filter around walking frequencies of 1 to 3 Hz, peak detection with a minimum interval and amplitude
threshold, and a rule like "count only after 8 regular steps" to reject arm gestures) -> per-minute
counters in RAM -> a record per 15 minutes appended to a flash log (like the coding problem) -> BLE
sync sends records the phone hasn't acknowledged.

**Sync protocol:** the phone connects, reads the band's oldest unsynced record index, streams records
via notifications, then writes back the last index it stored. Only then does the band mark them synced.
A dropped connection just resumes next time. The phone also writes the current time, which corrects the
RTC drift (a 20 ppm crystal drifts about 1.7 s a day).

**Power loss and faults:** counters in RAM are lost on a brown-out, so flush to flash periodically and
on a low-voltage warning. The flash log survives power loss at any point (commit records). A watchdog
recovers from a hung BLE stack; on reset, restore from the log and keep counting.

**Testing:** a recorded motion dataset (walking, running, driving, desk typing) runs through the step
algorithm on the host in CI with accuracy thresholds; a power profiler measures every firmware build
on a reference board; sync is tested with forced disconnects at every step.

### Check yourself: wearables details

:::quiz
Why can a CR2032 brown out a BLE device that only averages 20 uA?

- [ ] Coin cells can't supply more than 1 uA
- [x] Its internal resistance is high, so short current peaks (radio TX, flash erase) cause a large voltage drop, worse in the cold and as the cell ages
- [ ] BLE needs 5 V
- [ ] Coin cells have no capacity at low current

Average current decides battery life; peak current decides whether the voltage stays above the
brown-out threshold. A capacitor across the cell supplies the peaks.
:::

:::quiz
The band's 32.768 kHz crystal is rated at +-20 ppm. Roughly how far can its clock drift in a day?

- [ ] 20 ms
- [x] About 1.7 s
- [ ] About 20 s
- [ ] 20 minutes

20 ppm x 86,400 s = 1.73 s per day, more at temperature extremes. That's why the band takes the time from
the phone at every sync.
:::

:::quiz
Steps are counted in RAM. How often should they be written to flash?

- [ ] Every step, so nothing is ever lost
- [x] In batches (for example every 15 minutes and on a low-battery warning), balancing data lost on a reset against flash wear and energy
- [ ] Never; RAM keeps them
- [ ] Only when the phone connects

Writing every step would wear the flash and waste energy. Losing at most 15 minutes of steps on a rare
reset is an acceptable, stated trade-off.
:::

:::quiz
Which make OTA updates safer on a coin cell device? (Select all that apply.)

- [x] Check the battery voltage under load before starting, and refuse if it's low
- [x] Download into a second slot and switch only after the image is verified
- [x] Resume an interrupted download instead of restarting from zero
- [ ] Skip the signature check to save energy

A failed update must leave a working device. On a coin cell, the biggest risk is the cell sagging during
flash erases, so check first and keep the old image bootable.
:::

## Scorecard

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Power reasoning | Computed average currents and battery life out loud; knew active time dominates | "Use sleep mode" with no numbers |
| BLE | Advertising vs connection, interval trade-offs, notifications vs indications | Treats BLE like a TCP socket |
| Coding 1 | Unsigned wrap handled on purpose; signed shift correct; explained why overflow resets timing | Used `int` for timer math; printed 4095 for -1 |
| Coding 2 | Stated the commit point and mount recovery before coding; never wrote a programmed slot | Rewrote values in place; no plan for a cut during compaction |
| Design | Budget table, coin-cell peak current, sync with acknowledgement, RTC correction | No budget, data lost on every disconnect |
| Communication | Asked about timer width and FIFO behavior up front | Assumed ideal hardware |

**Follow-up questions they may ask:**

- *"How would you measure the device's current?"* A power analyzer or source-measure unit (or a
  dedicated power-profiling kit) in series with the battery, which can capture nanoamp sleep currents
  and millisecond peaks; correlate peaks with GPIO markers toggled by the firmware.
- *"The step count is 10% high when people drive. Ideas?"* Road vibration looks like steps. Require a
  regularity window (several steps at a consistent cadence), use the vertical-axis energy and cadence
  range, and validate on recorded driving data; tune for false positives versus missed steps.
- *"How do you test the flash log for power loss?"* Exactly like the exercise: inject a cut after every
  possible flash operation in a host-side simulation (thousands of cases), then on hardware with a
  relay cutting power at random times over a long soak, checking the store after each boot.
