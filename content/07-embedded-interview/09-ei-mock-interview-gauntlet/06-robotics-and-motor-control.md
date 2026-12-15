---
title: "Mock: Robotics and Motor Control"
summary: A full 60-minute loop at a robotics company - a screening round on PWM, H-bridges, encoders and PID, a wrap-safe encoder velocity estimator (medium), a cascaded position/velocity controller with saturation, anti-windup and stall detection (hard), a two-wheel balancing robot design question with a model answer, follow-ups and a scorecard.
---

This loop is modeled on a company that builds robots, motion stages or anything with a motor and a
control loop. Interviewers there care less about protocol trivia and more about whether you understand
**time**: a control loop that runs late, jitters or saturates is a bug even if every line of code is
"correct". Expect at least one question where the right answer is "it depends on the loop rate".

Run it like the real thing: timer on, lessons closed, talk out loud, and only read hints and the model
answer afterwards.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | 60 seconds on the product, the actuator and the loop you owned |
| 3-12 | Screening round | 10 quick answers about PWM, encoders, PID and timing |
| 12-27 | Coding 1 (medium) | Encoder velocity with wraparound; say the wrap rule before coding |
| 27-45 | Coding 2 (hard) | Cascaded controller; list saturation and fault cases first |
| 45-57 | Design | Balancing robot firmware: rates, sensors, tasks, safety |
| 57-60 | Your questions | Ask how they test control code (HIL? simulation?) |

## Screening round

Answer each one out loud in under a minute before clicking.

:::quiz
In an H-bridge, what is shoot-through and how is it prevented?

- [ ] Current flowing through the motor in both directions; prevented by a flyback diode
- [x] Both switches in one leg conducting at once, shorting the supply; prevented with dead time between turning one off and the other on
- [ ] The motor back-EMF exceeding the supply; prevented by lowering the PWM frequency
- [ ] PWM edges coupling into the encoder; prevented with shielding

Switches don't turn off instantly. If the high-side and low-side switch of the same leg overlap even
briefly, the supply is shorted through them. Timer peripherals for motor control insert a configurable
dead time between complementary outputs for exactly this reason.
:::

:::quiz
A motor PWM runs at 20 kHz from a 64 MHz timer clock in up-counting (edge-aligned) mode. What auto-reload value gives exactly 20 kHz, and what duty resolution do you get?

- [ ] ARR = 3200, about 11.6 bits
- [x] ARR = 3199 (3200 counts per period), about 11.6 bits of duty resolution
- [ ] ARR = 1599, 16 bits
- [ ] ARR = 64000, about 16 bits

64 MHz / 20 kHz = 3200 counts, and the period is `ARR + 1`, so ARR = 3199; log2(3200) is about 11.6
bits. In center-aligned mode the counter goes up and down, so the same frequency gives half the counts.
20 kHz is common because it is above human hearing.
:::

:::quiz
A quadrature encoder has 500 lines (pulses per revolution per channel). How many counts per revolution does x4 decoding give?

- [ ] 500
- [ ] 1000
- [x] 2000
- [ ] 4000

x4 decoding counts every rising and falling edge of both channels A and B: 4 edges per line, so
500 × 4 = 2000 counts per revolution. The A/B phase order gives the direction.
:::

:::quiz
The encoder counter is a 16-bit hardware register that wraps. Which expression gives the correct signed change between two reads `prev` and `cur` (both `std::uint16_t`), assuming the shaft moves less than 32768 counts between reads?

- [ ] `int(cur) - int(prev)`
- [x] `static_cast<std::int16_t>(static_cast<std::uint16_t>(cur - prev))`
- [ ] `std::abs(int(cur) - int(prev))`
- [ ] `cur > prev ? cur - prev : prev - cur`

Unsigned subtraction is modulo 2^16 after the cast back to `uint16_t`; converting to `int16_t` maps it to
the shortest signed distance (a modular conversion that is well-defined since C++20). The other options
break at the wrap or lose the direction. This only works if you sample often enough.
:::

:::quiz
What is integrator windup?

- [ ] The integrator overflowing its integer type after running for days
- [x] While the actuator is saturated, the integral term keeps accumulating error, so the output stays saturated long after the error reverses, causing a large overshoot
- [ ] The derivative term amplifying noise
- [ ] The integrator drifting because of a DC offset in the sensor

