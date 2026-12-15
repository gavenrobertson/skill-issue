---
title: "Mock Interview Gauntlet: Challenges"
summary: Four interview-length problems from the gauntlet's employers - a trapezoidal motion profile generator, an XMODEM-CRC firmware upload receiver, a linker memory budget analyzer, and an NVIC preemption and tail-chaining simulator - plus two predict-the-output traps about unsigned time math and integer promotion.
---

The last set of the gauntlet. Each problem is the kind of "small real program" a final-round
interviewer hands you with 30-40 minutes on the clock: a precise spec, several edge cases, and domain
knowledge the spec only hints at. Practice them that way: read the whole spec, write your list of edge
cases and questions first, then code, then test with your own inputs before running the given tests.

**Budget: 35 minutes per problem.**

:::exercise Trapezoidal motion profile {hard}
A stepper or servo axis moves `D` steps. Each tick, the controller picks a velocity `v` (steps per
tick) and the axis moves `v` steps. The velocity may change by at most `A` per tick and never exceed
`VMAX`. The axis must stop exactly at `D` without overshooting.

Define the braking distance `B(v)` as the distance covered *after* the current tick when slowing down
by `A` per tick: `B(v) = (v - A) + (v - 2A) + ...`, summing only the positive terms (`B(v) = 0` when
`v <= A`).

With `R` the remaining distance (in absolute value) and `v` the previous tick's velocity (0 at the
start), each tick while `R > 0`:

1. Try the candidates `min(v + A, VMAX)`, then `v`, then `v - A`, in that order; pick the first `u` with
   `u >= 1` and `u + B(u) <= R`.
2. If none qualifies, use `u = min(R, VMAX)` (the final creep).
3. Move `u` steps: `R -= u`, `v = u`.

**Input:** lines `move D VMAX A` (`D` may be negative: the profile is the same with negated
velocities; `|D|` up to `10^9`).

**Output:** per line, `move D: ticks=<N> peak=<P> profile <v>x<n> <v>x<n> ...`, where the profile is
the run-length encoding of the per-tick velocities (signed like `D`) and `peak` is the largest speed,
signed like `D`. For `D = 0`: `ticks=0 peak=0 profile -`. If `VMAX <= 0` or `A <= 0`, print
`move D: error: bad limits`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        // TODO
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

using i64 = std::int64_t;

// Distance covered while braking from v to 0 after this tick: (v-A) + (v-2A) + ... (> 0 terms).
i64 brakeDistance(i64 v, i64 a) {
    if (v <= a) return 0;
    i64 k = (v - 1) / a;
    return k * v - a * k * (k + 1) / 2;
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        i64 d, vmax, a;
        std::cin >> d >> vmax >> a;
        std::cout << "move " << d << ":";
        if (vmax <= 0 || a <= 0) {
            std::cout << " error: bad limits\n";
            continue;
        }
        const i64 sign = d < 0 ? -1 : 1;
        i64 remaining = d * sign, v = 0, ticks = 0, peak = 0;
        std::vector<std::pair<i64, i64>> profile;   // (velocity, run length)
        while (remaining > 0) {
            i64 u = 0;
            for (i64 c : {std::min(v + a, vmax), v, v - a}) {
                if (c >= 1 && c + brakeDistance(c, a) <= remaining) { u = c; break; }
            }
            if (u == 0) u = std::min(remaining, vmax);   // final creep: never overshoot
            v = u;
            remaining -= v;
            ++ticks;
            peak = std::max(peak, v);
            if (!profile.empty() && profile.back().first == v) ++profile.back().second;
            else profile.push_back({v, 1});
        }
        std::cout << " ticks=" << ticks << " peak=" << peak * sign << " profile";
        if (profile.empty()) std::cout << " -";
        for (auto& [vel, n] : profile) std::cout << ' ' << vel * sign << 'x' << n;
        std::cout << '\n';
    }
}
```

```hint
`B(v)` has a closed form: with `k = (v - 1) / A` positive terms, `B(v) = k*v - A*k*(k+1)/2`. Use 64-bit
integers: at `|D| = 10^9` intermediate products are large, and a loop-based `B` would be too slow.
```

```stdin
move 100 10 2
move 10 10 2
move -57 8 3
```

```expected
move 100: ticks=14 peak=10 profile 2x1 4x1 6x1 8x1 10x6 8x1 6x1 4x1 2x1
move 10: ticks=4 peak=4 profile 2x1 4x1 2x2
move -57: ticks=10 peak=-8 profile -3x1 -6x1 -8x5 -5x1 -2x1 -1x1
```

```stdin
move 0 5 1
move 1 5 1
move 7 100 100
move 5 0 1
move -3 2 4
move 1000 20 1
```

```expected hidden
move 0: ticks=0 peak=0 profile -
move 1: ticks=1 peak=1 profile 1x1
move 7: ticks=1 peak=7 profile 7x1
move 5: error: bad limits
move -3: ticks=2 peak=-2 profile -2x1 -1x1
move 1000: ticks=69 peak=20 profile 1x1 2x1 3x1 4x1 5x1 6x1 7x1 8x1 9x1 10x1 11x1 12x1 13x1 14x1 15x1 16x1 17x1 18x1 19x1 20x31 19x1 18x1 17x1 16x1 15x1 14x1 13x1 12x1 11x1 10x1 9x1 8x1 7x1 6x1 5x1 4x1 3x1 2x1 1x1
```

```stdin
move 1000000000 50000 1000
move -999999 7 7
move 23 4 3
move 2 1 1
```

```expected hidden
move 1000000000: ticks=20049 peak=50000 profile 1000x1 2000x1 3000x1 4000x1 5000x1 6000x1 7000x1 8000x1 9000x1 10000x1 11000x1 12000x1 13000x1 14000x1 15000x1 16000x1 17000x1 18000x1 19000x1 20000x1 21000x1 22000x1 23000x1 24000x1 25000x1 26000x1 27000x1 28000x1 29000x1 30000x1 31000x1 32000x1 33000x1 34000x1 35000x1 36000x1 37000x1 38000x1 39000x1 40000x1 41000x1 42000x1 43000x1 44000x1 45000x1 46000x1 47000x1 48000x1 49000x1 50000x19951 49000x1 48000x1 47000x1 46000x1 45000x1 44000x1 43000x1 42000x1 41000x1 40000x1 39000x1 38000x1 37000x1 36000x1 35000x1 34000x1 33000x1 32000x1 31000x1 30000x1 29000x1 28000x1 27000x1 26000x1 25000x1 24000x1 23000x1 22000x1 21000x1 20000x1 19000x1 18000x1 17000x1 16000x1 15000x1 14000x1 13000x1 12000x1 11000x1 10000x1 9000x1 8000x1 7000x1 6000x1 5000x1 4000x1 3000x1 2000x1 1000x1
move -999999: ticks=142857 peak=-7 profile -7x142857
move 23: ticks=9 peak=4 profile 3x1 4x4 1x4
move 2: ticks=2 peak=1 profile 1x2
```
:::

:::exercise XMODEM-CRC upload receiver {hard}
A bootloader receives firmware over a serial line with a simplified XMODEM-CRC protocol using 8-byte
blocks. Each input line is one thing the receiver sees:

- A packet: 13 hex bytes `01 BLK NBLK D0..D7 CRCHI CRCLO`. `01` is SOH, `BLK` the block number,
  `NBLK` its one's complement (`BLK + NBLK == 0xFF` modulo 256), then 8 data bytes, then the
  CRC-16/XMODEM (polynomial `0x1021`, initial value 0, no reflection, no final XOR) of the 8 data bytes,
  high byte first.
- `TIMEOUT`: nothing arrived in time.
- `EOT`: end of transmission.

**Rules**, checked in this order for a packet line:

1. Not exactly 13 bytes: `NAK length`. First byte not `01`: `NAK header`. Complement wrong:
   `NAK complement`. CRC wrong: `NAK crc`. `TIMEOUT` prints `NAK timeout`. Each of these is an error;
   after **10 consecutive** errors print `CAN too many errors` and abort.
2. A valid packet resets the consecutive error count. The first expected block is 1, and block numbers
   wrap from 255 to 0. If `BLK` is the expected block: store the data, print `blk <BLK> ACK`. If it's the
   previous block (the sender didn't get our ACK and resent): print `dup <BLK> ACK` and don't store.
   Anything else: `CAN sequence` and abort.
3. `EOT`: remove trailing `0x1A` (SUB padding) bytes from the received data, print `EOT ACK`, then
   `received <N> bytes crc=0xHHHH` with the CRC-16/XMODEM of all the data (4 uppercase hex digits), and
   finish.

On abort, print `aborted after <N> bytes` (data stored so far) and finish. Lines after the end are
ignored. If the input ends before `EOT` or an abort: `incomplete after <N> bytes`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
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

std::uint16_t crc16Xmodem(const std::uint8_t* p, std::size_t n, std::uint16_t crc = 0) {
    for (std::size_t i = 0; i < n; ++i) {
        crc ^= static_cast<std::uint16_t>(p[i] << 8);
        for (int b = 0; b < 8; ++b)
            crc = (crc & 0x8000) ? static_cast<std::uint16_t>((crc << 1) ^ 0x1021) : static_cast<std::uint16_t>(crc << 1);
    }
    return crc;
}

class Receiver {
    std::vector<std::uint8_t> data_;
    std::uint8_t expected_ = 1;
    int errors_ = 0;   // consecutive
    bool finished_ = false;

    void nak(const char* why) {
        std::cout << "NAK " << why << '\n';
        if (++errors_ >= 10) {
            std::cout << "CAN too many errors\n";
            abort();
        }
    }
    void abort() {
        std::cout << "aborted after " << data_.size() << " bytes\n";
        finished_ = true;
    }

public:
    bool finished() const { return finished_; }

    void line(const std::string& l) {
        std::istringstream in(l);
        std::string first;
        if (!(in >> first)) return;
        if (first == "TIMEOUT") return nak("timeout");
        if (first == "EOT") {
            while (!data_.empty() && data_.back() == 0x1A) data_.pop_back();   // strip SUB padding
            char buf[64];
            std::snprintf(buf, sizeof buf, "received %zu bytes crc=0x%04X", data_.size(),
                          static_cast<unsigned>(crc16Xmodem(data_.data(), data_.size())));
            std::cout << "EOT ACK\n" << buf << '\n';
            finished_ = true;
            return;
        }
        std::vector<std::uint8_t> p;
        p.push_back(static_cast<std::uint8_t>(std::stoul(first, nullptr, 16)));
        std::string tok;
        while (in >> tok) p.push_back(static_cast<std::uint8_t>(std::stoul(tok, nullptr, 16)));
        if (p.size() != 13) return nak("length");
        if (p[0] != 0x01) return nak("header");
        if (static_cast<std::uint8_t>(p[1] + p[2]) != 0xFF) return nak("complement");
        std::uint16_t crc = static_cast<std::uint16_t>(p[11] << 8 | p[12]);
        if (crc16Xmodem(&p[3], 8) != crc) return nak("crc");
        errors_ = 0;
        std::uint8_t blk = p[1];
        if (blk == expected_) {
            data_.insert(data_.end(), p.begin() + 3, p.begin() + 11);
            std::cout << "blk " << unsigned(blk) << " ACK\n";
            ++expected_;
        } else if (blk == static_cast<std::uint8_t>(expected_ - 1)) {
            std::cout << "dup " << unsigned(blk) << " ACK\n";   // our ACK was lost: re-ACK, don't store
        } else {
            std::cout << "CAN sequence\n";
            abort();
        }
    }
    void eof() {
        if (!finished_) std::cout << "incomplete after " << data_.size() << " bytes\n";
    }
};

int main() {
    Receiver r;
    std::string l;
    while (!r.finished() && std::getline(std::cin, l)) r.line(l);
    r.eof();
}
```

