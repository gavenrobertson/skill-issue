---
title: "Reinforcement Learning and Deployment: Challenges"
summary: Hard problems that plan and learn in gridworlds and bandits with exact, seeded rules, then ship models, from a graph-executing inference runtime with memory accounting to a versioned weight-file loader with an upgrade path and a drift monitor.
---

The first three problems are reinforcement learning with every detail fixed (move rules, slip order,
random draws, tie rules), so that a correct agent reproduces the expected policy exactly. The last three
are deployment: execute a model graph, load and upgrade model files safely, and watch production data
for drift. As always, hidden tests probe the edges: unreachable goals, zero exploration, cycles in
graphs, truncated files.

The gridworld, its move and reward rules, the slip order (intended, left, right) and the tie rule (within
`1e-9`, earlier action in the order up, right, down, left) are those of the value iteration lesson. The
`Rng` is the track's splitmix64 generator with `uniform()` and `below(n)`.

## Warm-up: predict the output

:::quiz
In a deterministic gridworld with `gamma = 0`, a cell is two steps from the goal (`goal_reward = 1`,
`step_reward = -0.1`). After value iteration, what is its value, and which direction does the policy
point?

- [ ] `0.9`, toward the goal
- [x] `-0.1`, and the policy is simply the first action (up), since every move scores `-0.1`
- [ ] `0`, the policy is undefined
- [ ] `1`, toward the goal

With `gamma = 0` only the immediate reward counts. From two steps away no single move reaches the goal,
so every action is worth `-0.1`, all four tie, and the tie rule picks up. Only cells adjacent to the goal
point at it.
:::

:::quiz
A server's batch time is `20 ms + 1 ms per request`. How do throughput and per-batch time change between
batches of 1 and batches of 16?

- [ ] throughput doubles; batch time doubles
- [x] throughput grows from about 48 to about 444 requests per second; batch time grows from 21 to 36 ms
- [ ] both stay the same: the per-request cost is 1 ms either way
- [ ] throughput grows 16 times; batch time stays 21 ms

`1000 / 21 ≈ 48` requests per second versus `16 * 1000 / 36 ≈ 444`. The fixed overhead is amortized over
the batch, at the price of a longer wait for each request.
:::

## Problems

:::exercise Value iteration on a slippery gridworld {hard}
Plan in the track's gridworld **with slip**: run `K` synchronous sweeps of value iteration from `V = 0`,
then extract the greedy policy.

`Q(s, a) = (1 - 2*slip) * (R + gamma * V(s_intended)) + slip * (R + gamma * V(s_left)) + slip * (R + gamma * V(s_right))`,
where each term uses the move and reward rule for that direction ("left" is 90 degrees counterclockwise
of `a`, "right" clockwise), summed in that order.

**Input:** `H W`, the grid (exactly one `S`), then `gamma step_reward goal_reward pit_reward slip K`.
**Output:** `values:` and the grid of values (2 decimals for free cells including `S`; `#`, `G`, `P` for the
others; single spaces), `policy:` and the policy grid (no spaces), then `start value: V` (4 decimals).

```cpp starter
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int h, w;
    std::cin >> h >> w;
}
```

```cpp solution
#include <algorithm>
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
    int h, w;
    std::cin >> h >> w;
    std::vector<std::string> grid(h);
    for (auto& row : grid) std::cin >> row;
    double gamma, step, goal, pit, slip;
    int k;
    std::cin >> gamma >> step >> goal >> pit >> slip >> k;
    const int dr[4] = {-1, 0, 1, 0}, dc[4] = {0, 1, 0, -1};
    auto free_cell = [&](int r, int c) { return grid[r][c] != '#' && grid[r][c] != 'G' && grid[r][c] != 'P'; };
    using Grid = std::vector<std::vector<double>>;
    // value of moving in direction a from (r, c): reward + gamma * V(next)
    auto move_value = [&](const Grid& v, int r, int c, int a) {
        int r2 = r + dr[a], c2 = c + dc[a];
        if (r2 < 0 || r2 >= h || c2 < 0 || c2 >= w || grid[r2][c2] == '#') r2 = r, c2 = c;
        double reward = grid[r2][c2] == 'G' ? goal : grid[r2][c2] == 'P' ? pit : step;
        return reward + gamma * v[r2][c2];
    };
    auto q_value = [&](const Grid& v, int r, int c, int a) {
        return (1 - 2 * slip) * move_value(v, r, c, a) + slip * move_value(v, r, c, (a + 3) % 4) +
               slip * move_value(v, r, c, (a + 1) % 4);
    };
    Grid v(h, std::vector<double>(w, 0.0));
    for (int sweep = 0; sweep < k; ++sweep) {
        Grid next = v;
        for (int r = 0; r < h; ++r)
            for (int c = 0; c < w; ++c) {
                if (!free_cell(r, c)) continue;
                double best = q_value(v, r, c, 0);
                for (int a = 1; a < 4; ++a) best = std::max(best, q_value(v, r, c, a));
                next[r][c] = best;
            }
        v = next;
    }
    const double kTie = 1e-9;
    const std::string arrows = "^>v<";
    int sr = 0, sc = 0;
    std::cout << "values:\n";
    for (int r = 0; r < h; ++r) {
        for (int c = 0; c < w; ++c) {
            if (grid[r][c] == 'S') sr = r, sc = c;
            std::cout << (c ? " " : "");
            if (free_cell(r, c)) std::cout << fmt(v[r][c], 2);
            else std::cout << grid[r][c];
        }
        std::cout << '\n';
    }
    std::cout << "policy:\n";
    for (int r = 0; r < h; ++r) {
        for (int c = 0; c < w; ++c) {
            if (!free_cell(r, c)) {
                std::cout << grid[r][c];
                continue;
            }
            int best_a = 0;
            double best = q_value(v, r, c, 0);
            for (int a = 1; a < 4; ++a) {
                double q = q_value(v, r, c, a);
                if (q > best + kTie) best = q, best_a = a;
            }
            std::cout << arrows[best_a];
        }
        std::cout << '\n';
    }
    std::cout << "start value: " << fmt(v[sr][sc], 4) << '\n';
}
```

