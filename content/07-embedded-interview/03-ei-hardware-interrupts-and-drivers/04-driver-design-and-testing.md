---
title: Driver Design and Testing
summary: How to structure drivers in layers, inject hardware dependencies with interfaces or templates, unit-test register-level code on a PC with fakes, handle errors without exceptions, and choose between blocking, non-blocking and callback-based APIs with proper timeouts.
---

Mid-level interviews move past "can you poke a register" to "can you write a driver another engineer would
want to maintain". Expect a design question ("sketch the API for a temperature sensor driver"), a testing
question ("how do you test it without the board?"), and code with a hidden hang or an ignored error.

## Layering

A typical firmware stack, each layer only talking to the one below:

| Layer | Example | Knows about |
|---|---|---|
| Application | "log temperature every second" | Device APIs, never registers |
| Device driver | TMP102 sensor, SPI flash, display | A bus interface (I2C, SPI) and the device's protocol |
| Peripheral driver / HAL | I2C master, UART, SPI | The MCU's registers for that peripheral |
| Register access | CMSIS / vendor headers, typed registers | Addresses and bit fields |
| BSP (board support) | "sensor is on I2C1, LED on PA5, active low" | Which instance and pins are wired where |

The point of the split: the TMP102 driver works on any MCU that provides an I2C interface; the I2C driver works
on any board; and only the BSP changes when the PCB changes. Interviewers ask "where does the pin mapping go?"
(BSP) and "should the sensor driver include the STM32 header?" (no).

## Dependency injection for hardware

To swap the real bus for a fake in tests, the device driver must not hard-code the hardware. Three ways:

**1. A virtual interface.** Simple, swappable at run time, one indirect call per operation (negligible
compared to an I2C transfer).

```cpp
struct I2cBus {
    virtual Status write_read(std::uint8_t addr, std::span<const std::uint8_t> tx,
                              std::span<std::uint8_t> rx) = 0;
protected:
    ~I2cBus() = default;           // not deleted through the interface; no virtual dtor needed
};

class Tmp102 {
public:
    explicit Tmp102(I2cBus& bus, std::uint8_t addr = 0x48) : bus_(bus), addr_(addr) {}
    Result<std::int32_t> read_milli_celsius();
private:
    I2cBus& bus_;
    std::uint8_t addr_;
};
```

**2. A template parameter** (static polymorphism). Zero overhead and everything inlines, which matters for
register-level code in a hot path. The costs: the implementation lives in headers, each instantiation is new
code, and error messages are worse. C++20 **concepts** document the required interface.

**3. Link-time substitution.** Same header, two `.cpp` files: `uart_stm32.cpp` for the target and
`uart_fake.cpp` for host tests, chosen by the build system. No code changes, but only one implementation per
binary.

For **register-level** drivers, the same idea applies one level down: make the register block a parameter.
On target it points at the real address; on the host it points at a struct in RAM or a fake that scripts the
hardware's behaviour.

```cpp run
#include <cstdint>
#include <iostream>
#include <string>

// A fake UART register block: TXE (bit 7) drops after each DR write and comes back after 2 status reads.
struct FakeUart {
    std::string sent;
    int busyReads = 0, statusReads = 0;
    std::uint32_t read_sr() {
        ++statusReads;
        if (busyReads > 0) { --busyReads; return 0; }
        return 1u << 7;
    }
    void write_dr(std::uint32_t v) { sent += static_cast<char>(v); busyReads = 2; }
};

template <typename Regs>
class UartDriver {
public:
    explicit UartDriver(Regs& r) : regs_(r) {}
    bool write(const std::string& s, int maxPolls) {
        for (char c : s) {
            int polls = 0;
            while (!(regs_.read_sr() & (1u << 7)))          // wait for TXE, with a bound
                if (++polls == maxPolls) return false;
            regs_.write_dr(static_cast<std::uint8_t>(c));
        }
        return true;
    }
private:
    Regs& regs_;
};

int main() {
    FakeUart fake;
    UartDriver<FakeUart> uart(fake);
    bool ok = uart.write("hi!", 5);
    std::cout << (ok ? "ok" : "timeout") << " sent=\"" << fake.sent << "\" status reads=" << fake.statusReads << '\n';
    ok = uart.write("x", 2);                                  // TXE needs 3 reads, we allow 2
    std::cout << (ok ? "ok" : "timeout") << " sent=\"" << fake.sent << "\"\n";
}
```