```hint
CRC-16/XMODEM, bitwise: `crc ^= byte << 8;` then 8 times: if the top bit is set,
`crc = (crc << 1) ^ 0x1021`, else `crc <<= 1`, keeping 16 bits. The check value for the ASCII string
`123456789` is `0x31C3`; test your function with it.
```

```hint
Keep the expected block as a `std::uint8_t`, so `expected + 1` and `expected - 1` wrap naturally after a
cast back to 8 bits.
```

```stdin
01 01 FE 48 65 6C 6C 6F 2C 20 62 D0 22
01 02 FD 6F 6F 74 6C 6F 61 64 65 66 C8
01 02 FD 6F 6F 74 6C 6F 61 64 65 66 C9
TIMEOUT
01 03 FC 72 21 1A 1A 1A 1A 1A 1A 9F 22
01 03 FC 72 21 1A 1A 1A 1A 1A 1A 9F 22
EOT
```

```expected
blk 1 ACK
NAK crc
blk 2 ACK
NAK timeout
blk 3 ACK
dup 3 ACK
EOT ACK
received 18 bytes crc=0xD0B2
```

```stdin
01 01 FE 30 31 32 33 34 35 36 37 C0 0A
01 02 FE 38 39 3A 3B 3C 3D 3E 3F 66 D1
01 02 FD 38 39 3A 3B 3C 3D 3E 3F 66 D1
02 03 FC 40 41 42 43 44 45 46 47 40 CE
01 03 FC 40 41 42 43 44 45 46 47 40
01 03 FC 40 41 42 43 44 45 46 47 40 CE
01 04 FB 48 49 4A 4B 4C 4D 4E 4F E6 15
01 05 FA 50 51 52 53 54 55 56 57 1D 59
01 07 F8 7A 7A 1A 1A 1A 1A 1A 1A 20 40
EOT
```

```expected hidden
blk 1 ACK
NAK complement
blk 2 ACK
NAK header
NAK length
blk 3 ACK
blk 4 ACK
blk 5 ACK
CAN sequence
aborted after 40 bytes
```

```stdin
01 01 FE 41 42 43 44 45 46 47 48 10 D1
TIMEOUT
TIMEOUT
TIMEOUT
TIMEOUT
01 02 FD 78 1A 1A 1A 1A 1A 1A 1A 1C FD
01 02 FD 78 1A 1A 1A 1A 1A 1A 1A 1C FD
01 02 FD 78 1A 1A 1A 1A 1A 1A 1A 1C FD
01 02 FD 78 1A 1A 1A 1A 1A 1A 1A 1C FD
01 02 FD 78 1A 1A 1A 1A 1A 1A 1A 1C FD
01 02 FD 49 4A 1A 1A 1A 1A 1A 1A F7 64
TIMEOUT
TIMEOUT
TIMEOUT
TIMEOUT
TIMEOUT
TIMEOUT
TIMEOUT
TIMEOUT
TIMEOUT
01 03 FC 4B 1A 1A 1A 1A 1A 1A 1A 92 55
TIMEOUT
TIMEOUT
TIMEOUT
01 04 00 4C 1A 1A 1A 1A 1A 1A 1A 55 4D
01 04 00 4C 1A 1A 1A 1A 1A 1A 1A 55 4D
01 04 00 4C 1A 1A 1A 1A 1A 1A 1A 55 4D
01 04 00 4C 1A 1A 1A 1A 1A 1A 1A 55 4D
01 04 00 4C 1A 1A 1A 1A 1A 1A 1A 55 4D
01 04 00 4C 1A 1A 1A 1A 1A 1A 1A 55 4D
01 04 00 4C 1A 1A 1A 1A 1A 1A 1A 55 4D
01 04 FB 4C 1A 1A 1A 1A 1A 1A 1A 55 4D
EOT
```

