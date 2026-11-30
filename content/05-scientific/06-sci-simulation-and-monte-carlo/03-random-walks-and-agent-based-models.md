---
title: Random Walks, Diffusion and Agent-Based Models
summary: Random walkers spread like the square root of time, which is diffusion in disguise; agent-based models scale the same idea up to populations with simple local rules, and need careful update ordering to stay reproducible.
---

The code in this lesson uses the course PRNG (`Rng` with `uniform01()` and `bounded(n)`), exactly as
defined in "Deterministic Random Numbers".

## The simple random walk

Start at `0` and, at every time step, move `+1` or `-1` with probability `1/2` each. After `t` steps the
position `X_t` is a sum of `t` independent steps with mean `0` and variance `1`, so

```
E[X_t] = 0,      E[X_t^2] = t,      typical distance  sqrt(t)
```

The walker doesn't drift anywhere, yet it gets further from the start, but only like `sqrt(t)`: to go 10
times further, it needs 100 times longer. That `sqrt(t)` law is the signature of **diffusion**.

On a 2-D square lattice, each step moves one cell up, right, down or left (`bounded(4)`). Each coordinate
is then a lazy 1-D walk, and the **mean squared displacement** (MSD) over many walkers grows linearly:

```
MSD(t) = E[x_t^2 + y_t^2] = t      (lattice spacing 1, one step per time unit)
```

## From walkers to the diffusion equation

Release many walkers from the origin and look at the **density** `u(x, t)` of walkers. A walker at `x` at
time `t + 1` came from `x - 1` or `x + 1` with probability `1/2` each:

```
u(x, t+1) = (u(x-1, t) + u(x+1, t)) / 2
u(x, t+1) - u(x, t) = (u(x-1, t) - 2u(x, t) + u(x+1, t)) / 2
```

The left side is a time derivative, the right side a second difference in space: this is the discretized
**diffusion (heat) equation** `du/dt = D d^2u/dx^2` with `D = 1/2`. In `d` dimensions the general relation
is `MSD = 2 d D t`, which is how experimentalists measure diffusion coefficients by tracking particles. The
next lesson solves the equation directly with finite differences, without any randomness.

```cpp run
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
    const int walkers = 2000, steps = 1000;
    const int dx[4] = {0, 1, 0, -1}, dy[4] = {1, 0, -1, 0};
    Rng rng(7);
    std::vector<int> x(walkers, 0), y(walkers, 0);
    std::cout << std::fixed << std::setprecision(1);
    for (int t = 1; t <= steps; ++t) {
        for (int w = 0; w < walkers; ++w) {           // all walkers take one step, in index order
            const auto d = rng.bounded(4);
            x[w] += dx[d];
            y[w] += dy[d];
        }
        if (t == 10 || t == 100 || t == 1000) {
            long long sum = 0;
            for (int w = 0; w < walkers; ++w) sum += 1LL * x[w] * x[w] + 1LL * y[w] * y[w];
            std::cout << "t = " << std::setw(4) << t << "   MSD = " << static_cast<double>(sum) / walkers << '\n';
        }
    }
}
```

```output
t =   10   MSD = 10.2
t =  100   MSD = 95.1
t = 1000   MSD = 1022.3
```

MSD tracks `t` to within the statistical noise of 2000 walkers (a few percent).

## Agent-based models

An **agent-based model** (ABM) simulates many individuals (people, cells, cars, traders), each with a small
state and simple rules for interacting with others. Global behavior, such as an epidemic curve or a traffic
jam, **emerges** from the local rules instead of being written as an equation. ABMs are easy to extend
(add age groups, a network of contacts, a quarantine policy), but they're expensive and stochastic: you run
them many times and look at distributions of outcomes.

The classic example is the **SIR** model: every agent is Susceptible, Infected or Recovered. Each day an
infected agent meets some random others and may infect the susceptible ones; with some probability it recovers.

Two design decisions make or break reproducibility (and correctness):

1. **Synchronous vs. asynchronous updates.** If agent 3 is infected on day 5, may it infect someone else
   on day 5? With **synchronous** updates every agent acts on the state at the **start** of the day, and
   changes take effect at the end (a double buffer, like Jacobi). With asynchronous updates changes are
   visible immediately (like Gauss-Seidel), so the results depend on the visiting order. Either is a valid
   model, but you must choose one and say so.
2. **A fixed order of random draws.** "Each infected agent, in increasing index order, draws its contacts,
   then its recovery" is a spec; "infected agents act" isn't. Iterating over an `std::unordered_set` of
   infected agents would make the order (and the results) depend on the hash table implementation.

> **Pitfall:** Probabilities given as integers (per mille, per million) can be tested exactly with
> `bounded(1000) < p`. Comparing `uniform01() < 0.3` is fine too, but then the spec must say exactly which
> comparison is used, because `uniform01() <= 0.3` differs in the (rare) case of equality.

