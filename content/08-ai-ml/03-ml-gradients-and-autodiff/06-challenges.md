---
title: "Gradients and Automatic Differentiation: Challenges"
summary: Hard problems on derivatives in practice - reverse-mode autodiff over an arbitrary computation graph, gradients of expressions parsed from text, a gradient checker that catches buggy derivatives, an optimizer race, and gradient descent with a backtracking line search.
---

These problems take the module's ideas to their real-world form: an autodiff engine that must order an arbitrary graph itself,
a parser that turns text into differentiable computations, the gradient checker every ML engineer eventually writes, and two
problems about making gradient descent actually converge.

Floating-point outputs use a fixed precision that is much coarser than the rounding error of any correct method; integer
outputs (iteration counts, indices) are chosen so that rounding can't move them.

## Warm-up: predict the output

:::quiz
With forward-mode dual numbers (`(v, d)` pairs, product rule for `*`), what does this compute?

```cpp
Dual x{3, 1};
Dual y = x * x * x;
std::cout << y.v << ' ' << y.d;
```

- [ ] `27 9`
- [x] `27 27`
- [ ] `27 3`
- [ ] `9 6`

`x * x = (9, 1·3 + 3·1) = (9, 6)`, then `(9, 6) * (3, 1) = (27, 6·3 + 9·1) = (27, 27)`. Indeed `d(x³)/dx = 3x² = 27` at `x = 3`.
:::

:::quiz
A reverse-mode engine runs its backward pass over the nodes **in creation order** (inputs first) instead of reverse
topological order. For `f = (x * y) + x`, what goes wrong?

- [ ] Nothing: the order of additions doesn't matter.
- [x] The inputs are processed before the nodes that feed them their adjoints, so their gradients stay (mostly) zero.
- [ ] Every gradient is doubled.
- [ ] It loops forever.

Propagation must go from the output toward the inputs: a node can only pass on its adjoint once it is complete. Processing
`x` first propagates its adjoint of 0 (nothing has arrived yet); the contributions arrive later and are never passed on.
:::

## Problems

:::exercise Backpropagation through a graph {hard}
Implement reverse-mode automatic differentiation over a computation graph given as text. The nodes may be listed in **any
order** (a node can use nodes defined later), so your program must find a valid evaluation order itself.

**Input:** `n`, then `n` lines, each defining one node `NAME OP ARGS`:

| op | meaning |
| --- | --- |
| `input V` | an input variable with value `V` |
| `const V` | a constant `V` |
| `add A B`, `sub A B`, `mul A B`, `div A B` | `A + B`, `A - B`, `A · B`, `A / B` |
| `neg A`, `exp A`, `log A`, `tanh A` | `-A`, `e^A`, `ln A`, `tanh A` |
| `pow A P` | `A^P` for a real constant `P` (evaluate with `std::pow`) |

then a line `output NAME`. Names are distinct words; the graph has no cycles. Only nodes the output depends on are evaluated
(others may be undefined at their inputs, e.g. a `log` of a negative number), and a node may be used any number of times.
`n` can be up to `200000`, and chains can be that deep: don't use recursion.

