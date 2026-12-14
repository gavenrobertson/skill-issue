---
title: Control Loops in Fixed Point
summary: The discrete PID controller as firmware runs it, fixed-point Q formats with correct rescaling, rounding and saturation, integrator windup and how clamping and conditional integration prevent it, derivative on measurement, output limits, and simulating a plant to test it all on the host.
---

A large share of embedded systems exist to **control** something: motor speed, heater temperature, a drone's
attitude, a power supply's output voltage. The workhorse is the **PID controller**, run periodically from a timer
(or a high-priority task) at a fixed sample rate. Writing one that works on paper is easy; writing one that
behaves at the limits (saturated actuators, large setpoint steps, no floating-point unit) is the embedded part.

## The discrete PID

Every sample period, with setpoint `r`, measurement `y` and error `e = r - y`:

```text
P = Kp * e
I = I + Ki * e                 (Ki already includes the sample time)
D = -Kd * (y - y_previous)     (derivative of the measurement, not of the error)
u = clamp(P + I + D, uMin, uMax)
```

- **P** reacts to the present error, but alone leaves a steady-state offset whenever the plant needs a
  non-zero input to hold the setpoint.
- **I** accumulates past error and removes that offset.
- **D** damps fast changes. Taking it from the **measurement** instead of the error avoids the "derivative kick",
  a huge spike in the output whenever the setpoint jumps. In practice D is usually low-pass filtered, because
  differentiating noisy measurements amplifies noise.

The loop must run at a **constant rate**: `Ki` and `Kd` silently assume a fixed sample time, so jitter in when the
controller runs becomes noise in its output. That is one reason control loops run in a timer ISR or the most
urgent task.

## Fixed point

Many microcontrollers (Cortex-M0/M0+/M3, most 8- and 16-bit parts) have no FPU, and even with one, integer
arithmetic gives bit-exact, reproducible results. **Fixed point** stores a real number `x` as the integer
`x * 2^n`: the **Q format** `Qm.n` has `n` fractional bits. Q15 (`std::int16_t`, range `[-1, 1)`) and Q31 are
standard in DSP code; CMSIS-DSP provides `arm_pid_q15`, `arm_pid_q31` and `arm_pid_f32`.

Rules that keep fixed-point code correct:

- **Addition** of two numbers in the same Q format is plain integer addition, but can overflow: **saturate**
  instead of wrapping (a wrapped control output flips from full positive to full negative).
- **Multiplication** of `Qa` by `Qb` gives `Q(a+b)`: compute in a **wider** type, then shift right by the extra
  fractional bits. Add half an LSB before shifting to round to nearest instead of truncating.
- **Right shift of a negative number** is an arithmetic shift (it rounds towards minus infinity) and is
  well-defined since C++20; division `/` truncates towards zero. They differ for negative odd values: pick one
  deliberately.
- Q15 `-1 * -1 = +1` does not fit in Q15: saturate to `0x7FFF`.

```cpp run
#include <cstdint>
#include <iostream>

std::int16_t q15mul(std::int16_t a, std::int16_t b) {
    std::int32_t p = std::int32_t{a} * b;            // Q30
    p = (p + (1 << 14)) >> 15;                       // round, back to Q15
    if (p > 32767) p = 32767;                        // only -1 * -1 gets here
    return static_cast<std::int16_t>(p);
}

int main() {
    std::int16_t half = 16384, quarter = 8192, minusOne = -32768;
    std::cout << "0.5 * 0.25 = " << q15mul(half, quarter) << " (0.125 = 4096)\n";
    std::cout << "-1 * -1 = " << q15mul(minusOne, minusOne) << " (saturated)\n";
    std::cout << "-7 >> 1 = " << (-7 >> 1) << ", -7 / 2 = " << (-7 / 2) << '\n';
}
```

```output
0.5 * 0.25 = 4096 (0.125 = 4096)
-1 * -1 = 32767 (saturated)
-7 >> 1 = -4, -7 / 2 = -3
```

## Integrator windup

When the actuator **saturates** (the heater is at 100%, the motor at full voltage), the error stays large and
the integrator keeps growing, although the extra output cannot be applied. When the measurement finally reaches
the setpoint, the integrator holds a huge value and keeps the output saturated long after it should have backed
off: a large **overshoot**, followed by a slow unwind. That is **windup**, and every real PID needs an
**anti-windup** measure:

- **clamping**: limit the integrator to a range so it can never hold more than a sensible output;
- **conditional integration**: do not integrate while the output is saturated **and** the error would push it
  further into saturation;
- **back-calculation**: feed the difference between the clamped and unclamped output back into the integrator.

The exercise below implements the first two and lets you compare the overshoot with and without them on a
simulated plant.

## Simulating the plant

On the host, close the loop with a **plant model**. A first-order lag is enough for many thermal and speed
loops: each step the output moves a fraction `1/tau` of the way towards `gain * u`:

```text
y[k+1] = y[k] + (gain * u[k] - y[k]) / tau
```