The fix is anti-windup: stop integrating while the output is saturated in the direction of the error
(conditional integration or clamping), or feed back the difference between the commanded and saturated
output (back-calculation).
:::

:::quiz
Why do many PID implementations compute the derivative on the **measurement** instead of on the error?

- [x] A step change of the setpoint makes the derivative of the error huge for one sample ("derivative kick"); the measurement changes smoothly
- [ ] It is cheaper to compute
- [ ] The derivative of the error is always zero in steady state
- [ ] It removes the need for an integral term

When the setpoint is constant, `d(error)/dt = -d(measurement)/dt`, so the behavior is the same except at
setpoint changes, where the measurement-based version avoids the spike. The derivative is also usually
low-pass filtered because it amplifies sensor noise.
:::

:::quiz
A 1 kHz control loop runs in a normal-priority RTOS task woken by a software timer. The loop period measured on a scope varies between 0.7 and 1.4 ms. What is the best fix?

- [ ] Increase the loop gain to compensate
- [ ] Run the loop at 2 kHz
- [x] Trigger the loop from a hardware timer (interrupt or the highest-priority task released by it) and sample the sensors at a fixed point in the period
- [ ] Use floating point instead of fixed point

Jitter is a timing problem, not a tuning problem. Derivative and integral terms assume a constant `dt`;
a variable period adds noise and phase lag. Many motor-control MCUs can even trigger the ADC from the
PWM timer, so the current is sampled at the same point of every PWM period.
:::

:::quiz
In a cascaded position-velocity-current controller, how should the loop rates relate?

- [ ] All loops at the same rate so they stay synchronized
- [ ] The outer (position) loop fastest, because position matters most
- [x] The innermost (current) loop fastest, and each outer loop several times slower (often 5-10x) than the loop it commands
- [ ] Rates don't matter if the gains are tuned

Each inner loop must settle well within one period of the loop above it, so the outer loop can treat it
as an almost ideal actuator. Typical numbers: current 10-20 kHz, velocity 1-5 kHz, position 100 Hz-1 kHz.
:::

:::quiz
At very low speed, a "count edges per 1 ms window" velocity estimate jumps between 0 and 1 count. What's the usual improvement?

- [ ] Increase the PWM frequency
- [x] Measure the time between encoder edges (period measurement with a timer capture) at low speed, and switch to or blend with counting at high speed
- [ ] Add a larger derivative gain
- [ ] Average over 1000 windows

Counting edges has a quantization of one count per window, which is coarse at low speed. Timing the
interval between edges is precise at low speed but slow to update and noisy at high speed, so real
estimators combine them (or use an observer).
:::

:::quiz
Which is a reason to use fixed-point (for example Q15) arithmetic in a control loop? (Select all that apply.)

- [x] The MCU has no FPU, and software floating point would not fit the loop's time budget
- [x] Fixed-point results are exactly reproducible and cheap on integer hardware
- [ ] Fixed point has more dynamic range than float
- [ ] Fixed point cannot overflow

Fixed point has *less* dynamic range and *can* overflow, which is why fixed-point code needs saturating
operations and careful scaling. On a Cortex-M4F or M7 with an FPU, single-precision float is often the
simpler choice for the loop.
:::

## Coding 1 (medium): encoder velocity estimator

"The encoder timer gives us a raw 16-bit count every control period. Write the part that turns it into a
position and a speed in RPM." Clarify out loud: is the counter 16-bit, how fast can the shaft spin (so
the per-sample delta stays under half the range), what should happen to the averaging filter when the
motor reverses?

:::exercise Encoder velocity estimator {medium}
A quadrature encoder interface counts up when the shaft turns forward and down in reverse. The counter is
**16 bits and wraps** (65535 + 1 = 0, 0 - 1 = 65535). Every `PERIOD_MS` milliseconds the control loop
reads it.

Implement `VelocityEstimator::sample` (the harness reads the input and prints):

- The first sample is the baseline: it prints nothing.
- For each later sample, `delta` is the change since the previous sample, **wrap-safe**: the signed
  value in `[-32768, 32767]` congruent to `cur - prev` modulo 65536.