```expected hidden
blk 1 ACK
NAK timeout
NAK timeout
NAK timeout
NAK timeout
NAK crc
NAK crc
NAK crc
NAK crc
NAK crc
blk 2 ACK
NAK timeout
NAK timeout
NAK timeout
NAK timeout
NAK timeout
NAK timeout
NAK timeout
NAK timeout
NAK timeout
blk 3 ACK
NAK timeout
NAK timeout
NAK timeout
NAK complement
NAK complement
NAK complement
NAK complement
NAK complement
NAK complement
NAK complement
CAN too many errors
aborted after 24 bytes
```

```stdin
01 01 FE 07 08 09 0A 0B 0C 0D 0E A6 15
01 02 FD 0E 0F 10 11 12 13 14 15 C1 A8
01 03 FC 15 16 17 18 19 1A 1B 1C 57 A0
01 04 FB 1C 1D 1E 1F 20 21 22 23 F8 CB
01 05 FA 23 24 25 26 27 28 29 2A DF 47
01 06 F9 2A 2B 2C 2D 2E 2F 30 31 C4 EC
01 07 F8 31 32 33 34 35 36 37 38 90 15
01 08 F7 38 39 3A 3B 3C 3D 3E 3F 66 D1
01 09 F6 3F 40 41 42 43 44 45 46 D6 BF
01 0A F5 46 47 48 49 4A 4B 4C 4D 56 56
01 0B F4 4D 4E 4F 50 51 52 53 54 87 4D
01 0C F3 54 55 56 57 58 59 5A 5B E2 E7
01 0D F2 5B 5C 5D 5E 5F 60 61 62 0F 3B
01 0E F1 62 63 64 65 66 67 68 69 15 08
01 0F F0 69 6A 6B 6C 6D 6E 6F 70 1F 15
01 10 EF 70 71 72 73 74 75 76 77 A6 77
01 11 EE 77 78 79 7A 7B 7C 7D 7E 26 D1
01 12 ED 7E 7F 80 81 82 83 84 85 38 1F
01 13 EC 85 86 87 88 89 8A 8B 8C C6 CD
01 14 EB 8C 8D 8E 8F 90 91 92 93 FA AA
01 15 EA 93 94 95 96 97 98 99 9A F5 04
01 16 E9 9A 9B 9C 9D 9E 9F A0 A1 CC 2B
01 17 E8 A1 A2 A3 A4 A5 A6 A7 A8 01 78
01 18 E7 A8 A9 AA AB AC AD AE AF F7 BC
01 19 E6 AF B0 B1 B2 B3 B4 B5 B6 17 39
01 1A E5 B6 B7 B8 B9 BA BB BC BD 1A 68
01 1B E4 BD BE BF C0 C1 C2 C3 C4 77 9A
01 1C E3 C4 C5 C6 C7 C8 C9 CA CB 73 8A
01 1D E2 CB CC CD CE CF D0 D1 D2 3A 14
01 1E E1 D2 D3 D4 D5 D6 D7 D8 D9 3F 4B
01 1F E0 D9 DA DB DC DD DE DF E0 11 34
01 20 DF E0 E1 E2 E3 E4 E5 E6 E7 37 1A
01 21 DE E7 E8 E9 EA EB EC ED EE B7 BC
01 22 DD EE EF F0 F1 F2 F3 F4 F5 D0 01
01 23 DC F5 F6 F7 F8 F9 FA FB FC 46 09
01 24 DB FC FD FE FF 00 01 02 03 B3 29
01 25 DA 03 04 05 06 07 08 09 0A 64 69
01 26 D9 0A 0B 0C 0D 0E 0F 10 11 7F C2
01 27 D8 11 12 13 14 15 16 17 18 2B 3B
01 28 D7 18 19 1A 1B 1C 1D 1E 1F DD FF
01 29 D6 1F 20 21 22 23 24 25 26 FD 3C
01 2A D5 26 27 28 29 2A 2B 2C 2D 8B 05
01 2B D4 2D 2E 2F 30 31 32 33 34 5A 1E
01 2C D3 34 35 36 37 38 39 3A 3B 3F B4
01 2D D2 3B 3C 3D 3E 3F 40 41 42 8A CD
01 2E D1 42 43 44 45 46 47 48 49 AE 26
01 2F D0 49 4A 4B 4C 4D 4E 4F 50 A4 3B
01 30 CF 50 51 52 53 54 55 56 57 1D 59
01 31 CE 57 58 59 5A 5B 5C 5D 5E 9D FF
01 32 CD 5E 5F 60 61 62 63 64 65 54 F2
01 33 CC 65 66 67 68 69 6A 6B 6C D7 64
01 34 CB 6C 6D 6E 6F 70 71 72 73 EB 03
01 35 CA 73 74 75 76 77 78 79 7A E4 AD
01 36 C9 7A 7B 7C 7D 7E 7F 80 81 12 9A
01 37 C8 81 82 83 84 85 86 87 88 BA 56
01 38 C7 88 89 8A 8B 8C 8D 8E 8F 4C 92
01 39 C6 8F 90 91 92 93 94 95 96 AC 17
01 3A C5 96 97 98 99 9A 9B 9C 9D A1 46
01 3B C4 9D 9E 9F A0 A1 A2 A3 A4 EB E5
01 3C C3 A4 A5 A6 A7 A8 A9 AA AB AE D9
01 3D C2 AB AC AD AE AF B0 B1 B2 E7 47
01 3E C1 B2 B3 B4 B5 B6 B7 B8 B9 E2 18
01 3F C0 B9 BA BB BC BD BE BF C0 84 A3
01 40 BF C0 C1 C2 C3 C4 C5 C6 C7 8C 34
01 41 BE C7 C8 C9 CA CB CC CD CE 0C 92
01 42 BD CE CF D0 D1 D2 D3 D4 D5 6B 2F
01 43 BC D5 D6 D7 D8 D9 DA DB DC FD 27
01 44 BB DC DD DE DF E0 E1 E2 E3 52 4C
01 45 BA E3 E4 E5 E6 E7 E8 E9 EA 75 C0
01 46 B9 EA EB EC ED EE EF F0 F1 6E 6B
01 47 B8 F1 F2 F3 F4 F5 F6 F7 F8 3A 92
01 48 B7 F8 F9 FA FB FC FD FE FF CC 56
01 49 B6 FF 00 01 02 03 04 05 06 4D 43
01 4A B5 06 07 08 09 0A 0B 0C 0D 30 2B
01 4B B4 0D 0E 0F 10 11 12 13 14 E1 30
01 4C B3 14 15 16 17 18 19 1A 1B 84 9A
01 4D B2 1B 1C 1D 1E 1F 20 21 22 69 46
01 4E B1 22 23 24 25 26 27 28 29 73 75
01 4F B0 29 2A 2B 2C 2D 2E 2F 30 79 68
01 50 AF 30 31 32 33 34 35 36 37 C0 0A
01 51 AE 37 38 39 3A 3B 3C 3D 3E 40 AC
01 52 AD 3E 3F 40 41 42 43 44 45 C4 E0
01 53 AC 45 46 47 48 49 4A 4B 4C 6C 4A
01 54 AB 4C 4D 4E 4F 50 51 52 53 50 2D
01 55 AA 53 54 55 56 57 58 59 5A 5F 83
01 56 A9 5A 5B 5C 5D 5E 5F 60 61 66 AC
01 57 A8 61 62 63 64 65 66 67 68 AB FF
01 58 A7 68 69 6A 6B 6C 6D 6E 6F 5D 3B
01 59 A6 6F 70 71 72 73 74 75 76 BD BE
01 5A A5 76 77 78 79 7A 7B 7C 7D B0 EF
01 5B A4 7D 7E 7F 80 81 82 83 84 93 BF
01 5C A3 84 85 86 87 88 89 8A 8B 15 F7
01 5D A2 8B 8C 8D 8E 8F 90 91 92 5C 69
01 5E A1 92 93 94 95 96 97 98 99 59 36
01 5F A0 99 9A 9B 9C 9D 9E 9F A0 77 49
01 60 9F A0 A1 A2 A3 A4 A5 A6 A7 51 67
01 61 9E A7 A8 A9 AA AB AC AD AE D1 C1
01 62 9D AE AF B0 B1 B2 B3 B4 B5 B6 7C
01 63 9C B5 B6 B7 B8 B9 BA BB BC 20 74
01 64 9B BC BD BE BF C0 C1 C2 C3 B9 26
01 65 9A C3 C4 C5 C6 C7 C8 C9 CA CE EE
01 66 99 CA CB CC CD CE CF D0 D1 D5 45
01 67 98 D1 D2 D3 D4 D5 D6 D7 D8 81 BC
01 68 97 D8 D9 DA DB DC DD DE DF 77 78
01 69 96 DF E0 E1 E2 E3 E4 E5 E6 57 BB
01 6A 95 E6 E7 E8 E9 EA EB EC ED 21 82
01 6B 94 ED EE EF F0 F1 F2 F3 F4 F0 99
01 6C 93 F4 F5 F6 F7 F8 F9 FA FB 95 33
01 6D 92 FB FC FD FE FF 00 01 02 91 00
01 6E 91 02 03 04 05 06 07 08 09 C8 5B
01 6F 90 09 0A 0B 0C 0D 0E 0F 10 C2 46
01 70 8F 10 11 12 13 14 15 16 17 7B 24
01 71 8E 17 18 19 1A 1B 1C 1D 1E FB 82
01 72 8D 1E 1F 20 21 22 23 24 25 32 8F
01 73 8C 25 26 27 28 29 2A 2B 2C B1 19
01 74 8B 2C 2D 2E 2F 30 31 32 33 8D 7E
01 75 8A 33 34 35 36 37 38 39 3A 82 D0
01 76 89 3A 3B 3C 3D 3E 3F 40 41 FE F7
01 77 88 41 42 43 44 45 46 47 48 10 D1
01 78 87 48 49 4A 4B 4C 4D 4E 4F E6 15
01 79 86 4F 50 51 52 53 54 55 56 06 90
01 7A 85 56 57 58 59 5A 5B 5C 5D 0B C1
01 7B 84 5D 5E 5F 60 61 62 63 64 41 62
01 7C 83 64 65 66 67 68 69 6A 6B 04 5E
01 7D 82 6B 6C 6D 6E 6F 70 71 72 4D C0
01 7E 81 72 73 74 75 76 77 78 79 48 9F
01 7F 80 79 7A 7B 7C 7D 7E 7F 80 BF AC
01 80 7F 80 81 82 83 84 85 86 87 EA 49
01 81 7E 87 88 89 8A 8B 8C 8D 8E 6A EF
01 82 7D 8E 8F 90 91 92 93 94 95 0D 52
01 83 7C 95 96 97 98 99 9A 9B 9C 9B 5A
01 84 7B 9C 9D 9E 9F A0 A1 A2 A3 34 31
01 85 7A A3 A4 A5 A6 A7 A8 A9 AA 13 BD
01 86 79 AA AB AC AD AE AF B0 B1 08 16
01 87 78 B1 B2 B3 B4 B5 B6 B7 B8 5C EF
01 88 77 B8 B9 BA BB BC BD BE BF AA 2B
01 89 76 BF C0 C1 C2 C3 C4 C5 C6 1A 45
01 8A 75 C6 C7 C8 C9 CA CB CC CD 9A AC
01 8B 74 CD CE CF D0 D1 D2 D3 D4 4B B7
01 8C 73 D4 D5 D6 D7 D8 D9 DA DB 2E 1D
01 8D 72 DB DC DD DE DF E0 E1 E2 C3 C1
01 8E 71 E2 E3 E4 E5 E6 E7 E8 E9 D9 F2
01 8F 70 E9 EA EB EC ED EE EF F0 D3 EF
01 90 6F F0 F1 F2 F3 F4 F5 F6 F7 6A 8D
01 91 6E F7 F8 F9 FA FB FC FD FE EA 2B
01 92 6D FE FF 00 01 02 03 04 05 F4 E5
01 93 6C 05 06 07 08 09 0A 0B 0C 0A 37
01 94 6B 0C 0D 0E 0F 10 11 12 13 36 50
01 95 6A 13 14 15 16 17 18 19 1A 39 FE
01 96 69 1A 1B 1C 1D 1E 1F 20 21 00 D1
01 97 68 21 22 23 24 25 26 27 28 CD 82
01 98 67 28 29 2A 2B 2C 2D 2E 2F 3B 46
01 99 66 2F 30 31 32 33 34 35 36 DB C3
01 9A 65 36 37 38 39 3A 3B 3C 3D D6 92
01 9B 64 3D 3E 3F 40 41 42 43 44 BB 60
01 9C 63 44 45 46 47 48 49 4A 4B BF 70
01 9D 62 4B 4C 4D 4E 4F 50 51 52 F6 EE
01 9E 61 52 53 54 55 56 57 58 59 F3 B1
01 9F 60 59 5A 5B 5C 5D 5E 5F 60 DD CE
01 A0 5F 60 61 62 63 64 65 66 67 FB E0
01 A1 5E 67 68 69 6A 6B 6C 6D 6E 7B 46
01 A2 5D 6E 6F 70 71 72 73 74 75 1C FB
01 A3 5C 75 76 77 78 79 7A 7B 7C 8A F3
01 A4 5B 7C 7D 7E 7F 80 81 82 83 7F D3
01 A5 5A 83 84 85 86 87 88 89 8A A8 93
01 A6 59 8A 8B 8C 8D 8E 8F 90 91 B3 38
01 A7 58 91 92 93 94 95 96 97 98 E7 C1
01 A8 57 98 99 9A 9B 9C 9D 9E 9F 11 05
01 A9 56 9F A0 A1 A2 A3 A4 A5 A6 31 C6
01 AA 55 A6 A7 A8 A9 AA AB AC AD 47 FF
01 AB 54 AD AE AF B0 B1 B2 B3 B4 96 E4
01 AC 53 B4 B5 B6 B7 B8 B9 BA BB F3 4E
01 AD 52 BB BC BD BE BF C0 C1 C2 46 37
01 AE 51 C2 C3 C4 C5 C6 C7 C8 C9 62 DC
01 AF 50 C9 CA CB CC CD CE CF D0 68 C1
01 B0 4F D0 D1 D2 D3 D4 D5 D6 D7 D1 A3
01 B1 4E D7 D8 D9 DA DB DC DD DE 51 05
01 B2 4D DE DF E0 E1 E2 E3 E4 E5 98 08
01 B3 4C E5 E6 E7 E8 E9 EA EB EC 1B 9E
01 B4 4B EC ED EE EF F0 F1 F2 F3 27 F9
01 B5 4A F3 F4 F5 F6 F7 F8 F9 FA 28 57
01 B6 49 FA FB FC FD FE FF 00 01 DE 60
01 B7 48 01 02 03 04 05 06 07 08 76 AC
01 B8 47 08 09 0A 0B 0C 0D 0E 0F 80 68
01 B9 46 0F 10 11 12 13 14 15 16 60 ED
01 BA 45 16 17 18 19 1A 1B 1C 1D 6D BC
01 BB 44 1D 1E 1F 20 21 22 23 24 27 1F
01 BC 43 24 25 26 27 28 29 2A 2B 62 23
01 BD 42 2B 2C 2D 2E 2F 30 31 32 2B BD
01 BE 41 32 33 34 35 36 37 38 39 2E E2
01 BF 40 39 3A 3B 3C 3D 3E 3F 40 48 59
01 C0 3F 40 41 42 43 44 45 46 47 40 CE
01 C1 3E 47 48 49 4A 4B 4C 4D 4E C0 68
01 C2 3D 4E 4F 50 51 52 53 54 55 A7 D5
01 C3 3C 55 56 57 58 59 5A 5B 5C 31 DD
01 C4 3B 5C 5D 5E 5F 60 61 62 63 9E B6
01 C5 3A 63 64 65 66 67 68 69 6A B9 3A
01 C6 39 6A 6B 6C 6D 6E 6F 70 71 A2 91
01 C7 38 71 72 73 74 75 76 77 78 F6 68
01 C8 37 78 79 7A 7B 7C 7D 7E 7F 00 AC
01 C9 36 7F 80 81 82 83 84 85 86 81 B9
01 CA 35 86 87 88 89 8A 8B 8C 8D FC D1
01 CB 34 8D 8E 8F 90 91 92 93 94 2D CA
01 CC 33 94 95 96 97 98 99 9A 9B 48 60
01 CD 32 9B 9C 9D 9E 9F A0 A1 A2 A5 BC
01 CE 31 A2 A3 A4 A5 A6 A7 A8 A9 BF 8F
01 CF 30 A9 AA AB AC AD AE AF B0 B5 92
01 D0 2F B0 B1 B2 B3 B4 B5 B6 B7 0C F0
01 D1 2E B7 B8 B9 BA BB BC BD BE 8C 56
01 D2 2D BE BF C0 C1 C2 C3 C4 C5 08 1A
01 D3 2C C5 C6 C7 C8 C9 CA CB CC A0 B0
01 D4 2B CC CD CE CF D0 D1 D2 D3 9C D7
01 D5 2A D3 D4 D5 D6 D7 D8 D9 DA 93 79
01 D6 29 DA DB DC DD DE DF E0 E1 AA 56
01 D7 28 E1 E2 E3 E4 E5 E6 E7 E8 67 05
01 D8 27 E8 E9 EA EB EC ED EE EF 91 C1
01 D9 26 EF F0 F1 F2 F3 F4 F5 F6 71 44
01 DA 25 F6 F7 F8 F9 FA FB FC FD 7C 15
01 DB 24 FD FE FF 00 01 02 03 04 5F 45
01 DC 23 04 05 06 07 08 09 0A 0B D9 0D
01 DD 22 0B 0C 0D 0E 0F 10 11 12 90 93
01 DE 21 12 13 14 15 16 17 18 19 95 CC
01 DF 20 19 1A 1B 1C 1D 1E 1F 20 BB B3
01 E0 1F 20 21 22 23 24 25 26 27 9D 9D
01 E1 1E 27 28 29 2A 2B 2C 2D 2E 1D 3B
01 E2 1D 2E 2F 30 31 32 33 34 35 7A 86
01 E3 1C 35 36 37 38 39 3A 3B 3C EC 8E
01 E4 1B 3C 3D 3E 3F 40 41 42 43 75 DC
01 E5 1A 43 44 45 46 47 48 49 4A 02 14
01 E6 19 4A 4B 4C 4D 4E 4F 50 51 19 BF
01 E7 18 51 52 53 54 55 56 57 58 4D 46
01 E8 17 58 59 5A 5B 5C 5D 5E 5F BB 82
01 E9 16 5F 60 61 62 63 64 65 66 9B 41
01 EA 15 66 67 68 69 6A 6B 6C 6D ED 78
01 EB 14 6D 6E 6F 70 71 72 73 74 3C 63
01 EC 13 74 75 76 77 78 79 7A 7B 59 C9
01 ED 12 7B 7C 7D 7E 7F 80 81 82 5D FA
01 EE 11 82 83 84 85 86 87 88 89 04 A1
01 EF 10 89 8A 8B 8C 8D 8E 8F 90 0E BC
01 F0 0F 90 91 92 93 94 95 96 97 B7 DE
01 F1 0E 97 98 99 9A 9B 9C 9D 9E 37 78
01 F2 0D 9E 9F A0 A1 A2 A3 A4 A5 FE 75
01 F3 0C A5 A6 A7 A8 A9 AA AB AC 7D E3
01 F4 0B AC AD AE AF B0 B1 B2 B3 41 84
01 F5 0A B3 B4 B5 B6 B7 B8 B9 BA 4E 2A
01 F6 09 BA BB BC BD BE BF C0 C1 32 0D
01 F7 08 C1 C2 C3 C4 C5 C6 C7 C8 DC 2B
01 F8 07 C8 C9 CA CB CC CD CE CF 2A EF
01 F9 06 CF D0 D1 D2 D3 D4 D5 D6 CA 6A
01 FA 05 D6 D7 D8 D9 DA DB DC DD C7 3B
01 FB 04 DD DE DF E0 E1 E2 E3 E4 8D 98
01 FC 03 E4 E5 E6 E7 E8 E9 EA EB C8 A4
01 FD 02 EB EC ED EE EF F0 F1 F2 81 3A
01 FE 01 F2 F3 F4 F5 F6 F7 F8 F9 84 65
01 FF 00 F9 FA FB FC FD FE FF 00 73 56
01 00 FF 00 01 02 03 04 05 06 07 26 B3
01 01 FE 07 08 09 0A 0B 0C 0D 0E A6 15
01 01 FE 07 08 09 0A 0B 0C 0D 0E A6 15
01 02 FD 1A 1A 65 6E 64 1A 1A 1A EA D2
EOT
01 03 FC 6C 61 74 65 1A 1A 1A 1A 46 AF
```