```output
ok sent="hi!" status reads=7
timeout sent="hi!"
```

The test checks the **observable behaviour at the register boundary**: which bytes were written, in which
order, and what happens when the hardware is slow or broken. That's exactly what you can't easily provoke on a
real board.

:::quiz
Why might you choose a template parameter over a virtual interface for a GPIO driver's register access?

- [ ] Templates make the code easier to change at run time
- [x] Every call can be inlined into a single load or store, with no indirect call
- [ ] Virtual functions can't be used on microcontrollers
- [ ] Templates reduce flash usage in all cases

For a one-instruction register access, an indirect call is a large relative overhead. Virtual interfaces are
fine for device drivers where the bus transfer dominates. Templates can increase code size (one copy per
instantiation), and virtual functions work perfectly well on MCUs.
:::

:::quiz
Where does "the status LED is on PB7 and is active low" belong?

- [ ] In the LED driver
- [ ] In the application
- [x] In the board support package (BSP)
- [ ] In the GPIO peripheral driver

The BSP maps logical devices to physical pins and polarities. The LED driver takes a pin and a polarity, and
the application just says `status_led.on()`.
:::

:::quiz
What does link-time substitution mean for host testing?

- [ ] The linker removes hardware code automatically when building for x86
- [x] The test build links a fake implementation of the same header instead of the hardware one
- [ ] Function pointers are patched at link time
- [ ] Tests run on the target, and the linker redirects their output

The header declares the API; the build system picks `uart_stm32.cpp` or `uart_fake.cpp`. No virtual calls or
templates are needed, at the cost of one implementation per binary.
:::

:::quiz
In a host unit test of a register-level SPI driver, what is the most valuable thing to assert?

- [ ] That the driver compiles with `-O2`
- [ ] The exact number of CPU cycles each function takes
- [x] The sequence of register writes and reads, including behaviour when status flags report errors or never become ready
- [ ] That the fake register struct has the same addresses as the real chip

Host tests verify logic: the order of configuration writes, the handling of error flags and timeouts. Timing
and real addresses need on-target or hardware-in-the-loop tests.
:::

## Error handling without exceptions

Many embedded projects build with `-fno-exceptions`: exception tables and the unwinder cost flash, throwing
usually allocates, and the time to unwind is hard to bound. So errors are values:

- an **`enum class` error code**, returned and marked **`[[nodiscard]]`** so ignoring it is a warning;
- **`std::optional<T>`** when "no value" is the only failure;
- **`std::expected<T, E>`** (C++23) or a small hand-rolled `Result<T, E>` when you need a value or an error.
  It's the best of both: the error can't be confused with a valid value, and it can't be silently ignored.

```cpp run
#include <cstdint>
#include <iostream>
#include <variant>

enum class Error { Nack, Timeout, BadData };

template <typename T>
class [[nodiscard]] Result {
public:
    Result(T v) : v_(v) {}
    Result(Error e) : v_(e) {}
    bool ok() const { return std::holds_alternative<T>(v_); }
    T value() const { return std::get<T>(v_); }
    Error error() const { return std::get<Error>(v_); }
private:
    std::variant<T, Error> v_;
};

Result<int> read_raw(int scenario) {
    if (scenario == 1) return Error::Nack;
    if (scenario == 2) return Error::Timeout;
    return 400;                                     // raw sensor counts
}

Result<int> read_centi_celsius(int scenario) {
    auto r = read_raw(scenario);
    if (!r.ok()) return r.error();                  // propagate, like `?` in Rust or std::expected's and_then
    return r.value() * 625 / 100;                   // 0.0625 C per count
}

int main() {
    for (int s = 0; s < 3; ++s) {
        auto r = read_centi_celsius(s);
        if (r.ok()) std::cout << "temp " << r.value() << " cC\n";
        else std::cout << "error " << static_cast<int>(r.error()) << '\n';
    }
}
```

```output
temp 2500 cC
error 0
error 1
```

Separate **runtime errors** (a NACK, a timeout, a CRC mismatch: report and recover) from **programming
errors** (null buffer, invalid channel number: `assert` or a fault handler that logs and resets). Don't make
every function return an error for conditions that can only come from a bug.

:::quiz
Why do many embedded C++ projects compile with `-fno-exceptions`?