- `pos` is the running sum of all deltas (64-bit, starts at 0).
- A **reversal** happens when `delta` is non-zero and its sign differs from the sign of the last
  non-zero delta. On a reversal, clear the averaging window before adding the current delta (so the
  filter never averages across a direction change). A zero delta never causes or resets a reversal.
- The window holds the last up to 4 deltas (including the current one). The speed is
  `rpm = sum * 60000 / (n * CPR * PERIOD_MS)` where `n` is the number of deltas in the window, using
  64-bit integer division (truncating toward zero).

**Input:** first line `CPR PERIOD_MS` (counts per revolution after x4 decoding, sample period), then
raw counter values `0..65535` separated by whitespace.

**Output:** for each sample `k` after the first (`k` is 0-based), the line
`t=<k*PERIOD_MS> pos=<pos> rpm=<rpm>`, followed by ` reversal` if this sample reversed.

```cpp starter
#include <cstdint>
#include <iostream>

class VelocityEstimator {
    std::int64_t cpr_, periodMs_;
    unsigned prev_ = 0;
    bool havePrev_ = false;
    std::int64_t pos_ = 0;

public:
    VelocityEstimator(std::int64_t cpr, std::int64_t periodMs) : cpr_(cpr), periodMs_(periodMs) {}

    // Returns false for the first (baseline) sample.
    // TODO: handle counter wrap, average the last 4 deltas, detect reversals.
    bool sample(std::uint16_t raw, std::int64_t& pos, std::int64_t& rpm, bool& reversal) {
        if (!havePrev_) {
            prev_ = raw;
            havePrev_ = true;
            return false;
        }
        std::int64_t delta = static_cast<std::int64_t>(raw) - prev_;
        prev_ = raw;
        pos_ += delta;
        reversal = false;
        rpm = delta * 60000 / (cpr_ * periodMs_);
        pos = pos_;
        return true;
    }
};

int main() {
    std::int64_t cpr, period;
    if (!(std::cin >> cpr >> period)) return 0;
    VelocityEstimator est(cpr, period);
    unsigned raw;
    std::int64_t k = 0;
    while (std::cin >> raw) {
        std::int64_t pos = 0, rpm = 0;
        bool rev = false;
        if (est.sample(static_cast<std::uint16_t>(raw), pos, rpm, rev)) {
            std::cout << "t=" << k * period << " pos=" << pos << " rpm=" << rpm;
            if (rev) std::cout << " reversal";
            std::cout << '\n';
        }
        ++k;
    }
}
```

```cpp solution
#include <cstdint>
#include <deque>
#include <iostream>

class VelocityEstimator {
    std::int64_t cpr_, periodMs_;
    std::uint16_t prev_ = 0;
    bool havePrev_ = false;
    std::int64_t pos_ = 0;
    int lastSign_ = 0;               // sign of the last non-zero delta
    std::deque<std::int32_t> window_;  // last up to 4 deltas

public:
    VelocityEstimator(std::int64_t cpr, std::int64_t periodMs) : cpr_(cpr), periodMs_(periodMs) {}

    // Returns false for the first (baseline) sample.
    bool sample(std::uint16_t raw, std::int64_t& pos, std::int64_t& rpm, bool& reversal) {
        if (!havePrev_) {
            prev_ = raw;
            havePrev_ = true;
            return false;
        }
        // Unsigned subtraction wraps modulo 2^16; reinterpreting as int16 gives the
        // shortest signed distance, valid while |true delta| < 32768 counts per sample.
        auto delta = static_cast<std::int16_t>(static_cast<std::uint16_t>(raw - prev_));
        prev_ = raw;
        pos_ += delta;
        reversal = false;
        if (delta != 0) {
            int sign = delta > 0 ? 1 : -1;
            if (lastSign_ != 0 && sign != lastSign_) {
                reversal = true;
                window_.clear();   // don't average across a direction change
            }
            lastSign_ = sign;
        }
        window_.push_back(delta);
        if (window_.size() > 4) window_.pop_front();
        std::int64_t sum = 0;
        for (auto d : window_) sum += d;
        auto n = static_cast<std::int64_t>(window_.size());
        rpm = sum * 60000 / (n * cpr_ * periodMs_);
        pos = pos_;
        return true;
    }
};

int main() {
    std::int64_t cpr, period;
    if (!(std::cin >> cpr >> period)) return 0;
    VelocityEstimator est(cpr, period);
    unsigned raw;
    std::int64_t k = 0;
    while (std::cin >> raw) {
        std::int64_t pos = 0, rpm = 0;
        bool rev = false;
        if (est.sample(static_cast<std::uint16_t>(raw), pos, rpm, rev)) {
            std::cout << "t=" << k * period << " pos=" << pos << " rpm=" << rpm;
            if (rev) std::cout << " reversal";
            std::cout << '\n';
        }
        ++k;
    }
}
```

