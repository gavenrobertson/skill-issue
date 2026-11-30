---
title: MDPs, Rewards and Returns
summary: The reinforcement learning setting as a Markov decision process, discounted returns and why we discount, policies and value functions, the Bellman expectation equation, iterative policy evaluation and Monte Carlo estimates from simulated episodes.
---

Everything so far in this track has been **supervised**: a dataset says what the right answer is, and
the model learns to reproduce it. **Reinforcement learning** (RL) has no answer key. An **agent** acts in
an **environment**, gets a numerical **reward** now and then, and must discover which behavior earns the
most reward over time. RL trained AlphaGo and the controllers of robots and data-center cooling, and its
fine-tuning methods (RLHF, RL from verifiable rewards) are how chat models learn to be helpful.

## The agent-environment loop

At each time step `t` the agent observes a **state** `s_t`, chooses an **action** `a_t`, and the
environment responds with a **reward** `r_{t+1}` and a next state `s_{t+1}`:

```
     state s_t, reward r_t
   +--------------------------+
   v                          |
 agent --- action a_t ---> environment
```

A sequence from a start state to a **terminal** state is an **episode** (a game, a delivery, a
conversation); some tasks are continuing and never end.

## Markov decision processes

The standard model is a **Markov decision process** (MDP), a tuple `(S, A, P, R, gamma)`:

| Symbol | Meaning |
| --- | --- |
| `S` | the set of states |
| `A` | the set of actions |
| `P(s' | s, a)` | the probability of moving to `s'` when taking `a` in `s` |
| `R(s, a, s')` | the reward for that transition |
| `gamma` | the discount factor, `0 <= gamma <= 1` |

"Markov" means the next state depends only on the current state and action, not on the history: the
state must contain everything that matters. A chess position is Markov; a single frame of a video game
usually isn't (it doesn't show velocities), which is why game-playing agents stack several frames.

## Returns and discounting

The agent wants to maximize not the next reward but the **return**, the (discounted) sum of all future
rewards:

```
G_t = r_{t+1} + gamma * r_{t+2} + gamma^2 * r_{t+3} + ...  =  r_{t+1} + gamma * G_{t+1}
```

Why discount?

- **Mathematics:** with `gamma < 1` and bounded rewards, the infinite sum of a continuing task is finite.
- **Uncertainty:** a reward far in the future is less certain to arrive.
- **Preference:** sooner is better. With a step cost and `gamma < 1`, the agent prefers short paths.

`gamma = 0` makes the agent completely myopic; `gamma = 0.99` gives an effective horizon of about
`1 / (1 - gamma) = 100` steps. The recursive form `G_t = r_{t+1} + gamma * G_{t+1}` computes all returns of
an episode in one backward pass:

```cpp run
#include <cstddef>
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
    std::vector<double> rewards{-1, -1, -1, 10};   // three steps of cost, then the goal
    for (double gamma : {1.0, 0.9, 0.5}) {
        std::vector<double> g(rewards.size());
        double next = 0;
        for (std::size_t t = rewards.size(); t-- > 0;) g[t] = next = rewards[t] + gamma * next;
        std::cout << "gamma " << fmt(gamma, 1) << ": returns";
        for (double x : g) std::cout << ' ' << fmt(x, 4);
        std::cout << '\n';
    }
}
```

```output
gamma 1.0: returns 7.0000 8.0000 9.0000 10.0000
gamma 0.9: returns 4.5800 6.2000 8.0000 10.0000
gamma 0.5: returns -0.5000 1.0000 4.0000 10.0000
```

## Policies and value functions

A **policy** `pi` says what to do: deterministic (`pi(s) = a`) or stochastic (`pi(a | s)`). Its quality
is measured by **value functions**:

- `V^pi(s)`: the expected return starting from `s` and following `pi`;
- `Q^pi(s, a)`: the expected return after taking `a` in `s`, then following `pi`.

They satisfy the **Bellman expectation equation**: the value of a state is the expected immediate reward
plus the discounted value of where you land,

```
V^pi(s) = sum over s' of P(s' | s, pi(s)) * (R(s, pi(s), s') + gamma * V^pi(s'))
```

with `V(terminal) = 0`. For a small MDP you can solve this system of linear equations directly, but the
standard approach is **iterative policy evaluation**: start from `V = 0` and repeatedly apply the
right-hand side to every state (one **sweep**), using the previous sweep's values (a "synchronous" or
Jacobi update). The values converge to `V^pi` because each sweep shrinks the error by a factor `gamma`.

## Monte Carlo estimation

