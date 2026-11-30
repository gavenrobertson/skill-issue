---
title: Computational Graphs and Reverse-Mode Autodiff
summary: How PyTorch computes gradients - expressions as computational graphs, forward-mode differentiation with dual numbers, reverse mode with adjoints, and a micrograd-style Value class built from scratch with operator overloading, shared_ptr nodes, a topological sort and backward().
---

## Three ways to get a derivative

You now know three ways to get the gradient of a function written in code:

1. **By hand**: derive the formula on paper and code it. Fast to run, slow and error-prone to write, and it must be redone
   whenever the model changes.
2. **Numerically**: finite differences. Trivial to write, but approximate and costs `2n` evaluations for `n` parameters.
   Useless for training a network with a million weights; perfect for checking.
3. **Symbolically**: a computer algebra system manipulates formulas. Exact, but the formulas can blow up in size.

**Automatic differentiation** (autodiff, AD) is a fourth way and the one every deep learning framework uses. It computes
**exact** derivatives (up to rounding) of any program built from differentiable operations, by applying the chain rule
mechanically to the operations as they execute. In this lesson you build one.

## Computational graphs

Any expression is a **graph** of elementary operations. For `f(x, y) = (x + y) · y`:

```
x ──┐
    ├─[+]── a ──┐
y ──┤           ├─[*]── f
    └───────────┘
```

Each node computes a value from its inputs, and each node knows its **local derivatives**: how its output changes with each
input. For `a = x + y`, `∂a/∂x = 1` and `∂a/∂y = 1`; for `f = a · y`, `∂f/∂a = y` and `∂f/∂y = a`. The chain rule (multiply along
paths, add over paths) combines local derivatives into the derivative of the output with respect to any input. Note that
`y` reaches `f` along **two** paths, directly and through `a`, so its derivative is a sum:
`∂f/∂y = ∂f/∂a · ∂a/∂y + ∂f/∂y(direct) = y · 1 + a = x + 2y`.

There are two orders in which to do the multiplying and adding.

## Forward mode: dual numbers

**Forward mode** pushes derivatives forward, from the inputs to the output, alongside the values. Every intermediate
quantity carries a pair: its value `v` and its derivative `d` with respect to one chosen input. Each operation updates both,
using the rules from lesson 1:

```
(u, du) + (v, dv) = (u + v, du + dv)
(u, du) · (v, dv) = (u · v, du · v + u · dv)        product rule
exp(u, du)        = (e^u, e^u · du)                 chain rule
```

Such pairs are called **dual numbers**, and C++ operator overloading makes them almost invisible: write the function once,
generically, and call it with a dual number whose derivative part is `1` (because `dx/dx = 1`).

```cpp run
#include <cmath>
#include <format>
#include <iostream>

struct Dual {
    double v;       // value
    double d = 0;   // derivative with respect to the chosen input
};

Dual operator+(Dual a, Dual b) { return {a.v + b.v, a.d + b.d}; }
Dual operator-(Dual a, Dual b) { return {a.v - b.v, a.d - b.d}; }
Dual operator*(Dual a, Dual b) { return {a.v * b.v, a.d * b.v + a.v * b.d}; }
Dual operator/(Dual a, Dual b) { return {a.v / b.v, (a.d * b.v - a.v * b.d) / (b.v * b.v)}; }
Dual exp(Dual a) { return {std::exp(a.v), std::exp(a.v) * a.d}; }
Dual sin(Dual a) { return {std::sin(a.v), std::cos(a.v) * a.d}; }

// written once, works for double and Dual alike
template <typename T>
T f(T x, T y) { return (x + y) * y + exp(x * y) / (x + T{3}); }

int main() {
    const double x = 0.5, y = 2.0;
    const Dual dfdx = f(Dual{x, 1}, Dual{y, 0});   // seed: dx/dx = 1, dy/dx = 0
    const Dual dfdy = f(Dual{x, 0}, Dual{y, 1});   // seed: dx/dy = 0, dy/dy = 1
    std::cout << std::format("f = {:.6f}, df/dx = {:.6f}, df/dy = {:.6f}\n", dfdx.v, dfdx.d, dfdy.d);
}
```

