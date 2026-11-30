---
title: Bandits and Q-Learning
summary: The exploration-exploitation trade-off in multi-armed bandits with incremental means, epsilon-greedy and UCB1, then Q-learning, which learns optimal action values from sampled experience without a model, all driven by the track's seeded generator.
---

Value and policy iteration need the MDP's transition probabilities. Usually you don't have them: a
robot doesn't know the physics of its gripper, a recommender doesn't know how users react. **Model-free**
methods learn from **experience**: try actions, observe rewards, update estimates. The first problem they
face is the oldest dilemma in RL: should you **exploit** what looks best so far, or **explore** something
that might be better?

## Multi-armed bandits

A **bandit** is an MDP with one state: `K` slot machines ("arms"), each paying a random reward from an
unknown distribution. Each pull you choose an arm and want to maximize the total reward. A/B testing,
choosing ads, picking the fastest server and tuning hyperparameters are all bandit problems.

The agent keeps, for every arm, the number of pulls `n_a` and the **mean reward** observed `Q_a`. The mean
is updated **incrementally**, without storing every reward:

```
n_a = n_a + 1
Q_a = Q_a + (r - Q_a) / n_a
```

This is "move the estimate a fraction of the way toward the new sample", the same shape as an SGD step
with learning rate `1 / n_a`. Replacing `1 / n_a` by a constant `alpha` gives an exponential moving
average that tracks a changing environment, which is exactly the Q-learning update below.

### Epsilon-greedy

With probability `epsilon` pick a uniformly random arm (explore), otherwise the arm with the highest
`Q_a` (exploit). Simple and robust; its weakness is that it keeps exploring obviously bad arms at the same
rate forever. **The track's rule:** draw `u = rng.uniform()`; if `u < epsilon`, the arm is `rng.below(K)`
(a second draw); otherwise it is the greedy arm (values within `1e-9` tie, the smallest index wins).

### UCB1

**Upper Confidence Bound** (Auer et al., 2002) explores where it is **uncertain**. After pulling every arm
once, it picks

```
argmax over a of   Q_a + sqrt(2 ln t / n_a)          t = total pulls so far
```

The bonus is large for arms pulled rarely and shrinks as `n_a` grows, while `ln t` grows slowly so that no
arm is abandoned forever. "Optimism in the face of uncertainty" gives a regret (reward lost compared to
always pulling the best arm) that grows only like `log T`, which is provably the best possible order.

```cpp run
#include <cstddef>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    double uniform() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};

int main() {
    const std::vector<double> p{0.2, 0.5, 0.7};        // true (hidden) success probabilities
    const double kTie = 1e-9;
    for (double eps : {0.0, 0.1, 0.5}) {
        Rng rng(1);
        std::vector<int> n(p.size(), 0);
        std::vector<double> q(p.size(), 0.0);
        int total = 0;
        for (int t = 0; t < 1000; ++t) {
            std::size_t a = 0;
            double u = rng.uniform();
            if (u < eps) {
                a = static_cast<std::size_t>(rng.below(p.size()));
            } else {
                for (std::size_t i = 1; i < p.size(); ++i)
                    if (q[i] > q[a] + kTie) a = i;
            }
            int r = rng.uniform() < p[a] ? 1 : 0;
            ++n[a];
            q[a] += (r - q[a]) / n[a];
            total += r;
        }
        std::cout << "epsilon " << fmt(eps, 1) << ": pulls " << n[0] << ' ' << n[1] << ' ' << n[2]
                  << ", total reward " << total << '\n';
    }
}
```

```output
epsilon 0.0: pulls 1000 0 0, total reward 212
epsilon 0.1: pulls 51 45 904, total reward 670
epsilon 0.5: pulls 181 169 650, total reward 565
```

With `epsilon = 0` the agent tried arm 0 first (all estimates start at 0, so the tie goes to the
smallest index), and since every estimate stays at 0 until a pull succeeds, pure greed can lock onto
whatever happened to pay first. A little exploration finds the best arm; too much wastes pulls on the bad
ones.

## Q-learning

**Q-learning** (Watkins, 1989) learns the optimal action values `Q*(s, a)` of an MDP from transitions
`(s, a, r, s')` it experiences, without knowing `P`. After each step:

```
target   = r + gamma * max over a' of Q(s', a')         (0 instead of the max if s' is terminal)
Q(s, a) += alpha * (target - Q(s, a))
```

It is value iteration's Bellman optimality backup, applied to **one sampled** next state instead of an
expectation over all of them, and smoothed with a learning rate `alpha`. Remarkably, it converges to `Q*`
(under conditions on `alpha` and on visiting every state-action pair often enough) **whatever policy
generated the experience**: it is **off-policy**. In practice the agent behaves epsilon-greedily with
respect to its current `Q`, so it mostly follows what it believes is best while still exploring.