```hint
`std::uint16_t d = cur - prev;` (after the implicit promotion, cast back to 16 bits) is the modular
difference; `static_cast<std::int16_t>(d)` makes it signed.
```

```hint
Keep the last non-zero sign in a member variable. A `std::deque` or a 4-slot array with a count works for
the window.
```

```stdin
1000 10
0
10
30
60
100
140
180
170
150
```

```expected
t=10 pos=10 rpm=60
t=20 pos=30 rpm=90
t=30 pos=60 rpm=120
t=40 pos=100 rpm=150
t=50 pos=140 rpm=195
t=60 pos=180 rpm=225
t=70 pos=170 rpm=-60 reversal
t=80 pos=150 rpm=-90
```

```stdin
4096 5
65530
65534
2
10
18
18
10
65534
65520
65520
65530
```

```expected hidden
t=5 pos=4 rpm=11
t=10 pos=8 rpm=11
t=15 pos=16 rpm=15
t=20 pos=24 rpm=17
t=25 pos=24 rpm=14
t=30 pos=16 rpm=-23 reversal
t=35 pos=4 rpm=-29
t=40 pos=-10 rpm=-33
t=45 pos=-10 rpm=-24
t=50 pos=0 rpm=29 reversal
```

```stdin
2048 1
100
100
32867
100
0
65535
```

```expected hidden
t=1 pos=0 rpm=0
t=2 pos=32767 rpm=479985
t=3 pos=0 rpm=-959970 reversal
t=4 pos=-100 rpm=-481450
t=5 pos=-101 rpm=-320976
```
:::

Things to say while testing: the second test crosses 65535 → 0 forwards and 0 → 65535 backwards, and has
a zero delta between two reversals; the third test uses the largest legal delta in each direction. If the
real shaft could move more than 32767 counts in one period, no software trick recovers the direction:
sample faster or use a 32-bit counter.

## Coding 2 (hard): cascaded position and velocity controller

"Here's a simulated motor. Close the loop: position outer loop, velocity inner loop, with the safety
features you'd want on a real axis." Before coding, list out loud: what saturates, what winds up, what
happens on a jam, how you re-enable safely.

:::exercise Cascaded controller with anti-windup {hard}
Implement `CascadedController` for a motor axis. All math is integer (`std::int64_t`); "divide by 256"
means C++ `/` (truncates toward zero). Gains are Q8 (256 means 1.0). `clamp(x, lo, hi)` limits `x` to
`[lo, hi]`.

`step(t, target, pos, vel)` runs once per tick (`t` = tick number starting at 0) and returns the duty
(`-1000..1000`) for the motor:

1. If the controller is disabled, return duty 0.
2. **Outer loop** (only when `t % 4 == 0`): `velSp = clamp(KP_POS * (target - pos) / 256, -VMAX, VMAX)`.
   Between outer updates, `velSp` holds its value.
3. **Inner PI loop** (every tick): `e = velSp - vel`, `p = KP_VEL * e`, `cand = integ + KI_VEL * e`,
   `uTry = (p + cand) / 256`.
4. **Anti-windup:** if `uTry > 1000` and `e > 0`, or `uTry < -1000` and `e < 0`, keep the old `integ`;
   otherwise `integ = cand`.
5. `duty = clamp((p + integ) / 256, -1000, 1000)`.
6. **Stall detection:** if `duty` is `1000` or `-1000` and `-1 <= vel <= 1`, increment a stall counter,
   otherwise reset it to 0. When it reaches `STALL_TICKS`, print `fault: stall at t=<t>` and stop.

