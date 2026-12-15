---
title: "Classic Embedded Coding Questions: Challenges"
summary: Four timed problems at the hard end of embedded live coding - COBS framing, a software-timer service that must skip idle time, a telemetry bit packer, and an elevator controller with the SCAN policy - plus two predict-the-output traps with small integer types.
---

These are the problems interviewers give when the easy ones went well. Each one combines ideas from the
module: byte handling and edge cases, bit manipulation, fixed-capacity structures and state machines.

**Budget: 30 minutes per problem.** Simulate the real thing:

1. Spend the first 3-5 minutes on clarifying questions and edge cases. Write them in a comment at the top.
2. Say the approach and its complexity before coding.
3. Code, then trace the first example by hand before running it.
4. Read the hints only after you've passed the visible tests or run out of time.

:::exercise COBS framing {hard}
**Consistent Overhead Byte Stuffing** removes all zero bytes from a packet so that `0x00` can mark the
end of a frame on a serial line. Encoding: split the data at every zero byte; each piece is emitted as
a **code byte** `len + 1` followed by its `len` non-zero bytes, and the zero itself is implied. A piece of
254 non-zero bytes is emitted as code `0xFF` followed by the 254 bytes, with **no** implied zero after it
(the data simply continues in a new block). The output never contains `0x00` (the frame delimiter is not
part of this problem).

Precisely (the reference algorithm): start a block with `code = 1`. For each input byte: if it is non-zero,
append it to the block and increment `code`; if it is zero, or `code` has reached `0xFF`, close the block
(emit `code` and its bytes) and start a new one, **except** that after a `0xFF` block that ends exactly at
the end of the input, no new block is started. At the end of the input, close the last block. The empty
input encodes to `01`.

Decoding: read a code byte `c`; it must not be `0x00`, and the `c - 1` following bytes must exist and be
non-zero; output them; then if `c < 0xFF` and there are more bytes left, output a `0x00`. Any violation is
an `error`.

**Input:** one command per line, bytes as two-digit hex separated by spaces:

- `enc B...` (possibly no bytes): print the encoded bytes.
- `dec B...`: print the decoded bytes, or `error`.
- `pat N` (`N <= 2000`): build the payload of bytes `(i + 1) % 256` for `i = 0 .. N-1`, encode it, decode
  the result, and print `len L ok` where `L` is the encoded length (or `len L mismatch` if the round trip
  fails).

**Output:** bytes as uppercase two-digit hex separated by single spaces; an empty result prints `empty`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        // TODO
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

using Bytes = std::vector<std::uint8_t>;

Bytes cobsEncode(const Bytes& in) {
    Bytes out;
    out.push_back(0);                 // placeholder for the first code
    std::size_t codePos = 0;
    std::uint8_t code = 1;
    for (std::size_t i = 0; i < in.size(); ++i) {
        std::uint8_t b = in[i];
        if (b) {
            out.push_back(b);
            ++code;
        }
        if (!b || code == 0xFF) {
            out[codePos] = code;
            code = 1;
            bool more = i + 1 < in.size();
            if (!b || more) {         // a 0xFF block at the very end starts no new block
                codePos = out.size();
                out.push_back(0);
            } else {
                return out;
            }
        }
    }
    out[codePos] = code;
    return out;
}

bool cobsDecode(const Bytes& in, Bytes& out) {
    std::size_t i = 0;
    while (i < in.size()) {
        std::uint8_t c = in[i++];
        if (c == 0) return false;
        std::size_t n = c - 1u;
        if (in.size() - i < n) return false;
        for (std::size_t k = 0; k < n; ++k) {
            if (in[i] == 0) return false;
            out.push_back(in[i++]);
        }
        if (c < 0xFF && i < in.size()) out.push_back(0);
    }
    return true;
}