Deep Q-networks (DQN, 2015) replace the table by a neural network that maps an Atari screen to `Q` values
for each joystick action, and add a replay buffer and a target network to keep the training stable. The
update is the one above.

**The track's Q-learning rules:**

- Episodes start in the start state and end on entering a terminal state or after `max_steps` steps.
- Action choice: epsilon-greedy with the bandit rule above (`u = rng.uniform()`, explore with
  `rng.below(4)` if `u < epsilon`, else greedy with ties to the smallest action).
- The environment step happens after the action choice (with slip, one more draw; see the challenges).
- Update exactly `Q[s][a] += alpha * (target - Q[s][a])`, with all `Q` starting at 0.

:::quiz
A bandit arm has been pulled 4 times with mean reward `0.5`. It is pulled again and pays `1`. What is the
new mean with the incremental update?

- [ ] `0.75`
- [x] `0.6`
- [ ] `0.625`
- [ ] `1.5 / 5 = 0.3`

`n` becomes 5 and `Q = 0.5 + (1 - 0.5) / 5 = 0.6`, the same as `(4 * 0.5 + 1) / 5`.
:::

:::quiz
In Q-learning, the agent in state `s` takes `a`, gets `r = -1` and lands in `s'` where
`max Q(s', .) = 4`. With `gamma = 0.5`, `alpha = 0.1` and `Q(s, a) = 2`, what is the updated `Q(s, a)`?

- [ ] `1.0`
- [x] `1.9`
- [ ] `2.1`
- [ ] `3.0`

`target = -1 + 0.5 * 4 = 1`, and `Q = 2 + 0.1 * (1 - 2) = 1.9`.
:::

:::exercise Incremental mean estimates {easy}
Track the estimated value of each bandit arm with the incremental mean update.

**Input:** `K n`, then `n` pulls as `arm reward`.
**Output:** one line per arm: `arm a: pulls N mean M` with the mean to 4 decimals (arms never pulled
have mean `0.0000`).

```cpp starter
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int k, n;
    std::cin >> k >> n;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

int main() {
    int k, n;
    std::cin >> k >> n;
    std::vector<int> pulls(k, 0);
    std::vector<double> mean(k, 0.0);
    for (int i = 0; i < n; ++i) {
        int a;
        double r;
        std::cin >> a >> r;
        ++pulls[a];
        mean[a] += (r - mean[a]) / pulls[a];
    }
    for (int a = 0; a < k; ++a) std::cout << "arm " << a << ": pulls " << pulls[a] << " mean " << fmt(mean[a], 4) << '\n';
}
```

```hint
Increment the count **before** dividing: the first pull should set the mean to exactly the reward.
```

```stdin
3 6
0 1
1 0
0 0
2 5
0 1
1 3
```

```expected
arm 0: pulls 3 mean 0.6667
arm 1: pulls 2 mean 1.5000
arm 2: pulls 1 mean 5.0000
```

```stdin
2 3
1 -2
1 -3
1 10
```

```expected hidden
arm 0: pulls 0 mean 0.0000
arm 1: pulls 3 mean 1.6667
```
:::

:::exercise UCB1 bandit {medium}
Simulate the UCB1 algorithm on Bernoulli arms with the track's `Rng`.

Pull each arm once, in order `0..K-1`. After that, with `t` the total number of pulls so far, pull the arm
maximizing `Q_a + sqrt(2 ln t / n_a)` (values within `1e-9` tie; smallest index wins). Every pull draws one
`rng.uniform()`: the reward is `1` if it is `< p_a`, else `0`. Update the mean incrementally.

**Input:** `K T seed`, then the `K` probabilities.
**Output:** `pulls:` with the pull count of each arm, then `total reward: R`.

```cpp starter
#include <cmath>
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    int k, t;
    std::uint64_t seed;
    std::cin >> k >> t >> seed;
}
```

```cpp solution
#include <cmath>
#include <cstdint>
#include <iostream>
#include <vector>

struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    double uniform() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }
};

int main() {
    int k, t;
    std::uint64_t seed;
    std::cin >> k >> t >> seed;
    std::vector<double> p(k);
    for (auto& x : p) std::cin >> x;
    Rng rng(seed);
    std::vector<int> n(k, 0);
    std::vector<double> q(k, 0.0);
    long long total = 0;
    const double kTie = 1e-9;
    for (int step = 0; step < t; ++step) {
        int a = 0;
        if (step < k) {
            a = step;
        } else {
            double best = 0;
            for (int i = 0; i < k; ++i) {
                double ucb = q[i] + std::sqrt(2.0 * std::log(static_cast<double>(step)) / n[i]);
                if (i == 0 || ucb > best + kTie) best = ucb, a = i;
            }
        }
        int r = rng.uniform() < p[a] ? 1 : 0;
        ++n[a];
        q[a] += (r - q[a]) / n[a];
        total += r;
    }
    std::cout << "pulls:";
    for (int c : n) std::cout << ' ' << c;
    std::cout << "\ntotal reward: " << total << '\n';
}
```