If you can **simulate** the environment but don't know `P`, you can estimate `V^pi(s)` by running many
episodes from `s` and averaging their returns. To simulate a stochastic transition with the track's
`Rng`, use inverse-CDF sampling exactly as in the LLM sampler: draw `u = rng.uniform()`, walk the possible
next states in a fixed order adding their probabilities, and take the first one where `u < cum`. The
estimate's error shrinks like `1 / sqrt(episodes)`, and this "learn from sampled experience" idea is
the basis of the model-free methods in lesson 3.

:::quiz
An episode's rewards are `0, 0, 1` and `gamma = 0.5`. What is the return `G_0`?

- [ ] `1`
- [ ] `0.5`
- [x] `0.25`
- [ ] `0.125`

`G_0 = 0 + 0.5 * 0 + 0.5^2 * 1 = 0.25`. The reward arrives two steps after the first one, so it is
discounted twice.
:::

:::quiz
Why does an agent with a reward of `-1` per step and `+10` at the goal prefer shorter paths even when
`gamma = 1`?

- [x] every extra step costs `-1`, so shorter paths have a higher return
- [ ] because `gamma = 1` discounts the goal reward
- [ ] it doesn't: with `gamma = 1` all paths to the goal have the same return
- [ ] because of the Markov property

With `gamma = 1` there is no discounting, but the step cost alone makes a path of length `n` worth
`10 - (n - 1)` (if the goal step itself gives `+10`). With a step reward of 0 and `gamma = 1`, all paths
would indeed tie, and `gamma < 1` would be needed to prefer short ones.
:::

:::exercise Discounted returns {easy}
Compute the return `G_t` for every step of an episode.

**Input:** `gamma T`, then the `T` rewards `r_1 .. r_T` (`r_{t+1}` is the reward received after the action
at step `t`).
**Output:** `G_0 .. G_{T-1}` on one line with 4 decimals, separated by spaces.

```cpp starter
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    double gamma;
    int t;
    std::cin >> gamma >> t;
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
    double gamma;
    int t;
    std::cin >> gamma >> t;
    std::vector<double> r(t), g(t);
    for (auto& x : r) std::cin >> x;
    double next = 0;
    for (int i = t - 1; i >= 0; --i) g[i] = next = r[i] + gamma * next;
    for (int i = 0; i < t; ++i) std::cout << (i ? " " : "") << fmt(g[i], 4);
    std::cout << '\n';
}
```

```hint
Go backwards: `G_{T-1} = r_T`, and `G_t = r_{t+1} + gamma * G_{t+1}`. One loop, no powers.
```

```stdin
0.9 4
-1 -1 -1 10
```

```expected
4.5800 6.2000 8.0000 10.0000
```

```stdin
0.5 3
0 0 1
```

```expected
0.2500 0.5000 1.0000
```

```stdin
0 3
5 -2 7
```

```expected hidden
5.0000 -2.0000 7.0000
```

```stdin
1 1
-3.5
```

```expected hidden
-3.5000
```
:::

:::exercise Iterative policy evaluation {medium}
Evaluate a fixed deterministic policy on an MDP by synchronous sweeps of the Bellman expectation
equation, starting from `V = 0`.

**Input:** `nS gamma K` (states `0..nS-1`, `K` sweeps), then `m` and `m` transitions `s a s2 prob reward`,
then the policy: `nS` actions, `-1` meaning the state is **terminal** (its value stays 0). Each sweep
computes, for every non-terminal `s`, `V_new(s) = sum over the transitions of (s, pi(s)) of prob * (reward
+ gamma * V_old(s2))` using only the previous sweep's values.
**Output:** the `nS` values after `K` sweeps, 4 decimals, on one line.

```cpp starter
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int ns, k;
    double gamma;
    std::cin >> ns >> gamma >> k;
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

struct Transition {
    int s, a, s2;
    double prob, reward;
};

int main() {
    int ns, k;
    double gamma;
    std::cin >> ns >> gamma >> k;
    int m;
    std::cin >> m;
    std::vector<Transition> tr(m);
    for (auto& t : tr) std::cin >> t.s >> t.a >> t.s2 >> t.prob >> t.reward;
    std::vector<int> pi(ns);
    for (auto& a : pi) std::cin >> a;
    std::vector<double> v(ns, 0.0);
    for (int sweep = 0; sweep < k; ++sweep) {
        std::vector<double> next(ns, 0.0);
        for (const auto& t : tr)
            if (pi[t.s] >= 0 && t.a == pi[t.s]) next[t.s] += t.prob * (t.reward + gamma * v[t.s2]);
        v = next;
    }
    for (int s = 0; s < ns; ++s) std::cout << (s ? " " : "") << fmt(v[s], 4);
    std::cout << '\n';
}
```