void print(const Bytes& b) {
    if (b.empty()) {
        std::cout << "empty\n";
        return;
    }
    for (std::size_t i = 0; i < b.size(); ++i) {
        char buf[4];
        std::snprintf(buf, sizeof buf, "%02X", b[i]);
        std::cout << (i ? " " : "") << buf;
    }
    std::cout << '\n';
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        if (cmd == "pat") {
            std::size_t n;
            in >> n;
            Bytes p(n);
            for (std::size_t i = 0; i < n; ++i) p[i] = static_cast<std::uint8_t>((i + 1) % 256);
            Bytes e = cobsEncode(p), d;
            bool ok = cobsDecode(e, d) && d == p;
            std::cout << "len " << e.size() << (ok ? " ok" : " mismatch") << '\n';
            continue;
        }
        Bytes data;
        unsigned x;
        while (in >> std::hex >> x) data.push_back(static_cast<std::uint8_t>(x));
        if (cmd == "enc") {
            print(cobsEncode(data));
        } else if (cmd == "dec") {
            Bytes out;
            if (cobsDecode(data, out)) print(out);
            else std::cout << "error\n";
        }
    }
}
```

```hint
Keep the position of the current block's code byte in the output, write a placeholder there, and fill it
in when the block closes.
```

```hint
The only subtle case is a block that fills up (code `0xFF`) on the last input byte: don't open a new
block, or you'd append a spurious `01`.
```

```stdin
enc 11 22 00 33
enc 00
enc
dec 03 11 22 02 33
dec 01 01
dec 03 11
pat 10
```

```expected
03 11 22 02 33
01 01
01
11 22 00 33
00
error
len 11 ok
```

```stdin
enc 00 00
enc 11 00 00
dec 01
dec 02 00
dec 00
dec 05 11 22 33 44
dec 02 11 01 01
```

```expected hidden
01 01 01
02 11 01 01
empty
error
error
11 22 33 44
11 00 00
```

```stdin
pat 254
pat 255
pat 256
pat 1
pat 0
pat 2000
```

```expected hidden
len 255 ok
len 257 ok
len 258 ok
len 2 ok
len 1 ok
len 2008 ok
```
:::

:::exercise Software timer service {hard}
An RTOS-style timer service manages timers `0..15`. Time starts at 0 and advances only on `tick`.

- `start ID DELAY PERIOD`: arm timer `ID` to expire at `now + DELAY` (`DELAY >= 1`). `PERIOD = 0` means
  one-shot; otherwise after each expiry it re-arms at `expiry + PERIOD`. Starting a running timer restarts
  it.
- `cancel ID`: disarm it (no effect if it isn't running).
- `tick N`: advance time by `N` (up to 10^12 per command). Every timer that expires at a time `T` in
  `(now, now + N]` fires, in increasing order of expiry time; timers expiring at the same time fire in the
  order they were armed (each `start` and each periodic re-arm counts as a new arming, in the order they
  happen). Print `T=time fire ID` for each firing. A periodic timer can fire several times within one
  `tick` command.
- `now`: print `T=time`.

Constraints: at most 2 000 output lines in total, but ticks can be huge, so you can't simulate one tick at
a time: jump to the next expiry.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        // TODO
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

struct Timer {
    bool armed = false;
    std::uint64_t expiry = 0, period = 0, seq = 0;
};

class TimerService {
    Timer t_[16];
    std::uint64_t now_ = 0, seq_ = 0;

    void arm(int id, std::uint64_t expiry) {
        t_[id].armed = true;
        t_[id].expiry = expiry;
        t_[id].seq = seq_++;
    }
    // The next timer to fire: smallest (expiry, seq). -1 if none.
    int nextTimer() const {
        int best = -1;
        for (int i = 0; i < 16; ++i) {
            if (!t_[i].armed) continue;
            if (best < 0 || t_[i].expiry < t_[best].expiry ||
                (t_[i].expiry == t_[best].expiry && t_[i].seq < t_[best].seq))
                best = i;
        }
        return best;
    }

public:
    void start(int id, std::uint64_t delay, std::uint64_t period) {
        t_[id].period = period;
        arm(id, now_ + delay);
    }
    void cancel(int id) { t_[id].armed = false; }
    void tick(std::uint64_t n) {
        std::uint64_t end = now_ + n;
        for (int id = nextTimer(); id >= 0 && t_[id].expiry <= end; id = nextTimer()) {
            now_ = t_[id].expiry;                  // jump straight to the next expiry
            std::cout << "T=" << now_ << " fire " << id << '\n';
            if (t_[id].period) arm(id, now_ + t_[id].period);
            else t_[id].armed = false;
        }
        now_ = end;
    }
    std::uint64_t now() const { return now_; }
};

int main() {
    TimerService ts;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "start") {
            int id;
            std::uint64_t d, p;
            std::cin >> id >> d >> p;
            ts.start(id, d, p);
        } else if (cmd == "cancel") {
            int id;
            std::cin >> id;
            ts.cancel(id);
        } else if (cmd == "tick") {
            std::uint64_t n;
            std::cin >> n;
            ts.tick(n);
        } else if (cmd == "now") {
            std::cout << "T=" << ts.now() << '\n';
        }
    }
}
```