```hint
Write `move_value(V, cell, direction)` (move rule, reward, `reward + gamma * V(next)`) once, then
`Q = (1 - 2*slip) * move_value(a) + slip * move_value((a + 3) % 4) + slip * move_value((a + 1) % 4)`.
```

```hint
With slip, cells next to a pit learn to point **away** from it even if that is not the shortest path:
a sideways slip into the pit costs more than the extra steps.
```

```stdin
3 4
...G
.#.P
S...
0.9 -0.04 1 -1 0.1 200
```

```expected
values:
0.61 0.77 0.93 G
0.49 # 0.58 P
0.37 0.33 0.43 0.19
policy:
>>>G
^#^P
^>^<
start value: 0.3739
```

```stdin
3 4
...G
.#.P
S...
1 -0.04 1 -1 0.1 300
```

```expected
values:
0.85 0.91 0.96 G
0.80 # 0.70 P
0.75 0.70 0.65 0.43
policy:
>>>G
^#^P
^<<<
start value: 0.7453
```

```stdin
4 4
S...
.#P.
....
P..G
0.95 -0.1 10 -10 0.2 300
```

```expected hidden
values:
3.37 2.93 3.23 4.90
3.98 # P 6.06
4.50 7.79 8.48 9.35
P 8.28 9.35 G
policy:
v<^v
v#P>
^>vv
P>>G
start value: 3.3652
```

```stdin
2 3
S#G
.#.
0.9 -1 5 -5 0 50
```

```expected hidden
values:
-9.95 # G
-9.95 # 5.00
policy:
^#G
^#^
start value: -9.9485
```
:::

:::exercise Q-learning on a slippery gridworld {hard}
Train a tabular Q-learning agent in the track's gridworld with slip, with every random draw specified.

**Each step** of an episode (starting at `S`):

1. Draw `u = rng.uniform()`. If `u < epsilon`, the action is `rng.below(4)`; otherwise the greedy action
   (tie rule as always).
2. Draw `u = rng.uniform()` again for the slip: if `u < slip` the agent moves 90 degrees left of the action;
   else if `u < 2 * slip`, 90 degrees right; else in the action's direction.
3. Apply the move and reward rules. Update the **chosen** action:
   `Q[s][a] += alpha * (target - Q[s][a])` with `target = r` if the new cell is terminal, else
   `r + gamma * max_a' Q[s'][a']`.

An episode ends on entering a terminal cell or after `max_steps` steps. All `Q` start at 0, and one
`Rng(seed)` serves all episodes.

**Input:** `H W`, the grid (exactly one `S`), `gamma alpha epsilon step_reward goal_reward pit_reward slip`,
then `episodes max_steps seed`.
**Output:** `policy:` and the greedy policy grid; `start value: V` (largest `Q` at `S`, 4 decimals);
`reached goal: N of E episodes`.

```cpp starter
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int h, w;
    std::cin >> h >> w;
}
```

```cpp solution
#include <array>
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
    int h, w;
    std::cin >> h >> w;
    std::vector<std::string> grid(h);
    for (auto& row : grid) std::cin >> row;
    double gamma, alpha, eps, step_r, goal_r, pit_r, slip;
    std::cin >> gamma >> alpha >> eps >> step_r >> goal_r >> pit_r >> slip;
    int episodes, max_steps;
    std::uint64_t seed;
    std::cin >> episodes >> max_steps >> seed;

    const int dr[4] = {-1, 0, 1, 0}, dc[4] = {0, 1, 0, -1};
    const double kTie = 1e-9, slip_twice = 2 * slip;
    std::vector<std::array<double, 4>> q(static_cast<std::size_t>(h * w), {0, 0, 0, 0});
    auto terminal = [&](int s) { return grid[s / w][s % w] == 'G' || grid[s / w][s % w] == 'P'; };
    auto greedy = [&](int s) {
        int best = 0;
        for (int a = 1; a < 4; ++a)
            if (q[s][a] > q[s][best] + kTie) best = a;
        return best;
    };
    int start = 0;
    for (int r = 0; r < h; ++r)
        for (int c = 0; c < w; ++c)
            if (grid[r][c] == 'S') start = r * w + c;

    Rng rng(seed);
    int reached = 0;
    for (int e = 0; e < episodes; ++e) {
        int s = start;
        for (int t = 0; t < max_steps && !terminal(s); ++t) {
            int a;
            double u = rng.uniform();
            if (u < eps) a = static_cast<int>(rng.below(4));
            else a = greedy(s);
            int dir = a;
            u = rng.uniform();
            if (u < slip) dir = (a + 3) % 4;
            else if (u < slip_twice) dir = (a + 1) % 4;
            int r = s / w + dr[dir], c = s % w + dc[dir];
            if (r < 0 || r >= h || c < 0 || c >= w || grid[r][c] == '#') r = s / w, c = s % w;
            int s2 = r * w + c;
            double reward = grid[r][c] == 'G' ? goal_r : grid[r][c] == 'P' ? pit_r : step_r;
            double target = terminal(s2) ? reward : reward + gamma * q[s2][greedy(s2)];
            q[s][a] += alpha * (target - q[s][a]);
            s = s2;
        }
        if (grid[s / w][s % w] == 'G') ++reached;
    }
    const std::string arrows = "^>v<";
    std::cout << "policy:\n";
    for (int r = 0; r < h; ++r) {
        for (int c = 0; c < w; ++c) {
            char g = grid[r][c];
            std::cout << (g == '#' || g == 'G' || g == 'P' ? g : arrows[greedy(r * w + c)]);
        }
        std::cout << '\n';
    }
    std::cout << "start value: " << fmt(q[start][greedy(start)], 4) << '\n';
    std::cout << "reached goal: " << reached << " of " << episodes << " episodes\n";
}
```