Run controller and model together for a few hundred steps and you can test setpoint steps, saturation and
disturbances (a door opens, a load is applied) deterministically, in milliseconds, long before a prototype
exists.

:::quiz
A PI temperature controller's heater saturates at 100% during a long warm-up. Without anti-windup, what happens
when the temperature reaches the setpoint?

- [ ] The output drops immediately to the steady-state value
- [x] The output stays saturated for a while and the temperature overshoots
- [ ] The integrator resets to zero automatically
- [ ] The controller oscillates forever

The integrator accumulated error during the whole saturated warm-up. It has to unwind (through negative error,
i.e. overshoot) before the output comes off the limit.
:::

:::exercise Q15 arithmetic {easy}
Implement saturating Q15 arithmetic.

**Input:** lines `add A B`, `sub A B`, `mul A B` with raw Q15 values (`-32768` to `32767`).

**Rules:** add and sub saturate to `[-32768, 32767]`. mul computes `(A * B + 16384) >> 15` in 32-bit
arithmetic (arithmetic shift) and saturates.

**Output:** `RESULT (~X.XXXX)` where the approximation is `RESULT * 10000 / 32768` with integer division
(truncating towards zero), printed with a sign for negative values and exactly four decimals
(e.g. `-0.5000`, `0.0000`, `-0.0001`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string op;
    long a, b;
    while (std::cin >> op >> a >> b) {
        std::cout << a + b << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

long sat(long v) { return v > 32767 ? 32767 : v < -32768 ? -32768 : v; }

int main() {
    std::string op;
    long a, b;
    while (std::cin >> op >> a >> b) {
        long r;
        if (op == "add") r = sat(a + b);
        else if (op == "sub") r = sat(a - b);
        else r = sat((static_cast<std::int32_t>(a) * static_cast<std::int32_t>(b) + 16384) >> 15);
        long scaled = r * 10000 / 32768;
        long mag = scaled < 0 ? -scaled : scaled;
        std::printf("%ld (~%s%ld.%04ld)\n", r, r < 0 ? "-" : "", mag / 10000, mag % 10000);
    }
}
```

```hint
Do the arithmetic in a wider type (`long` or `std::int32_t`), then clamp. For the printout, work with the
magnitude and print the sign yourself, so `-0.0001` keeps its minus sign.
```

```stdin
add 16384 8192
add 30000 10000
sub -30000 10000
mul 16384 16384
mul -32768 -32768
mul -16384 16384
```

```expected
24576 (~0.7500)
32767 (~0.9999)
-32768 (~-1.0000)
8192 (~0.2500)
32767 (~0.9999)
-8192 (~-0.2500)
```

```stdin
mul 1 1
mul -3 16384
add -32768 0
sub 0 -32768
mul 32767 -32768
```

```expected hidden
0 (~0.0000)
-1 (~-0.0000)
-32768 (~-1.0000)
32767 (~0.9999)
-32767 (~-0.9999)
```
:::

:::exercise Fixed-point PID with anti-windup {hard}
Implement a fixed-point PID controller with output clamping and optional anti-windup, and simulate it against a
first-order plant.

**Input:**

- `pid kp KP ki KI kd KD`: gains in Q8 (real gain = value / 256).
- `limits out OMIN OMAX int IMIN IMAX`: output range and integrator range (in output units).
- `antiwindup on|off`
- `plant gain G tau T`: plant gain in Q8 and time constant in steps (`T >= 1`).
- `setpoint K SP` lines: from step `K` on, the setpoint is `SP` (the setpoint is 0 before the first one).
- `disturb K D` lines: at step `K`, after the plant update, add `D` to `y`.
- `run N`: simulate steps `0 .. N-1`. `y` starts at 0.

All arithmetic is 64-bit integer; `/` truncates towards zero.

**Each step `k`:**

1. `e = sp - y`; `P = KP * e`; `D = -KD * (y - yPrev)` (`yPrev = y` at step 0).
2. Integrator `I` (Q8, starts at 0): with anti-windup **off**, `I += KI * e`. With it **on**: add `KI * e` only if
   NOT (`satHigh` and `e > 0`) and NOT (`satLow` and `e < 0`), where `satHigh`/`satLow` come from the previous
   step (both false at step 0); then clamp `I` to `[IMIN * 256, IMAX * 256]`.
3. `raw = (P + I + D) / 256`; `u = clamp(raw, OMIN, OMAX)`; `satHigh = raw > OMAX`, `satLow = raw < OMIN`.
4. Print `k sp y u`.
5. Plant: `yPrev = y`; `y = y + (G * u / 256 - y) / T`; then apply disturbances at `k`.

**Output:** the step lines, then `overshoot O` = the largest `y - sp` printed in a step line (0 if never
positive).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    while (std::cin >> w) {
    }
    std::cout << "overshoot 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>

int main() {
    long long kp = 0, ki = 0, kd = 0, omin = 0, omax = 0, imin = 0, imax = 0, g = 256, tau = 1, n = 0;
    bool aw = false;
    std::map<long long, long long> setpoints, disturb;
    std::string w;
    while (std::cin >> w) {
        if (w == "pid") std::cin >> w >> kp >> w >> ki >> w >> kd;
        else if (w == "limits") std::cin >> w >> omin >> omax >> w >> imin >> imax;
        else if (w == "antiwindup") { std::cin >> w; aw = w == "on"; }
        else if (w == "plant") std::cin >> w >> g >> w >> tau;
        else if (w == "setpoint") { long long k, v; std::cin >> k >> v; setpoints[k] = v; }
        else if (w == "disturb") { long long k, v; std::cin >> k >> v; disturb[k] += v; }
        else if (w == "run") std::cin >> n;
    }
    long long y = 0, yPrev = 0, integ = 0, sp = 0, overshoot = 0;
    bool satHigh = false, satLow = false;
    for (long long k = 0; k < n; ++k) {
        if (setpoints.count(k)) sp = setpoints[k];
        if (k == 0) yPrev = y;
        long long e = sp - y;
        long long p = kp * e;
        long long d = -kd * (y - yPrev);
        if (!aw) {
            integ += ki * e;
        } else {
            if (!(satHigh && e > 0) && !(satLow && e < 0)) integ += ki * e;
            integ = std::clamp(integ, imin * 256, imax * 256);
        }
        long long raw = (p + integ + d) / 256;
        long long u = std::clamp(raw, omin, omax);
        satHigh = raw > omax;
        satLow = raw < omin;
        std::cout << k << ' ' << sp << ' ' << y << ' ' << u << '\n';
        overshoot = std::max(overshoot, y - sp);
        yPrev = y;
        y = y + (g * u / 256 - y) / tau;
        if (disturb.count(k)) y += disturb[k];
    }
    std::cout << "overshoot " << overshoot << '\n';
}
```

```hint
Keep the integrator in the same Q8 scale as `KP * e`, so the three terms can be added before a single division
by 256.
```

```hint
The saturation flags used by conditional integration are those of the **previous** step: compute them after the
clamp and keep them for the next iteration.
```

```stdin
pid kp 512 ki 128 kd 0
limits out 0 100 int 0 100
antiwindup off
plant gain 512 tau 4
setpoint 0 150
run 40
```

```expected
0 150 0 100
1 150 50 100
2 150 87 100
3 150 115 100
4 150 136 100
5 150 152 100
6 150 164 100
7 150 173 100
8 150 179 89
9 150 179 74
10 150 172 77
11 150 168 76
12 150 164 77
13 150 162 75
14 150 159 77
15 150 158 75
16 150 156 76
17 150 155 75
18 150 154 75
19 150 153 76
20 150 153 74
21 150 152 75
22 150 152 74
23 150 151 76
24 150 151 75
25 150 151 75
26 150 151 74
27 150 151 74
28 150 151 73
29 150 150 75
30 150 150 75
31 150 150 75
32 150 150 75
33 150 150 75
34 150 150 75
35 150 150 75
36 150 150 75
37 150 150 75
38 150 150 75
39 150 150 75
overshoot 29
```

```stdin
pid kp 512 ki 128 kd 0
limits out 0 100 int 0 100
antiwindup on
plant gain 512 tau 4
setpoint 0 150
run 40
```

```expected
0 150 0 100
1 150 50 100
2 150 87 100
3 150 115 100
4 150 136 100
5 150 152 70
6 150 149 76
7 150 149 77
8 150 150 75
9 150 150 75
10 150 150 75
11 150 150 75
12 150 150 75
13 150 150 75
14 150 150 75
15 150 150 75
16 150 150 75
17 150 150 75
18 150 150 75
19 150 150 75
20 150 150 75
21 150 150 75
22 150 150 75
23 150 150 75
24 150 150 75
25 150 150 75
26 150 150 75
27 150 150 75
28 150 150 75
29 150 150 75
30 150 150 75
31 150 150 75
32 150 150 75
33 150 150 75
34 150 150 75
35 150 150 75
36 150 150 75
37 150 150 75
38 150 150 75
39 150 150 75
overshoot 2
```

```stdin
pid kp 256 ki 64 kd 128
limits out -50 50 int -40 40
antiwindup on
plant gain 256 tau 3
setpoint 0 20
setpoint 15 -10
disturb 8 15
run 30
```

```expected hidden
0 20 0 25
1 20 8 16
2 20 10 19
3 20 13 17
4 20 14 19
5 20 15 19
6 20 16 19
7 20 17 19
8 20 17 20
9 20 33 -6
10 20 20 20
11 20 20 14
12 20 18 17
13 20 18 17
14 20 18 17
15 -10 18 -19
16 -10 6 -5
17 -10 3 -10
18 -10 -1 -7
19 -10 -3 -8
20 -10 -4 -9
21 -10 -5 -9
22 -10 -6 -9
23 -10 -7 -9
24 -10 -7 -10
25 -10 -8 -9
26 -10 -8 -10
27 -10 -8 -11
28 -10 -9 -10
29 -10 -9 -10
overshoot 28
```
:::