```hint
Give every arming a global sequence number. The next timer to fire is the armed one with the smallest
`(expiry, sequence)`. With 16 timers, a linear scan is fine; an RTOS would keep a sorted (delta) list.
```

```hint
Inside `tick`, loop: find the next timer; if it expires after `now + N`, stop; otherwise set `now` to its
expiry, fire it, and re-arm or disarm it. Finally set `now = old now + N`.
```

```stdin
start 1 5 0
start 2 3 4
tick 12
now
```

```expected
T=3 fire 2
T=5 fire 1
T=7 fire 2
T=11 fire 2
T=12
```

```stdin
start 0 2 2
start 1 2 0
start 2 4 0
tick 4
cancel 0
tick 10
now
```

```expected hidden
T=2 fire 0
T=2 fire 1
T=4 fire 2
T=4 fire 0
T=14
```

```stdin
start 3 1000000000000 0
start 4 999999999999 1
tick 1000000000000
start 3 1 0
start 3 5 0
cancel 4
tick 4
tick 1
cancel 9
tick 1000000000000
now
```

```expected hidden
T=999999999999 fire 4
T=1000000000000 fire 3
T=1000000000000 fire 4
T=1000000000005 fire 3
T=2000000000005
```

```stdin
start 0 7 7
start 1 7 7
tick 21
start 0 1 7
tick 7
```

```expected hidden
T=7 fire 0
T=7 fire 1
T=14 fire 0
T=14 fire 1
T=21 fire 0
T=21 fire 1
T=22 fire 0
T=28 fire 1
```
:::

:::exercise Telemetry bit packer {hard}
A radio link sends telemetry as a dense bit stream: fields of arbitrary width (1 to 32 bits) are packed
**MSB first**, one after another, with no padding between fields; the last byte is padded with zero bits.

- `pack W:V W:V ...`: pack each value `V` (decimal, unsigned) into `W` bits. If a value doesn't fit in
  its width, print `overflow at field K` (K is 0-based) and nothing else for this line. Otherwise print
  the bytes as uppercase hex with no spaces (`-` if there are no bits).
- `unpack HEX W W ...`: read fields of the given widths from the hex string (two digits per byte) and
  print the values separated by spaces. If the data has fewer bits than the widths need, print `short`.

**Input:** one command per line, at most 64 fields per line. Values must be handled for all widths up
to 32, including `32:4294967295`.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        std::cout << (cmd == "pack" ? "-" : "short") << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

class BitWriter {
    std::vector<std::uint8_t> bytes_;
    std::size_t bits_ = 0;

public:
    void put(std::uint32_t value, unsigned width) {
        for (unsigned i = width; i-- > 0;) {            // MSB of the field first
            if (bits_ % 8 == 0) bytes_.push_back(0);
            if ((value >> i) & 1u) bytes_.back() |= static_cast<std::uint8_t>(0x80u >> (bits_ % 8));
            ++bits_;
        }
    }
    const std::vector<std::uint8_t>& bytes() const { return bytes_; }
};

class BitReader {
    const std::vector<std::uint8_t>& bytes_;
    std::size_t pos_ = 0;

public:
    explicit BitReader(const std::vector<std::uint8_t>& b) : bytes_(b) {}
    bool get(unsigned width, std::uint32_t& out) {
        if (bytes_.size() * 8 - pos_ < width) return false;
        std::uint32_t v = 0;
        for (unsigned i = 0; i < width; ++i, ++pos_) {
            unsigned bit = (bytes_[pos_ / 8] >> (7 - pos_ % 8)) & 1u;
            v = (v << 1) | bit;
        }
        out = v;
        return true;
    }
};