```output
f = 5.776652, df/dx = 3.331403, df/dy = 4.888326
```

(The `exp` and `sin` overloads for `Dual` live in the global namespace and are found by argument-dependent lookup: calling
`exp(x * y)` with a `Dual` picks them. For `double`, the template would need `std::exp`; the example only instantiates `f`
with `Dual`.)

Forward mode is simple and needs no memory beyond the pairs, but notice the cost: **one pass per input**. For a loss with a
million parameters that is a million passes. Forward mode is the right tool when there are few inputs and many outputs.

## Reverse mode: adjoints

ML has the opposite shape: **one** output (the loss) and many inputs (the parameters). **Reverse mode** handles that in a
single backward pass. Run the computation forward once, recording the graph and every node's value. Then, for each node `u`,
compute its **adjoint** `ū = ∂f/∂u`, the derivative of the final output with respect to that node, starting from the output
and moving backward:

1. The output's adjoint is `∂f/∂f = 1`.
2. When a node `u` with adjoint `ū` was computed from inputs `a, b, ...`, it passes `ū · ∂u/∂a` to `a`, `ū · ∂u/∂b` to `b`,
   and so on. That is "multiply along the path".
3. A node used by several others **adds up** what it receives from each of them. That is "add over the paths".

For `f = (x + y) · y` at `x = 3, y = 2` (so `a = 5`, `f = 10`):

| step | node | receives | adjoint |
| --- | --- | --- | --- |
| 1 | `f` | (output) | `1` |
| 2 | `a` | from `f`: `1 · ∂f/∂a = 1 · y = 2` | `2` |
| 3 | `y` | from `f`: `1 · ∂f/∂y = 1 · a = 5` | `5` (so far) |
| 4 | `x` | from `a`: `2 · ∂a/∂x = 2 · 1 = 2` | `2` |
| 5 | `y` | from `a`: `2 · ∂a/∂y = 2 · 1 = 2` | `5 + 2 = 7` |

So `∂f/∂x = 2` and `∂f/∂y = 7 = x + 2y`, both from one backward sweep. The cost of the backward pass is a small constant
times the cost of the forward pass, **no matter how many inputs** there are. This algorithm is called **backpropagation**
when applied to neural networks, and it is what `loss.backward()` does in PyTorch.

One rule makes it correct: a node may only pass its adjoint backward once it is **complete**, after every node that uses it
has contributed. In the table, `a` must be finished before `x` and `y` hear from it. The order that guarantees this is a
**reverse topological order** of the graph: every node comes before all of its inputs.

## Building it: a micrograd-style Value

Here is a complete reverse-mode engine for scalars, in the spirit of Andrej Karpathy's *micrograd*. The design:

- A `Node` holds a value, an adjoint (`grad`), and its **parents**: the nodes it was computed from, each paired with the
  **local derivative** of this node with respect to that parent, computed during the forward pass.
- A `Value` is a handle to a `Node` through a `std::shared_ptr`, so that many expressions can share a node (fan-out) and the
  graph stays alive as long as some `Value` refers to its output. Edges point only from a node to its parents, so there are
  no cycles and `shared_ptr` frees everything correctly.
- Operators create a new node for each operation. A converting constructor from `double` lets you write `2 * x` or `x + 1`.
- `backward()` collects the graph in topological order with a depth-first search, sets the output's adjoint to 1, and
  walks the order backward, adding `local * grad` into each parent.