**Output:** `value V` (the output's value), then `d NAME G` for every `input` node **in the order they were listed**, where `G`
is the derivative of the output with respect to it (`0` for inputs the output doesn't depend on). Numbers with
`std::format("{:.6f}")`, `0.000000` instead of `-0.000000`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <unordered_map>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

struct NodeDef {
    std::string name, op;
    std::vector<std::string> args;   // operand names
    double constant = 0;             // for input, const and pow
    std::vector<int> in;             // resolved operand indices
};

std::string fixed6(double x) {
    std::string s = std::format("{:.6f}", x);
    return s == "-0.000000" ? "0.000000" : s;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<NodeDef> nodes(n);
    std::unordered_map<std::string, int> index;
    for (int i = 0; i < n; ++i) {
        NodeDef& d = nodes[i];
        std::cin >> d.name >> d.op;
        if (d.op == "input" || d.op == "const") std::cin >> d.constant;
        else if (d.op == "pow") {
            d.args.resize(1);
            std::cin >> d.args[0] >> d.constant;
        } else {
            const int arity = (d.op == "add" || d.op == "sub" || d.op == "mul" || d.op == "div") ? 2 : 1;
            d.args.resize(arity);
            for (auto& a : d.args) std::cin >> a;
        }
        index[d.name] = i;
    }
    std::string word, out_name;
    std::cin >> word >> out_name;
    for (auto& d : nodes)
        for (const auto& a : d.args) d.in.push_back(index.at(a));
    const int root = index.at(out_name);

    // iterative DFS post-order from the output: operands before the nodes that use them
    std::vector<int> order, state(n, 0);   // 0 = new, 1 = on stack, 2 = done
    std::vector<std::pair<int, std::size_t>> stack{{root, 0}};
    state[root] = 1;
    while (!stack.empty()) {
        auto& [v, next] = stack.back();
        if (next < nodes[v].in.size()) {
            const int u = nodes[v].in[next++];
            if (state[u] == 0) {
                state[u] = 1;
                stack.push_back({u, 0});   // may invalidate v/next references: they are not used after this
            }
        } else {
            state[v] = 2;
            order.push_back(v);
            stack.pop_back();
        }
    }

    // forward pass, storing every local derivative
    std::vector<double> val(n, 0.0), grad(n, 0.0);
    std::vector<std::vector<double>> local(n);
    for (int v : order) {
        const NodeDef& d = nodes[v];
        const double a = d.in.size() > 0 ? val[d.in[0]] : 0.0;
        const double b = d.in.size() > 1 ? val[d.in[1]] : 0.0;
        if (d.op == "input" || d.op == "const") val[v] = d.constant;
        else if (d.op == "add") { val[v] = a + b; local[v] = {1, 1}; }
        else if (d.op == "sub") { val[v] = a - b; local[v] = {1, -1}; }
        else if (d.op == "mul") { val[v] = a * b; local[v] = {b, a}; }
        else if (d.op == "div") { val[v] = a / b; local[v] = {1 / b, -a / (b * b)}; }
        else if (d.op == "neg") { val[v] = -a; local[v] = {-1}; }
        else if (d.op == "exp") { val[v] = std::exp(a); local[v] = {val[v]}; }
        else if (d.op == "log") { val[v] = std::log(a); local[v] = {1 / a}; }
        else if (d.op == "tanh") { val[v] = std::tanh(a); local[v] = {1 - val[v] * val[v]}; }
        else if (d.op == "pow") { val[v] = std::pow(a, d.constant); local[v] = {d.constant * std::pow(a, d.constant - 1)}; }
    }

    // backward pass: reverse topological order
    grad[root] = 1.0;
    for (auto it = order.rbegin(); it != order.rend(); ++it) {
        const int v = *it;
        for (std::size_t k = 0; k < nodes[v].in.size(); ++k) grad[nodes[v].in[k]] += local[v][k] * grad[v];
    }

    std::cout << "value " << fixed6(val[root]) << '\n';
    for (int i = 0; i < n; ++i)
        if (nodes[i].op == "input") std::cout << "d " << nodes[i].name << ' ' << fixed6(state[i] == 2 ? grad[i] : 0.0) << '\n';
}
```

```hint
First resolve names to indices. Then do a depth-first search **from the output** with an explicit stack of `(node, next operand)`
pairs, emitting a node when all its operands are done. The emitted sequence is a topological order of exactly the nodes the
output depends on.
```

```hint
Evaluate the nodes in that order, saving each node's local derivatives with respect to its operands. Then walk the order
backward with `grad[operand] += local * grad[node]`. A node used twice (like `mul x x`) receives two contributions.
```

```hint
Careful with references into a `std::vector` that you `push_back` onto: they can dangle after the vector grows. Read what you
need from the top of the stack before pushing.
```

```stdin
5
f mul a y
a add x y
x input 3
y input 2
unused input 7
output f
```

```expected
value 10.000000
d x 2.000000
d y 7.000000
d unused 0.000000
```

```stdin
10
out tanh z
z add s b
s add p q
p mul w1 x1
q mul w2 x2
x1 input 2
w1 input -3
x2 input 0
w2 input 1
b input 6.8813735870195432
output out
```

```expected
value 0.707107
d x1 -1.500000
d w1 1.000000
d x2 0.500000
d w2 0.000000
d b 0.500000
```

```stdin
6
x input 0.5
sq mul x x
sum add sq x
l log sum
bad log neg1
neg1 const -1
output l
```

```expected hidden
value -0.287682
d x 2.666667
```

```stdin
9
k const 2
r div e d
e exp m
m mul k x
d pow den 0.5
den add one sq
sq mul x x
one const 1
x input -0.75
output r
```

```expected hidden
value 0.178504
d x 0.442690
```

```stdin
4
y neg x
z sub y x
w mul z z
x input 1.5
output w
```

```expected hidden
value 9.000000
d x 12.000000
```
:::

:::exercise Gradients of expressions {hard}
Read a mathematical expression, then compute its value and its gradient at several points, using a reverse-mode autodiff
engine you write (a `Value` class with operator overloading, as in the lesson, or an equivalent tape).

**Grammar** (whitespace is ignored):

```
expr  := term   ( ('+' | '-') term )*
term  := unary  ( ('*' | '/') unary )*
unary := '-' unary | power
power := atom ( '^' integer )?          integer: optional '-', then digits
atom  := number | name | func '(' expr ')' | '(' expr ')'
func  := exp | log | sin | cos | tanh | sqrt
```

Numbers are digits with an optional decimal part (`2`, `0.5`). Names are lowercase letters and digits starting with a letter;
the function names are reserved. `^` binds tighter than unary minus: `-x^2` is `-(x²)`. `a^k` with integer `k` is evaluated with
`std::pow` and has derivative `k a^(k-1)`.

**Input:** the expression on the first line, then `q` on the second, then `q` lines of assignments `name=value` separated by
spaces, giving a value to every variable in the expression.
**Output:** one line per point: `f V`, then ` dNAME G` for every variable of the expression in **alphabetical** order, with
`std::format("{:.6f}")` and `0.000000` instead of `-0.000000`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

int main() {
    std::string expr;
    std::getline(std::cin, expr);
}
```

```cpp solution
#include <cctype>
#include <cmath>
#include <format>
#include <iostream>
#include <map>
#include <memory>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

// ---------- autodiff engine ----------
struct Node {
    double data = 0, grad = 0;
    std::vector<std::pair<std::shared_ptr<Node>, double>> parents;
};

class Value {
public:
    Value(double x = 0) : node_(std::make_shared<Node>()) { node_->data = x; }
    double data() const { return node_->data; }
    double grad() const { return node_->grad; }
    static Value make(double d, std::vector<std::pair<std::shared_ptr<Node>, double>> p) {
        Value v(d);
        v.node_->parents = std::move(p);
        return v;
    }
    const std::shared_ptr<Node>& node() const { return node_; }

    void backward() {
        std::vector<Node*> order;
        std::unordered_set<Node*> seen;
        std::vector<std::pair<Node*, std::size_t>> stack{{node_.get(), 0}};   // iterative DFS
        seen.insert(node_.get());
        while (!stack.empty()) {
            auto [n, i] = stack.back();
            if (i < n->parents.size()) {
                ++stack.back().second;
                Node* p = n->parents[i].first.get();
                if (seen.insert(p).second) stack.push_back({p, 0});
            } else {
                order.push_back(n);
                stack.pop_back();
            }
        }
        node_->grad = 1;
        for (auto it = order.rbegin(); it != order.rend(); ++it)
            for (auto& [p, local] : (*it)->parents) p->grad += local * (*it)->grad;
    }

private:
    std::shared_ptr<Node> node_;
};

Value operator+(const Value& a, const Value& b) { return Value::make(a.data() + b.data(), {{a.node(), 1}, {b.node(), 1}}); }
Value operator-(const Value& a, const Value& b) { return Value::make(a.data() - b.data(), {{a.node(), 1}, {b.node(), -1}}); }
Value operator*(const Value& a, const Value& b) {
    return Value::make(a.data() * b.data(), {{a.node(), b.data()}, {b.node(), a.data()}});
}
Value operator/(const Value& a, const Value& b) {
    return Value::make(a.data() / b.data(), {{a.node(), 1 / b.data()}, {b.node(), -a.data() / (b.data() * b.data())}});
}
Value operator-(const Value& a) { return Value::make(-a.data(), {{a.node(), -1}}); }
Value apply_func(const std::string& f, const Value& a) {
    const double x = a.data();
    if (f == "exp") return Value::make(std::exp(x), {{a.node(), std::exp(x)}});
    if (f == "log") return Value::make(std::log(x), {{a.node(), 1 / x}});
    if (f == "sin") return Value::make(std::sin(x), {{a.node(), std::cos(x)}});
    if (f == "cos") return Value::make(std::cos(x), {{a.node(), -std::sin(x)}});
    if (f == "tanh") return Value::make(std::tanh(x), {{a.node(), 1 - std::tanh(x) * std::tanh(x)}});
    return Value::make(std::sqrt(x), {{a.node(), 0.5 / std::sqrt(x)}});   // sqrt
}
Value ipow(const Value& a, int k) {
    return Value::make(std::pow(a.data(), k), {{a.node(), k == 0 ? 0.0 : k * std::pow(a.data(), k - 1)}});
}

// ---------- parser: builds an AST once, evaluated per point ----------
struct Ast {
    char kind;          // 'n' number, 'v' variable, 'f' function, 'u' unary minus, '^' power, or + - * /
    double number = 0;
    int exponent = 0;
    std::string name;   // variable or function name
    std::unique_ptr<Ast> a, b;
};

class Parser {
public:
    explicit Parser(std::string s) : s_(std::move(s)) {}
    std::unique_ptr<Ast> parse() {
        auto e = expr();
        skip();
        if (pos_ != s_.size()) throw std::runtime_error("trailing input");
        return e;
    }
    std::set<std::string> variables;

private:
    std::string s_;
    std::size_t pos_ = 0;
    void skip() { while (pos_ < s_.size() && std::isspace(static_cast<unsigned char>(s_[pos_]))) ++pos_; }
    char peek() { skip(); return pos_ < s_.size() ? s_[pos_] : '\0'; }
    static std::unique_ptr<Ast> node(char k, std::unique_ptr<Ast> a = nullptr, std::unique_ptr<Ast> b = nullptr) {
        auto n = std::make_unique<Ast>();
        n->kind = k;
        n->a = std::move(a);
        n->b = std::move(b);
        return n;
    }
    std::unique_ptr<Ast> expr() {
        auto left = term();
        while (peek() == '+' || peek() == '-') {
            const char op = s_[pos_++];
            left = node(op, std::move(left), term());
        }
        return left;
    }
    std::unique_ptr<Ast> term() {
        auto left = unary();
        while (peek() == '*' || peek() == '/') {
            const char op = s_[pos_++];
            left = node(op, std::move(left), unary());
        }
        return left;
    }
    std::unique_ptr<Ast> unary() {
        if (peek() == '-') {
            ++pos_;
            return node('u', unary());
        }
        return power();
    }
    std::unique_ptr<Ast> power() {
        auto base = atom();
        if (peek() == '^') {
            ++pos_;
            skip();
            int sign = 1;
            if (peek() == '-') {
                sign = -1;
                ++pos_;
                skip();
            }
            int k = 0;
            while (pos_ < s_.size() && std::isdigit(static_cast<unsigned char>(s_[pos_]))) k = k * 10 + (s_[pos_++] - '0');
            auto p = node('^', std::move(base));
            p->exponent = sign * k;
            return p;
        }
        return base;
    }
    std::unique_ptr<Ast> atom() {
        const char c = peek();
        if (c == '(') {
            ++pos_;
            auto e = expr();
            if (peek() == ')') ++pos_;
            return e;
        }
        if (std::isdigit(static_cast<unsigned char>(c)) || c == '.') {
            std::size_t used = 0;
            const double v = std::stod(s_.substr(pos_), &used);
            pos_ += used;
            auto n = node('n');
            n->number = v;
            return n;
        }
        std::string name;
        while (pos_ < s_.size() && std::isalnum(static_cast<unsigned char>(s_[pos_]))) name += s_[pos_++];
        if (name.empty()) throw std::runtime_error("unexpected character");
        static const std::set<std::string> funcs{"exp", "log", "sin", "cos", "tanh", "sqrt"};
        if (funcs.count(name)) {
            peek();
            ++pos_;   // '('
            auto f = node('f', expr());
            f->name = name;
            if (peek() == ')') ++pos_;
            return f;
        }
        variables.insert(name);
        auto v = node('v');
        v->name = name;
        return v;
    }
};

Value eval(const Ast& t, const std::map<std::string, Value>& vars) {
    switch (t.kind) {
        case 'n': return Value(t.number);
        case 'v': return vars.at(t.name);
        case 'f': return apply_func(t.name, eval(*t.a, vars));
        case 'u': return -eval(*t.a, vars);
        case '^': return ipow(eval(*t.a, vars), t.exponent);
        case '+': return eval(*t.a, vars) + eval(*t.b, vars);
        case '-': return eval(*t.a, vars) - eval(*t.b, vars);
        case '*': return eval(*t.a, vars) * eval(*t.b, vars);
        default: return eval(*t.a, vars) / eval(*t.b, vars);
    }
}

std::string fixed6(double x) {
    std::string s = std::format("{:.6f}", x);
    return s == "-0.000000" ? "0.000000" : s;
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    Parser parser(line);
    const auto ast = parser.parse();
    std::getline(std::cin, line);
    const int q = std::stoi(line);
    for (int i = 0; i < q; ++i) {
        std::getline(std::cin, line);
        std::istringstream in(line);
        std::map<std::string, Value> vars;
        for (std::string tok; in >> tok;) {
            const auto eq = tok.find('=');
            vars[tok.substr(0, eq)] = Value(std::stod(tok.substr(eq + 1)));
        }
        Value f = eval(*ast, vars);
        f.backward();
        std::cout << "f " << fixed6(f.data());
        for (const auto& name : parser.variables) std::cout << " d" << name << ' ' << fixed6(vars.at(name).grad());
        std::cout << '\n';
    }
}
```

```hint
Write a recursive-descent parser: one function per grammar rule (`expr`, `term`, `unary`, `power`, `atom`), each consuming
characters from a shared position. Loops implement the left-associative `+ -` and `* /`.
```

```hint
Parse once into a small syntax tree, then evaluate the tree for each point with `Value`s: every evaluation builds a fresh graph,
so gradients from one point never leak into the next.
```

```hint
A variable used several times must be the **same** `Value` (the same node) every time, so that all its uses add into one
gradient. Keep a map from name to `Value` per point.
```

```stdin
x * y + sin(x)
2
x=0 y=3
x=1.5 y=-2
```

```expected
f 0.000000 dx 4.000000 dy 0.000000
f -2.002505 dx -1.929263 dy 1.500000
```

```stdin
-x^2 + 3*x - 2/(x + y)^2
1
x=1 y=1
```

```expected
f 1.500000 dx 1.500000 dy 0.500000
```

```stdin
exp(a*b) / sqrt(a^2 + b^2) - log(c) * tanh(a - c)
2
a=0.5 b=-1 c=2
c=0.1 a=1 b=0.25
```

```expected hidden
f 1.169898 da -0.884753 db 0.705247 dc 0.577830
f 2.895024 da 0.260179 db 0.952585 dc -8.284147
```

```stdin
((p))-(-(-p))*q2 + q2^0 - cos(p*q2)^-1
1
p=0.3 q2=2
```

```expected hidden
f -0.511628 dp -2.657839 dq2 -0.548676
```

```stdin
4 * z / 2 - 2.5
1
z=-7
```

```expected hidden
f -16.500000 dz 2.000000
```
:::

:::exercise Gradient checker {hard}
A colleague hand-derived the partial derivatives of a polynomial model and you want to know which ones are wrong. Write the
gradient checker.

`f` is a polynomial in `d` variables: a sum of terms `c · x1^e1 · x2^e2 · ... · xd^ed` (non-negative integer exponents). For
every variable `j`, you are given a **claimed** `∂f/∂xj`, also as a polynomial. Check each claimed derivative at each test
point, in order, against the central difference `(f(x + h e_j) - f(x - h e_j)) / (2h)` with `h = 1e-5`, using the error
`|claimed - numeric| / max(|claimed|, |numeric|, 1)`. A derivative fails at the first point where the error exceeds `1e-6`.

**Input:** `d`; then `f`: a count `m` and `m` lines `c e1 ... ed`; then for `j = 1..d` the claimed `∂f/∂xj` in the same format;
then `q` and `q` points of `d` coordinates.
**Output:** one line per variable `j`: `d/dxJ: ok`, or `d/dxJ: BUG at point P claimed C numeric N` where `P` is the 1-based index of
the first failing point, `C` is printed with `std::format("{:.4f}")` and `N` with `std::format("{:.3f}")` (negative zeros
without the sign). Then `summary: K of d derivatives ok`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int d;
    std::cin >> d;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

struct Term {
    double c;
    std::vector<int> e;
};
using Poly = std::vector<Term>;

std::string fix(std::string s) {
    if (s.find_first_not_of("-0.") == std::string::npos && s[0] == '-') s.erase(0, 1);
    return s;
}

Poly read_poly(int d) {
    int m;
    std::cin >> m;
    Poly p(m, Term{0, std::vector<int>(d)});
    for (auto& t : p) {
        std::cin >> t.c;
        for (int& e : t.e) std::cin >> e;
    }
    return p;
}

double eval(const Poly& p, const std::vector<double>& x) {
    double s = 0;
    for (const auto& t : p) {
        double term = t.c;
        for (std::size_t j = 0; j < x.size(); ++j)
            for (int k = 0; k < t.e[j]; ++k) term *= x[j];
        s += term;
    }
    return s;
}

int main() {
    int d;
    std::cin >> d;
    const Poly f = read_poly(d);
    std::vector<Poly> claimed;
    for (int j = 0; j < d; ++j) claimed.push_back(read_poly(d));
    int q;
    std::cin >> q;
    std::vector<std::vector<double>> pts(q, std::vector<double>(d));
    for (auto& p : pts)
        for (double& v : p) std::cin >> v;

    const double h = 1e-5;
    int ok_count = 0;
    for (int j = 0; j < d; ++j) {
        bool ok = true;
        for (int i = 0; i < q && ok; ++i) {
            std::vector<double> x = pts[i];
            x[j] = pts[i][j] + h;
            const double fp = eval(f, x);
            x[j] = pts[i][j] - h;
            const double fm = eval(f, x);
            const double numeric = (fp - fm) / (2 * h);
            const double c = eval(claimed[j], pts[i]);
            const double err = std::abs(c - numeric) / std::max({std::abs(c), std::abs(numeric), 1.0});
            if (err > 1e-6) {
                ok = false;
                std::cout << "d/dx" << j + 1 << ": BUG at point " << i + 1 << " claimed " << fix(std::format("{:.4f}", c))
                          << " numeric " << fix(std::format("{:.3f}", numeric)) << '\n';
            }
        }
        if (ok) {
            ++ok_count;
            std::cout << "d/dx" << j + 1 << ": ok\n";
        }
    }
    std::cout << "summary: " << ok_count << " of " << d << " derivatives ok\n";
}
```

```hint
Store a polynomial as a list of `(coefficient, exponent vector)` terms, and write one `eval(poly, point)` used for `f` and for every
claimed derivative.
```

```hint
A wrong derivative can agree with the truth at some points (a missing term that happens to vanish there): that is why the checker
tries every point and reports the first one where they disagree.
```

```stdin
2
3
1 2 1
3 0 1
-1 1 3
2
2 1 1
-1 0 3
2
1 2 0
3 0 0
2
1 2
-1 0.5
```

```expected
d/dx1: ok
d/dx2: BUG at point 1 claimed 4.0000 numeric -8.000
summary: 1 of 2 derivatives ok
```

```stdin
1
2
1 3
-2 1
2
3 2
-2 0
3
0
1
2
```

```expected
d/dx1: ok
summary: 1 of 1 derivatives ok
```

```stdin
3
2
2 1 1 1
1 0 0 2
1
2 0 1 1
1
2 1 0 1
2
2 0 0 1
1 1 1 0
3
0 1 1
1 0 2
2 2 2
```

```expected hidden
d/dx1: ok
d/dx2: ok
d/dx3: BUG at point 3 claimed 8.0000 numeric 12.000
summary: 2 of 3 derivatives ok
```

```stdin
2
1
0.5 2 2
1
1 1 2
1
0.5 2 1
2
0 0
1 -1
```

```expected hidden
d/dx1: ok
d/dx2: BUG at point 2 claimed -0.5000 numeric -1.000
summary: 1 of 2 derivatives ok
```
:::

:::exercise Optimizer race {hard}
Race four optimizers to the minimum of the convex quadratic `f(x, y) = a x² + b y² + c x y` (with `4ab > c²`, so the minimum is
`f = 0` at the origin), whose gradient is `(2a x + c y, 2b y + c x)`.

Each optimizer starts from `(x0, y0)` with zero state and uses the module's exact update rules: SGD; momentum with `μ = 0.9`
(`v = μ v + g`, `θ -= lr v`); RMSProp with `ρ = 0.99`, `ε = 1e-8`; Adam with `β1 = 0.9`, `β2 = 0.999`, `ε = 1e-8` and running
products for the bias correction. Before each step (and after the last one), check:

1. if `f > 1e12`: the optimizer **diverged** at step `t` (the number of steps made so far);
2. else if `f < tol`: it **reached** the tolerance in `t` steps;
3. else if `t == max_steps`: it did **not reach** it.

**Input:** `a b c x0 y0 tol max_steps`, then the four learning rates `lr_sgd lr_mom lr_rms lr_adam`.
**Output:** one line per optimizer, in the order `sgd`, `momentum`, `rmsprop`, `adam`: `NAME: reached in T steps`,
`NAME: diverged at step T` or `NAME: not reached, f = F` (with `F` printed with `std::format("{:.3e}")`); then
`fastest: NAME` (the fewest steps among those that reached; the earlier in the list on a tie) or `fastest: none`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    double a, b, c, x0, y0, tol;
    int max_steps;
    std::cin >> a >> b >> c >> x0 >> y0 >> tol >> max_steps;
}
```

```cpp solution
#include <array>
#include <cmath>
#include <format>
#include <iostream>
#include <string>

using P = std::array<double, 2>;

int main() {
    double a, b, c, x0, y0, tol;
    int max_steps;
    std::cin >> a >> b >> c >> x0 >> y0 >> tol >> max_steps;
    double lr[4];
    for (double& v : lr) std::cin >> v;
    auto f = [&](const P& p) { return a * p[0] * p[0] + b * p[1] * p[1] + c * p[0] * p[1]; };
    auto grad = [&](const P& p) { return P{2 * a * p[0] + c * p[1], 2 * b * p[1] + c * p[0]}; };

    const char* names[4] = {"sgd", "momentum", "rmsprop", "adam"};
    int best = -1, best_steps = 0;
    for (int o = 0; o < 4; ++o) {
        P p{x0, y0}, v{0, 0}, m{0, 0}, s{0, 0};
        double b1t = 1, b2t = 1;
        for (int t = 0;; ++t) {
            const double fv = f(p);
            if (fv > 1e12) {
                std::cout << names[o] << ": diverged at step " << t << '\n';
                break;
            }
            if (fv < tol) {
                std::cout << names[o] << ": reached in " << t << " steps\n";
                if (best == -1 || t < best_steps) {
                    best = o;
                    best_steps = t;
                }
                break;
            }
            if (t == max_steps) {
                std::cout << names[o] << ": not reached, f = " << std::format("{:.3e}", fv) << '\n';
                break;
            }
            const P g = grad(p);
            if (o == 3) {
                b1t *= 0.9;
                b2t *= 0.999;
            }
            for (int i = 0; i < 2; ++i) {
                if (o == 0) {
                    p[i] -= lr[o] * g[i];
                } else if (o == 1) {
                    v[i] = 0.9 * v[i] + g[i];
                    p[i] -= lr[o] * v[i];
                } else if (o == 2) {
                    s[i] = 0.99 * s[i] + (1 - 0.99) * g[i] * g[i];
                    p[i] -= lr[o] * g[i] / (std::sqrt(s[i]) + 1e-8);
                } else {
                    m[i] = 0.9 * m[i] + (1 - 0.9) * g[i];
                    s[i] = 0.999 * s[i] + (1 - 0.999) * g[i] * g[i];
                    p[i] -= lr[o] * (m[i] / (1 - b1t)) / (std::sqrt(s[i] / (1 - b2t)) + 1e-8);
                }
            }
        }
    }
    std::cout << "fastest: " << (best == -1 ? "none" : names[best]) << '\n';
}
```

```hint
Write the loop once with the checks at the top: evaluate `f` at the current point, decide whether to stop, and only then compute
the gradient and update. That way "after the last step" needs no special case.
```

```hint
Compute both gradient components from the current point before updating either coordinate. For Adam, update the running
products `β1^t` and `β2^t` once per step, before the coordinate loop.
```

```stdin
1 25 0 1 1 1e-6 5000
0.035 0.01 0.01 0.1
```

```expected
sgd: reached in 96 steps
momentum: reached in 129 steps
rmsprop: reached in 167 steps
adam: reached in 82 steps
fastest: adam
```

```stdin
1 10 4 2 -1 1e-8 3000
0.08 0.02 0.005 0.05
```

```expected
sgd: reached in 101 steps
momentum: reached in 179 steps
rmsprop: reached in 531 steps
adam: reached in 190 steps
fastest: sgd
```

```stdin
2 2 0 1 1 1e-10 1000
0.6 0.3 0.01 0.01
```

```expected hidden
sgd: diverged at step 39
momentum: reached in 172 steps
rmsprop: reached in 212 steps
adam: reached in 343 steps
fastest: momentum
```

```stdin
1 1 1.5 -3 2 0.001 200
0.2 0.05 0.5 0.5
```

```expected hidden
sgd: reached in 39 steps
momentum: reached in 54 steps
rmsprop: reached in 25 steps
adam: reached in 24 steps
fastest: adam
```
:::

:::exercise Backtracking line search {hard}
Choosing a learning rate by hand is fragile. A **backtracking line search** picks the step size at every iteration: start with
a trial step `t = t0` and shrink it (multiply by `β`) until the step decreases `f` "enough", by the **Armijo condition**

```
f(x - t g) <= f(x) - α t ‖g‖²
```

where `g` is the gradient at `x` and `0 < α < 1` (typically `1e-4`). This guarantees progress without any tuning.

Minimize the quadratic bowl `f(x) = ½ (x - c)ᵀ A (x - c)` centred at `c`, with `A` symmetric positive definite (so the minimum
is `f = 0` at `x = c`). Its gradient is `g = A (x - c)`. Each iteration: compute `g`; if `‖g‖ < tol`, stop (converged); if
`max_iter` iterations have been made, stop; otherwise set `t = t0`, while the Armijo condition fails set `t = β t` (counting
each such reduction as one **backtrack**), then update `x = x - t g`.

**Input:** `n`, the `n × n` matrix `A` (row by row), the centre `c`, the start `x0`, then `t0 α β tol max_iter`.
**Output:** `converged in K iterations` or `not converged after K iterations`, then `backtracks B` (the total), then `x ...` with
`std::format("{:.6f}")` and `f F` with `std::format("{:.3e}")` (numbers `0.000000` instead of `-0.000000`).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

using Vec = std::vector<double>;

std::string fixed6(double x) {
    std::string s = std::format("{:.6f}", x);
    return s == "-0.000000" ? "0.000000" : s;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<Vec> A(n, Vec(n));
    for (auto& row : A)
        for (double& v : row) std::cin >> v;
    Vec c(n), x(n);
    for (double& v : c) std::cin >> v;
    for (double& v : x) std::cin >> v;
    double t0, alpha, beta, tol;
    int max_iter;
    std::cin >> t0 >> alpha >> beta >> tol >> max_iter;

    auto grad = [&](const Vec& v) {   // A (v - c)
        Vec g(n, 0.0);
        for (int i = 0; i < n; ++i)
            for (int j = 0; j < n; ++j) g[i] += A[i][j] * (v[j] - c[j]);
        return g;
    };
    auto f = [&](const Vec& v) {   // 1/2 (v - c)^T A (v - c)
        const Vec g = grad(v);
        double s = 0;
        for (int i = 0; i < n; ++i) s += (v[i] - c[i]) * g[i];
        return 0.5 * s;
    };

    int iter = 0;
    long long backtracks = 0;
    bool converged = false;
    while (true) {
        const Vec g = grad(x);
        double gg = 0;
        for (double v : g) gg += v * v;
        if (std::sqrt(gg) < tol) {
            converged = true;
            break;
        }
        if (iter == max_iter) break;
        const double fx = f(x);
        double t = t0;
        Vec trial(n);
        while (true) {
            for (int i = 0; i < n; ++i) trial[i] = x[i] - t * g[i];
            if (f(trial) <= fx - alpha * t * gg) break;
            t *= beta;
            ++backtracks;
        }
        x = trial;
        ++iter;
    }
    std::cout << (converged ? "converged in " : "not converged after ") << iter << " iterations\n";
    std::cout << "backtracks " << backtracks << "\nx";
    for (double v : x) std::cout << ' ' << fixed6(v);
    std::cout << "\nf " << std::format("{:.3e}", f(x)) << '\n';
}
```

```hint
The trial point for the accepted `t` is the new `x`: compute it once per trial and keep the last one, instead of recomputing.
```

```hint
The Armijo test compares `f(x - t g)` with `f(x) - α t ‖g‖²`; compute `f(x)` and `‖g‖²` once per iteration, outside the
backtracking loop.
```

```hint
Why is the bowl centred at `c` instead of written as `½ xᵀAx - bᵀx`? Near the minimum, the Armijo test compares two values of `f`
that differ by about `t ‖g‖²`. With the minimum value at 0, those differences stay far above the rounding error of `f`; with a
minimum value of, say, `-0.7`, they sink below it once `‖g‖` is around `1e-8`, and the test starts deciding by rounding noise.
```

```stdin
2
3 1
1 2
0.6 -0.8
0 0
1 0.0001 0.5 1e-6 1000
```

```expected
converged in 66 iterations
backtracks 65
x 0.600000 -0.800000
f 1.083e-13
```

```stdin
3
4 1 0
1 3 1
0 1 2
1 -2 3
5 -5 5
1 0.0001 0.5 1e-6 500
```

```expected
converged in 24 iterations
backtracks 36
x 1.000000 -2.000000 3.000000
f 6.750e-14
```

```stdin
2
100 0
0 1
0 0
1 1
1 0.0001 0.5 1e-6 20
```

```expected hidden
not converged after 20 iterations
backtracks 115
x 0.007738 0.673701
f 2.299e-01
```

```stdin
1
2
2
10
0.25 0.3 0.8 1e-9 100
```

```expected hidden
converged in 34 iterations
backtracks 0
x 2.000000
f 2.168e-19
```
:::
