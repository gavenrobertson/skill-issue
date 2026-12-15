---
title: "Hardware, Interrupts and Drivers: Challenges"
summary: Interview-length problems on simulated hardware - a 4x4 keypad scanner with ghosting detection and debouncing, a quadrature encoder decoder, a battery monitor with averaging, hysteresis and sensor-fault detection, and a software PWM generator that drives pins through a set/reset register.
---

These are the take-home and 45-minute on-site problems of an embedded interview. Each models one piece of
hardware precisely: read the rules twice, get the simple cases right, then go after the edge cases. Aim for
30 to 40 minutes each, talking through your design as if someone were listening.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint64_t a = 1u << 31;
    std::uint64_t b = (1u << 31) << 1;
    std::uint64_t c = std::uint64_t{1} << 32;
    std::cout << std::hex << a << ' ' << b << ' ' << c << '\n';
}
```

- [ ] `80000000 100000000 100000000`
- [x] `80000000 0 100000000`
- [ ] `80000000 0 0`
- [ ] It's undefined behaviour

The shifts in `a` and `b` happen in 32-bit `unsigned` **before** the result is widened, so `b`'s bit falls
off the top (well-defined for unsigned). Only `c` shifts a 64-bit value. Writing `1 << 32` with a 32-bit
operand would be undefined.
:::

:::quiz
What does this print?

```cpp
#include <cstdint>
#include <iostream>
int main() {
    std::uint16_t code = 4095, vref = 3300;
    std::uint16_t product = code * vref;
    std::cout << product / 4096 << ' ' << code * vref / 4096 << '\n';
}
```

- [ ] `3299 3299`
- [x] `3 3299`
- [ ] `0 3299`
- [ ] `3 3`

`code * vref` is computed in `int` (13513500), but storing it in a `std::uint16_t` keeps it modulo 65536:
13084, and `13084 / 4096 = 3`. The second expression never narrows. Size your intermediates for the product.
:::

## Problems

:::exercise Keypad scanner with ghosting {hard}
Scan a 4x4 matrix keypad without diodes, detect ghosting, and debounce every key.

```text
      col0 col1 col2 col3
row0   1    2    3    A
row1   4    5    6    B
row2   7    8    9    C
row3   *    0    #    D
```

**Hardware:** columns are inputs with pull-ups; the scanner drives one row low at a time (the others are
released). A pressed key connects its row to its column. Current flows through any chain of pressed keys, so
when row `r` is driven low, column `c` reads low exactly when `r` and `c` are **connected** through pressed
keys (possibly via other rows and columns). The key at `(r, c)` then **appears** pressed.

**Input:** the first line is `keypad debounce N` (`N >= 1`). Each following line is one scan tick (ticks
numbered from 0): the labels of the keys physically pressed during that tick, separated by spaces, or `-` for
none.

**Each tick:**

1. Compute the set of keys that appear pressed.
2. If the apparent set contains a rectangle (two different rows and two different columns whose four keys all
   appear pressed), the scan is ambiguous: print `T ghost` and skip the rest of this tick.
3. Otherwise feed every key's apparent state to its own counter debouncer: each key starts released with count
   0; a state equal to the stable state resets the count; otherwise the count increases and, at `N`, the stable
   state flips and the count resets.

**Output:** per flip, `T press K` or `T release K`, in row-major key order within a tick; then
`presses P ghosts G`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int n;
    std::cin >> w >> w >> n;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
    std::cout << "presses 0 ghosts 0\n";
}
```