`stop()` (also used by `estop`) disables the controller and sets `integ`, `velSp`, `duty` and the stall
counter to 0. `enable()` re-enables it and resets the stall counter (the harness then sets the target to
the current position, so the axis holds where it is instead of jumping).

The harness (given, don't change) simulates the motor each tick after `step`: if jammed, `vel = 0`;
otherwise `vel += (duty - 4 * vel - load) / 16; pos += vel;`.

**Input:** first line `KP_POS KP_VEL KI_VEL VMAX STALL_TICKS`, then commands: `target T`, `load L`,
`jam 0|1`, `estop`, `enable`, `run N` (run `N` ticks, then print the state).

**Output:** printed by the harness, plus your `fault` lines.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

using i64 = std::int64_t;

struct Gains {
    i64 kpPos, kpVel, kiVel, vmax, stallTicks;
};

class CascadedController {
    Gains g_;
    i64 velSp_ = 0, integ_ = 0, duty_ = 0;

public:
    explicit CascadedController(Gains g) : g_(g) {}

    // One control period. t = tick number (0-based).
    // TODO: outer position loop every 4th tick, inner velocity PI, saturation,
    // anti-windup, stall detection.
    i64 step(i64 /*t*/, i64 target, i64 pos, i64 /*vel*/) {
        duty_ = g_.kpPos * (target - pos) / 256;
        return duty_;
    }
    void stop() {}
    void enable() {}
    i64 velSp() const { return velSp_; }
    i64 integ() const { return integ_; }
    i64 duty() const { return duty_; }
};

struct Plant {   // simulated motor + encoder: do not change
    i64 pos = 0, vel = 0, load = 0;
    bool jammed = false;
    void apply(i64 duty) {
        if (jammed) { vel = 0; return; }
        vel += (duty - 4 * vel - load) / 16;
        pos += vel;
    }
};

int main() {
    Gains g{};
    std::cin >> g.kpPos >> g.kpVel >> g.kiVel >> g.vmax >> g.stallTicks;
    CascadedController ctl(g);
    Plant plant;
    i64 t = 0, target = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "target") std::cin >> target;
        else if (cmd == "load") std::cin >> plant.load;
        else if (cmd == "jam") { int j; std::cin >> j; plant.jammed = j != 0; }
        else if (cmd == "estop") { ctl.stop(); std::cout << "estopped\n"; }
        else if (cmd == "enable") { ctl.enable(); target = plant.pos; std::cout << "enabled at pos=" << target << '\n'; }
        else if (cmd == "run") {
            i64 n;
            std::cin >> n;
            for (i64 i = 0; i < n; ++i, ++t) plant.apply(ctl.step(t, target, plant.pos, plant.vel));
            std::cout << "t=" << t << " pos=" << plant.pos << " vel=" << plant.vel << " sp=" << ctl.velSp()
                      << " duty=" << ctl.duty() << " integ=" << ctl.integ() << '\n';
        }
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

using i64 = std::int64_t;

i64 clampv(i64 v, i64 lo, i64 hi) { return v < lo ? lo : v > hi ? hi : v; }

struct Gains {
    i64 kpPos, kpVel, kiVel, vmax, stallTicks;
};

class CascadedController {
    Gains g_;
    i64 velSp_ = 0, integ_ = 0, stallCount_ = 0, duty_ = 0;
    bool enabled_ = true;

public:
    explicit CascadedController(Gains g) : g_(g) {}

    // One control period. t = tick number (0-based).
    i64 step(i64 t, i64 target, i64 pos, i64 vel) {
        if (!enabled_) return duty_ = 0;
        if (t % 4 == 0)   // outer position loop at 1/4 of the inner rate
            velSp_ = clampv(g_.kpPos * (target - pos) / 256, -g_.vmax, g_.vmax);
        i64 e = velSp_ - vel;
        i64 p = g_.kpVel * e;
        i64 cand = integ_ + g_.kiVel * e;
        i64 uTry = (p + cand) / 256;
        bool windingUp = (uTry > 1000 && e > 0) || (uTry < -1000 && e < 0);
        if (!windingUp) integ_ = cand;   // conditional integration (anti-windup)
        duty_ = clampv((p + integ_) / 256, -1000, 1000);

        if ((duty_ == 1000 || duty_ == -1000) && vel >= -1 && vel <= 1) ++stallCount_;
        else stallCount_ = 0;
        if (stallCount_ >= g_.stallTicks) {
            std::cout << "fault: stall at t=" << t << '\n';
            stop();
        }
        return duty_;
    }
    void stop() {
        enabled_ = false;
        integ_ = velSp_ = duty_ = 0;
        stallCount_ = 0;
    }
    void enable() {
        enabled_ = true;
        stallCount_ = 0;
    }
    i64 velSp() const { return velSp_; }
    i64 integ() const { return integ_; }
    i64 duty() const { return duty_; }
};

struct Plant {   // simulated motor + encoder: do not change
    i64 pos = 0, vel = 0, load = 0;
    bool jammed = false;
    void apply(i64 duty) {
        if (jammed) { vel = 0; return; }
        vel += (duty - 4 * vel - load) / 16;
        pos += vel;
    }
};

int main() {
    Gains g{};
    std::cin >> g.kpPos >> g.kpVel >> g.kiVel >> g.vmax >> g.stallTicks;
    CascadedController ctl(g);
    Plant plant;
    i64 t = 0, target = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "target") std::cin >> target;
        else if (cmd == "load") std::cin >> plant.load;
        else if (cmd == "jam") { int j; std::cin >> j; plant.jammed = j != 0; }
        else if (cmd == "estop") { ctl.stop(); std::cout << "estopped\n"; }
        else if (cmd == "enable") { ctl.enable(); target = plant.pos; std::cout << "enabled at pos=" << target << '\n'; }
        else if (cmd == "run") {
            i64 n;
            std::cin >> n;
            for (i64 i = 0; i < n; ++i, ++t) plant.apply(ctl.step(t, target, plant.pos, plant.vel));
            std::cout << "t=" << t << " pos=" << plant.pos << " vel=" << plant.vel << " sp=" << ctl.velSp()
                      << " duty=" << ctl.duty() << " integ=" << ctl.integ() << '\n';
        }
    }
}
```

```hint
Keep `velSp_`, `integ_`, `duty_` and a stall counter as members. The order matters: compute the
candidate integral, decide whether to accept it, *then* compute the final duty from the accepted value.
```

```hint
In the first test the very first tick asks for duty far above 1000 with a positive error, so `integ`
must stay 0 there. If your `integ` is non-zero after `run 2`, your anti-windup check is in the wrong
place.
```

```stdin
128 4096 256 240 20
target 5000
run 2
run 4
run 14
run 20
run 40
run 100
```

```expected
t=2 pos=171 vel=109 sp=240 duty=1000 integ=0
t=6 pos=870 vel=195 sp=240 duty=850 integ=12800
t=20 pos=3787 vel=218 sp=240 duty=884 integ=132096
t=40 pos=5077 vel=16 sp=-1 duty=51 integ=82688
t=80 pos=5010 vel=3 sp=1 duty=-3 integ=7424
t=180 pos=5001 vel=0 sp=0 duty=3 integ=768
```

```stdin
128 3072 128 200 12
target 4000
run 20
jam 1
run 8
run 10
jam 0
run 10
target 4000
run 10
enable
run 60
load 500
run 40
run 100
```

```expected hidden
t=20 pos=3066 vel=171 sp=200 duty=698 integ=86528
t=28 pos=3066 vel=0 sp=200 duty=1000 integ=90240
fault: stall at t=32
t=38 pos=3066 vel=0 sp=0 duty=0 integ=0
t=48 pos=3066 vel=0 sp=0 duty=0 integ=0
t=58 pos=3066 vel=0 sp=0 duty=0 integ=0
enabled at pos=3066
t=118 pos=3066 vel=0 sp=0 duty=0 integ=0
t=158 pos=3050 vel=1 sp=9 duty=503 integ=104320
t=258 pos=3066 vel=0 sp=0 duty=500 integ=128000
```

```stdin
200 2048 384 150 25
target -3000
run 3
run 13
run 40
estop
run 5
enable
target 0
run 12
load -300
run 30
run 150
jam 1
run 30
```

```expected hidden
t=3 pos=-272 vel=-112 sp=-150 duty=-626 integ=-53760
t=16 pos=-2032 vel=-145 sp=-150 duty=-592 integ=-139392
t=56 pos=-2944 vel=37 sp=46 duty=184 integ=24576
estopped
t=61 pos=-2858 vel=9 sp=0 duty=0 integ=0
enabled at pos=-2858
t=73 pos=-1822 vel=135 sp=150 duty=569 integ=110976
t=103 pos=29 vel=-51 sp=-82 duty=-699 integ=-84864
t=253 pos=-3 vel=-1 sp=1 duty=-282 integ=-78336
t=283 pos=-3 vel=0 sp=2 duty=-203 integ=-56064
```
:::

The second test is the one interviewers love: the axis jams mid-move, the loop saturates against the
jam, and the firmware must stop driving the motor (a stalled motor at full duty overheats windings and
H-bridge FETs). After the jam clears, the axis must **not** resume on its own: it needs an explicit
`enable`, and it holds position instead of lunging toward the old target.

## Design (12 minutes): a two-wheel balancing robot

"Design the firmware for a two-wheel self-balancing robot (an inverted pendulum on wheels). It has two
brushed DC motors with encoders, an IMU, a battery, and a BLE link for a phone joystick."

Talk through requirements, loop structure and rates, sensor fusion, tasks and priorities, failure modes
and testing before reading the model answer.

### Model answer

**Clarifying questions:** How tall and heavy is it (sets the fall time and therefore the loop rate)?
What top speed? Indoor only? What happens when it falls over or is picked up? Battery chemistry? Is a
safety rating required, or is it a consumer toy?

**Physics drives the numbers:** an inverted pendulum falls with a time constant on the order of
`sqrt(L/g)`; for a 30 cm body that's roughly 0.15-0.2 s. The balance loop must be much faster than that:
a 200 Hz-1 kHz loop is typical. Motor current loops (if any) run faster in hardware or at the PWM rate.

**Sensors and fusion:** a 6-axis IMU (gyro + accelerometer) on SPI, read in a burst triggered by its
data-ready interrupt or by the control timer. The gyro is accurate short-term but drifts; the
accelerometer gives absolute tilt but is noisy and corrupted by acceleration. A complementary filter
(`angle = a*(angle + gyro*dt) + (1-a)*accelAngle`) or a small Kalman filter fuses them. Wheel encoders
give wheel speed and position.

**Control structure:** cascaded. Inner loop: tilt angle and tilt rate → wheel torque (PWM duty), at the
full loop rate. Outer loop: wheel velocity error (joystick command minus measured) → a small tilt
setpoint, at a lower rate (for example 50-100 Hz). Steering adds a differential term between the
wheels. All outputs saturate, and the integrators have anti-windup.

**Tasks and priorities:** a hardware timer ISR (or the highest-priority task it releases) runs
read IMU → fuse → control → write PWM, with bounded execution time and no blocking. Lower priority:
BLE command handling (writes a setpoint into a lock-free mailbox), battery monitoring, telemetry and
logging. A supervisor checks that the control loop ran (heartbeat counter) and kicks the watchdog.

**Safety and failure modes:** tilt beyond about ±45° or wheels spinning with no tilt change (picked up)
→ motors off immediately (coast or brake), integrators reset, require the robot to be stood upright and
re-armed. Lost BLE link for N ms → command zero velocity, keep balancing. IMU read failure or stale data
for 2-3 consecutive cycles → motors off. Low battery → limit speed, then warn and shut down safely while
upright isn't possible. Motor overcurrent (current sense or driver fault pin) → cut PWM in hardware
through the timer's break input, not in software.

**Testing:** unit-test the filter and controllers on the host with a simulated pendulum model; log
angle, setpoints and duty at full rate to RAM and dump over USB for tuning; measure loop timing with a
GPIO toggled at the start and end of the loop on a scope; test fall detection by tipping it on a
tether.

:::quiz
The balance loop must react to the robot starting to fall. Which loop rate is the most reasonable for a 30 cm tall robot?

- [ ] 5 Hz
- [ ] 20 Hz
- [x] 200 Hz to 1 kHz
- [ ] 100 kHz

The fall time constant is a fraction of a second, so the loop needs tens to hundreds of samples within
it. 100 kHz is pointless: the IMU's output data rate and the mechanics are far slower.
:::

:::quiz
Why fuse the gyro and the accelerometer instead of using one of them?

- [x] The gyro integral drifts over time, and the accelerometer's tilt reading is corrupted by the robot's own acceleration and vibration; a complementary filter trusts each where it is good
- [ ] The accelerometer can't measure tilt at all
- [ ] Using one sensor would exceed the SPI bandwidth
- [ ] The gyro only works when the robot is moving

The complementary filter high-passes the integrated gyro and low-passes the accelerometer angle; the
coefficient sets the crossover.
:::

:::quiz
The motor driver has a fault output pin that goes low on overcurrent. What's the best way to use it?

- [ ] Poll it once a second from the battery task
- [ ] Log it and keep driving
- [x] Route it to the PWM timer's break (emergency stop) input so the outputs shut off in hardware within nanoseconds, then report the fault to software
- [ ] Ignore it: the motor fuse will blow

Hardware shut-off doesn't depend on the firmware being alive or the right task running. Software then
latches the fault and requires an explicit re-arm.
:::

:::quiz
The BLE task writes the joystick command and the control ISR reads it. What's a correct, non-blocking way to share it? (Select all that apply.)

- [x] A single `std::atomic<std::uint32_t>` packing speed and turn rate
- [x] A double buffer with an atomic index (the writer fills the inactive slot, then flips the index)
- [ ] A mutex taken in the ISR
- [ ] A plain `struct` written field by field with no synchronization

The ISR must never block, so no mutex. A plain struct can be read half-updated. Packing into one atomic
word or a double buffer gives a consistent snapshot.
:::

:::quiz
The robot balances on the bench but oscillates after a firmware change that added logging with `printf` in the control loop. Most likely cause?

- [ ] The logging changed the PID gains
- [x] The `printf` takes variable, sometimes long time, so the loop period jitters or overruns and adds delay (phase lag) to the loop
- [ ] `printf` corrupts the IMU registers
- [ ] The UART interrupt has higher priority than the BLE stack

Delay in a feedback loop reduces phase margin, and jitter makes `dt` wrong for the integral and
derivative. Log by copying raw values into a RAM buffer and format them in a background task.
:::

### Follow-up questions

**"How would you tune the gains?"** Start from a model if one exists; otherwise tune the inner loop
first with the outer loop off: raise P until it oscillates, back off, add D for damping, then a small I.
Then tune the outer loop. Log step responses at full rate rather than eyeballing, and keep the gains in
a calibration structure that can be changed over the debug link without reflashing.

**"Brake or coast when you stop the motors?"** Coast (all switches off) lets the robot fall freely,
which is safest for a person's fingers; brake (both low sides on) stops the wheels quickly but the
current generated by the spinning motor flows through the FETs. For an emergency stop most designs
coast; for a controlled stop they ramp the speed down first.

**"What changes if it must be certified as a safety function?"** A documented safety concept (for
example under IEC 61508 or a similar standard, depending on the market), independent monitoring (a
second channel or a supervisor MCU that can cut motor power), defined safe states, diagnostic coverage
for sensors (plausibility checks, IMU self-test), and far more rigorous testing and traceability.

## Scorecard

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Control fundamentals | Explains windup, derivative kick and filtering with the "why" | Recites "PID" without saturation or timing |
| Timing | Ties loop rates to physics and sensor rates; knows jitter is a bug | Runs the loop "as fast as possible" in a low-priority task |
| Coding | Wrap-safe deltas, integer scaling stated, anti-windup ordered correctly | Overflow at the wrap, integrator runs away, no stall handling |
| Safety | Safe stop in hardware, explicit re-arm, no lunge on re-enable | "The software will just stop the motor" |
| Design | Cascaded loops with rates, fusion, failure modes, test plan | Picks a part number and stops |
| Communication | States assumptions about units and scaling before coding | Silent coding, units discovered by debugging |

A mid-level hire here shows that they've tuned or debugged a real loop: they talk about scope traces,
logged step responses and what the motor *did*, not just the equations.