```expected hidden
blk 1 ACK
blk 2 ACK
blk 3 ACK
blk 4 ACK
blk 5 ACK
blk 6 ACK
blk 7 ACK
blk 8 ACK
blk 9 ACK
blk 10 ACK
blk 11 ACK
blk 12 ACK
blk 13 ACK
blk 14 ACK
blk 15 ACK
blk 16 ACK
blk 17 ACK
blk 18 ACK
blk 19 ACK
blk 20 ACK
blk 21 ACK
blk 22 ACK
blk 23 ACK
blk 24 ACK
blk 25 ACK
blk 26 ACK
blk 27 ACK
blk 28 ACK
blk 29 ACK
blk 30 ACK
blk 31 ACK
blk 32 ACK
blk 33 ACK
blk 34 ACK
blk 35 ACK
blk 36 ACK
blk 37 ACK
blk 38 ACK
blk 39 ACK
blk 40 ACK
blk 41 ACK
blk 42 ACK
blk 43 ACK
blk 44 ACK
blk 45 ACK
blk 46 ACK
blk 47 ACK
blk 48 ACK
blk 49 ACK
blk 50 ACK
blk 51 ACK
blk 52 ACK
blk 53 ACK
blk 54 ACK
blk 55 ACK
blk 56 ACK
blk 57 ACK
blk 58 ACK
blk 59 ACK
blk 60 ACK
blk 61 ACK
blk 62 ACK
blk 63 ACK
blk 64 ACK
blk 65 ACK
blk 66 ACK
blk 67 ACK
blk 68 ACK
blk 69 ACK
blk 70 ACK
blk 71 ACK
blk 72 ACK
blk 73 ACK
blk 74 ACK
blk 75 ACK
blk 76 ACK
blk 77 ACK
blk 78 ACK
blk 79 ACK
blk 80 ACK
blk 81 ACK
blk 82 ACK
blk 83 ACK
blk 84 ACK
blk 85 ACK
blk 86 ACK
blk 87 ACK
blk 88 ACK
blk 89 ACK
blk 90 ACK
blk 91 ACK
blk 92 ACK
blk 93 ACK
blk 94 ACK
blk 95 ACK
blk 96 ACK
blk 97 ACK
blk 98 ACK
blk 99 ACK
blk 100 ACK
blk 101 ACK
blk 102 ACK
blk 103 ACK
blk 104 ACK
blk 105 ACK
blk 106 ACK
blk 107 ACK
blk 108 ACK
blk 109 ACK
blk 110 ACK
blk 111 ACK
blk 112 ACK
blk 113 ACK
blk 114 ACK
blk 115 ACK
blk 116 ACK
blk 117 ACK
blk 118 ACK
blk 119 ACK
blk 120 ACK
blk 121 ACK
blk 122 ACK
blk 123 ACK
blk 124 ACK
blk 125 ACK
blk 126 ACK
blk 127 ACK
blk 128 ACK
blk 129 ACK
blk 130 ACK
blk 131 ACK
blk 132 ACK
blk 133 ACK
blk 134 ACK
blk 135 ACK
blk 136 ACK
blk 137 ACK
blk 138 ACK
blk 139 ACK
blk 140 ACK
blk 141 ACK
blk 142 ACK
blk 143 ACK
blk 144 ACK
blk 145 ACK
blk 146 ACK
blk 147 ACK
blk 148 ACK
blk 149 ACK
blk 150 ACK
blk 151 ACK
blk 152 ACK
blk 153 ACK
blk 154 ACK
blk 155 ACK
blk 156 ACK
blk 157 ACK
blk 158 ACK
blk 159 ACK
blk 160 ACK
blk 161 ACK
blk 162 ACK
blk 163 ACK
blk 164 ACK
blk 165 ACK
blk 166 ACK
blk 167 ACK
blk 168 ACK
blk 169 ACK
blk 170 ACK
blk 171 ACK
blk 172 ACK
blk 173 ACK
blk 174 ACK
blk 175 ACK
blk 176 ACK
blk 177 ACK
blk 178 ACK
blk 179 ACK
blk 180 ACK
blk 181 ACK
blk 182 ACK
blk 183 ACK
blk 184 ACK
blk 185 ACK
blk 186 ACK
blk 187 ACK
blk 188 ACK
blk 189 ACK
blk 190 ACK
blk 191 ACK
blk 192 ACK
blk 193 ACK
blk 194 ACK
blk 195 ACK
blk 196 ACK
blk 197 ACK
blk 198 ACK
blk 199 ACK
blk 200 ACK
blk 201 ACK
blk 202 ACK
blk 203 ACK
blk 204 ACK
blk 205 ACK
blk 206 ACK
blk 207 ACK
blk 208 ACK
blk 209 ACK
blk 210 ACK
blk 211 ACK
blk 212 ACK
blk 213 ACK
blk 214 ACK
blk 215 ACK
blk 216 ACK
blk 217 ACK
blk 218 ACK
blk 219 ACK
blk 220 ACK
blk 221 ACK
blk 222 ACK
blk 223 ACK
blk 224 ACK
blk 225 ACK
blk 226 ACK
blk 227 ACK
blk 228 ACK
blk 229 ACK
blk 230 ACK
blk 231 ACK
blk 232 ACK
blk 233 ACK
blk 234 ACK
blk 235 ACK
blk 236 ACK
blk 237 ACK
blk 238 ACK
blk 239 ACK
blk 240 ACK
blk 241 ACK
blk 242 ACK
blk 243 ACK
blk 244 ACK
blk 245 ACK
blk 246 ACK
blk 247 ACK
blk 248 ACK
blk 249 ACK
blk 250 ACK
blk 251 ACK
blk 252 ACK
blk 253 ACK
blk 254 ACK
blk 255 ACK
blk 0 ACK
blk 1 ACK
dup 1 ACK
blk 2 ACK
EOT ACK
received 2061 bytes crc=0x1E94
```
:::