```cpp solution
#include <array>
#include <iostream>
#include <numeric>
#include <sstream>
#include <string>

const char* kLabels[4][4] = {{"1", "2", "3", "A"}, {"4", "5", "6", "B"}, {"7", "8", "9", "C"}, {"*", "0", "#", "D"}};

struct Dsu {
    std::array<int, 8> p;
    Dsu() { std::iota(p.begin(), p.end(), 0); }
    int find(int x) { return p[x] == x ? x : p[x] = find(p[x]); }
    void unite(int a, int b) { p[find(a)] = find(b); }
};

int main() {
    std::string w;
    int n;
    std::cin >> w >> w >> n;
    std::string line;
    std::getline(std::cin, line);
    bool stable[4][4] = {};
    int count[4][4] = {};
    long tick = 0, presses = 0, ghosts = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string k;
        bool phys[4][4] = {};
        while (in >> k)
            for (int r = 0; r < 4; ++r)
                for (int c = 0; c < 4; ++c)
                    if (k == kLabels[r][c]) phys[r][c] = true;
        Dsu d;                                    // nodes 0..3 rows, 4..7 columns
        for (int r = 0; r < 4; ++r)
            for (int c = 0; c < 4; ++c)
                if (phys[r][c]) d.unite(r, 4 + c);
        bool seen[4][4];
        for (int r = 0; r < 4; ++r)
            for (int c = 0; c < 4; ++c) seen[r][c] = d.find(r) == d.find(4 + c);
        bool ghost = false;
        for (int r1 = 0; r1 < 4; ++r1)
            for (int r2 = r1 + 1; r2 < 4; ++r2)
                for (int c1 = 0; c1 < 4; ++c1)
                    for (int c2 = c1 + 1; c2 < 4; ++c2)
                        if (seen[r1][c1] && seen[r1][c2] && seen[r2][c1] && seen[r2][c2]) ghost = true;
        if (ghost) {
            std::cout << tick << " ghost\n";
            ++ghosts;
        } else {
            for (int r = 0; r < 4; ++r)
                for (int c = 0; c < 4; ++c) {
                    if (seen[r][c] == stable[r][c]) {
                        count[r][c] = 0;
                        continue;
                    }
                    if (++count[r][c] < n) continue;
                    stable[r][c] = seen[r][c];
                    count[r][c] = 0;
                    if (stable[r][c]) ++presses;
                    std::cout << tick << (stable[r][c] ? " press " : " release ") << kLabels[r][c] << '\n';
                }
        }
        ++tick;
    }
    std::cout << "presses " << presses << " ghosts " << ghosts << '\n';
}
```

```hint
Treat the 4 rows and 4 columns as 8 nodes of a graph and each pressed key as an edge. "Row `r` pulls column
`c` low" is then "`r` and `c` are in the same connected component": a tiny union-find or a BFS does it.
```

```hint
Two pressed keys in the same row, or in the same column, never create a ghost. You need three keys at three
corners of a rectangle; the fourth corner appears pressed too.
```

```stdin
keypad debounce 2
5
5
5
-
-
1 2
1 2 4
1 2 4
1
-
-
```

```expected
1 press 5
4 release 5
6 ghost
7 ghost
8 press 1
10 release 1
presses 2 ghosts 2
```

```stdin
keypad debounce 1
1 5 9 D
-
* #
1 6 B
```

```expected
0 press 1
0 press 5
0 press 9
0 press D
1 release 1
1 release 5
1 release 9
1 release D
2 press *
2 press #
3 press 1
3 press 6
3 press B
3 release *
3 release #
presses 9 ghosts 0
```

```stdin
keypad debounce 3
A
A
A
A 2 B
A
-
A
A
-
-
-
```

```expected hidden
2 press A
3 ghost
10 release A
presses 1 ghosts 1
```
:::

:::exercise Quadrature encoder decoder {hard}
Decode a rotary encoder from sampled A/B signals: count steps in both directions, detect invalid transitions
and report detent clicks.

**Input:** the first line is `encoder K`: `K >= 1` counts per detent. Each following line is a sample
`T AB`, where `AB` is the two-character state of the channels (`00`, `01`, `11` or `10`) at time `T`.

**Decoding:** the states in clockwise order are `00 -> 01 -> 11 -> 10 -> 00`. The first sample only sets the
initial state. For every later sample, compare with the previous state:

- same state: nothing happens;
- one step clockwise: position `+1`; one step counter-clockwise: position `-1`;
- both channels changed (two steps): print `T error`, the position doesn't change, and the new state is
  still taken as the current state.

Position starts at 0. The **detent** is `floor(position / K)` (rounded towards negative infinity). Whenever it
changes, print `T cw` if it increased or `T ccw` if it decreased.

**Output:** the lines above, then `position P detent D errors E`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int k;
    std::cin >> w >> k;
    long t;
    std::string ab;
    while (std::cin >> t >> ab) {
    }
    std::cout << "position 0 detent 0 errors 0\n";
}
```

```cpp solution
#include <iostream>
#include <string>

long floor_div(long a, long b) {
    long q = a / b;
    if ((a % b != 0) && ((a < 0) != (b < 0))) --q;
    return q;
}

int index_of(const std::string& ab) {
    if (ab == "00") return 0;
    if (ab == "01") return 1;
    if (ab == "11") return 2;
    return 3;                                         // "10"
}

int main() {
    std::string w;
    long k;
    std::cin >> w >> k;
    long t;
    std::string ab;
    int state = -1;
    long pos = 0, detent = 0, errors = 0;
    while (std::cin >> t >> ab) {
        int s = index_of(ab);
        if (state < 0) {
            state = s;
            continue;
        }
        int diff = (s - state + 4) % 4;
        state = s;
        if (diff == 0) continue;
        if (diff == 2) {
            std::cout << t << " error\n";
            ++errors;
            continue;
        }
        pos += diff == 1 ? 1 : -1;
        long d = floor_div(pos, k);
        if (d != detent) {
            std::cout << t << (d > detent ? " cw" : " ccw") << '\n';
            detent = d;
        }
    }
    std::cout << "position " << pos << " detent " << detent << " errors " << errors << '\n';
}
```

```hint
Map the four states to indices 0..3 in clockwise order. Then `(new - old + 4) % 4` is 0 (no move), 1
(clockwise), 3 (counter-clockwise) or 2 (invalid).
```

```hint
C++ integer division truncates toward zero: `-1 / 4` is `0`, but the floor is `-1`. Adjust when the remainder
is non-zero and the signs differ.
```

```stdin
encoder 4
0 00
1 01
2 11
3 10
4 00
5 01
6 00
7 10
8 11
```

```expected
4 cw
7 ccw
position 2 detent 0 errors 0
```

```stdin
encoder 2
0 11
1 00
2 10
3 00
4 10
5 00
6 01
7 01
```

```expected
1 error
2 ccw
3 cw
4 ccw
5 cw
position 1 detent 0 errors 1
```

```stdin
encoder 1
0 01
1 11
2 01
3 11
4 10
5 01
6 00
7 10
8 11
9 01
10 00
```

```expected hidden
1 cw
2 ccw
3 cw
4 cw
5 error
6 ccw
7 ccw
8 ccw
9 ccw
10 ccw
position -3 detent -3 errors 1
```
:::

:::exercise Battery monitor {hard}
Turn raw ADC samples of a battery into a debounced status with averaging, hysteresis and sensor-fault
detection, the way a power-management task would.

**Input:** the first line is `monitor vref V divider D low L high H critical C` (millivolts, and the divider
factor `D`: battery voltage = ADC voltage times `D`; `C < L < H`). Each following line is one 12-bit ADC code
(0..4095); samples are numbered from 0.

**Per sample `T`:**

1. **Fault detection.** A code of exactly 0 or 4095 is **invalid** (open or shorted sensor). If the monitor is
   not in `FAULT` and this is the 3rd invalid sample in a row, print `T FAULT` and enter `FAULT`. While in
   `FAULT`, count valid samples in a row; at the 3rd, print `T recovered`, set the state to `OK` and clear the
   averaging window. Invalid samples are never added to the window.
2. **Averaging.** Add a valid sample to the window of the last 4 valid samples (the oldest drops out). The
   battery voltage is `avg * V * D / 4096` with `avg` the integer mean (rounded down) of the window, in integer
   arithmetic.
3. **State machine** (only if not in `FAULT`, and only once the window holds 4 samples), with `mV` from step 2:
   - `OK`: if `mV < C` go to `CRITICAL`, else if `mV < L` go to `LOW`;
   - `LOW`: if `mV < C` go to `CRITICAL`, else if `mV >= H` go to `OK`;
   - `CRITICAL`: if `mV >= H` go to `OK`, else if `mV >= L` go to `LOW`.

   Print `T STATE mV` on every state change in this step.

The initial state is `OK` with an empty window.

**Output:** the lines above, then `final STATE` followed by ` mV` with the last computed battery voltage, or
` -` if none has been computed since the window was last cleared (or ever).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    long vref, div, low, high, crit;
    std::cin >> w >> w >> vref >> w >> div >> w >> low >> w >> high >> w >> crit;
    long code;
    while (std::cin >> code) {
    }
    std::cout << "final OK -\n";
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <numeric>
#include <string>

int main() {
    std::string w;
    long vref, div, low, high, crit;
    std::cin >> w >> w >> vref >> w >> div >> w >> low >> w >> high >> w >> crit;
    std::string state = "OK";
    std::deque<long> window;
    long invalidRun = 0, validRun = 0, lastMv = -1, t = 0, code;
    while (std::cin >> code) {
        bool valid = code != 0 && code != 4095;
        if (state != "FAULT") {
            invalidRun = valid ? 0 : invalidRun + 1;
            if (invalidRun == 3) {
                std::cout << t << " FAULT\n";
                state = "FAULT";
                validRun = 0;
            }
        } else {
            validRun = valid ? validRun + 1 : 0;
            if (validRun == 3) {
                std::cout << t << " recovered\n";
                state = "OK";
                window.clear();
                lastMv = -1;
                invalidRun = 0;
            }
        }
        if (valid) {
            window.push_back(code);
            if (window.size() > 4) window.pop_front();
            long avg = std::accumulate(window.begin(), window.end(), 0L) / static_cast<long>(window.size());
            lastMv = avg * vref * div / 4096;
        }
        if (state != "FAULT" && valid && window.size() == 4) {
            std::string next = state;
            if (state == "OK") next = lastMv < crit ? "CRITICAL" : lastMv < low ? "LOW" : "OK";
            else if (state == "LOW") next = lastMv < crit ? "CRITICAL" : lastMv >= high ? "OK" : "LOW";
            else if (state == "CRITICAL") next = lastMv >= high ? "OK" : lastMv >= low ? "LOW" : "CRITICAL";
            if (next != state) {
                state = next;
                std::cout << t << ' ' << state << ' ' << lastMv << '\n';
            }
        }
        ++t;
    }
    std::cout << "final " << state << ' ';
    if (lastMv < 0) std::cout << "-\n";
    else std::cout << lastMv << '\n';
}
```