```hint
Every step draws `uniform()` twice (action choice and slip) and sometimes `below(4)` in between. Put the
draws in exactly that order; one extra or missing draw changes the whole run.
```

```hint
The update uses the action the agent **chose**, even when it slipped: from the agent's point of view, that
action led (stochastically) to this outcome, which is exactly what `Q(s, a)` should average over.
```

```stdin
3 4
...G
.#.P
S...
0.9 0.2 0.1 -0.04 1 -1 0.1
500 100 42
```

```expected
policy:
>>>G
^#^P
^>^<
start value: 0.3949
reached goal: 464 of 500 episodes
```

```stdin
1 5
S...G
0.9 0.5 0.3 0 1 -1 0
100 50 7
```

```expected
policy:
>>>>G
start value: 0.7290
reached goal: 83 of 100 episodes
```

```stdin
3 4
...G
.#.P
S...
0.95 0.1 0.2 -0.04 1 -1 0.2
1000 100 2024
```

```expected hidden
policy:
>>>G
^#^P
^<^v
start value: 0.3777
reached goal: 912 of 1000 episodes
```

```stdin
2 3
S.P
..G
0.9 0.5 0 -0.1 1 -1 0
20 10 1
```

```expected hidden
policy:
vvP
>>G
start value: 0.6195
reached goal: 18 of 20 episodes
```

```checks
must 0x9[eE]3779[bB]97[fF]4[aA]7[cC]15 :: Use the track's splitmix64 Rng.
```
:::

:::exercise Bandit showdown {hard}
Compare epsilon-greedy and UCB1 on the same Bernoulli bandit with the same seed.

**Epsilon-greedy** (estimates start at 0, never-pulled arms included): each pull draws `u = rng.uniform()`;
if `u < epsilon` the arm is `rng.below(K)`, else the greedy arm (ties within `1e-9`: smallest index). Then
the reward draw.
**UCB1:** pull arms `0..K-1` once each; then the arm maximizing `Q_a + sqrt(2 ln t / n_a)`, with `t` the
number of pulls so far (ties within `1e-9`: smallest index). Then the reward draw.
**Reward:** every pull draws one `rng.uniform()`; the reward is 1 if it is `< p_arm`, else 0. Means are
updated incrementally. Each algorithm gets its own fresh `Rng(seed)`.

**Input:** `K T seed epsilon`, then the `K` probabilities.
**Output:** for each algorithm (`epsilon-greedy` first, then `ucb1`) a line
`NAME: pulls n0 n1 ... reward R regret X`, where `regret = T * max(p) - R` with 2 decimals; then a line
`winner: NAME` (the larger total reward; `tie` if equal).

```cpp starter
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int k, t;
    std::uint64_t seed;
    double eps;
    std::cin >> k >> t >> seed >> eps;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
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

struct Result {
    std::vector<int> pulls;
    long long reward = 0;
};

Result run(const std::vector<double>& p, int t, std::uint64_t seed, double eps, bool ucb) {
    const int k = static_cast<int>(p.size());
    const double kTie = 1e-9;
    Rng rng(seed);
    Result res{std::vector<int>(k, 0), 0};
    std::vector<double> q(k, 0.0);
    for (int step = 0; step < t; ++step) {
        int a = 0;
        if (ucb) {
            if (step < k) {
                a = step;
            } else {
                double best = 0;
                for (int i = 0; i < k; ++i) {
                    double score = q[i] + std::sqrt(2.0 * std::log(static_cast<double>(step)) / res.pulls[i]);
                    if (i == 0 || score > best + kTie) best = score, a = i;
                }
            }
        } else {
            double u = rng.uniform();
            if (u < eps) {
                a = static_cast<int>(rng.below(static_cast<std::uint64_t>(k)));
            } else {
                for (int i = 1; i < k; ++i)
                    if (q[i] > q[a] + kTie) a = i;
            }
        }
        int r = rng.uniform() < p[a] ? 1 : 0;
        ++res.pulls[a];
        q[a] += (r - q[a]) / res.pulls[a];
        res.reward += r;
    }
    return res;
}

int main() {
    int k, t;
    std::uint64_t seed;
    double eps;
    std::cin >> k >> t >> seed >> eps;
    std::vector<double> p(k);
    for (auto& x : p) std::cin >> x;
    const double best_p = *std::max_element(p.begin(), p.end());
    Result results[2] = {run(p, t, seed, eps, false), run(p, t, seed, eps, true)};
    const char* names[2] = {"epsilon-greedy", "ucb1"};
    for (int i = 0; i < 2; ++i) {
        std::cout << names[i] << ": pulls";
        for (int n : results[i].pulls) std::cout << ' ' << n;
        std::cout << " reward " << results[i].reward << " regret "
                  << fmt(t * best_p - static_cast<double>(results[i].reward), 2) << '\n';
    }
    std::cout << "winner: "
              << (results[0].reward > results[1].reward   ? names[0]
                  : results[1].reward > results[0].reward ? names[1]
                                                          : "tie")
              << '\n';
}
```