:::exercise Linker memory budget {hard}
Write the placement part of a linker, to check a firmware's memory budget before it's built.

**Input lines**, processed in order:

- `region NAME ORIGIN LENGTH`: a memory region. `ORIGIN` is hex (no `0x`); `LENGTH` is decimal bytes,
  or decimal followed by `K` (times 1024). Each region has a location counter starting at `ORIGIN`.
- `section NAME SIZE ALIGN VMA_REGION [LMA_REGION]`: `SIZE` decimal or `K`; `ALIGN` decimal. The run
  address `vma` is the VMA region's counter rounded up to `ALIGN`; the counter becomes `vma + SIZE`.
  If an `LMA_REGION` different from the VMA region is given (initialized data that startup code copies,
  like `.data`), the load address `lma` is that region's counter rounded up to `ALIGN`, and that counter
  becomes `lma + SIZE`. Otherwise `lma = vma`.
- `fill NAME ALIGN REGION`: a section that takes all the space left in the region (a heap): `vma` as
  above, size = region end - `vma` (0 if `vma` is at or past the end, in which case the counter is not
  changed).

Errors (print and skip the line): `ALIGN` 0 or not a power of two → `error: NAME: bad alignment A`; a
region name that doesn't exist → `error: NAME: unknown region R` (check the VMA region first).

