---
title: Logging and Tracing
summary: How firmware logs without wrecking its timing - binary records, deferred formatting with string tables, ring-buffer logs that keep the newest entries, crash logs that survive a reset - and how trace tools such as ITM/SWO, SEGGER SystemView and Percepio Tracealyzer show what the scheduler actually did.
---

`printf` debugging works on a desktop because a terminal is fast and the program does not care how long a line
takes. On a microcontroller the costs are real: formatting `"%d.%02d V"` can take thousands of cycles and
hundreds of bytes of stack, a 115200-baud UART moves about 11.5 bytes per millisecond, and the format strings
themselves consume flash. Logging from an ISR or a high-priority task changes the very timing you are trying to
observe.

## Log less work on the device

The central trick: **the device does not need to format anything**. It records *which* message happened and the
raw argument values, as a few bytes. A tool on the host knows the format strings and formats later.

```cpp
// Target code: what a deferred-formatting log call boils down to.
LOG(BATTERY_LOW, millivolts, temperature);   // the macro emits: [id=17][timestamp][mv as 2 bytes][temp as 1 byte]
// The format string "battery low: %u mV at %d C" lives in a table that never ships to the device's flash,
// or lives in a section that is not loaded; the host decoder maps id 17 back to it.
```

Real systems that work this way:

- **defmt** (Rust, Knurling/Ferrous Systems) stores format strings in an ELF section that is not flashed; the
  host tool reads them from the ELF file.
- **Trice** (C) replaces each log call in the source with a numeric ID and keeps an ID list file for the decoder.
- **Zephyr dictionary-based logging** emits string addresses instead of strings and generates a JSON dictionary at
  build time for the host-side parser.

The result: log calls cost tens of cycles, messages are a few bytes on the wire, and the format strings cost no
flash. The price is that logs are unreadable without the matching build's table, so you **must** keep the
dictionary (or ELF) for every released version.

## Ring logs and crash logs

Instead of streaming logs, a device can keep the most recent records in a RAM **ring buffer**: writing never
blocks, and when the buffer is full the **oldest** record is overwritten, because after an incident the last
few seconds are what matter. A dump command or a debugger prints the ring on demand.

If the ring lives in a **`.noinit`** section (RAM the startup code does not zero), it survives a watchdog or
software reset. The fault handler from the previous lesson can then add a final record, and the next boot finds
the history leading up to the crash. Protect it with a magic number and a CRC: RAM content after a **power-on**
reset is undefined, and you must not trust garbage as a log.

```cpp run
#include <array>
#include <cstdint>
#include <iostream>

// Ring log: fixed capacity, overwrites the oldest, never blocks.
template <std::size_t N>
class RingLog {
public:
    void push(std::uint16_t value) {
        buf_[head_] = value;
        head_ = (head_ + 1) % N;
        if (count_ < N) ++count_;
        else ++dropped_;                 // we overwrote the oldest record
    }
    template <typename F> void forEachOldestFirst(F f) const {
        std::size_t start = (head_ + N - count_) % N;
        for (std::size_t i = 0; i < count_; ++i) f(buf_[(start + i) % N]);
    }
    std::size_t dropped() const { return dropped_; }
private:
    std::array<std::uint16_t, N> buf_{};
    std::size_t head_ = 0, count_ = 0, dropped_ = 0;
};

int main() {
    RingLog<4> log;
    for (std::uint16_t v = 1; v <= 6; ++v) log.push(v * 10);
    log.forEachOldestFirst([](std::uint16_t v) { std::cout << v << ' '; });
    std::cout << "\noverwritten: " << log.dropped() << '\n';
}
```

```output
30 40 50 60
overwritten: 2
```

## Tracing: watching the scheduler

A log tells you what code *said*; a **trace** records what the system *did*: every context switch, ISR entry and
exit, queue send and semaphore take, with timestamps. Viewers turn this into a timeline, and timing problems
that are invisible in logs (a task that is ready but starved, an ISR that occasionally runs long, priority
inversion) become obvious.

- **ITM** (Instrumentation Trace Macrocell, on Cortex-M3/M4/M7/M33 and others) lets software write to stimulus
  ports that the hardware sends out over the **SWO** pin with very little CPU cost. The **DWT** unit can add
  periodic PC samples and data watchpoint events, and its cycle counter `DWT->CYCCNT` is the usual way to
  timestamp events.
- **SEGGER SystemView** and **Percepio Tracealyzer** are trace recorders plus viewers with RTOS integrations
  (FreeRTOS, Zephyr and others). The RTOS's trace hooks (in FreeRTOS, macros such as `traceTASK_SWITCHED_IN()`)
  feed events into the recorder, which streams them via a debug probe (for example SEGGER RTT) or stores them in
  a RAM buffer.