```hint
Write one `run(probabilities, T, seed, epsilon, use_ucb)` function returning the pull counts and the
total reward, and call it twice: the two algorithms must not share a generator.
```

```hint
In UCB1, the first `K` pulls are fixed (arm 0, 1, ...) and need no selection draw; only their rewards
draw from the generator. Epsilon-greedy draws for its decision on **every** pull.
```

```stdin
3 1000 42 0.1
0.2 0.5 0.7
```

```expected
epsilon-greedy: pulls 45 76 879 reward 655 regret 45.00
ucb1: pulls 31 184 785 reward 665 regret 35.00
winner: ucb1
```

```stdin
2 200 7 0
0.3 0.6
```

```expected
epsilon-greedy: pulls 200 0 reward 61 regret 59.00
ucb1: pulls 37 163 reward 106 regret 14.00
winner: ucb1
```

```stdin
5 2000 99 0.05
0.1 0.2 0.25 0.22 0.15
```

```expected hidden
epsilon-greedy: pulls 378 25 9 1571 17 reward 406 regret 94.00
ucb1: pulls 131 543 574 552 200 reward 427 regret 73.00
winner: ucb1
```

```stdin
1 10 3 0.5
0.5
```

```expected hidden
epsilon-greedy: pulls 10 reward 3 regret 2.00
ucb1: pulls 10 reward 5 regret 0.00
winner: ucb1
```

```checks
must 0x9[eE]3779[bB]97[fF]4[aA]7[cC]15 :: Use the track's splitmix64 Rng.
must std::sqrt :: UCB1 needs the square-root exploration bonus.
```
:::

:::exercise A mini inference runtime {hard}
Build the core of an inference engine: parse a model graph, validate it, execute it in topological order,
and track how many tensors are alive at once (what a memory planner minimizes).

**Graph format:** `n`, then `n` node lines `name op ...`, then `outputs k name1 ... namek`. Ops (all tensors
are 2-D matrices of reals):

| Op | Arguments | Result |
| --- | --- | --- |
| `const` | `r c` and `r*c` values (row-major) | that matrix |
| `matmul` | `A B` | `A · B` (`A` is `r x k`, `B` is `k x c`) |
| `add` | `A B` | elementwise sum; `B` may also be `1 x c` (a row added to every row of `A`) |
| `mul` | `A B` | elementwise product (same shapes) |
| `relu` | `A` | `max(0, x)` elementwise |
| `softmax` | `A` | stable softmax of each row |
| `transpose` | `A` | the transpose |

**Rules**, checked in this order; print only the error line when one applies:

1. Every argument must name a declared node: else `error: unknown tensor X` (first offender in
   declaration order, arguments left to right).
2. Execution order is Kahn's algorithm, always running the **first-declared** ready node. If nodes remain
   but none is ready: `error: cycle`.
3. Executing a node with incompatible shapes: `error: shape mismatch at NAME` (the first such node in
   execution order).

**Memory:** right after a node runs, its result is alive; the peak is the largest number of alive tensors
at those moments. Then each input of that node is freed once every node reading it has run, unless it is
a requested output; a node that nobody reads and that isn't an output is freed right after it runs.
**Output:** `order:` and the names in execution order, `peak live tensors: P`, then for each requested
output `name [r x c]:` followed by its rows (values with 4 decimals, separated by spaces).

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

using Mat = std::vector<std::vector<double>>;

struct Node {
    std::string name, op;
    std::vector<std::string> args;
    Mat literal;
};

bool same_shape(const Mat& a, const Mat& b) { return a.size() == b.size() && a[0].size() == b[0].size(); }