```hint
Keep the three concerns separate: a fault detector with its own run counters, a moving-average window, and
the state machine. Each sample goes through them in that order.
```

```hint
The window must be full before the state machine runs, so a freshly cleared window (after `recovered`) needs
four new valid samples first. That stops a single early sample from flipping the state.
```

```stdin
monitor vref 3300 divider 2 low 3500 high 3700 critical 3300
2400
2400
2300
2200
2100
2100
2100
2000
2000
2300
2400
2400
2400
```

```expected
6 LOW 3424
12 OK 3826
final OK 3826
```

```stdin
monitor vref 3300 divider 2 low 3500 high 3700 critical 3300
2400
0
0
4095
2400
2400
2400
1900
1900
1900
1900
```

```expected
3 FAULT
6 recovered
9 CRITICAL 3262
final CRITICAL 3061
```

```stdin
monitor vref 3000 divider 3 low 3400 high 3600 critical 3000
1600
1600
1600
1300
4095
4095
4095
4095
1700
0
1700
1700
1700
1700
1700
1700
1700
```

```expected hidden
3 LOW 3350
6 FAULT
12 recovered
final OK 3735
```
:::

:::exercise Software PWM through BSRR {hard}
Generate PWM on ordinary GPIO pins from a periodic timer interrupt, writing only to a set/reset register, with
glitch-free duty-cycle updates.