bool fits(std::uint64_t v, unsigned w) { return w >= 64 || v < (std::uint64_t{1} << w); }

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, tok;
        in >> cmd;
        if (cmd == "pack") {
            BitWriter w;
            int k = 0;
            bool ok = true;
            while (in >> tok) {
                std::size_t colon = tok.find(':');
                unsigned width = static_cast<unsigned>(std::stoul(tok.substr(0, colon)));
                std::uint64_t v = std::stoull(tok.substr(colon + 1));
                if (!fits(v, width)) {
                    std::cout << "overflow at field " << k << '\n';
                    ok = false;
                    break;
                }
                w.put(static_cast<std::uint32_t>(v), width);
                ++k;
            }
            if (!ok) continue;
            if (w.bytes().empty()) std::cout << '-';
            for (auto b : w.bytes()) {
                char buf[3];
                std::snprintf(buf, sizeof buf, "%02X", b);
                std::cout << buf;
            }
            std::cout << '\n';
        } else {
            std::string hex;
            in >> hex;
            std::vector<std::uint8_t> bytes;
            for (std::size_t i = 0; i + 1 < hex.size(); i += 2)
                bytes.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
            BitReader r(bytes);
            std::vector<std::uint32_t> vals;
            unsigned width;
            bool ok = true;
            while (in >> width) {
                std::uint32_t v;
                if (!r.get(width, v)) { ok = false; break; }
                vals.push_back(v);
            }
            if (!ok) { std::cout << "short\n"; continue; }
            for (std::size_t i = 0; i < vals.size(); ++i) std::cout << (i ? " " : "") << vals[i];
            std::cout << '\n';
        }
    }
}
```

```hint
Track a bit position. Writing bit `b` at position `p` sets `0x80 >> (p % 8)` in byte `p / 8`. Loop over
the field's bits from `width - 1` down to 0.
```

```hint
Overflow check: `v < (1 << w)` needs a 64-bit shift for `w = 32` (or a special case).
```

```stdin
pack 3:5 5:17
pack 4:15 4:0 8:255 1:1
unpack B1 3 5
unpack F0FF80 4 4 8 1
pack 3:8
```

```expected
B1
F0FF80
5 17
15 0 255 1
overflow at field 0
```

```stdin
pack
pack 32:4294967295 1:1
pack 1:0 32:2863311530 7:127
unpack FFFFFFFF80 32 1
unpack 55 2 2 2 2 1
unpack 7FFFFFFF 1 31
pack 12:4095 12:0 12:2748
pack 16:65535 16:65536
```

```expected hidden
-
FFFFFFFF80
555555557F
4294967295 1
short
0 2147483647
FFF000ABC0
overflow at field 1
```

```stdin
unpack 00 9
unpack 00 8
pack 1:1 1:0 1:1 1:0 1:1 1:0 1:1 1:0 1:1
unpack AA80 1 1 1 1 1 1 1 1 1 7
```

```expected hidden
short
0
AA80
1 0 1 0 1 0 1 0 1 0
```
:::

:::exercise Elevator controller {hard}
Simulate one elevator in a building with floors `0..F-1` (`F <= 64`). It starts idle at floor 0. Time
advances in steps `t = 0, 1, 2, ...`. At each step, in this order:

1. Requests whose time is `t` are added to the pending set (a set of floors; duplicates merge).
2. If the elevator's current floor is pending, it opens its doors: remove the floor from the pending set,
   print `t=T open F`, and the step ends.
3. Otherwise, if nothing is pending, the elevator is idle (direction none) and the step ends.
4. Otherwise choose the direction (SCAN): if moving up and some pending floor is above, keep going up; if
   moving down and some pending floor is below, keep going down; if moving but nothing is ahead,
   reverse; if idle, head toward the **nearest** pending floor (on a tie, go up). Then move one floor in
   that direction.

The simulation ends at the first step after the last request has been added in which nothing is pending
(step 3 of that step). Print `done at T` for that step.

**Input:** `F N`, then `N` requests `T FLOOR`, sorted by time (`T <= 10^6`, `N <= 1000`).

```cpp starter
#include <iostream>