```cpp run
#include <cmath>
#include <format>
#include <iostream>
#include <memory>
#include <unordered_set>
#include <utility>
#include <vector>

struct Node {
    double data = 0;
    double grad = 0;
    std::vector<std::pair<std::shared_ptr<Node>, double>> parents;   // (input, d this / d input)
};

class Value {
public:
    Value(double x) : node_(std::make_shared<Node>()) { node_->data = x; }   // implicit: allows 2 * v

    double data() const { return node_->data; }
    double grad() const { return node_->grad; }

    friend Value operator+(const Value& a, const Value& b) { return make(a.data() + b.data(), {{a.node_, 1.0}, {b.node_, 1.0}}); }
    friend Value operator-(const Value& a, const Value& b) { return make(a.data() - b.data(), {{a.node_, 1.0}, {b.node_, -1.0}}); }
    friend Value operator*(const Value& a, const Value& b) {
        return make(a.data() * b.data(), {{a.node_, b.data()}, {b.node_, a.data()}});
    }
    friend Value operator/(const Value& a, const Value& b) {
        return make(a.data() / b.data(), {{a.node_, 1.0 / b.data()}, {b.node_, -a.data() / (b.data() * b.data())}});
    }
    friend Value operator-(const Value& a) { return make(-a.data(), {{a.node_, -1.0}}); }
    friend Value exp(const Value& a) {
        const double e = std::exp(a.data());
        return make(e, {{a.node_, e}});
    }
    friend Value log(const Value& a) { return make(std::log(a.data()), {{a.node_, 1.0 / a.data()}}); }
    friend Value tanh(const Value& a) {
        const double t = std::tanh(a.data());
        return make(t, {{a.node_, 1.0 - t * t}});
    }
    friend Value relu(const Value& a) { return make(a.data() > 0 ? a.data() : 0.0, {{a.node_, a.data() > 0 ? 1.0 : 0.0}}); }
    friend Value pow(const Value& a, double p) {
        return make(std::pow(a.data(), p), {{a.node_, p * std::pow(a.data(), p - 1)}});
    }

    void backward() {
        std::vector<Node*> order;   // topological order: parents before children
        std::unordered_set<Node*> seen;
        build_order(node_.get(), seen, order);
        node_->grad = 1.0;
        for (auto it = order.rbegin(); it != order.rend(); ++it)   // children before parents
            for (auto& [parent, local] : (*it)->parents) parent->grad += local * (*it)->grad;
    }

private:
    std::shared_ptr<Node> node_;

    static Value make(double data, std::vector<std::pair<std::shared_ptr<Node>, double>> parents) {
        Value v(data);
        v.node_->parents = std::move(parents);
        return v;
    }
    static void build_order(Node* n, std::unordered_set<Node*>& seen, std::vector<Node*>& order) {
        if (!seen.insert(n).second) return;   // already visited
        for (auto& [parent, local] : n->parents) build_order(parent.get(), seen, order);
        order.push_back(n);   // after all of its parents
    }
};

int main() {
    Value x = 3.0, y = 2.0;
    Value f = (x + y) * y;
    f.backward();
    std::cout << std::format("f = {}, df/dx = {}, df/dy = {}\n", f.data(), x.grad(), y.grad());

    // a single neuron: out = tanh(w1 x1 + w2 x2 + b)
    Value x1 = 2.0, x2 = 0.0, w1 = -3.0, w2 = 1.0, b = 6.8813735870195432;
    Value out = tanh(x1 * w1 + x2 * w2 + b);
    out.backward();
    std::cout << std::format("out = {:.4f}, dw1 = {:.4f}, dw2 = {:.4f}, db = {:.4f}\n", out.data(), w1.grad(), w2.grad(),
                             b.grad());

    // fan-out: g = x * x + x uses x three times; dg/dx = 2x + 1
    Value z = 4.0;
    Value g = z * z + z;
    g.backward();
    std::cout << std::format("g = {}, dg/dz = {}\n", g.data(), z.grad());
}
```

```output
f = 10, df/dx = 2, df/dy = 7
out = 0.7071, dw1 = 1.0000, dw2 = 0.0000, db = 0.5000
g = 20, dg/dz = 9
```

The neuron example is micrograd's own: the bias makes the pre-activation exactly `ln(1 + sqrt 2)`, so `tanh` of it is
`1/sqrt 2 ≈ 0.7071` and its local derivative `1 - t² = 0.5`.