- [x] Unwind tables and the runtime cost flash
- [x] Throwing typically allocates memory from the heap
- [x] The time to throw and unwind is hard to bound
- [ ] Exceptions can't be caught on ARM

All three are real concerns on small, real-time targets. Exceptions do work on ARM; projects disable them as a
trade-off.
:::

:::quiz
What does `[[nodiscard]]` on a `Status` type give you?

- [ ] The compiler checks that every error is handled correctly
- [x] A compiler warning whenever a function returning `Status` is called and its result is ignored
- [ ] The function can't be called from an ISR
- [ ] The return value is stored in a register instead of memory

It catches the classic `i2c_write(...);` with no check. It doesn't verify that the handling is correct, only
that the value is used.
:::

## Blocking, non-blocking and callbacks

**Blocking APIs** (`uart.write(buf)` returns when done) are simple to use and fine in a task that has nothing
else to do, but they must **always have a timeout**: a peripheral with its clock disabled or a bus held low by a
crashed slave will never set its ready flag.

```cpp
while (!(USART1->SR & USART_SR_TXE)) {}          // hangs forever if the clock is off: say so in the interview
```

Timeouts use the tick counter, and the comparison must survive wrap-around. With unsigned arithmetic,
`now - start` is the elapsed time even when `now` has wrapped past zero:

```cpp
const std::uint32_t start = ticks();
while (!(regs.SR & TXE)) {
    if (ticks() - start >= timeout) return Error::Timeout;   // correct across wrap
    // NOT: if (ticks() >= start + timeout)                  // breaks when start + timeout wraps
}
```

**Non-blocking APIs** start an operation and return immediately. The completion is reported by:

- **polling** a status function (`uart.busy()`), cheap and simple in a superloop;
- a **callback**, usually invoked from the ISR (or DMA complete ISR) when the transfer finishes;
- an **RTOS primitive** (the driver gives a semaphore or notifies the waiting task), which turns it back
  into a blocking call for the task while the CPU does other work.

Design questions about non-blocking drivers:

- **What if `start()` is called while busy?** Return `Error::Busy`, or queue the request. Never silently
  overwrite the transfer in progress.
- **Who owns the buffer?** The caller must keep it alive until the callback; document it, or copy it into a
  driver-owned buffer.
- **Which context runs the callback?** Usually the ISR. Document that the callback must follow ISR rules, or
  defer it to a task.
- **Callback type:** a function pointer plus a `void* context` (C style, zero cost), a template, or a
  non-allocating callable wrapper. `std::function` may allocate when it stores a lambda with large
  captures, so it is a poor choice in ISRs and in no-heap projects.

For timeouts, `ticks()` returns a `std::uint32_t` millisecond counter.

:::quiz
`start = 0xFFFFFF00` and `timeout = 0x200` (512 ms). Only 16 ms later, `ticks()` returns `0xFFFFFF10`.
Which check reports a timeout?

- [ ] `ticks() - start >= timeout`
- [x] `ticks() >= start + timeout`
- [ ] Both
- [ ] Neither

`ticks() - start` is `0x10`, correctly below the timeout. But `start + timeout` wraps to `0x100`, and
`0xFFFFFF10 >= 0x100` is true: a spurious timeout right away. Unsigned subtraction measures elapsed time
correctly across the wrap; comparing absolute times does not.
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint32_t start = 0xFFFFFFF0u, timeout = 0x20u;
    std::uint32_t now = 0xFFFFFFF5u;
    std::cout << (now - start >= timeout) << ' ' << (now >= start + timeout) << ' ' << (now - start) << '\n';
}
```

- [ ] `0 0 5`
- [x] `0 1 5`
- [ ] `1 1 5`
- [ ] `0 1 4294967291`

Only 5 ticks have passed (`now - start = 5`). `start + timeout` wraps to `0x10`, so the absolute comparison
says the deadline has passed. Booleans print as `0`/`1`.
:::

:::quiz
A non-blocking `spi.transfer(buf, len, callback)` is called with a buffer on the caller's stack, and the
caller returns right away. What's the bug?

- [ ] The callback can't be a lambda
- [x] The DMA or ISR keeps using `buf` after the caller's stack frame is gone
- [ ] Non-blocking transfers can't use stack memory on Cortex-M
- [ ] `len` should be passed by reference

The driver holds a pointer to the buffer until completion. The buffer must outlive the transfer: make it
static, owned by the caller's object, or copied into a driver buffer.
:::

:::quiz
Why is `std::function<void()>` a questionable callback type for a driver whose callback runs in an ISR?

- [ ] It can't store lambdas
- [ ] It's always slower than a virtual call
- [x] Assigning a callable with large captures may allocate on the heap, and the call goes through type erasure
- [ ] It can only be called once

The allocation happens at assignment (usually outside the ISR), but no-heap projects forbid it entirely, and
the size limit for the small-buffer optimization is implementation-defined. A function pointer plus context,
or a fixed-capacity callable, is deterministic.
:::

:::quiz
An interviewer asks "how would you test this I2C sensor driver without hardware?". Which answer do they
want?

- [ ] "Run it on the dev board and look at the values"
- [x] "Inject the bus as an interface, then in host tests use a fake bus that returns scripted bytes, NACKs and timeouts, and assert on the driver's results and the transactions it issued"
- [ ] "Use `#ifdef TEST` inside every function"
- [ ] "Hardware drivers can't be unit tested"