// returns false on a shape mismatch
bool execute(const Node& node, const std::vector<const Mat*>& in, Mat& out) {
    const std::string& op = node.op;
    if (op == "const") {
        out = node.literal;
    } else if (op == "matmul") {
        const Mat &a = *in[0], &b = *in[1];
        if (a[0].size() != b.size()) return false;
        out.assign(a.size(), std::vector<double>(b[0].size(), 0.0));
        for (std::size_t i = 0; i < a.size(); ++i)
            for (std::size_t k = 0; k < b.size(); ++k)
                for (std::size_t j = 0; j < b[0].size(); ++j) out[i][j] += a[i][k] * b[k][j];
    } else if (op == "add" || op == "mul") {
        const Mat &a = *in[0], &b = *in[1];
        bool row = op == "add" && b.size() == 1 && b[0].size() == a[0].size();
        if (!same_shape(a, b) && !row) return false;
        out = a;
        for (std::size_t i = 0; i < a.size(); ++i)
            for (std::size_t j = 0; j < a[0].size(); ++j) {
                double y = b[row ? 0 : i][j];
                out[i][j] = op == "add" ? a[i][j] + y : a[i][j] * y;
            }
    } else if (op == "relu") {
        out = *in[0];
        for (auto& r : out)
            for (double& x : r) x = std::max(x, 0.0);
    } else if (op == "softmax") {
        out = *in[0];
        for (auto& r : out) {
            double mx = *std::max_element(r.begin(), r.end()), sum = 0;
            for (double& x : r) sum += x = std::exp(x - mx);
            for (double& x : r) x /= sum;
        }
    } else if (op == "transpose") {
        const Mat& a = *in[0];
        out.assign(a[0].size(), std::vector<double>(a.size()));
        for (std::size_t i = 0; i < a.size(); ++i)
            for (std::size_t j = 0; j < a[0].size(); ++j) out[j][i] = a[i][j];
    }
    return true;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<Node> nodes(n);
    std::map<std::string, int> index;
    for (auto& node : nodes) {
        std::cin >> node.name >> node.op;
        if (node.op == "const") {
            int r, c;
            std::cin >> r >> c;
            node.literal.assign(r, std::vector<double>(c));
            for (auto& row : node.literal)
                for (double& x : row) std::cin >> x;
        } else {
            int arity = (node.op == "matmul" || node.op == "add" || node.op == "mul") ? 2 : 1;
            node.args.resize(arity);
            for (auto& a : node.args) std::cin >> a;
        }
    }
    for (int i = 0; i < n; ++i) index[nodes[i].name] = i;
    std::string word;
    int k;
    std::cin >> word >> k;
    std::vector<std::string> outputs(k);
    for (auto& o : outputs) std::cin >> o;
    std::set<std::string> is_output(outputs.begin(), outputs.end());

    std::vector<int> pending(n, 0), readers(n, 0);
    std::vector<std::vector<int>> consumers(n);
    for (int i = 0; i < n; ++i)
        for (const auto& a : nodes[i].args) {
            auto it = index.find(a);
            if (it == index.end()) {
                std::cout << "error: unknown tensor " << a << '\n';
                return 0;
            }
            ++pending[i];
            ++readers[it->second];
            consumers[it->second].push_back(i);
        }

    std::vector<int> order;
    std::vector<bool> done(n, false);
    while (static_cast<int>(order.size()) < n) {
        int next = -1;
        for (int i = 0; i < n && next < 0; ++i)
            if (!done[i] && pending[i] == 0) next = i;
        if (next < 0) {
            std::cout << "error: cycle\n";
            return 0;
        }
        done[next] = true;
        order.push_back(next);
        for (int c : consumers[next]) --pending[c];
    }

    std::vector<Mat> value(n);
    int live = 0, peak = 0;
    for (int i : order) {
        std::vector<const Mat*> in;
        for (const auto& a : nodes[i].args) in.push_back(&value[index[a]]);
        if (!execute(nodes[i], in, value[i])) {
            std::cout << "error: shape mismatch at " << nodes[i].name << '\n';
            return 0;
        }
        peak = std::max(peak, ++live);
        for (const auto& a : nodes[i].args) {
            int j = index[a];
            if (--readers[j] == 0 && !is_output.count(a)) --live;
        }
        if (readers[i] == 0 && !is_output.count(nodes[i].name)) --live;
    }

    std::cout << "order:";
    for (int i : order) std::cout << ' ' << nodes[i].name;
    std::cout << "\npeak live tensors: " << peak << '\n';
    for (const auto& o : outputs) {
        const Mat& m = value[index[o]];
        std::cout << o << " [" << m.size() << " x " << m[0].size() << "]:\n";
        for (const auto& row : m) {
            for (std::size_t j = 0; j < row.size(); ++j) std::cout << (j ? " " : "") << fmt(row[j], 4);
            std::cout << '\n';
        }
    }
}
```

```hint
Separate the phases exactly as the rules do: parse everything, resolve names, compute the order, and only
then execute. A runtime that executes while parsing can't report cycles or unknown names cleanly.
```

```hint
For memory accounting keep, per tensor, the number of reads that haven't happened yet. A node that reads
the same tensor twice (`mul x x`) counts as two reads.
```

```stdin
6
x const 2 3 1 -2 0.5 0 3 -1
W const 3 2 0.5 1 -1 0 2 -0.5
h matmul x W
b const 1 2 0.1 -0.2
z add h b
y relu z
outputs 1 y
```

```expected
order: x W h b z y
peak live tensors: 3
y [2 x 2]:
3.6000 0.5500
0.0000 0.3000
```

```stdin
5
logits const 2 3 1 2 3 0 0 0
p softmax logits
t transpose p
sq mul p p
s matmul p t
outputs 2 sq s
```

```expected
order: logits p t sq s
peak live tensors: 4
sq [2 x 3]:
0.0081 0.0599 0.4425
0.1111 0.1111 0.1111
s [2 x 2]:
0.5105 0.3333
0.3333 0.3333
```

```stdin
3
a const 1 2 1 2
b relu c
c relu b
outputs 1 a
```

```expected hidden
error: cycle
```

```stdin
4
a const 2 2 1 2 3 4
b const 3 1 1 1 1
c matmul a b
d relu c
outputs 1 d
```

```expected hidden
error: shape mismatch at c
```

```stdin
3
a const 1 1 5
b add a q
c relu b
outputs 1 c
```

```expected hidden
error: unknown tensor q
```

```stdin
7
in const 1 2 1 -1
w1 const 2 2 1 0 0 1
w2 const 2 2 2 0 0 2
h1 matmul in w1
h2 matmul in w2
unused relu in
out add h1 h2
outputs 1 out
```

```expected hidden
order: in w1 w2 h1 h2 unused out
peak live tensors: 4
out [1 x 2]:
3.0000 -3.0000
```
:::

:::exercise Versioned model loader with upgrade {hard}
Your inference server must load model files of **both** versions of the SKWT format, validate them
strictly, and upgrade every file to the current version 2.

**Version 1** is the format of the serialization lesson. **Version 2**: magic `SKWT`, `u32 version = 2`,
`u32 count`, then per tensor `u32` name length, the name, a `u8` **dtype** (`0` = float32, `1` = float16),
`u32 ndim`, `ndim` `u32` dimensions, then the `product(dims)` values (4 or 2 bytes each, little-endian);
finally the `u32` FNV-1a checksum of all preceding bytes. A version-1 tensor upgrades to dtype 0 with
`ndim = 2` and dims `rows, cols`.

**Validation** (print only the first error): fewer than 4 bytes or wrong magic: `error: bad magic`; version
missing: `error: truncated`; version not 1 or 2: `error: unsupported version V`; a v2 dtype other than 0
or 1, when read: `error: unknown dtype D`; any read past the end (checksum included): `error: truncated`;
bytes after the checksum: `error: trailing bytes`; wrong checksum: `error: checksum mismatch`.

**Upgrade:** write the model as a version-2 file with every tensor stored as **float32** to a uniquely
named file in the current directory, read that file back and validate it, check that every name, shape
and value is bit-for-bit identical, then remove the file. float16 values convert exactly to float32 (see
the float16 challenge of the tensors module; subnormal halves included).

**Input:** the file as whitespace-separated hex bytes.
**Output** for a valid file:

```
version: V
tensor NAME: dtype f32|f16 shape [d0, d1, ...] values: v v ...   (4 decimals)
upgraded: N bytes, checksum XXXXXXXX
roundtrip: ok|mismatch
removed: yes|no
```

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::uint8_t> data;
    std::string hex;
    while (std::cin >> hex) data.push_back(static_cast<std::uint8_t>(std::stoul(hex, nullptr, 16)));
}
```