int main() {
    int floors, n;
    std::cin >> floors >> n;
    // TODO
    std::cout << "done at 0\n";
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <vector>

enum class Dir { None, Up, Down };

int main() {
    int floors, n;
    std::cin >> floors >> n;
    std::vector<std::pair<long, int>> req(static_cast<std::size_t>(n));
    for (auto& r : req) std::cin >> r.first >> r.second;

    std::uint64_t pending = 0;
    int cur = 0;
    Dir dir = Dir::None;
    std::size_t next = 0;
    auto above = [&] { return cur + 1 < 64 && (pending >> (cur + 1)) != 0; };
    auto below = [&] { return (pending & ((std::uint64_t{1} << cur) - 1)) != 0; };

    for (long t = 0;; ++t) {
        while (next < req.size() && req[next].first == t) pending |= std::uint64_t{1} << req[next++].second;
        if (pending & (std::uint64_t{1} << cur)) {
            pending &= ~(std::uint64_t{1} << cur);
            std::cout << "t=" << t << " open " << cur << '\n';
            continue;
        }
        if (!pending) {
            dir = Dir::None;
            if (next == req.size()) {
                std::cout << "done at " << t << '\n';
                return 0;
            }
            continue;
        }
        if (dir == Dir::Up && !above()) dir = Dir::Down;
        else if (dir == Dir::Down && !below()) dir = Dir::Up;
        else if (dir == Dir::None) {
            int up = -1, down = -1;
            for (int f = cur + 1; f < floors; ++f)
                if (pending >> f & 1u) { up = f - cur; break; }
            for (int f = cur - 1; f >= 0; --f)
                if (pending >> f & 1u) { down = cur - f; break; }
            dir = (up >= 0 && (down < 0 || up <= down)) ? Dir::Up : Dir::Down;
        }
        cur += dir == Dir::Up ? 1 : -1;
    }
}
```

```hint
A 64-bit mask is a perfect pending set: "any pending floor above `cur`" is `(pending >> (cur + 1)) != 0`
and "below" is `(pending & ((1 << cur) - 1)) != 0` (in 64-bit arithmetic).
```

```hint
Careful with `cur + 1 == 64`: shifting a 64-bit value by 64 is undefined.
```

```stdin
10 3
0 5
1 2
2 8
```

```expected
t=2 open 2
t=6 open 5
t=10 open 8
done at 11
```

```stdin
6 4
0 0
0 3
3 1
3 5
```

```expected hidden
t=0 open 0
t=4 open 3
t=7 open 5
t=12 open 1
done at 13
```

```stdin
64 5
0 63
10 0
10 62
100 4
100 4
```

```expected hidden
t=62 open 62
t=64 open 63
t=124 open 4
t=129 open 0
done at 130
```

```stdin
8 3
2 4
2 2
2 6
```

```expected hidden
t=4 open 2
t=7 open 4
t=10 open 6
done at 11
```
:::

## Predict the output

:::quiz
A ring buffer uses `std::uint8_t` free-running indices to save RAM. What does this print?

```cpp
std::uint8_t head = 3, tail = 250;   // head has wrapped past 255
std::cout << (head - tail) << ' ' << +static_cast<std::uint8_t>(head - tail) << '\n';
```

- [ ] `9 9`
- [x] `-247 9`
- [ ] `9 -247`
- [ ] `253 9`

Both operands are promoted to `int` before subtracting, so the raw difference is -247. Only after
converting back to `uint8_t` do you get the modular size 9. A `size()` that returns `head - tail` as
`std::size_t` would report a gigantic size: cast the difference back to the index type.
:::

:::quiz
What does this print?

```cpp
std::uint8_t reg = 0x0F;
if (~reg == 0xF0) std::cout << "A"; else std::cout << "B";
std::uint8_t inv = ~reg;
std::cout << (inv == 0xF0 ? "C" : "D") << '\n';
```

- [ ] `AC`
- [x] `BC`
- [ ] `AD`
- [ ] `BD`

`~reg` is computed on the promoted `int`: `0xFFFFFFF0`, which is not `0xF0`. Storing it in a `uint8_t`
truncates to `0xF0`. GCC warns about the first comparison with `-Wall`
("comparison of promoted bitwise complement of an unsigned value with constant").
:::