Dependency injection plus a scripted fake covers the error paths you can't easily produce on a real board.
`#ifdef` scattered through the code tests a different program from the one you ship.
:::

## Interview answers

**"Design a driver for an I2C temperature sensor."**
"The driver takes a reference to an I2C bus interface and the device address in its constructor, so it
doesn't know which MCU it's on. `init()` checks the device ID and configures it; `read()` returns a
`Result<int32_t>` in milli-degrees, or an error like Nack, Timeout or BadData. The bus calls have timeouts. If
several tasks share the bus, the bus layer has a mutex. For tests I implement a fake bus that returns scripted
responses."

**"How do you handle errors without exceptions?"**
"Return values. An enum class of error codes marked `[[nodiscard]]`, or a value-or-error type like
`std::expected` in C++23 or a small Result template before that. Runtime failures get propagated and handled;
programming errors get asserts or a fault handler."

**"Blocking or non-blocking API?"**
"Blocking with a timeout is simplest and fine inside an RTOS task, because the task sleeps on a semaphore
while the transfer runs. In a superloop or for long transfers, non-blocking with completion by callback or
polling. Then I define what happens when called while busy, who owns the buffer, and that the callback runs in
interrupt context."

**"What's wrong with `while (!(SR & TXE));`?"**
"No timeout: if the peripheral clock is off or the hardware is wedged, the system hangs right there. I'd
bound it with a wrap-safe tick comparison, `now - start >= timeout` in unsigned arithmetic, and return a
timeout error."

:::exercise Sensor driver with error codes {easy}
Write the read path of a TMP102-style temperature sensor driver: retries, error codes and the conversion
from a 12-bit two's complement reading.

**Input:** the scripted responses of a fake I2C bus, one per line, consumed in order by the driver:

- `ok B1 B2`: the transaction succeeded and returned two bytes (hex, e.g. `19 00`).
- `nack`: the device didn't acknowledge.
- `timeout`: the bus timed out.

**Driver:** repeatedly perform a `read()` until the script is exhausted. One `read()` takes responses from
the script: on `timeout` it retries, using at most **3** responses in total; on `nack` it fails at once with no
retry; on `ok` it converts. If the script runs out in the middle of a `read()`, stop without printing anything
for it.

**Conversion:** the raw value is the top 12 bits, `(B1 << 4) | (B2 >> 4)`, a **signed 12-bit** number. Each
count is 0.0625 C.

**Output:** per read, `temp X.XXXX C` (four decimals, a `-` for negative values), `error nack`, or
`error timeout`; then `reads N ok K errors E`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "ok") {
            std::string b1, b2;
            std::cin >> b1 >> b2;
        }
    }
    std::cout << "reads 0 ok 0 errors 0\n";
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

enum class Error { Nack, Timeout };

struct Response {
    std::string kind;
    unsigned b1 = 0, b2 = 0;
};

struct Reading {
    bool ok;
    std::int32_t tenThousandths;   // value in 0.0001 C
    Error error;
};