A few things to notice in the implementation:

- **Local derivatives are numbers, computed in the forward pass.** `operator*` stores `b.data()` as the derivative with respect to
  `a`, because `∂(ab)/∂a = b`. No closures or `std::function` are needed for scalar ops.
- **`+=`, never `=`.** In `z * z + z`, the node `z` receives three contributions; assigning instead of adding would keep only the
  last one. This is the most common bug in hand-written backward passes.
- **Gradients accumulate across calls.** Calling `backward()` twice on the same graph doubles every gradient. Real frameworks
  have the same behaviour (that's why PyTorch training loops call `optimizer.zero_grad()`); between training steps, either reset
  every `grad` to 0 or build a fresh graph (which is what happens naturally here, since every forward pass creates new nodes).
- **Recursion depth.** `build_order` recurses as deep as the longest chain in the graph. For a training loop over thousands of
  steps in one graph, use an explicit stack instead (the challenges do).
- **Cost.** Every operation allocates a node: fine for learning and for small models, far too slow for real networks. Real
  frameworks apply the same idea to whole **tensors** (one node per matrix multiplication, not per multiply-add); the tensors
  module later in the track goes in that direction.

:::quiz
In reverse mode, why must a node's adjoint be complete before it is propagated to its inputs?

- [ ] Because floating-point addition is not associative.
- [x] Because a node used in several places receives contributions from each use, and its inputs need the total.
- [ ] Because the forward pass must be run again first.
- [ ] It doesn't matter: the order of propagation never changes the result.

The adjoint of a node is a **sum** over all paths to the output. If it passed its partial sum to its inputs too early, they
would miss the contributions that arrive later. A reverse topological order guarantees every consumer is processed first.
:::

:::quiz
With the lesson's `Value`, what does this print?

```cpp
Value x = 2.0;
Value y = x * x;
y.backward();
y.backward();
std::cout << x.grad();
```

- [ ] `4`
- [x] `8`
- [ ] `2`
- [ ] `16`

Each `backward()` sets `y`'s adjoint to 1 and **adds** `2 · 2 = 4` into `x.grad` (two contributions of `x = 2` each, since `x`
is used twice). Two calls add it twice: `8`. Gradients must be reset between backward passes over the same graph.
:::

:::exercise Dual numbers {easy}
Implement forward-mode differentiation with dual numbers and use it to evaluate a function and its derivative.

Write a `struct Dual { double v, d; }` with `operator+`, `operator-`, `operator*` and `operator/` (product and quotient
rules), and an `exp` overload. Then evaluate

```
f(x) = (x * x * x - 2 * x) / (x * x + 1) + exp(-x)
```

by calling a single generic implementation of `f` with a `Dual` seeded with `d = 1`.

**Input:** `q`, then `q` values of `x`.
**Output:** `f F df D` per line, both with `std::format("{:.6f}")` (`0.000000` instead of `-0.000000`).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

struct Dual {
    double v;
    double d;
};