**Output:** one line per placed section, `NAME vma=0xXXXXXXXX lma=0xXXXXXXXX size=N` (8 uppercase hex
digits), then per region in declaration order `NAME: used U of L bytes (P%)` with `U` = counter -
origin and `P = U * 100 / L` (integer division), or `NAME: used U of L bytes (overflow by X)` if
`U > L`. Alignment padding counts as used.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        // TODO
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

using u64 = std::uint64_t;

struct Region {
    std::string name;
    u64 origin, length, next;
};

u64 alignUp(u64 v, u64 a) { return (v + a - 1) / a * a; }

u64 parseSize(const std::string& s) {
    if (!s.empty() && (s.back() == 'K' || s.back() == 'k')) return std::stoull(s.substr(0, s.size() - 1)) * 1024;
    return std::stoull(s);
}

int main() {
    std::vector<Region> regions;
    std::map<std::string, std::size_t> byName;
    auto find = [&](const std::string& n) -> Region* {
        auto it = byName.find(n);
        return it == byName.end() ? nullptr : &regions[it->second];
    };
    auto print = [](const std::string& name, u64 vma, u64 lma, u64 size) {
        char buf[128];
        std::snprintf(buf, sizeof buf, "%s vma=0x%08llX lma=0x%08llX size=%llu", name.c_str(),
                      static_cast<unsigned long long>(vma), static_cast<unsigned long long>(lma),
                      static_cast<unsigned long long>(size));
        std::cout << buf << '\n';
    };
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, name;
        if (!(in >> kind >> name)) continue;
        if (kind == "region") {
            std::string origin, length;
            in >> origin >> length;
            u64 o = std::stoull(origin, nullptr, 16);
            byName[name] = regions.size();
            regions.push_back({name, o, parseSize(length), o});
            continue;
        }
        std::string vmaName, lmaName;
        u64 size = 0, align = 0;
        if (kind == "section") {
            std::string sz, al;
            in >> sz >> al >> vmaName >> lmaName;
            size = parseSize(sz);
            align = std::stoull(al);
        } else {   // fill NAME ALIGN REGION
            std::string al;
            in >> al >> vmaName;
            align = std::stoull(al);
        }
        if (align == 0 || (align & (align - 1)) != 0) {
            std::cout << "error: " << name << ": bad alignment " << align << '\n';
            continue;
        }
        Region* vr = find(vmaName);
        Region* lr = lmaName.empty() ? vr : find(lmaName);
        if (!vr || !lr) {
            std::cout << "error: " << name << ": unknown region " << (!vr ? vmaName : lmaName) << '\n';
            continue;
        }
        u64 vma = alignUp(vr->next, align);
        if (kind == "fill") {
            u64 end = vr->origin + vr->length;
            size = vma < end ? end - vma : 0;
            if (size) vr->next = vma + size;
            print(name, vma, vma, size);
            continue;
        }
        vr->next = vma + size;
        u64 lma = vma;
        if (lr != vr) {   // initialized data: run address in vr, load image in lr
            lma = alignUp(lr->next, align);
            lr->next = lma + size;
        }
        print(name, vma, lma, size);
    }
    for (auto& r : regions) {
        u64 used = r.next - r.origin;
        std::cout << r.name << ": used " << used << " of " << r.length << " bytes";
        if (used > r.length) std::cout << " (overflow by " << used - r.length << ")\n";
        else std::cout << " (" << used * 100 / r.length << "%)\n";
    }
}
```

```hint
Round up with `(v + a - 1) / a * a`. A power of two has exactly one bit set: `a != 0 && (a & (a - 1)) == 0`.
```

```hint
`.data` uses space in **both** regions: RAM for the variables while running, flash for their initial
values. Forgetting the flash copy is a classic "why is my flash 2 KB fuller than the map says" puzzle.
```

```stdin
region FLASH 08000000 64K
region RAM 20000000 20K
section .isr_vector 392 4 FLASH
section .text 23001 4 FLASH
section .rodata 3100 8 FLASH
section .data 612 4 RAM FLASH
section .bss 4123 4 RAM
section .stack 2K 8 RAM
fill .heap 8 RAM
```

```expected
.isr_vector vma=0x08000000 lma=0x08000000 size=392
.text vma=0x08000188 lma=0x08000188 size=23001
.rodata vma=0x08005B68 lma=0x08005B68 size=3100
.data vma=0x20000000 lma=0x08006784 size=612
.bss vma=0x20000264 lma=0x20000264 size=4123
.stack vma=0x20001280 lma=0x20001280 size=2048
.heap vma=0x20001A80 lma=0x20001A80 size=13696
FLASH: used 27112 of 65536 bytes (41%)
RAM: used 20480 of 20480 bytes (100%)
```

```stdin
region FLASH 00000000 32K
region SRAM 20000000 8K
region CCM 10000000 4K
section .vectors 192 128 FLASH
section .text 30000 4 FLASH
section .rodata 2000 4 FLASH
section .data 1500 8 SRAM FLASH
section .fastcode 700 4 CCM FLASH
section .bss 5000 4 SRAM
section .dma_buf 512 32 SRAM
section .noinit 64 3 SRAM
section .log 100 4 BKPSRAM
fill .heap 8 SRAM
section .stack 1K 8 CCM
fill .spare 1 CCM
```

```expected hidden
.vectors vma=0x00000000 lma=0x00000000 size=192
.text vma=0x000000C0 lma=0x000000C0 size=30000
.rodata vma=0x000075F0 lma=0x000075F0 size=2000
.data vma=0x20000000 lma=0x00007DC0 size=1500
.fastcode vma=0x10000000 lma=0x0000839C size=700
.bss vma=0x200005DC lma=0x200005DC size=5000
.dma_buf vma=0x20001980 lma=0x20001980 size=512
error: .noinit: bad alignment 3
error: .log: unknown region BKPSRAM
.heap vma=0x20001B80 lma=0x20001B80 size=1152
.stack vma=0x100002C0 lma=0x100002C0 size=1024
.spare vma=0x100006C0 lma=0x100006C0 size=2368
FLASH: used 34392 of 32768 bytes (overflow by 1624)
SRAM: used 8192 of 8192 bytes (100%)
CCM: used 4096 of 4096 bytes (100%)
```

```stdin
region ROM 1000 100
region RAM 8000 64
section a 10 1 ROM
section b 1 64 ROM
section c 30 16 RAM ROM
fill heap 16 RAM
fill more 1 RAM
section late 1 1 RAM
fill nothing 4 ROM
section zero 0 4 ROM
```

```expected hidden
a vma=0x00001000 lma=0x00001000 size=10
b vma=0x00001040 lma=0x00001040 size=1
c vma=0x00008000 lma=0x00001050 size=30
heap vma=0x00008020 lma=0x00008020 size=32
more vma=0x00008040 lma=0x00008040 size=0
late vma=0x00008040 lma=0x00008040 size=1
nothing vma=0x00001070 lma=0x00001070 size=0
zero vma=0x00001070 lma=0x00001070 size=0
ROM: used 112 of 100 bytes (overflow by 12)
RAM: used 65 of 64 bytes (overflow by 1)
```
:::

:::exercise NVIC preemption simulator {hard}
Simulate how a Cortex-M style interrupt controller nests and chains handlers, cycle by cycle, to find
worst-case interrupt latency. (This is a simplified model: no late-arrival optimization, and returning
from a handler costs nothing.)

**Input** (any order; the program reads everything, then simulates):

- `irq NAME PRE SUB`: an interrupt with preempt priority `PRE` and sub-priority `SUB` (lower number =
  more urgent).
- `costs E C` (default `12 6`, both `>= 1`): entry cost (stacking) and tail-chaining cost, in cycles.
- `fire T NAME D`: at cycle `T`, `NAME` is requested and its handler needs `D >= 1` cycles.

**Model**, for each cycle `t = 0, 1, 2, ...`:

1. Register the requests of cycle `t` (input order for ties). Each interrupt has one pending bit: a
   request while it's already pending is merged (print `t=<t> lost NAME`). A request while its handler is
   being entered or running sets the pending bit again normally.
2. If an entry sequence finishes at `t`, the handler starts: print
   `t=<t> start NAME latency=<t - request time>` and push it on the active stack.
3. While an entry sequence is in progress, nothing else happens in this cycle.
4. Choose the most urgent pending interrupt (lowest `PRE`, then lowest `SUB`, then declaration order).
   It may run if the active stack is empty or its `PRE` is strictly lower than the innermost active
   handler's `PRE`. If it may run: its pending bit clears and an entry sequence starts at `t`, finishing
   at `t + C` if a handler returned at the end of the previous cycle (print `t=<t> tailchain NAME`),
   otherwise at `t + E` (print `t=<t> preempt OUTER by NAME` if a handler is active). Go to the next
   cycle.
5. Otherwise, if no handler is active: if nothing is pending and no requests remain, print
   `t=<t> idle` and stop; else wait for the next request.
6. Otherwise run one cycle of the innermost handler; if it completes, pop it and print
   `t=<t+1> end NAME`.

Finally print `NAME runs=<handlers started> maxlat=<max latency> lost=<merged requests>` per interrupt
in declaration order.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        // TODO
    }
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <map>
#include <string>
#include <vector>

using Time = std::int64_t;

struct Irq {
    std::string name;
    int pre = 0, sub = 0;
    bool pending = false;
    Time pendTime = 0, pendDuration = 0;   // the latched request
    Time remaining = 0;                     // the active instance
    int runs = 0, lost = 0;
    Time maxLatency = 0;
};

struct Fire {
    Time t;
    int irq;
    Time duration;
};

class Nvic {
    std::vector<Irq> irqs_;
    std::map<std::string, int> index_;
    std::vector<Fire> fires_;
    Time entry_ = 12, tail_ = 6;

    std::vector<int> stack_;     // active handlers, innermost last
    int target_ = -1;            // handler being entered (stacking or tail-chaining)
    Time overheadEnd_ = 0;
    Time targetPendTime_ = 0;    // when the request being entered was raised

    // Most urgent pending: lowest preempt priority, then sub-priority, then declaration order.
    int bestPending() const {
        int best = -1;
        for (int i = 0; i < static_cast<int>(irqs_.size()); ++i) {
            if (!irqs_[i].pending) continue;
            if (best < 0 || irqs_[i].pre < irqs_[best].pre ||
                (irqs_[i].pre == irqs_[best].pre && irqs_[i].sub < irqs_[best].sub))
                best = i;
        }
        return best;
    }
    // Can pending irq b run now, given the active stack?
    bool canPreempt(int b) const { return stack_.empty() || irqs_[b].pre < irqs_[stack_.back()].pre; }

    void beginEntry(int b, Time t, Time cost) {
        irqs_[b].pending = false;   // the pending bit clears when entry begins
        irqs_[b].remaining = irqs_[b].pendDuration;
        target_ = b;
        targetPendTime_ = irqs_[b].pendTime;
        overheadEnd_ = t + cost;
    }

public:
    void addIrq(const std::string& n, int pre, int sub) {
        index_[n] = static_cast<int>(irqs_.size());
        irqs_.push_back({n, pre, sub});
    }
    void addFire(Time t, const std::string& n, Time d) { fires_.push_back({t, index_.at(n), d}); }
    void setCosts(Time e, Time c) { entry_ = e; tail_ = c; }

    void run() {
        std::stable_sort(fires_.begin(), fires_.end(), [](const Fire& a, const Fire& b) { return a.t < b.t; });
        std::size_t nf = 0;
        bool justReturned = false;   // a handler finished at the end of the previous cycle
        for (Time t = 0;; ++t) {
            // 1. new interrupt requests
            while (nf < fires_.size() && fires_[nf].t == t) {
                Irq& q = irqs_[fires_[nf].irq];
                if (q.pending) {
                    ++q.lost;   // one pending bit: a second request before entry is merged
                    std::cout << "t=" << t << " lost " << q.name << '\n';
                } else {
                    q.pending = true;
                    q.pendTime = t;
                    q.pendDuration = fires_[nf].duration;
                }
                ++nf;
            }
            // 2. an entry sequence completes: the handler's first instruction runs now
            if (target_ >= 0 && t == overheadEnd_) {
                Irq& q = irqs_[target_];
                Time lat = t - targetPendTime_;
                q.maxLatency = std::max(q.maxLatency, lat);
                ++q.runs;
                std::cout << "t=" << t << " start " << q.name << " latency=" << lat << '\n';
                stack_.push_back(target_);
                target_ = -1;
            }
            if (target_ >= 0) continue;   // still stacking or tail-chaining
            // 3. take a pending interrupt if it may run
            int b = bestPending();
            if (b >= 0 && canPreempt(b)) {
                if (justReturned) {
                    std::cout << "t=" << t << " tailchain " << irqs_[b].name << '\n';
                    beginEntry(b, t, tail_);
                } else {
                    if (!stack_.empty())
                        std::cout << "t=" << t << " preempt " << irqs_[stack_.back()].name << " by " << irqs_[b].name << '\n';
                    beginEntry(b, t, entry_);
                }
                justReturned = false;
                continue;
            }
            justReturned = false;
            // 4. thread mode: stop, or sleep until the next request
            if (stack_.empty()) {
                if (b < 0 && nf == fires_.size()) {
                    std::cout << "t=" << t << " idle\n";
                    break;
                }
                if (b < 0) t = fires_[nf].t - 1;
                continue;
            }
            // 5. one cycle of the innermost active handler
            Irq& cur = irqs_[stack_.back()];
            if (--cur.remaining > 0) continue;
            stack_.pop_back();
            std::cout << "t=" << t + 1 << " end " << cur.name << '\n';
            justReturned = true;
        }
        for (auto& q : irqs_)
            std::cout << q.name << " runs=" << q.runs << " maxlat=" << q.maxLatency << " lost=" << q.lost << '\n';
    }
};

int main() {
    Nvic n;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "irq") { std::string nm; int p, s; std::cin >> nm >> p >> s; n.addIrq(nm, p, s); }
        else if (cmd == "costs") { Time e, c; std::cin >> e >> c; n.setCosts(e, c); }
        else if (cmd == "fire") { Time t, d; std::string nm; std::cin >> t >> nm >> d; n.addFire(t, nm, d); }
    }
    n.run();
}
```

