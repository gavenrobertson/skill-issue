---
title: Value Iteration and Policy Iteration
summary: The Bellman optimality equation, value iteration and policy extraction on the track's gridworld (walls, goal, pit, step cost, slippery moves) with exact tie rules, and policy iteration's evaluate-improve loop.
---

Policy evaluation tells you how good a given policy is. **Planning** finds the **best** policy, when the
MDP's transitions and rewards are known. The two classic dynamic-programming algorithms, value iteration
and policy iteration (Bellman, 1957; Howard, 1960), are the foundation that the learning methods of the
next lesson approximate when the model is unknown.

## The Bellman optimality equation

The optimal value `V*(s)` is the best expected return achievable from `s`. Acting optimally means
picking the action with the best one-step lookahead, so

```
Q*(s, a) = sum over s' of P(s' | s, a) * (R(s, a, s') + gamma * V*(s'))
V*(s)    = max over a of Q*(s, a)
```

Once you know `V*`, the optimal policy is **greedy** with respect to it: `pi*(s) = argmax_a Q*(s, a)`.

## Value iteration

Turn the equation into an update and sweep it over all states, starting from `V = 0`:

```
V_{k+1}(s) = max over a of sum over s' of P(s' | s, a) * (R(s, a, s') + gamma * V_k(s'))
```

Each sweep is a **contraction** (it shrinks the distance to `V*` by at least a factor `gamma`), so the
values converge. After `k` sweeps, `V_k(s)` is the best return achievable in `k` steps, which you can
watch spread outward from the goal one cell per sweep.

## The track's gridworld

The gridworld is the standard RL test environment. In this track it is specified exactly:

- The grid has cells `.` (free), `S` (the start, otherwise free), `#` (wall), `G` (goal) and `P` (pit).
  `G` and `P` are **terminal**: their value is 0 and the episode ends on entering them.
- Actions are numbered `0..3` = **up, right, down, left**, printed `^ > v <`.
- A move goes to the neighboring cell in the chosen direction; if that is off the grid or a wall, the agent
  stays where it is.
- The reward of a move depends on the cell it ends in: `goal_reward` for `G`, `pit_reward` for `P`, otherwise
  `step_reward` (usually a small negative cost).
- **Slip:** with probability `1 - 2*slip` the agent moves in the intended direction; with probability `slip`
  each it moves 90 degrees to the **left** (counterclockwise) or to the **right** (clockwise) of it. Expected
  values are summed in the order intended, left, right.
- **Value iteration** uses synchronous sweeps from `V = 0`. The **policy** of a non-terminal cell is the
  action with the largest `Q` computed from the final `V`; `Q` values within `1e-9` of each other count as
  equal and the earlier action in the order up, right, down, left wins.

```cpp run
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
    // a corridor: the goal on the right, a step cost of 0.1, no slip, gamma 1
    std::vector<std::string> grid{"S...G"};
    const int w = 5;
    std::vector<double> v(w, 0.0);
    for (int sweep = 1; sweep <= 5; ++sweep) {
        std::vector<double> next = v;
        for (int c = 0; c < w; ++c) {
            if (grid[0][c] == 'G') continue;
            double best = -1e18;
            for (int dc : {+1, -1}) {                         // right and left (up/down hit the border)
                int c2 = c + dc;
                if (c2 < 0 || c2 >= w) c2 = c;                // bump into the edge: stay
                double r = grid[0][c2] == 'G' ? 1.0 : -0.1;
                best = std::max(best, r + 1.0 * v[c2]);
            }
            next[c] = best;
        }
        v = next;
        std::cout << "sweep " << sweep << ':';
        for (double x : v) std::cout << ' ' << fmt(x, 2);
        std::cout << '\n';
    }
}
```

```output
sweep 1: -0.10 -0.10 -0.10 1.00 0.00
sweep 2: -0.20 -0.20 0.90 1.00 0.00
sweep 3: -0.30 0.80 0.90 1.00 0.00
sweep 4: 0.70 0.80 0.90 1.00 0.00
sweep 5: 0.70 0.80 0.90 1.00 0.00
```

The goal's value is 0 (terminal); the cell next to it learns `1.0` in the first sweep, and the
information travels one cell left per sweep, each step costing 0.1.

> **Note:** Value iteration needs the full model `P` and `R` and a sweep over **every** state, so it is
> only practical for small, known MDPs (inventory planning, small games, robot motion on a grid). Its real
> importance is conceptual: Q-learning (next lesson) is value iteration's update applied to sampled
> transitions, and deep Q-networks replace the table with a neural network.

## Policy iteration

**Policy iteration** alternates two steps until the policy stops changing:

1. **Evaluate** the current policy (iterative policy evaluation from lesson 1).
2. **Improve** it: in every state switch to the greedy action with respect to the new values.

Each improvement step can only make the policy better (the **policy improvement theorem**), and there are
finitely many deterministic policies, so it terminates, typically after very few rounds, each of which is
more expensive than a value-iteration sweep. A detail matters for termination: when the current action is
already (within the tolerance) as good as the best one, **keep it**, or two equally good actions could flip
back and forth forever.