class Sensor {
public:
    explicit Sensor(std::vector<Response> script) : script_(std::move(script)) {}
    std::optional<Reading> read() {
        for (int attempt = 0; attempt < 3; ++attempt) {
            if (pos_ == script_.size()) return std::nullopt;
            const Response& r = script_[pos_++];
            if (r.kind == "nack") return Reading{false, 0, Error::Nack};
            if (r.kind == "ok") {
                std::int32_t raw = static_cast<std::int32_t>((r.b1 << 4) | (r.b2 >> 4));
                if (raw & 0x800) raw -= 0x1000;           // sign-extend 12 bits
                return Reading{true, raw * 625, Error::Nack};
            }
        }
        return Reading{false, 0, Error::Timeout};
    }
private:
    std::vector<Response> script_;
    std::size_t pos_ = 0;
};

int main() {
    std::vector<Response> script;
    Response r;
    while (std::cin >> r.kind) {
        if (r.kind == "ok") std::cin >> std::hex >> r.b1 >> r.b2 >> std::dec;
        script.push_back(r);
    }
    Sensor s(script);
    long reads = 0, ok = 0, errors = 0;
    while (auto res = s.read()) {
        ++reads;
        if (res->ok) {
            ++ok;
            std::int32_t v = res->tenThousandths;
            std::cout << "temp " << (v < 0 ? "-" : "") << (v < 0 ? -v : v) / 10000 << '.' << std::setw(4)
                      << std::setfill('0') << (v < 0 ? -v : v) % 10000 << std::setfill(' ') << " C\n";
        } else {
            ++errors;
            std::cout << "error " << (res->error == Error::Nack ? "nack" : "timeout") << '\n';
        }
    }
    std::cout << "reads " << reads << " ok " << ok << " errors " << errors << '\n';
}
```

```hint
Sign-extend a 12-bit value by checking bit 11: if it is set, subtract `0x1000`.
```

```hint
Work in units of 0.0001 C (`raw * 625`) so the conversion is exact, and print the absolute value's integer
and fractional parts separately so negative values like `-0.0625` come out right.
```

```stdin
ok 19 00
timeout
ok 0C 80
nack
timeout
timeout
timeout
ok FF F0
```

```expected
temp 25.0000 C
temp 12.5000 C
error nack
error timeout
temp -0.0625 C
reads 5 ok 3 errors 2
```

```stdin
ok 7F F0
ok 80 00
ok E7 00
timeout
timeout
```

```expected hidden
temp 127.9375 C
temp -128.0000 C
temp -25.0000 C
reads 3 ok 3 errors 0
```
:::

:::exercise UART driver against fake registers {medium}
Write a blocking UART transmit routine with a poll budget, and test it against a fake register block that
models how long the transmitter stays busy.

**Input:** the first line is `budget B` (`B >= 1`): the driver reads the status register at most `B` times
while waiting for one byte. Then lines `send TEXT L1 L2 ...`: transmit the characters of `TEXT` (no spaces),
where the hardware stays busy for `L1` status reads after the first byte is written, `L2` after the second, and
so on; the list repeats cyclically if `TEXT` is longer.

**Fake hardware:** the status register reports `TXE` (ready) unless the hardware is busy. Writing the data
register makes it busy for the next `L` status reads (they return "not ready"); the read after those returns
ready. Busy time left over from a previous `send` carries over. At the very start the hardware is ready.

**Driver:** for each byte, read the status register until it reports ready, giving up after `B` reads that
all said "not ready"; then write the byte.

**Output:** per send, `send TEXT: ok N bytes, R reads` or `send TEXT: timeout after N bytes, R reads`, where
`N` is the bytes written and `R` the status reads during this send. Finally `total written W`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string w, line;
    int budget;
    std::cin >> w >> budget;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, text;
        in >> cmd >> text;
        std::cout << "send " << text << ": ok " << text.size() << " bytes, 0 reads\n";
    }
    std::cout << "total written 0\n";
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

class FakeUart {
public:
    void set_latencies(std::vector<int> l) { lat_ = std::move(l); next_ = 0; }
    bool txe() {
        ++reads;
        if (busy_ > 0) {
            --busy_;
            return false;
        }
        return true;
    }
    void write_dr(char c) {
        written += c;
        busy_ = lat_[next_];
        next_ = (next_ + 1) % lat_.size();
    }
    long reads = 0;
    std::string written;
private:
    std::vector<int> lat_{0};
    std::size_t next_ = 0;
    int busy_ = 0;
};

template <typename Uart>
std::size_t uart_write(Uart& u, const std::string& text, int budget, bool& ok) {
    std::size_t n = 0;
    for (char c : text) {
        int notReady = 0;
        while (!u.txe()) {
            if (++notReady == budget) {
                ok = false;
                return n;
            }
        }
        u.write_dr(c);
        ++n;
    }
    ok = true;
    return n;
}

int main() {
    std::string w, line;
    int budget;
    std::cin >> w >> budget;
    std::getline(std::cin, line);
    FakeUart uart;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, text;
        if (!(in >> cmd >> text)) continue;
        std::vector<int> lat;
        int l;
        while (in >> l) lat.push_back(l);
        if (lat.empty()) lat.push_back(0);
        uart.set_latencies(lat);
        long before = uart.reads;
        bool ok;
        std::size_t n = uart_write(uart, text, budget, ok);
        std::cout << "send " << text << ": " << (ok ? "ok " : "timeout after ") << n << " bytes, "
                  << uart.reads - before << " reads\n";
    }
    std::cout << "total written " << uart.written.size() << '\n';
}
```