int main() {
    int q;
    std::cin >> q;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>

struct Dual {
    double v;
    double d;
};

Dual operator+(Dual a, Dual b) { return {a.v + b.v, a.d + b.d}; }
Dual operator-(Dual a, Dual b) { return {a.v - b.v, a.d - b.d}; }
Dual operator*(Dual a, Dual b) { return {a.v * b.v, a.d * b.v + a.v * b.d}; }
Dual operator/(Dual a, Dual b) { return {a.v / b.v, (a.d * b.v - a.v * b.d) / (b.v * b.v)}; }
Dual operator-(Dual a) { return {-a.v, -a.d}; }
Dual exp(Dual a) { return {std::exp(a.v), std::exp(a.v) * a.d}; }

std::string fixed6(double x) {
    std::string s = std::format("{:.6f}", x);
    return s == "-0.000000" ? "0.000000" : s;
}

template <typename T>
T f(T x) {
    const T two{2, 0}, one{1, 0};
    return (x * x * x - two * x) / (x * x + one) + exp(-x);
}

int main() {
    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        double x;
        std::cin >> x;
        const Dual r = f(Dual{x, 1.0});
        std::cout << "f " << fixed6(r.v) << " df " << fixed6(r.d) << '\n';
    }
}
```

```hint
Constants are dual numbers with derivative 0: `Dual{2, 0}`. The input is the dual number `Dual{x, 1}` (`dx/dx = 1`), and
the derivative of the result is `f(Dual{x, 1}).d`.
```

```hint
`exp(-x)` needs a unary minus too: `-(v, d) = (-v, -d)`. And `exp(u, du) = (e^u, e^u · du)`.
```

```stdin
3
0
1
2
```

```expected
f 1.000000 df -3.000000
f -0.132121 df 0.632121
f 0.935335 df 1.224665
```

```stdin
2
-1.5
0.25
```

```expected hidden
f 4.366304 df -3.126659
f 0.322918 df -2.270150
```

```stdin
1
10
```

```expected hidden
f 9.703016 df 1.029069
```

```checks
must operator\s*\* :: Overload operator* for Dual (the product rule).
must operator\s*/ :: Overload operator/ for Dual (the quotient rule).
```
:::

:::exercise A tiny autodiff engine {medium}
Complete a reverse-mode autodiff engine and use it to compute the gradient of

```
f(x, y) = (x * y + x) / (y - x * x) + x
```

The starter has the `Node`/`Value` design from the lesson with `+` already implemented. Add `operator-` (binary),
`operator*`, `operator/` and `backward()` (topological sort, then propagate with `+=`). Note that `x` is used four times.

**Input:** `q`, then `q` lines `x y` (with `y != x²`).
**Output:** `f F dx DX dy DY` per line, all with `std::format("{:.6f}")` (`0.000000` instead of `-0.000000`).

```cpp starter
#include <format>
#include <iostream>
#include <memory>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

struct Node {
    double data = 0;
    double grad = 0;
    std::vector<std::pair<std::shared_ptr<Node>, double>> parents;   // (input, d this / d input)
};

class Value {
public:
    Value(double x) : node_(std::make_shared<Node>()) { node_->data = x; }
    double data() const { return node_->data; }
    double grad() const { return node_->grad; }

    friend Value operator+(const Value& a, const Value& b) {
        return make(a.data() + b.data(), {{a.node_, 1.0}, {b.node_, 1.0}});
    }
    // TODO: operator-, operator*, operator/

    void backward() {
        // TODO: topological order, then propagate adjoints
    }

private:
    std::shared_ptr<Node> node_;
    static Value make(double data, std::vector<std::pair<std::shared_ptr<Node>, double>> parents) {
        Value v(data);
        v.node_->parents = std::move(parents);
        return v;
    }
};

int main() {
    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        double xv, yv;
        std::cin >> xv >> yv;
        Value x = xv, y = yv;
        // TODO: build f, call backward, print
    }
}
```

```cpp solution
#include <format>
#include <iostream>
#include <memory>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

struct Node {
    double data = 0;
    double grad = 0;
    std::vector<std::pair<std::shared_ptr<Node>, double>> parents;
};

class Value {
public:
    Value(double x) : node_(std::make_shared<Node>()) { node_->data = x; }
    double data() const { return node_->data; }
    double grad() const { return node_->grad; }

    friend Value operator+(const Value& a, const Value& b) {
        return make(a.data() + b.data(), {{a.node_, 1.0}, {b.node_, 1.0}});
    }
    friend Value operator-(const Value& a, const Value& b) {
        return make(a.data() - b.data(), {{a.node_, 1.0}, {b.node_, -1.0}});
    }
    friend Value operator*(const Value& a, const Value& b) {
        return make(a.data() * b.data(), {{a.node_, b.data()}, {b.node_, a.data()}});
    }
    friend Value operator/(const Value& a, const Value& b) {
        return make(a.data() / b.data(), {{a.node_, 1.0 / b.data()}, {b.node_, -a.data() / (b.data() * b.data())}});
    }