```cpp solution
#include <bit>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <format>
#include <fstream>
#include <iostream>
#include <iterator>
#include <random>
#include <string>
#include <utility>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

using Bytes = std::vector<std::uint8_t>;

std::uint32_t fnv1a(const Bytes& data, std::size_t n) {
    std::uint32_t h = 2166136261u;
    for (std::size_t i = 0; i < n; ++i) {
        h ^= data[i];
        h *= 16777619u;
    }
    return h;
}

std::uint32_t h2f(std::uint32_t h) {
    std::uint32_t sign = (h & 0x8000u) << 16, e = (h >> 10) & 0x1Fu, m = h & 0x3FFu;
    if (e == 31) return sign | 0x7F800000u | (m << 13);
    if (e == 0) {
        if (m == 0) return sign;
        int ee = 1;
        while (!(m & 0x400u)) m <<= 1, --ee;
        m &= 0x3FFu;
        return sign | (static_cast<std::uint32_t>(ee + 112) << 23) | (m << 13);
    }
    return sign | ((e + 112) << 23) | (m << 13);
}

struct Tensor {
    std::string name;
    int dtype = 0;
    std::vector<std::uint32_t> dims;
    std::vector<float> values;
};

struct Reader {
    const Bytes& data;
    std::size_t pos = 0;
    bool ok = true;
    bool need(std::uint64_t n) {
        if (!ok || data.size() - pos < n) ok = false;
        return ok;
    }
    std::uint32_t uint(int bytes) {
        if (!need(static_cast<std::uint64_t>(bytes))) return 0;
        std::uint32_t v = 0;
        for (int i = 0; i < bytes; ++i) v |= std::uint32_t{data[pos + i]} << (8 * i);
        pos += static_cast<std::size_t>(bytes);
        return v;
    }
};

// parses and validates; returns "" on success
std::string parse(const Bytes& data, int& version, std::vector<Tensor>& out) {
    if (data.size() < 4 || data[0] != 'S' || data[1] != 'K' || data[2] != 'W' || data[3] != 'T') return "bad magic";
    Reader r{data};
    r.pos = 4;
    version = static_cast<int>(r.uint(4));
    if (!r.ok) return "truncated";
    if (version != 1 && version != 2) return "unsupported version " + std::to_string(version);
    std::uint32_t count = r.uint(4);
    for (std::uint32_t t = 0; t < count && r.ok; ++t) {
        Tensor ten;
        std::uint32_t len = r.uint(4);
        if (!r.need(len)) break;
        ten.name.assign(data.begin() + static_cast<std::ptrdiff_t>(r.pos), data.begin() + static_cast<std::ptrdiff_t>(r.pos + len));
        r.pos += len;
        if (version == 1) {
            std::uint32_t rows = r.uint(4), cols = r.uint(4);
            ten.dims = {rows, cols};
        } else {
            ten.dtype = static_cast<int>(r.uint(1));
            if (r.ok && ten.dtype > 1) return "unknown dtype " + std::to_string(ten.dtype);
            std::uint32_t ndim = r.uint(4);
            for (std::uint32_t d = 0; d < ndim && r.ok; ++d) ten.dims.push_back(r.uint(4));
        }
        std::uint64_t count_values = 1;
        for (std::uint32_t d : ten.dims) count_values *= d;
        if (!r.need(count_values * (ten.dtype == 1 ? 2 : 4))) break;
        for (std::uint64_t i = 0; i < count_values; ++i) {
            std::uint32_t bits = ten.dtype == 1 ? h2f(r.uint(2)) : r.uint(4);
            ten.values.push_back(std::bit_cast<float>(bits));
        }
        out.push_back(std::move(ten));
    }
    std::size_t body = r.pos;
    std::uint32_t stored = r.uint(4);
    if (!r.ok) return "truncated";
    if (r.pos != data.size()) return "trailing bytes";
    if (stored != fnv1a(data, body)) return "checksum mismatch";
    return "";
}

void put(Bytes& out, std::uint32_t v, int bytes) {
    for (int i = 0; i < bytes; ++i) out.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
}

Bytes encode_v2(const std::vector<Tensor>& tensors) {
    Bytes out{'S', 'K', 'W', 'T'};
    put(out, 2, 4);
    put(out, static_cast<std::uint32_t>(tensors.size()), 4);
    for (const auto& t : tensors) {
        put(out, static_cast<std::uint32_t>(t.name.size()), 4);
        out.insert(out.end(), t.name.begin(), t.name.end());
        put(out, 0, 1);                                     // always float32
        put(out, static_cast<std::uint32_t>(t.dims.size()), 4);
        for (std::uint32_t d : t.dims) put(out, d, 4);
        for (float v : t.values) put(out, std::bit_cast<std::uint32_t>(v), 4);
    }
    put(out, fnv1a(out, out.size()), 4);
    return out;
}

int main() {
    Bytes data;
    std::string hex;
    while (std::cin >> hex) data.push_back(static_cast<std::uint8_t>(std::stoul(hex, nullptr, 16)));
    int version = 0;
    std::vector<Tensor> tensors;
    std::string err = parse(data, version, tensors);
    if (!err.empty()) {
        std::cout << "error: " << err << '\n';
        return 0;
    }
    std::cout << "version: " << version << '\n';
    for (const auto& t : tensors) {
        std::cout << "tensor " << t.name << ": dtype " << (t.dtype == 1 ? "f16" : "f32") << " shape [";
        for (std::size_t d = 0; d < t.dims.size(); ++d) std::cout << (d ? ", " : "") << t.dims[d];
        std::cout << "] values:";
        for (float v : t.values) std::cout << ' ' << fmt(v, 4);
        std::cout << '\n';
    }

    Bytes upgraded = encode_v2(tensors);
    const std::string path = "skwt_upgrade_" + std::to_string(std::random_device{}()) + ".bin";
    {
        std::ofstream f(path, std::ios::binary);
        f.write(reinterpret_cast<const char*>(upgraded.data()), static_cast<std::streamsize>(upgraded.size()));
    }
    Bytes back;
    {
        std::ifstream f(path, std::ios::binary);
        back.assign(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
    }
    bool removed = std::filesystem::remove(path);
    std::cout << "upgraded: " << back.size() << " bytes, checksum " << std::format("{:08x}", fnv1a(back, back.size() - 4))
              << '\n';
    int v2 = 0;
    std::vector<Tensor> again;
    bool same = parse(back, v2, again).empty() && v2 == 2 && again.size() == tensors.size();
    for (std::size_t i = 0; same && i < again.size(); ++i) {
        same = again[i].name == tensors[i].name && again[i].dims == tensors[i].dims && again[i].dtype == 0 &&
               again[i].values.size() == tensors[i].values.size();
        for (std::size_t j = 0; same && j < again[i].values.size(); ++j)
            same = std::bit_cast<std::uint32_t>(again[i].values[j]) == std::bit_cast<std::uint32_t>(tensors[i].values[j]);
    }
    std::cout << "roundtrip: " << (same ? "ok" : "mismatch") << "\nremoved: " << (removed ? "yes" : "no") << '\n';
}
```