```hint
Write the fake first: a `txe()` that counts reads and returns false while a busy counter is positive, and a
`write_dr()` that loads the busy counter from the latency list. Then the driver is a loop with a counter.
```

```hint
A byte with latency `L` needs `L + 1` status reads. With budget `B` it succeeds only if `L < B`.
```

```stdin
budget 3
send hi 0
send abc 2 1 0
send xyz 3
send ok 0
```

```expected
send hi: ok 2 bytes, 2 reads
send abc: ok 3 bytes, 6 reads
send xyz: timeout after 1 bytes, 4 reads
send ok: ok 2 bytes, 2 reads
total written 8
```

```stdin
budget 1
send aaaa 0
send b 1
send c 0
```

```expected hidden
send aaaa: ok 4 bytes, 4 reads
send b: ok 1 bytes, 1 reads
send c: timeout after 0 bytes, 1 reads
total written 5
```
:::

:::exercise Non-blocking transfer queue {hard}
Implement the core of a non-blocking, interrupt-driven transfer driver: a request queue, per-request
timeouts, cancellation and completion callbacks.

**Input:** the first line is `queue Q` (`Q >= 1`): the number of requests that may **wait** (the active
transfer doesn't count). Then events in non-decreasing time order:

- `T submit ID LEN TIMEOUT`: a request to transfer `LEN >= 0` bytes. If `Q` requests are already waiting,
  print `T ID rejected`. Otherwise it is queued (FIFO).
- `T byte`: the hardware finished one byte of the active transfer (an ISR). With no active transfer, print
  `T spurious`.
- `T error`: the hardware reports an error on the active transfer: callback `T ID error after K bytes`. With no
  active transfer, print `T spurious`.
- `T tick`: the driver's periodic check. If the active transfer started at `S` and `T - S >= TIMEOUT`, it is
  aborted: callback `T ID timeout after K bytes`.
- `T cancel ID`: if `ID` is waiting, remove it: `T ID cancelled`. If it is active, abort it:
  `T ID cancelled after K bytes`. Otherwise `T ID unknown`.

**Starting transfers:** whenever there is no active transfer and the queue is not empty (after a `submit`, and
after any event that ends the active transfer), the driver starts the next request: print `T ID start`; its
start time is `T`. A request that has received all `LEN` bytes completes with the callback `T ID done`
(a `LEN = 0` request completes right after it starts), and the next one starts.

**Output:** the lines above in order, then `done D error E timeout O cancelled C rejected R`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int q;
    std::cin >> w >> q;
    long t;
    std::string ev;
    while (std::cin >> t >> ev) {
        std::string rest;
        std::getline(std::cin, rest);
    }
    std::cout << "done 0 error 0 timeout 0 cancelled 0 rejected 0\n";
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <optional>
#include <string>

struct Request {
    std::string id;
    long len, timeout;
    long sent = 0, start = 0;
};

class Driver {
public:
    explicit Driver(std::size_t q) : cap_(q) {}

    void submit(long t, Request r) {
        if (waiting_.size() == cap_) {
            std::cout << t << ' ' << r.id << " rejected\n";
            ++rejected;
            return;
        }
        waiting_.push_back(r);
        pump(t);
    }
    void byte(long t) {
        if (!active_) return spurious(t);
        ++active_->sent;
        pump(t);
    }
    void error(long t) {
        if (!active_) return spurious(t);
        finish(t, "error after", error_);
    }
    void tick(long t) {
        if (active_ && t - active_->start >= active_->timeout) finish(t, "timeout after", timeout_);
    }
    void cancel(long t, const std::string& id) {
        for (auto it = waiting_.begin(); it != waiting_.end(); ++it) {
            if (it->id == id) {
                std::cout << t << ' ' << id << " cancelled\n";
                waiting_.erase(it);
                ++cancelled_;
                return;
            }
        }
        if (active_ && active_->id == id) return finish(t, "cancelled after", cancelled_);
        std::cout << t << ' ' << id << " unknown\n";
    }
    void report() const {
        std::cout << "done " << done_ << " error " << error_ << " timeout " << timeout_ << " cancelled "
                  << cancelled_ << " rejected " << rejected << '\n';
    }
    long rejected = 0;

private:
    void spurious(long t) { std::cout << t << " spurious\n"; }
    void finish(long t, const char* what, long& counter) {
        std::cout << t << ' ' << active_->id << ' ' << what << ' ' << active_->sent << " bytes\n";
        ++counter;
        active_.reset();
        pump(t);
    }
    void pump(long t) {          // complete finished transfers and start queued ones
        for (;;) {
            if (active_ && active_->sent >= active_->len) {
                std::cout << t << ' ' << active_->id << " done\n";
                ++done_;
                active_.reset();
            }
            if (active_ || waiting_.empty()) return;
            active_ = waiting_.front();
            waiting_.pop_front();
            active_->start = t;
            std::cout << t << ' ' << active_->id << " start\n";
        }
    }

    std::size_t cap_;
    std::deque<Request> waiting_;
    std::optional<Request> active_;
    long done_ = 0, error_ = 0, timeout_ = 0, cancelled_ = 0;
};

int main() {
    std::string w;
    std::size_t q;
    std::cin >> w >> q;
    Driver d(q);
    long t;
    std::string ev;
    while (std::cin >> t >> ev) {
        if (ev == "submit") {
            Request r;
            std::cin >> r.id >> r.len >> r.timeout;
            d.submit(t, r);
        } else if (ev == "byte") {
            d.byte(t);
        } else if (ev == "error") {
            d.error(t);
        } else if (ev == "tick") {
            d.tick(t);
        } else if (ev == "cancel") {
            std::string id;
            std::cin >> id;
            d.cancel(t, id);
        }
    }
    d.report();
}
```

```hint
Put "complete the active transfer if all its bytes are in, then start the next one if idle" in a single
`pump()` function and loop it: a zero-length request finishes immediately and the next one must start at the
same time.
```

```hint
The capacity counts only **waiting** requests. A submit when idle goes into the queue and is started at once,
so it never occupies a waiting slot for long.
```

```stdin
queue 2
0 submit a 2 10
1 submit b 1 10
2 byte
3 byte
4 byte
5 submit c 3 5
6 tick
11 tick
12 byte
```

```expected
0 a start
3 a done
3 b start
4 b done
5 c start
11 c timeout after 0 bytes
12 spurious
done 2 error 0 timeout 1 cancelled 0 rejected 0
```

```stdin
queue 1
0 submit a 5 100
0 submit b 0 100
0 submit c 1 100
1 error
2 cancel x
3 byte
4 cancel a
```

```expected
0 a start
0 c rejected
1 a error after 0 bytes
1 b start
1 b done
2 x unknown
3 spurious
4 a unknown
done 1 error 1 timeout 0 cancelled 0 rejected 1
```

```stdin
queue 2
0 byte
1 submit z 0 5
2 submit a 3 4
3 submit b 1 4
4 submit c 1 4
5 submit d 1 4
6 cancel c
7 cancel a
8 tick
9 byte
10 error
11 tick
12 submit e 1 0
13 tick
```

```expected hidden
0 spurious
1 z start
1 z done
2 a start
5 d rejected
6 c cancelled
7 a cancelled after 0 bytes
7 b start
9 b done
10 spurious
12 e start
13 e timeout after 0 bytes
done 2 error 0 timeout 1 cancelled 2 rejected 1
```
:::

Go deeper: [Drivers, HAL and host testing](#/learn/rt-interrupts-and-drivers/drivers-hal-and-host-testing)
builds and tests a full interrupt-driven UART driver.