    void backward() {
        std::vector<Node*> order;
        std::unordered_set<Node*> seen;
        build_order(node_.get(), seen, order);
        node_->grad = 1.0;
        for (auto it = order.rbegin(); it != order.rend(); ++it)
            for (auto& [parent, local] : (*it)->parents) parent->grad += local * (*it)->grad;
    }

private:
    std::shared_ptr<Node> node_;
    static Value make(double data, std::vector<std::pair<std::shared_ptr<Node>, double>> parents) {
        Value v(data);
        v.node_->parents = std::move(parents);
        return v;
    }
    static void build_order(Node* n, std::unordered_set<Node*>& seen, std::vector<Node*>& order) {
        if (!seen.insert(n).second) return;
        for (auto& [parent, local] : n->parents) build_order(parent.get(), seen, order);
        order.push_back(n);
    }
};

std::string fixed6(double x) {
    std::string s = std::format("{:.6f}", x);
    return s == "-0.000000" ? "0.000000" : s;
}

int main() {
    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        double xv, yv;
        std::cin >> xv >> yv;
        Value x = xv, y = yv;
        Value f = (x * y + x) / (y - x * x) + x;
        f.backward();
        std::cout << "f " << fixed6(f.data()) << " dx " << fixed6(x.grad()) << " dy " << fixed6(y.grad()) << '\n';
    }
}
```

```hint
Local derivatives: for `a - b` they are `1` and `-1`; for `a * b` they are `b` and `a`; for `a / b` they are `1/b` and
`-a/b²`.
```

```hint
`backward()`: depth-first search from the output, pushing each node **after** its parents, gives an order with parents first.
Set the output's `grad` to 1, then walk that order **backward** doing `parent->grad += local * node->grad`.
```

```stdin
2
1 3
2 1
```

```expected
f 3.000000 dx 5.000000 dy -0.500000
f 0.666667 dx 2.111111 dy -1.111111
```

```stdin
2
0 5
-1.5 0.5
```

```expected hidden
f 0.000000 dx 2.200000 dy 0.000000
f -0.214286 dx 2.346939 dy 1.591837
```

```stdin
1
0.5 -2
```

```expected hidden
f 0.722222 dx 1.345679 dy -0.123457
```

```checks
must backward\s*\( :: Implement backward().
must \+= :: Accumulate gradients with += (a node can receive several contributions).
```
:::

:::exercise Gradients of a neuron {medium}
Use the autodiff engine to train-step a single **neuron**, the building block of the next module.

The neuron computes `out = tanh(w1 x1 + ... + wd xd + b)` and the loss for target `t` is `L = (out - t)²`. Build the whole
expression with `Value`s, call `backward()` on `L`, print the gradients, and then take **one** gradient descent step
`p ← p - lr · ∂L/∂p` on every weight and the bias, and print the new loss.

Your engine needs `+`, `-`, `*` and `tanh` (local derivative `1 - tanh²`).

**Input:** `d`, then `x1 ... xd`, then `w1 ... wd`, then `b`, `t` and `lr`.
**Output:**

```
out O
loss L
grad w G1 G2 ... Gd
grad b GB
loss after step L2
```

All numbers with `std::format("{:.6f}")` (`0.000000` instead of `-0.000000`).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <memory>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

int main() {
    int d;
    std::cin >> d;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <memory>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

struct Node {
    double data = 0;
    double grad = 0;
    std::vector<std::pair<std::shared_ptr<Node>, double>> parents;
};

class Value {
public:
    Value(double x) : node_(std::make_shared<Node>()) { node_->data = x; }
    double data() const { return node_->data; }
    double grad() const { return node_->grad; }

    friend Value operator+(const Value& a, const Value& b) {
        return make(a.data() + b.data(), {{a.node_, 1.0}, {b.node_, 1.0}});
    }
    friend Value operator-(const Value& a, const Value& b) {
        return make(a.data() - b.data(), {{a.node_, 1.0}, {b.node_, -1.0}});
    }
    friend Value operator*(const Value& a, const Value& b) {
        return make(a.data() * b.data(), {{a.node_, b.data()}, {b.node_, a.data()}});
    }
    friend Value tanh(const Value& a) {
        const double t = std::tanh(a.data());
        return make(t, {{a.node_, 1.0 - t * t}});
    }

    void backward() {
        std::vector<Node*> order;
        std::unordered_set<Node*> seen;
        build_order(node_.get(), seen, order);
        node_->grad = 1.0;
        for (auto it = order.rbegin(); it != order.rend(); ++it)
            for (auto& [parent, local] : (*it)->parents) parent->grad += local * (*it)->grad;
    }

private:
    std::shared_ptr<Node> node_;
    static Value make(double data, std::vector<std::pair<std::shared_ptr<Node>, double>> parents) {
        Value v(data);
        v.node_->parents = std::move(parents);
        return v;
    }
    static void build_order(Node* n, std::unordered_set<Node*>& seen, std::vector<Node*>& order) {
        if (!seen.insert(n).second) return;
        for (auto& [parent, local] : n->parents) build_order(parent.get(), seen, order);
        order.push_back(n);
    }
};

std::string fixed6(double x) {
    std::string s = std::format("{:.6f}", x);
    return s == "-0.000000" ? "0.000000" : s;
}

int main() {
    int d;
    std::cin >> d;
    std::vector<double> x(d), w(d);
    for (double& v : x) std::cin >> v;
    for (double& v : w) std::cin >> v;
    double b, t, lr;
    std::cin >> b >> t >> lr;

    auto forward = [&](std::vector<Value>& wv, Value& bv) {
        Value z = bv;
        for (int i = 0; i < d; ++i) z = z + wv[i] * x[i];
        Value out = tanh(z);
        Value err = out - t;
        return std::pair{out, err * err};
    };

    std::vector<Value> wv(w.begin(), w.end());
    Value bv = b;
    auto [out, loss] = forward(wv, bv);
    loss.backward();
    std::cout << "out " << fixed6(out.data()) << "\nloss " << fixed6(loss.data()) << "\ngrad w";
    for (const auto& v : wv) std::cout << ' ' << fixed6(v.grad());
    std::cout << "\ngrad b " << fixed6(bv.grad()) << '\n';

    std::vector<Value> w2;   // fresh leaves: a new graph for the next forward pass
    for (const auto& v : wv) w2.push_back(v.data() - lr * v.grad());
    Value b2 = bv.data() - lr * bv.grad();
    auto [out2, loss2] = forward(w2, b2);
    std::cout << "loss after step " << fixed6(loss2.data()) << '\n';
}
```

```hint
`∂L/∂wi` should come out as `2 (out - t) (1 - out²) xi`. Use that to test your engine on paper before trusting it.
```

```hint
For the step, create **new** `Value`s from the updated numbers (`w.data() - lr * w.grad()`) and run the forward pass again. Reusing
the old nodes would keep their old graph and old gradients attached.
```

```stdin
2
2 0
-3 1
6.8813735870195432 1 0.1
```

```expected
out 0.707107
loss 0.085786
grad w -0.585786 0.000000
grad b -0.292893
loss after step 0.051514
```

```stdin
3
1 -2 0.5
0.4 0.3 -0.6
0.1 -1 0.5
```

```expected hidden
out -0.379949
loss 0.384463
grad w 1.061079 -2.122159 0.530540
grad b 1.061079
loss after step 0.000001
```

```stdin
1
0
5
0.25 0.25 1
```

```expected hidden
out 0.244919
loss 0.000026
grad w 0.000000
grad b -0.009553
loss after step 0.000015
```

```checks
must backward\s*\( :: Compute the gradients with your engine's backward().
must tanh :: The neuron uses tanh.
```
:::