- **ETM** instruction trace records every executed branch, but needs a trace port and a capable probe.

A cheap trick that needs no tools: toggle a spare GPIO at the start and end of an ISR or task, and measure with
a logic analyser or oscilloscope. The scope shows the timing; jitter shows up as a smeared edge.

:::quiz
Why does deferred formatting (defmt, Trice, dictionary logging) make logging cheaper on the device?

- [ ] It compresses the formatted text before sending it
- [x] The device sends a message ID and raw argument bytes; the host stores the format strings and does the formatting
- [ ] It sends logs only when the CPU is idle
- [ ] It uses a faster UART

The expensive parts, string formatting and storing strings in flash, move to the host.
:::

:::quiz
A crash log is kept in a `.noinit` RAM section. Why must the boot code check a magic number and CRC before
reporting it?

- [ ] `.noinit` memory is read-only after boot
- [ ] The CRC speeds up reading the log
- [x] After a power-on reset the RAM content is undefined, so without the check random bits would be reported as a log
- [ ] The linker zeroes `.noinit` on every reset

A watchdog or software reset keeps RAM content; a power cycle does not, and the check is how boot code tells the
two apart.
:::

:::exercise Ring log with severity filter {easy}
Implement a ring log that keeps the newest `CAP` records and a runtime severity threshold.

**Input:** `cap CAP` first. Then commands:

- `level L`: set the threshold (`debug` < `info` < `warn` < `error`; initially `info`).
- `log T SEVERITY TEXT`: at time `T`, a record. Records below the threshold are counted as `filtered` and not
  stored. A stored record into a full log overwrites the oldest and counts as `overwritten`.
- `dump`: print every stored record, oldest first, as `[T] SEVERITY TEXT` (TEXT is one word), then
  `-- N records, F filtered, O overwritten`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "dump") std::cout << "-- 0 records, 0 filtered, 0 overwritten\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Record {
    long t;
    std::string sev, text;
};

int rank(const std::string& s) {
    if (s == "debug") return 0;
    if (s == "info") return 1;
    if (s == "warn") return 2;
    return 3;
}