```hint
Write one parser for both versions: everything up to the tensor's name is the same, and only the shape
and dtype fields differ. Store each tensor in a version-independent struct (name, dtype, dims, values as
`float`), which is also exactly what the writer needs.
```

```hint
Check lengths before every read with a 64-bit product of the dimensions. A hostile header can claim a
name of 4 GB or dimensions whose product overflows 32 bits.
```

```hint
Compare the round-tripped values with `std::bit_cast<std::uint32_t>`, not `==`: `-0.0f == 0.0f` is true and
NaN is never equal to itself, but neither is a faithful copy check.
```

```stdin
53 4b 57 54 01 00 00 00 02 00 00 00 01 00 00 00
77 02 00 00 00 02 00 00 00 00 00 00 3f 00 00 a0
bf 00 00 00 40 cd cc cc 3d 01 00 00 00 62 01 00
00 00 02 00 00 00 00 00 00 00 00 00 60 40 f5 c9
77 18
```

```expected
version: 1
tensor w: dtype f32 shape [2, 2] values: 0.5000 -1.2500 2.0000 0.1000
tensor b: dtype f32 shape [1, 2] values: 0.0000 3.5000
upgraded: 76 bytes, checksum 50d79cc8
roundtrip: ok
removed: yes
```

```stdin
53 4b 57 54 02 00 00 00 02 00 00 00 03 00 00 00
65 6d 62 01 01 00 00 00 03 00 00 00 00 3c 00 b8
55 35 05 00 00 00 73 63 61 6c 65 00 03 00 00 00
01 00 00 00 01 00 00 00 02 00 00 00 00 00 80 3e
00 00 00 c1 0b bd 40 eb
```

```expected
version: 2
tensor emb: dtype f16 shape [3] values: 1.0000 -0.5000 0.3333
tensor scale: dtype f32 shape [1, 1, 2] values: 0.2500 -8.0000
upgraded: 78 bytes, checksum 9c84c9d2
roundtrip: ok
removed: yes
```

```stdin
53 4b 57 54 02 00 00 00 02 00 00 00 04 00 00 00
74 69 6e 79 01 02 00 00 00 02 00 00 00 02 00 00
00 ff 7b 8e 86 00 00 00 c1 01 00 00 00 65 00 01
00 00 00 00 00 00 00 77 1b ee b1
```

```expected hidden
version: 2
tensor tiny: dtype f16 shape [2, 2] values: 65504.0000 -0.0001 0.0000 -2.5000
tensor e: dtype f32 shape [0] values:
upgraded: 67 bytes, checksum 23b6655e
roundtrip: ok
removed: yes
```

```stdin
53 4b 57 54 01 00 00 00 02 00 00 00 01 00 00 00
77 02 00 00 00 02 00 00 00 00 00 00 3f 00 00 a0
bf 00 00 00 40 cd cc cc 3d 01 00 00 00 62 01 00
00 00 02 00 00 00 00 00 00 00 00 00 60 40 f5 c9
77 19
```

```expected
error: checksum mismatch
```

```stdin
53 4b 57 54 02 00 00 00 01 00 00 00 01 00 00 00
78 07 01 00 00 00 01 00 00 00 00 00 80 3f b2 27
35 76
```

```expected hidden
error: unknown dtype 7
```