```hint
`t` in the formula is the number of pulls made **before** the current one: after the `K` initial pulls,
the first UCB choice uses `t = K`.
```

```hint
Draw the reward's random number only after choosing the arm; UCB1 itself is deterministic given the
statistics.
```

```stdin
3 200 1
0.2 0.5 0.7
```

```expected
pulls: 19 40 141
total reward: 121
```

```stdin
2 50 9
0.5 0.5
```

```expected
pulls: 21 29
total reward: 25
```

```stdin
4 500 31337
0.1 0.15 0.12 0.3
```

```expected hidden
pulls: 63 119 66 252
total reward: 103
```

```checks
must std::sqrt :: Compute the UCB exploration bonus with std::sqrt.
must std::log :: The bonus uses the natural logarithm of t.
```
:::

:::exercise Q-learning in a corridor {medium}
Train a Q-learning agent in a **one-row** track gridworld (no slip) and report what it learned.

**Input:** the row (cells `.`, `S`, `G`, `P`, `#`; exactly one `S`), then
`gamma alpha epsilon step_reward goal_reward pit_reward`, then `episodes max_steps seed`.
Use the track's rules: epsilon-greedy with `u = rng.uniform()` and `rng.below(4)` (actions up, right,
down, left; up and down hit the border and stay), the move and reward rules of the gridworld, and
`Q[s][a] += alpha * (target - Q[s][a])` with `target = r` when the new cell is terminal.
**Output:** `policy:` and the greedy action character of every cell (`^ > v <`, ties to the earlier
action; `#`, `G`, `P` as themselves) with no spaces; `start value: V` (the largest `Q` of `S`,
4 decimals); `last episode steps: N`.

```cpp starter
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string row;
    std::cin >> row;
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    double uniform() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};

int main() {
    std::string row;
    std::cin >> row;
    double gamma, alpha, eps, step_r, goal_r, pit_r;
    std::cin >> gamma >> alpha >> eps >> step_r >> goal_r >> pit_r;
    int episodes, max_steps;
    std::uint64_t seed;
    std::cin >> episodes >> max_steps >> seed;
    const int w = static_cast<int>(row.size());
    const int dc[4] = {0, 1, 0, -1};
    const double kTie = 1e-9;
    std::vector<std::array<double, 4>> q(w, {0, 0, 0, 0});
    auto terminal = [&](int c) { return row[c] == 'G' || row[c] == 'P'; };
    auto greedy = [&](int c) {
        int best = 0;
        for (int a = 1; a < 4; ++a)
            if (q[c][a] > q[c][best] + kTie) best = a;
        return best;
    };
    const int start = static_cast<int>(row.find('S'));
    Rng rng(seed);
    int last_steps = 0;
    for (int e = 0; e < episodes; ++e) {
        int s = start, steps = 0;
        while (!terminal(s) && steps < max_steps) {
            int a;
            double u = rng.uniform();
            if (u < eps) a = static_cast<int>(rng.below(4));
            else a = greedy(s);
            int s2 = s + dc[a];
            if (s2 < 0 || s2 >= w || row[s2] == '#') s2 = s;
            double r = row[s2] == 'G' ? goal_r : row[s2] == 'P' ? pit_r : step_r;
            double target = r;
            if (!terminal(s2)) target += gamma * q[s2][greedy(s2)];
            q[s][a] += alpha * (target - q[s][a]);
            s = s2;
            ++steps;
        }
        last_steps = steps;
    }
    const std::string arrows = "^>v<";
    std::cout << "policy: ";
    for (int c = 0; c < w; ++c) std::cout << (terminal(c) || row[c] == '#' ? row[c] : arrows[greedy(c)]);
    std::cout << "\nstart value: " << fmt(q[start][greedy(start)], 4) << "\nlast episode steps: " << last_steps << '\n';
}
```

```hint
`max over a' of Q(s', a')` equals `Q(s', greedy(s'))`, so one `greedy` function serves both the action
choice and the target.
```

```hint
The second random draw (`rng.below(4)`) happens **only** when exploring. Drawing it every step shifts the
random stream and changes everything after.
```

```stdin
S...G
0.9 0.5 0.2 0 1 -1
200 50 42
```

```expected
policy: >>>>G
start value: 0.7290
last episode steps: 5
```

```stdin
P..S..G
0.95 0.3 0.3 -0.01 1 -1
300 100 7
```

```expected
policy: P>>>>>G
start value: 0.8830
last episode steps: 6
```

```stdin
G..S..P
0.9 0.5 0.1 -0.1 1 -1
100 30 3
```

```expected hidden
policy: G<<<<^P
start value: 0.6200
last episode steps: 3
```

```checks
must 0x9[eE]3779[bB]97[fF]4[aA]7[cC]15 :: Use the track's splitmix64 Rng.
```
:::