:::quiz
In the corridor above, how many sweeps of value iteration does it take until the start cell `S` (4 cells
from the goal) has its final value?

- [ ] 1
- [ ] 3
- [x] 4
- [ ] it never reaches it exactly; it only converges

After sweep `k`, every cell within `k` steps of the goal has its exact optimal value. `S` is 4 steps
away. In the output, sweep 4 gives `S` the value `0.70` and sweep 5 changes nothing. (With slippery moves
or `gamma < 1` and cycles, values converge geometrically instead of becoming exact.)
:::

:::quiz
A cell has `Q` values up `0.5`, right `0.7`, down `0.7`, left `0.69999999999` (the last two differ only in
floating-point rounding). Which action does the track's tie rule choose?

- [ ] up
- [x] right
- [ ] down
- [ ] left

Right, down and left are all within `1e-9` of the maximum, so they count as equal, and the earliest in the
order up, right, down, left wins: right.
:::

:::exercise Gridworld moves {easy}
Implement the track's gridworld move rule (no slip): given a cell and an action, report where the agent
ends up and the reward it receives.

**Input:** `H W`, the `H` grid rows, then `step_reward goal_reward pit_reward`, then `q` and `q` queries
`r c A` (row, column of a non-wall, non-terminal cell, and an action character `^`, `>`, `v` or `<`).
**Output:** for each query `r2 c2 reward` with the reward to 2 decimals.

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
    double step, goal, pit;
    std::cin >> step >> goal >> pit;
    const int dr[4] = {-1, 0, 1, 0}, dc[4] = {0, 1, 0, -1};
    const std::string arrows = "^>v<";
    int q;
    std::cin >> q;
    while (q--) {
        int r, c;
        char a;
        std::cin >> r >> c >> a;
        int act = static_cast<int>(arrows.find(a));
        int r2 = r + dr[act], c2 = c + dc[act];
        if (r2 < 0 || r2 >= h || c2 < 0 || c2 >= w || grid[r2][c2] == '#') r2 = r, c2 = c;
        double reward = grid[r2][c2] == 'G' ? goal : grid[r2][c2] == 'P' ? pit : step;
        std::cout << r2 << ' ' << c2 << ' ' << fmt(reward, 2) << '\n';
    }
}
```

```hint
Keep the four directions in two arrays `dr = {-1, 0, 1, 0}` and `dc = {0, 1, 0, -1}`, indexed by the action
number. Then "turn left" and "turn right" (for slip, later) are just `(a + 3) % 4` and `(a + 1) % 4`.
```

```stdin
3 4
...G
.#.P
S...
-0.04 1 -1
5
2 0 ^
1 0 >
0 2 >
1 2 >
2 3 v
```

```expected
1 0 -0.04
1 0 -0.04
0 3 1.00
1 3 -1.00
2 3 -0.04
```

```stdin
1 3
S#G
-1 10 -10
2
0 0 >
0 0 <
```

```expected hidden
0 0 -1.00
0 0 -1.00
```
:::

:::exercise Value iteration on a gridworld {medium}
Run value iteration on a **deterministic** (no slip) track gridworld for `K` synchronous sweeps and
extract the greedy policy with the track's tie rule.

**Input:** `H W`, the grid rows, then `gamma step_reward goal_reward pit_reward K`.
**Output:** `values:` and the grid of values (2 decimals for free cells, `#`, `G`, `P` for the others,
separated by single spaces); then `policy:` and the grid of policy characters (`^ > v <` for free cells,
`#`, `G`, `P` otherwise, no spaces).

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
    double gamma, step, goal, pit;
    int k;
    std::cin >> gamma >> step >> goal >> pit >> k;
    const int dr[4] = {-1, 0, 1, 0}, dc[4] = {0, 1, 0, -1};
    auto free_cell = [&](int r, int c) { return grid[r][c] != '#' && grid[r][c] != 'G' && grid[r][c] != 'P'; };
    std::vector<std::vector<double>> v(h, std::vector<double>(w, 0.0));
    auto q_value = [&](const std::vector<std::vector<double>>& val, int r, int c, int a) {
        int r2 = r + dr[a], c2 = c + dc[a];
        if (r2 < 0 || r2 >= h || c2 < 0 || c2 >= w || grid[r2][c2] == '#') r2 = r, c2 = c;
        double reward = grid[r2][c2] == 'G' ? goal : grid[r2][c2] == 'P' ? pit : step;
        return reward + gamma * val[r2][c2];          // terminal cells keep value 0
    };
    for (int sweep = 0; sweep < k; ++sweep) {
        auto next = v;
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
    std::cout << "values:\n";
    for (int r = 0; r < h; ++r) {
        for (int c = 0; c < w; ++c) {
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
}
```

```hint
Write one function `q_value(V, r, c, a)` that applies the move rule and returns `reward + gamma * V(next)`.
Value iteration and policy extraction both use it.
```

```hint
Synchronous sweeps: compute the new values into a copy of the grid of values, then replace the old grid.
```

```stdin
3 4
...G
.#.P
S...
0.9 -0.04 1 -1 100
```

```expected
values:
0.73 0.86 1.00 G
0.62 # 0.86 P
0.52 0.62 0.73 0.62
policy:
>>>G
^#^P
^>^<
```

```stdin
1 5
S...G
1 -0.1 1 -1 5
```

```expected
values:
0.70 0.80 0.90 1.00 G
policy:
>>>>G
```

```stdin
3 3
S.P
.#.
..G
1 -1 10 -10 50
```

```expected hidden
values:
7.00 6.00 P
8.00 # 10.00
9.00 10.00 G
policy:
v<P
v#v
>>G
```
:::

:::exercise Policy iteration {medium}
Find the optimal policy of a small MDP with policy iteration.

**Input:** `nS nA gamma E`; `m` and `m` transitions `s a s2 prob reward` (an action is **available** in a
state if it has at least one transition there); then `t` and the `t` terminal states. Every non-terminal
state has at least one available action.
**Algorithm:** start with `V = 0` and, in every non-terminal state, its smallest available action. Repeat:
(1) evaluate: `E` synchronous sweeps of the Bellman expectation equation, continuing from the current `V`;
(2) improve: in each non-terminal state compute `Q(s, a)` for its available actions from `V`; if the current
action's `Q` is within `1e-9` of the best, keep it, otherwise switch to the best one (ties within `1e-9`: the
smallest action). Stop after a round in which no action changed.
**Output:** `rounds: R` (number of evaluate-improve rounds, including the final one), `policy:` with one action
per state (`-1` for terminal states), and `values:` with `V` after the last evaluation, 4 decimals.

```cpp starter
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int ns, na, e;
    double gamma;
    std::cin >> ns >> na >> gamma >> e;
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
    int ns, na, e;
    double gamma;
    std::cin >> ns >> na >> gamma >> e;
    int m;
    std::cin >> m;
    std::vector<Transition> tr(m);
    for (auto& t : tr) std::cin >> t.s >> t.a >> t.s2 >> t.prob >> t.reward;
    int nt;
    std::cin >> nt;
    std::vector<bool> terminal(ns, false), avail(ns * na, false);
    for (int i = 0; i < nt; ++i) {
        int s;
        std::cin >> s;
        terminal[s] = true;
    }
    for (const auto& t : tr) avail[t.s * na + t.a] = true;

    std::vector<int> pi(ns, -1);
    for (int s = 0; s < ns; ++s)
        if (!terminal[s])
            for (int a = na - 1; a >= 0; --a)
                if (avail[s * na + a]) pi[s] = a;
    std::vector<double> v(ns, 0.0);
    auto q_value = [&](int s, int a) {
        double q = 0;
        for (const auto& t : tr)
            if (t.s == s && t.a == a) q += t.prob * (t.reward + gamma * v[t.s2]);
        return q;
    };
    const double kTie = 1e-9;
    int rounds = 0;
    while (true) {
        ++rounds;
        for (int sweep = 0; sweep < e; ++sweep) {
            std::vector<double> next(ns, 0.0);
            for (int s = 0; s < ns; ++s)
                if (!terminal[s]) next[s] = q_value(s, pi[s]);
            v = next;
        }
        bool changed = false;
        for (int s = 0; s < ns; ++s) {
            if (terminal[s]) continue;
            int best_a = -1;
            double best = 0;
            for (int a = 0; a < na; ++a) {
                if (!avail[s * na + a]) continue;
                double q = q_value(s, a);
                if (best_a < 0 || q > best + kTie) best = q, best_a = a;
            }
            if (q_value(s, pi[s]) < best - kTie) {
                pi[s] = best_a;
                changed = true;
            }
        }
        if (!changed) break;
    }
    std::cout << "rounds: " << rounds << "\npolicy:";
    for (int a : pi) std::cout << ' ' << a;
    std::cout << "\nvalues:";
    for (double x : v) std::cout << ' ' << fmt(x, 4);
    std::cout << '\n';
}
```

```hint
Keep `V` between rounds: each evaluation continues from the previous values, which is both faster and what
the expected output assumes.
```

```hint
The "keep the current action if it is within `1e-9` of the best" rule is what guarantees termination when
two actions are equally good.
```

```stdin
3 2 0.9 100
4
0 0 2 1 1
0 1 1 1 0
1 0 2 1 10
1 1 0 1 0
1
2
```

```expected
rounds: 2
policy: 1 0 -1
values: 9.0000 10.0000 0.0000
```

```stdin
2 2 0.5 50
3
0 0 0 1 1
0 1 1 1 2
1 0 1 1 0
1
1
```

```expected hidden
rounds: 1
policy: 0 -1
values: 2.0000 0.0000
```

```stdin
4 3 0.95 200
8
0 0 1 1 -1
0 1 2 1 -1
0 2 0 1 0
1 0 3 1 5
1 1 0 1 0
2 0 3 0.5 10
2 0 0 0.5 -1
2 1 1 1 -1
1
3
```

```expected hidden
rounds: 3
policy: 1 1 0 -1
values: 5.9681 5.6697 7.3349 0.0000
```
:::