```stdin
53 4b 57 54 02 00 00 00 02 00 00 00 03 00 00 00
65 6d 62 01 01 00 00 00 03 00 00 00 00 3c
```

```expected hidden
error: truncated
```

```stdin
53 4b 57 54 03 00 00 00 00 00 00 00
```

```expected hidden
error: unsupported version 3
```

```stdin
53 4b 57 54 01 00 00 00 00 00 00 00 e1 5d 7d db
```

```expected hidden
version: 1
upgraded: 16 bytes, checksum 38debd02
roundtrip: ok
removed: yes
```

```checks
must std::ios::binary :: Write and read the upgraded file in binary mode.
must std::filesystem::remove :: Remove the upgraded file when you are done.
```
:::

:::exercise Drift monitor {hard}
Monitor a production feature for **data drift** with the population stability index.

Bins are defined by `B - 1` increasing edges: a value's bin is the number of edges that are `<=` it (so
bins are `0..B-1`, and a value equal to an edge goes to the higher bin). For the reference sample and each
production window, the share of values in bin `i` is `count_i / total`, replaced by `0.0001` if it is
smaller than that (so empty bins don't make the logarithm infinite). Then

```
PSI = sum over bins of (a_i - e_i) * ln(a_i / e_i)        (e = reference shares, a = window shares)
```

and the status is `stable` if `PSI < 0.1`, `moderate` if `PSI < 0.25`, else `major`.

**Input:** `B`, the `B - 1` edges; `n` and the `n` reference values; `W`, then `W` windows, each `m` and `m`
values.
**Output:** `reference: n=N counts c0 c1 ...`; then per window
`window i: n=M mean=X psi=Y STATUS counts c0 c1 ...` (mean and PSI with 4 decimals); finally
`alerts: K` (the number of windows that are not `stable`).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int b;
    std::cin >> b;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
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

std::vector<int> histogram(const std::vector<double>& values, const std::vector<double>& edges) {
    std::vector<int> counts(edges.size() + 1, 0);
    for (double v : values) ++counts[static_cast<std::size_t>(std::upper_bound(edges.begin(), edges.end(), v) - edges.begin())];
    return counts;
}

std::vector<double> shares(const std::vector<int>& counts, std::size_t total) {
    std::vector<double> s;
    for (int c : counts) s.push_back(std::max(static_cast<double>(c) / static_cast<double>(total), 0.0001));
    return s;
}

std::vector<double> read_values() {
    int m;
    std::cin >> m;
    std::vector<double> v(m);
    for (auto& x : v) std::cin >> x;
    return v;
}

int main() {
    int b;
    std::cin >> b;
    std::vector<double> edges(b - 1);
    for (auto& e : edges) std::cin >> e;
    std::vector<double> ref = read_values();
    std::vector<int> ref_counts = histogram(ref, edges);
    std::vector<double> e = shares(ref_counts, ref.size());
    std::cout << "reference: n=" << ref.size() << " counts";
    for (int c : ref_counts) std::cout << ' ' << c;
    std::cout << '\n';

    int w, alerts = 0;
    std::cin >> w;
    for (int i = 0; i < w; ++i) {
        std::vector<double> win = read_values();
        std::vector<int> counts = histogram(win, edges);
        std::vector<double> a = shares(counts, win.size());
        double psi = 0, mean = 0;
        for (std::size_t k = 0; k < a.size(); ++k) psi += (a[k] - e[k]) * std::log(a[k] / e[k]);
        for (double x : win) mean += x;
        mean /= static_cast<double>(win.size());
        const char* status = psi < 0.1 ? "stable" : psi < 0.25 ? "moderate" : "major";
        if (psi >= 0.1) ++alerts;
        std::cout << "window " << i << ": n=" << win.size() << " mean=" << fmt(mean, 4) << " psi=" << fmt(psi, 4) << ' '
                  << status << " counts";
        for (int c : counts) std::cout << ' ' << c;
        std::cout << '\n';
    }
    std::cout << "alerts: " << alerts << '\n';
}
```

```hint
`std::upper_bound(edges.begin(), edges.end(), v) - edges.begin()` is exactly "the number of edges `<= v`".
```

```hint
Apply the `0.0001` floor to the **shares** of both distributions before computing each term; an empty bin
in either one would otherwise give `ln(0)` or a division by zero.
```

```stdin
4
10 20 30
20
5 8 12 15 18 22 25 28 33 9 14 21 27 35 11 19 24 31 7 16
3
10 6 13 17 23 26 29 34 9 15 21
10 31 33 35 38 40 29 36 32 34 37
5 1 2 3 4 5
```

```expected
reference: n=20 counts 4 7 6 3
window 0: n=10 mean=19.3000 psi=0.0567 stable counts 2 3 4 1
window 1: n=10 mean=34.5000 psi=5.9383 major counts 0 0 1 9
window 2: n=5 mean=3.0000 psi=7.6403 major counts 5 0 0 0
alerts: 2
```

```stdin
2
0
4 -1 -2 1 2
2
4 -3 -4 3 4
4 1 1 1 1
```

```expected
reference: n=4 counts 2 2
window 0: n=4 mean=0.0000 psi=0.0000 stable counts 2 2
window 1: n=4 mean=1.0000 psi=4.6043 major counts 0 4
alerts: 1
```

```stdin
3
1 2
6 0.5 1 1.5 2 2.5 0.9
2
3 1 1 1
6 0.4 1.2 2.2 1.3 1.9 2.6
```

```expected hidden
reference: n=6 counts 2 2 2
window 0: n=3 mean=1.0000 psi=6.1386 major counts 0 3 0
window 1: n=6 mean=1.6000 psi=0.1831 moderate counts 1 3 2
alerts: 2
```
:::