:::quiz
A 1-D random walker reaches a typical distance of 30 steps from the start after 900 steps. About how many
steps does it need for a typical distance of 300?

- [ ] 9000
- [x] 90000
- [ ] 2700
- [ ] 900000

The typical distance grows like `sqrt(t)`: `sqrt(900) = 30`, and 10 times the distance takes `10^2 = 100`
times as many steps.
:::

:::quiz
In a synchronous SIR update, an agent that gets infected on day 5 can infect others starting on...

- [ ] day 5, if it comes later in the iteration order
- [x] day 6
- [ ] day 5, always

Synchronous means every agent acts on the state at the start of the day; new infections are written to the
next state and only become active the following day. Letting later agents see same-day changes would make
the result depend on the iteration order.
:::

:::exercise A one-dimensional walk {easy}
Simulate a 1-D random walk of `T` steps starting at `0`, using the course PRNG: at each step draw
`bounded(2)`; `1` means `+1`, `0` means `-1`.

**Input:** `seed T` (`0 <= T <= 10^6`).
**Output:** one line `final F max M min m returns R`: the final position, the largest and smallest
position ever reached (including the start), and how many times the walker came back to `0` after the start.

```cpp starter
#include <bit>
#include <cstdint>
#include <iostream>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t seed;
    long long steps;
    std::cin >> seed >> steps;
}
```

```cpp solution
#include <algorithm>
#include <bit>
#include <cstdint>
#include <iostream>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t seed;
    long long steps;
    std::cin >> seed >> steps;
    Rng rng(seed);
    long long pos = 0, hi = 0, lo = 0, returns = 0;
    for (long long t = 0; t < steps; ++t) {
        pos += rng.bounded(2) == 1 ? 1 : -1;
        hi = std::max(hi, pos);
        lo = std::min(lo, pos);
        if (pos == 0) ++returns;
    }
    std::cout << "final " << pos << " max " << hi << " min " << lo << " returns " << returns << '\n';
}
```

```hint
Start `max` and `min` at `0`: the starting position counts as reached.
```

```stdin
1 10
```

```expected
final 2 max 3 min 0 returns 1
```

```stdin
5 0
```

```expected
final 0 max 0 min 0 returns 0
```

```stdin
42 1000000
```

```expected hidden
final -718 max 335 min -1169 returns 438
```
:::

:::exercise Mean squared displacement {medium}
Simulate `W` independent walkers on a 2-D lattice for `T` steps each, all starting at `(0, 0)`, and measure
the MSD at given checkpoint times. Walkers are simulated **one after another**: walker 0 takes all its `T`
steps, then walker 1, and so on, all from one generator. Each step draws `d = bounded(4)`: `0` up
(`y + 1`), `1` right (`x + 1`), `2` down (`y - 1`), `3` left (`x - 1`).

**Input:** `seed W T K` (`1 <= W * T <= 2 * 10^6`), then `K` increasing checkpoint times in `[1, T]`.
**Output:** for each checkpoint `t`, one line `t MSD D`, where `MSD` is the average of `x^2 + y^2` over the
walkers after `t` steps (3 digits after the decimal point) and `D = MSD / (4t)` is the estimated diffusion
coefficient (4 digits after the decimal point; it should be near `0.25`).

```cpp starter
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t seed;
    long long walkers, steps;
    int k;
    std::cin >> seed >> walkers >> steps >> k;
    std::vector<long long> checkpoints(static_cast<std::size_t>(k)), total(static_cast<std::size_t>(k), 0);
    for (auto& c : checkpoints) std::cin >> c;
    const int dx[4] = {0, 1, 0, -1}, dy[4] = {1, 0, -1, 0};
    Rng rng(seed);
    for (long long w = 0; w < walkers; ++w) {
        long long x = 0, y = 0;
        std::size_t next_cp = 0;
        for (long long t = 1; t <= steps; ++t) {
            const auto d = rng.bounded(4);
            x += dx[d];
            y += dy[d];
            if (next_cp < checkpoints.size() && checkpoints[next_cp] == t) total[next_cp++] += x * x + y * y;
        }
    }
    for (std::size_t i = 0; i < checkpoints.size(); ++i) {
        const double msd = static_cast<double>(total[i]) / static_cast<double>(walkers);
        std::cout << checkpoints[i] << ' ' << std::fixed << std::setprecision(3) << msd << ' ' << std::setprecision(4)
                  << msd / (4.0 * static_cast<double>(checkpoints[i])) << '\n';
    }
}
```

```hint
Keep one integer total of `x^2 + y^2` per checkpoint, add to it when a walker passes that time, and divide
by `W` only at the end. Integer sums are exact.
```

```hint
The draw order matters: the whole first walker, then the whole second walker. Don't step all walkers in
lockstep (that would also be a valid simulation, just a different one).
```

```stdin
1 4 3 3
1 2 3
```

```expected
1 1.000 0.2500
2 2.500 0.3125
3 4.000 0.3333
```

```stdin
2024 2000 1000 4
10 100 500 1000
```