```hint
Synchronous means: compute all new values into a separate vector from the old one, then replace. Updating
in place ("Gauss-Seidel") also converges, but gives different numbers after a fixed number of sweeps.
```

```hint
Terminal states never change: they have no transitions under the policy and keep `V = 0`.
```

```stdin
3 0.9 50
4
0 0 1 1 -1
1 0 2 0.8 10
1 0 0 0.2 -1
2 0 2 1 0
0 0 -1
```

```expected
7.1838 9.0931 0.0000
```

```stdin
2 0.5 3
2
0 1 1 1 2
1 0 0 1 4
1 0
```

```expected
4.5000 6.0000
```

```stdin
4 0.95 200
6
0 0 1 0.5 0
0 0 2 0.5 0
1 1 3 1 1
2 0 3 0.9 5
2 0 0 0.1 -2
3 0 3 1 0
0 1 0 -1
```

```expected hidden
2.6365 1.0000 4.5505 0.0000
```
:::

:::exercise Monte Carlo value estimate {medium}
Estimate `V^pi(start)` by simulating episodes of an MDP with the track's `Rng`.

The MDP and policy use the format of the previous exercise. An episode starts in `start` and repeats:
if the state is terminal, stop; otherwise take `pi(s)`, draw `u = rng.uniform()`, walk the transitions of
`(s, pi(s))` **in input order** adding their probabilities into `cum`, and move along the first one with
`u < cum` (if none, the last one), collecting its reward. An episode also stops after `maxT` steps. The
return is discounted from the episode's first step.

**Input:** `nS gamma`, `m` transitions, the policy, then `start episodes maxT seed`. One `Rng(seed)` is
used for all episodes.
**Output:** `mean return: X` and `mean length: Y` (steps per episode), both with 4 decimals.

```cpp starter
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int ns;
    double gamma;
    std::cin >> ns >> gamma;
}
```

```cpp solution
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
};

struct Transition {
    int s, a, s2;
    double prob, reward;
};

int main() {
    int ns;
    double gamma;
    std::cin >> ns >> gamma;
    int m;
    std::cin >> m;
    std::vector<Transition> tr(m);
    for (auto& t : tr) std::cin >> t.s >> t.a >> t.s2 >> t.prob >> t.reward;
    std::vector<int> pi(ns);
    for (auto& a : pi) std::cin >> a;
    int start, episodes, max_t;
    std::uint64_t seed;
    std::cin >> start >> episodes >> max_t >> seed;

    Rng rng(seed);
    double total_return = 0;
    long long total_steps = 0;
    for (int e = 0; e < episodes; ++e) {
        int s = start, steps = 0;
        double g = 0, discount = 1;
        while (pi[s] >= 0 && steps < max_t) {
            double u = rng.uniform(), cum = 0;
            const Transition* chosen = nullptr;
            for (const auto& t : tr) {
                if (t.s != s || t.a != pi[s]) continue;
                chosen = &t;                       // remembers the last one in case none matches
                cum += t.prob;
                if (u < cum) break;
            }
            g += discount * chosen->reward;
            discount *= gamma;
            s = chosen->s2;
            ++steps;
        }
        total_return += g;
        total_steps += steps;
    }
    std::cout << "mean return: " << fmt(total_return / episodes, 4) << '\n';
    std::cout << "mean length: " << fmt(static_cast<double>(total_steps) / episodes, 4) << '\n';
}
```

```hint
Accumulate the return forwards with a running discount factor: `G += discount * r; discount *= gamma`.
```

```hint
Draw exactly one `u` per step, even when the action has a single possible outcome: otherwise your
random stream gets out of step with the expected one.
```

```stdin
3 0.9
4
0 0 1 1 -1
1 0 2 0.8 10
1 0 0 0.2 -1
2 0 2 1 0
0 0 -1
0 1000 100 42
```

```expected
mean return: 7.1382
mean length: 2.5360
```

```stdin
2 1
2
0 0 0 0.5 1
0 0 1 0.5 0
0 -1
0 2000 50 7
```

```expected
mean return: 1.0350
mean length: 2.0350
```

```stdin
2 1
2
0 0 0 0.5 1
0 0 1 0.5 0
0 -1
0 10 3 99
```

```expected hidden
mean return: 0.8000
mean length: 1.6000
```

```checks
must 0x9[eE]3779[bB]97[fF]4[aA]7[cC]15 :: Use the track's splitmix64 Rng.
```
:::