**Input:** the first line is `softpwm period P pins N` (`P >= 1`, `1 <= N <= 16`). Then lines in time order:

- `T duty PIN V`: set the **shadow** duty of pin `PIN` (`0 <= PIN < N`) to `V` (`0 <= V <= P`), before tick
  `T` is processed.
- `run E`: the last line; simulate ticks `0 .. E-1`.

**Each tick `t`:** the counter is `c = t % P`. When `c == 0`, every pin's active duty is loaded from its shadow
value (so a change never takes effect in the middle of a period). Each pin should be high exactly when
`c < active duty`. All pins start low with duty 0.

The ISR writes one value to a 32-bit `BSRR` per tick: bit `n` for every pin that must go from low to high,
bit `n + 16` for every pin that must go from high to low. If no pin changes, it writes nothing.

**Output:** per write, `t 0xXXXXXXXX` (8 uppercase hex digits); then `writes W high H`, where `H` is the total
number of (pin, tick) pairs during which a pin was high.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    int p, n;
    std::cin >> w >> w >> p >> w >> n;
    std::cout << "writes 0 high 0\n";
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string w;
    long p;
    int n;
    std::cin >> w >> w >> p >> w >> n;
    std::vector<long> shadow(n, 0), active(n, 0);
    std::vector<bool> out(n, false);
    long writes = 0, high = 0, t = 0;
    auto runUntil = [&](long end) {
        for (; t < end; ++t) {
            long c = t % p;
            if (c == 0) active = shadow;
            std::uint32_t bsrr = 0;
            for (int i = 0; i < n; ++i) {
                bool want = c < active[i];
                if (want && !out[i]) bsrr |= 1u << i;
                if (!want && out[i]) bsrr |= 1u << (i + 16);
                out[i] = want;
                if (want) ++high;
            }
            if (bsrr) {
                ++writes;
                std::cout << t << " 0x" << std::hex << std::uppercase << std::setw(8) << std::setfill('0') << bsrr
                          << std::dec << std::setfill(' ') << '\n';
            }
        }
    };
    std::string first;
    while (std::cin >> first) {
        if (first == "run") {
            long e;
            std::cin >> e;
            runUntil(e);
            break;
        }
        long when = std::stol(first);
        int pin;
        long v;
        std::cin >> w >> pin >> v;
        runUntil(when);
        shadow[pin] = v;
    }
    std::cout << "writes " << writes << " high " << high << '\n';
}
```

```hint
Process ticks lazily: before applying a command at time `T`, simulate every tick before `T`. Then the
"shadow, loaded at `c == 0`" rule is just one assignment at the top of the tick.
```

```hint
Build the BSRR word from the **changes** only: compare each pin's wanted level with its current output. With
duty 0 a pin never rises; with duty `P` it never falls once it's high.
```

```stdin
softpwm period 4 pins 2
0 duty 0 2
0 duty 1 1
run 8
```

```expected
0 0x00000003
1 0x00020000
2 0x00010000
4 0x00000003
5 0x00020000
6 0x00010000
writes 6 high 6
```

```stdin
softpwm period 5 pins 3
0 duty 0 5
0 duty 2 3
3 duty 2 0
7 duty 1 2
run 15
```

```expected
0 0x00000005
3 0x00040000
10 0x00000002
12 0x00020000
writes 4 high 20
```

```stdin
softpwm period 1 pins 16
0 duty 15 1
2 duty 0 1
3 duty 15 0
run 5
```

```expected hidden
0 0x00008000
2 0x00000001
3 0x80000000
writes 3 high 6
```
:::