```hint
State: per interrupt a pending flag, the time and duration of the latched request, and the remaining
cycles of its active instance; globally the active stack, the handler being entered (if any) with its
finish time and request time, and a "returned last cycle" flag for tail-chaining.
```

```hint
Store the request time of the interrupt being entered separately: the same interrupt can be requested
again *during* its entry sequence, and that new request must not change the latency you report.
```

```stdin
irq UART 1 0
irq TIM2 2 0
irq ADC 2 1
costs 12 6
fire 0 TIM2 40
fire 10 UART 15
fire 20 ADC 10
fire 30 TIM2 5
```

```expected
t=12 start TIM2 latency=12
t=12 preempt TIM2 by UART
t=24 start UART latency=14
t=39 end UART
t=79 end TIM2
t=79 tailchain TIM2
t=85 start TIM2 latency=55
t=90 end TIM2
t=90 tailchain ADC
t=96 start ADC latency=76
t=106 end ADC
t=106 idle
UART runs=1 maxlat=14 lost=0
TIM2 runs=2 maxlat=55 lost=0
ADC runs=1 maxlat=76 lost=0
```

```stdin
irq SysTick 3 0
irq CAN 1 0
irq SPI 0 0
irq GPIO 3 1
costs 10 4
fire 100 SysTick 50
fire 115 CAN 20
fire 118 GPIO 5
fire 120 GPIO 5
fire 125 SPI 8
fire 140 CAN 3
fire 400 GPIO 2
fire 401 GPIO 2
fire 405 GPIO 2
```