int main() {
    std::string cmd;
    std::size_t cap = 0;
    std::cin >> cmd >> cap;
    std::vector<Record> buf(cap);
    std::size_t head = 0, count = 0;
    long filtered = 0, overwritten = 0;
    int threshold = 1;
    while (std::cin >> cmd) {
        if (cmd == "level") {
            std::string l;
            std::cin >> l;
            threshold = rank(l);
        } else if (cmd == "log") {
            Record r;
            std::cin >> r.t >> r.sev >> r.text;
            if (rank(r.sev) < threshold) { ++filtered; continue; }
            buf[head] = r;
            head = (head + 1) % cap;
            if (count < cap) ++count;
            else ++overwritten;
        } else if (cmd == "dump") {
            std::size_t start = (head + cap - count) % cap;
            for (std::size_t i = 0; i < count; ++i) {
                const Record& r = buf[(start + i) % cap];
                std::cout << '[' << r.t << "] " << r.sev << ' ' << r.text << '\n';
            }
            std::cout << "-- " << count << " records, " << filtered << " filtered, " << overwritten << " overwritten\n";
        }
    }
}
```

```hint
Keep `head` (next write position) and `count`. The oldest record is at `(head + CAP - count) % CAP`.
```

```stdin
cap 3
log 1 info boot
log 2 debug adc_raw=512
log 5 warn vbat_low
dump
level debug
log 7 debug adc_raw=498
log 9 error sensor_timeout
dump
```

```expected
[1] info boot
[5] warn vbat_low
-- 2 records, 1 filtered, 0 overwritten
[5] warn vbat_low
[7] debug adc_raw=498
[9] error sensor_timeout
-- 3 records, 1 filtered, 1 overwritten
```

```stdin
cap 2
level warn
log 1 info a
log 2 warn b
log 3 error c
log 4 warn d
log 5 info e
log 6 error f
dump
level error
log 7 warn g
dump
```

```expected
[4] warn d
[6] error f
-- 2 records, 2 filtered, 2 overwritten
[4] warn d
[6] error f
-- 2 records, 3 filtered, 2 overwritten
```
:::

:::exercise Binary log decoder with a string table {medium}
Decode a deferred-formatting log stream on the host.

**String table:** lines `fmt ID FORMAT...` (the rest of the line is the format). In a format, `%u` is an unsigned
argument, `%d` a signed argument, `%x` an argument printed as lowercase hex without leading zeros, and `%%` a
literal `%`. Each `%u`/`%d`/`%x` has a width given by a letter right after it: `%u1` means 1 byte, `%d2` means
2 bytes, `%x4` 4 bytes (widths 1, 2 or 4; little-endian; `%d` is two's complement).

**Stream:** a line `stream HEX` (uppercase hex pairs). Records are back to back: `ID` (1 byte), `timestamp`
(2 bytes, little-endian, milliseconds), then the arguments in format order.

**Output:** one line per record, `[TIMESTAMP] TEXT` with the format filled in. If the ID is not in the table, print
`[TIMESTAMP] unknown id N` and stop decoding (the remaining bytes cannot be parsed). If the stream ends in the
middle of a record, print `truncated record` and stop. Finish with `decoded N records`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::cout << "decoded 0 records\n";
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::map<int, std::string> table;
    std::vector<std::uint8_t> s;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kw;
        in >> kw;
        if (kw == "fmt") {
            int id;
            in >> id;
            std::string rest;
            std::getline(in, rest);
            if (!rest.empty() && rest[0] == ' ') rest.erase(0, 1);
            table[id] = rest;
        } else if (kw == "stream") {
            std::string hex;
            in >> hex;
            for (std::size_t i = 0; i + 1 < hex.size(); i += 2)
                s.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
        }
    }
    std::size_t pos = 0;
    int decoded = 0;
    auto readLE = [&](int width, std::uint32_t& out) {
        if (pos + static_cast<std::size_t>(width) > s.size()) return false;
        out = 0;
        for (int i = 0; i < width; ++i) out |= std::uint32_t{s[pos + i]} << (8 * i);
        pos += static_cast<std::size_t>(width);
        return true;
    };
    while (pos < s.size()) {
        std::uint32_t id = 0, ts = 0;
        if (!readLE(1, id) || !readLE(2, ts)) { std::cout << "truncated record\n"; break; }
        auto it = table.find(static_cast<int>(id));
        if (it == table.end()) { std::cout << '[' << ts << "] unknown id " << id << '\n'; break; }
        const std::string& f = it->second;
        std::ostringstream out;
        bool ok = true;
        for (std::size_t i = 0; i < f.size() && ok; ++i) {
            if (f[i] != '%' || i + 1 >= f.size()) { out << f[i]; continue; }
            char c = f[i + 1];
            if (c == '%') { out << '%'; ++i; continue; }
            int width = f[i + 2] - '0';
            std::uint32_t v = 0;
            if (!readLE(width, v)) { ok = false; break; }
            if (c == 'u') out << v;
            else if (c == 'x') out << std::hex << v << std::dec;
            else {
                std::int64_t sv = v;
                if (v >> (8 * width - 1) & 1u) sv -= std::int64_t{1} << (8 * width);
                out << sv;
            }
            i += 2;
        }
        if (!ok) { std::cout << "truncated record\n"; break; }
        std::cout << '[' << ts << "] " << out.str() << '\n';
        ++decoded;
    }
    std::cout << "decoded " << decoded << " records\n";
}
```

```hint
Walk the format string once per record. A plain character is copied; `%%` emits `%`; `%` + type letter + width
digit reads that many bytes from the stream.
```

```hint
Sign-extend a `%d` value of width `w` bytes: if bit `8w - 1` is set, subtract `2^(8w)`.
```

```stdin
fmt 1 boot ok, reset cause %x1
fmt 2 battery %u2 mV, temp %d1 C
fmt 3 duty %u1%% on channel %u1
fmt 7 fault addr 0x%x4
stream 0100000C02FA00800EFB03FB004B02070004FC1F002002FFFF041017
```

```expected
[0] boot ok, reset cause c
[250] battery 3712 mV, temp -5 C
[251] duty 75% on channel 2
[1024] fault addr 0x20001ffc
[65535] battery 4100 mV, temp 23 C
decoded 5 records
```

```stdin
fmt 10 queue full: dropped %u4
fmt 11 delta %d2 ticks, min %d4
fmt 12 100%% done
stream 0C05000B0600D4FE90EEFEFF0A070000286BEE0B0800FF7FFFFFFFFF0102
```

```expected
[5] 100% done
[6] delta -300 ticks, min -70000
[7] queue full: dropped 4000000000
[8] delta 32767 ticks, min -1
truncated record
decoded 4 records
```

```stdin
fmt 4 rx %u1 bytes
fmt 5 tx %x2
stream 04640008056500EFBE092C010104010001
```

```expected hidden
[100] rx 8 bytes
[101] tx beef
[300] unknown id 9
decoded 2 records
```
:::