```expected
10 10.243 0.2561
100 99.339 0.2483
500 491.168 0.2456
1000 965.551 0.2414
```

```stdin
9 1 5 1
5
```

```expected hidden
5 1.000 0.0500
```

```stdin
77 20000 100 2
1 100
```

```expected hidden
1 1.000 0.2500
100 99.904 0.2498
```
:::

:::exercise An SIR epidemic {medium}
Simulate an agent-based SIR epidemic with **synchronous** daily updates. There are `P` agents; agents
`0 .. I0-1` start infected, all others susceptible. Each day:

1. Take a snapshot of all states (the state at the start of the day).
2. For each agent `i` that is infected **in the snapshot**, in increasing order of `i`:
   - `C` times: draw `j = bounded(P)`, then draw `r = bounded(1000)`; if agent `j` is susceptible in the
     snapshot and `r < beta`, agent `j` becomes infected at the end of the day;
   - then draw `r = bounded(1000)`; if `r < gamma`, agent `i` becomes recovered at the end of the day.
3. Apply the changes, and print the day's counts.

Note that both numbers are drawn for every contact, even when `j` isn't susceptible.

**Input:** `seed P I0 C beta gamma D` (`1 <= I0 <= P <= 10^5`, `beta`, `gamma` per mille, at most `D <= 1000` days).
**Output:** after each day `d` (starting at 1), a line `day d: S I R` with the three counts. Stop after day
`D` or after the first day that ends with no infected agents.

```cpp starter
#include <bit>
#include <cstdint>
#include <iostream>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iostream>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

enum class State : unsigned char { S, I, R };

int main() {
    std::uint64_t seed, p, i0, contacts, beta, gamma;
    int days;
    std::cin >> seed >> p >> i0 >> contacts >> beta >> gamma >> days;
    Rng rng(seed);
    std::vector<State> state(p, State::S);
    for (std::uint64_t i = 0; i < i0; ++i) state[i] = State::I;
    for (int d = 1; d <= days; ++d) {
        const std::vector<State> start = state;      // the snapshot
        for (std::uint64_t i = 0; i < p; ++i) {
            if (start[i] != State::I) continue;
            for (std::uint64_t c = 0; c < contacts; ++c) {
                const std::uint64_t j = rng.bounded(p);
                const std::uint64_t r = rng.bounded(1000);
                if (start[j] == State::S && r < beta) state[j] = State::I;
            }
            if (rng.bounded(1000) < gamma) state[i] = State::R;
        }
        long long s = 0, inf = 0, rec = 0;
        for (State x : state) {
            if (x == State::S) ++s;
            else if (x == State::I) ++inf;
            else ++rec;
        }
        std::cout << "day " << d << ": " << s << ' ' << inf << ' ' << rec << '\n';
        if (inf == 0) break;
    }
}
```

```hint
Read from the snapshot, write to the live state. A newly infected agent is `S` in the snapshot, so it
doesn't act today, and an agent hit twice in one day is simply set to `I` twice.
```

```hint
Draw `j` and the transmission number for every contact, in that order, even when `j` is already infected:
skipping a draw shifts every later random number.
```

```stdin
1 10 1 2 500 300 10
```

```expected
day 1: 8 2 0
day 2: 7 3 0
day 3: 3 6 1
day 4: 3 6 1
day 5: 3 5 2
day 6: 2 5 3
day 7: 1 4 5
day 8: 0 5 5
day 9: 0 5 5
day 10: 0 3 7
```

```stdin
7 5 5 3 1000 1000 10
```

```expected
day 1: 0 0 5
```

```stdin
2024 1000 5 4 120 100 40
```

```expected hidden
day 1: 993 7 0
day 2: 986 13 1
day 3: 978 20 2
day 4: 971 22 7
day 5: 962 30 8
day 6: 952 36 12
day 7: 936 48 16
day 8: 907 73 20
day 9: 880 94 26
day 10: 840 126 34
day 11: 796 153 51
day 12: 737 191 72
day 13: 659 251 90
day 14: 582 296 122
day 15: 513 326 161
day 16: 442 368 190
day 17: 367 418 215
day 18: 297 449 254
day 19: 227 477 296
day 20: 181 465 354
day 21: 139 452 409
day 22: 118 426 456
day 23: 98 394 508
day 24: 85 369 546
day 25: 69 355 576
day 26: 61 339 600
day 27: 52 315 633
day 28: 49 285 666
day 29: 45 262 693
day 30: 38 243 719
day 31: 36 224 740
day 32: 34 207 759
day 33: 29 196 775
day 34: 25 182 793
day 35: 21 161 818
day 36: 19 144 837
day 37: 19 131 850
day 38: 19 111 870
day 39: 17 102 881
day 40: 16 88 896
```

```stdin
3 1 1 1 1000 0 3
```

```expected hidden
day 1: 0 1 0
day 2: 0 1 0
day 3: 0 1 0
```
:::