```expected hidden
t=110 start SysTick latency=10
t=115 preempt SysTick by CAN
t=120 lost GPIO
t=125 start CAN latency=10
t=125 preempt CAN by SPI
t=135 start SPI latency=10
t=143 end SPI
t=163 end CAN
t=163 tailchain CAN
t=167 start CAN latency=27
t=170 end CAN
t=215 end SysTick
t=215 tailchain GPIO
t=219 start GPIO latency=101
t=224 end GPIO
t=405 lost GPIO
t=410 start GPIO latency=10
t=412 end GPIO
t=412 tailchain GPIO
t=416 start GPIO latency=15
t=418 end GPIO
t=418 idle
SysTick runs=1 maxlat=10 lost=0
CAN runs=2 maxlat=27 lost=0
SPI runs=1 maxlat=10 lost=0
GPIO runs=3 maxlat=101 lost=2
```

```stdin
irq A 2 0
irq B 2 0
irq C 1 5
costs 2 1
fire 0 A 3
fire 0 B 3
fire 0 C 1
fire 1 C 1
fire 2 C 1
fire 3 A 4
fire 1000 B 1
```

```expected hidden
t=2 lost C
t=2 start C latency=2
t=3 end C
t=3 lost A
t=3 tailchain C
t=4 start C latency=3
t=5 end C
t=5 tailchain A
t=6 start A latency=6
t=9 end A
t=9 tailchain B
t=10 start B latency=10
t=13 end B
t=1002 start B latency=2
t=1003 end B
t=1003 idle
A runs=1 maxlat=6 lost=1
B runs=2 maxlat=10 lost=0
C runs=2 maxlat=3 lost=1
```
:::

## Predict the output

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>

int main() {
    std::uint32_t start = 0xFFFFFFF0u, now = 5;
    std::cout << (now - start) << ' ' << (now > start) << ' '
              << (static_cast<std::int32_t>(now - start) > 0) << '\n';
}
```

- [x] `21 0 1`
- [ ] `-4294967275 0 1`
- [ ] `21 1 1`
- [ ] `21 0 0`

The tick counter wrapped between `start` and `now`. Unsigned subtraction gives the elapsed time modulo
2^32, `21`, which is right; comparing the raw values (`now > start`) is wrong after a wrap. Casting the
difference to a signed type is the classic "is deadline in the past" idiom, valid while the two times
are less than 2^31 ticks apart.
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>

int main() {
    std::uint16_t a = 0xFFFF;
    std::uint16_t b = a + 1;
    auto c = a + 1;
    auto d = static_cast<std::int16_t>(std::uint16_t(3) - std::uint16_t(5));
    auto e = std::uint16_t(3) - std::uint16_t(5);
    std::cout << b << ' ' << c << ' ' << d << ' ' << e << '\n';
}
```

- [ ] `0 0 -2 65534`
- [x] `0 65536 -2 -2`
- [ ] `65536 65536 -2 65534`
- [ ] `0 65536 65534 65534`

`std::uint16_t` operands are promoted to `int` before arithmetic. `a + 1` is the `int` 65536; storing
it in `b` wraps to 0, but `auto c` keeps the `int`. Likewise `3 - 5` is the `int` -2 (so `e` is -2,
not 65534), and converting it to `std::int16_t` is also -2. This is why `head - tail` on 8-bit or
16-bit ring buffer indices needs a cast back to the index type, and why encoder deltas are computed as
`static_cast<std::int16_t>(static_cast<std::uint16_t>(cur - prev))`.
:::
