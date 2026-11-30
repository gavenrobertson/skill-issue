---
title: Recurrent Networks, Gates and Masking
summary: Process sequences with an RNN cell unrolled over time, see why gradients vanish or explode through long products of derivatives, write out the LSTM and GRU gate equations, and batch variable-length sequences with padding and masks.
---

Convolutions handle grids; **recurrent neural networks** (RNNs) handle sequences of any length: text,
audio, sensor readings, a user's clicks. Transformers have replaced them for most language tasks (next
module), but RNNs are still used for streaming audio and small on-device models, their ideas (gates,
state) reappear in modern state-space models like Mamba, and the problems they ran into explain why
transformers look the way they do.

## The RNN cell

An RNN keeps a **hidden state** vector `h` that summarizes everything seen so far. At each time step it
combines the new input `x_t` with the previous state:

```
h_t = tanh(W_x · x_t + W_h · h_(t-1) + b)
```

The **same** weights `W_x`, `W_h`, `b` are used at every step, so the network can process sequences of
any length with a fixed number of parameters. A prediction at step `t` (the next character, say) is a
dense layer on `h_t`.

Running the cell over a sequence is called **unrolling**: it produces a computation graph with one copy
of the cell per time step, all sharing weights. Training backpropagates through this unrolled graph
(**backpropagation through time**, BPTT), and the gradients of the shared weights are summed over the
steps, just like the embedding gradients of the previous lesson are summed over positions.

```cpp run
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

int main() {
    // scalar RNN: h = tanh(wx * x + wh * h + b)
    const double wx = 1.5, wh = 0.8, b = -0.1;
    std::vector<double> xs{1, 0, 0, -1, 0.5};
    double h = 0;
    for (std::size_t t = 0; t < xs.size(); ++t) {
        h = std::tanh(wx * xs[t] + wh * h + b);
        std::cout << "t=" << t << " x=" << fmt(xs[t], 1) << " h=" << fmt(h, 4) << '\n';
    }
}
```

```output
t=0 x=1.0 h=0.8854
t=1 x=0.0 h=0.5429
t=2 x=0.0 h=0.3224
t=3 x=-1.0 h=-0.8722
t=4 x=0.5 h=-0.0477
```

After the input `1` at step 0 the state slowly decays (it "remembers" the 1 for a few steps), then
the `-1` flips it.

## Vanishing and exploding gradients

How much does the state at step `T` depend on the state at step 0? For a scalar RNN, the chain rule gives
a **product** of one factor per step:

```
dh_T / dh_0 = product over t = 1..T of  w_h * (1 - h_t^2)          (tanh'(z) = 1 - tanh(z)^2)
```

A product of `T` numbers smaller than 1 in magnitude goes to zero **exponentially**; larger than 1, it
blows up. Real RNNs multiply Jacobian matrices instead of scalars, and the same happens along the
directions of their largest and smallest singular values.

```cpp run
#include <cmath>
#include <format>
#include <iostream>
#include <string>

// x in scientific notation with d mantissa decimals
std::string sci(double x, int d) { return std::format("{:.{}e}", x, d); }

void run(const char* label, double wh, double h0) {
    double h = h0, grad = 1;
    std::cout << label << ':';
    for (int t = 1; t <= 40; ++t) {
        h = std::tanh(wh * h);                 // no input: just the recurrence
        grad *= wh * (1 - h * h);
        if (t == 1 || t == 10 || t == 20 || t == 40) std::cout << "  T=" << t << ' ' << sci(grad, 2);
    }
    std::cout << '\n';
}

int main() {
    run("w=0.9, h0=0.5 (vanishing) ", 0.9, 0.5);
    run("w=3.0, h0=0.5 (saturated) ", 3.0, 0.5);
    run("w=1.5, h0=0.0 (exploding) ", 1.5, 0.0);
}
```

```output
w=0.9, h0=0.5 (vanishing) :  T=1 7.40e-01  T=10 1.66e-01  T=20 5.42e-02  T=40 6.53e-03
w=3.0, h0=0.5 (saturated) :  T=1 5.42e-01  T=10 2.17e-14  T=20 1.52e-29  T=40 7.43e-60
w=1.5, h0=0.0 (exploding) :  T=1 1.50e+00  T=10 5.77e+01  T=20 3.33e+03  T=40 1.11e+07
```

Even a large weight doesn't help: the state saturates near ±1, where `tanh' ≈ 0`, and the gradient
vanishes anyway. The practical consequence is that a plain RNN cannot learn dependencies more than
10-20 steps long, because the training signal from step `T` never reaches step 0. Exploding gradients
are easier to fix: **gradient clipping** rescales the gradient when its norm exceeds a threshold.

## LSTM: an additive memory

The **Long Short-Term Memory** (Hochreiter and Schmidhuber, 1997) adds a **cell state** `c` that is
updated by *addition* instead of being squashed through a weight and a `tanh` at every step. Gates,
each a sigmoid in `(0, 1)`, decide what to forget, what to write and what to reveal:

```
i_t = sigmoid(W_ii x_t + W_hi h_(t-1) + b_i)       input gate: how much to write
f_t = sigmoid(W_if x_t + W_hf h_(t-1) + b_f)       forget gate: how much to keep
g_t = tanh   (W_ig x_t + W_hg h_(t-1) + b_g)       candidate values to write
o_t = sigmoid(W_io x_t + W_ho h_(t-1) + b_o)       output gate: how much to reveal

c_t = f_t * c_(t-1) + i_t * g_t                    (elementwise)
h_t = o_t * tanh(c_t)
```

Now `dc_T / dc_0` is a product of forget gates `f_t`. When the network wants to remember, it keeps
`f ≈ 1`, and the gradient passes through unchanged: the same idea as the residual connections you will
see in transformers. Initializing the forget-gate bias to 1 (so it starts by remembering) is a standard
trick.

## GRU: fewer gates

The **Gated Recurrent Unit** (Cho et al., 2014) merges the cell and hidden state and uses two gates. In
PyTorch's convention:

```
r_t = sigmoid(W_ir x_t + b_ir + W_hr h_(t-1) + b_hr)          reset gate
z_t = sigmoid(W_iz x_t + b_iz + W_hz h_(t-1) + b_hz)          update gate
n_t = tanh   (W_in x_t + b_in + r_t * (W_hn h_(t-1) + b_hn))  candidate state
h_t = (1 - z_t) * n_t + z_t * h_(t-1)
```

`z_t ≈ 1` copies the old state forward (the remember path), `z_t ≈ 0` replaces it with the candidate. A
GRU has three weight blocks instead of the LSTM's four and often performs about as well.

> **Note:** PyTorch's `nn.LSTM` packs the four gates' weights into one `(4*hidden, input)` matrix in
> the order **i, f, g, o**, and `nn.GRU` packs **r, z, n**. When you load PyTorch weights into your own
> C++ code (or ONNX, whose LSTM uses the order **i, o, f, c**!), getting this order wrong produces a
> model that runs and outputs nonsense.

## Batching variable-length sequences

Hardware wants rectangular tensors, but sentences have different lengths. The standard approach:

1. **Pad** every sequence in the batch to the longest length with a special `<pad>` token (often ID 0).
2. Build a **mask**: `mask[b][t] = 1` if position `t` of sequence `b` is real, `0` if it is padding.
3. Use the mask everywhere padding could leak in:
   - **Loss:** average only over real positions: `sum(mask * loss) / sum(mask)`. Averaging over all
     positions would count pads as perfectly predicted (or worse, as targets).
   - **Recurrent state:** at padded steps keep the state unchanged,
     `h = mask * h_new + (1 - mask) * h_old`, so the final state of a short sequence is its state at its
     **own** last token, not after reading pads.
   - **Attention:** padded keys get a score of `-inf` so nobody attends to them (next module).

```
lengths 3, 1, 2      padded ids          mask
                     [ 5  8  2 ]         [1 1 1]
                     [ 7  0  0 ]         [1 0 0]
                     [ 4  9  0 ]         [1 1 0]
```

Padding wastes compute (here 3 of 9 slots). Training pipelines reduce the waste by **bucketing**: grouping
sequences of similar length into the same batch. PyTorch's `pack_padded_sequence` lets cuDNN skip the
padded steps of an RNN entirely, and LLM inference servers avoid padding altogether by concatenating
sequences and tracking their boundaries ("continuous batching", in the deployment module).

:::quiz
In a scalar tanh RNN, every step's derivative factor `w_h * (1 - h_t^2)` happens to equal `0.5`. By
what factor does the gradient reaching step 0 shrink after 20 steps?

- [ ] `10`
- [ ] `0.5 * 20 = 10`
- [x] about `10^6` (`2^20 = 1,048,576`)
- [ ] it doesn't shrink; tanh is bounded

The factors multiply: `0.5^20 = 1 / 1,048,576`. Exponential decay is why plain RNNs can't learn long
dependencies.
:::

:::quiz
A batch has 3 sequences with per-token losses `[2, 4]`, `[6]` and `[1, 1, 1, 1]`, padded to length 4.
What is the correctly masked mean loss?

- [ ] `16 / 12 = 1.3333`
- [x] `16 / 7 = 2.2857`
- [ ] `(3 + 6 + 1) / 3 = 3.3333`
- [ ] `16 / 4 = 4`

There are 7 real tokens with a total loss of 16. Dividing by all 12 slots counts the 5 pads as zero-loss
predictions; averaging the per-sequence means weights short sequences more heavily than the masked mean.
:::

:::exercise Unroll a scalar RNN {easy}
Run a scalar RNN `h_t = tanh(wx * x_t + wh * h_(t-1) + b)` over a sequence.

**Input:** `wx wh b h0`, then `T` and the `T` inputs.
**Output:** `T` lines `t: h` with `t` from 1 and `h` with 4 decimals.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    double wx, wh, b, h;
    std::cin >> wx >> wh >> b >> h;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

int main() {
    double wx, wh, b, h;
    std::cin >> wx >> wh >> b >> h;
    int t;
    std::cin >> t;
    for (int i = 1; i <= t; ++i) {
        double x;
        std::cin >> x;
        h = std::tanh(wx * x + wh * h + b);
        std::cout << i << ": " << fmt(h, 4) << '\n';
    }
}
```

```hint
The new state depends on the **previous** state, so a single variable updated in the loop is enough.
```

```stdin
1.5 0.8 -0.1 0
5
1 0 0 -1 0.5
```

```expected
1: 0.8854
2: 0.5429
3: 0.3224
4: -0.8722
5: -0.0477
```

```stdin
0.5 -1.2 0 0.9
4
0 0 0 0
```

```expected
1: -0.7932
2: 0.7406
3: -0.7108
4: 0.6926
```

```stdin
2 0.3 0.05 -0.4
3
-0.7 0.25 3
```

```expected hidden
1: -0.8996
2: 0.2730
3: 1.0000
```
:::

:::exercise LSTM cell {medium}
Run a scalar LSTM (input size 1, hidden size 1) over a sequence, using the gate equations of the lesson.

**Input:** four lines of gate parameters `w u b` (input weight, recurrent weight, bias) in the order
**i, f, g, o**; then `h0 c0`; then `T` and the `T` inputs. `sigmoid(z) = 1 / (1 + exp(-z))`.
**Output:** `T` lines `t: h=H c=C` with `t` from 1, both values with 4 decimals.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    double w[4], u[4], b[4];
    for (int g = 0; g < 4; ++g) std::cin >> w[g] >> u[g] >> b[g];
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

double sigmoid(double z) { return 1.0 / (1.0 + std::exp(-z)); }

int main() {
    double w[4], u[4], b[4];
    for (int g = 0; g < 4; ++g) std::cin >> w[g] >> u[g] >> b[g];
    double h, c;
    std::cin >> h >> c;
    int t;
    std::cin >> t;
    for (int s = 1; s <= t; ++s) {
        double x;
        std::cin >> x;
        double i = sigmoid(w[0] * x + u[0] * h + b[0]);
        double f = sigmoid(w[1] * x + u[1] * h + b[1]);
        double g = std::tanh(w[2] * x + u[2] * h + b[2]);
        double o = sigmoid(w[3] * x + u[3] * h + b[3]);
        c = f * c + i * g;
        h = o * std::tanh(c);
        std::cout << s << ": h=" << fmt(h, 4) << " c=" << fmt(c, 4) << '\n';
    }
}
```

```hint
Compute all four gates from the **old** `h` before updating anything; then update `c`, then `h`.
```

```hint
`g` uses `tanh`, the other three gates use the sigmoid.
```

```stdin
1 0.5 0
0.5 0.5 1
2 1 0
1 -1 0.5
0 0
4
1 0.5 -1 0
```

```expected
1: h=0.4966 c=0.7048
2: h=0.5177 c=1.1900
3: h=0.1267 c=0.5194
4: h=0.2504 c=0.4511
```

```stdin
0 0 -10
0 0 10
1 0 0
0 0 10
0.3 2
3
5 -5 0
```

```expected
1: h=0.9640 c=2.0000
2: h=0.9640 c=1.9998
3: h=0.9640 c=1.9997
```

```stdin
-0.7 1.1 0.2
0.9 -0.4 0.3
1.3 0.6 -0.2
0.5 0.8 0.1
-0.5 0.25
5
0.2 -0.9 1.4 0 -0.3
```

```expected hidden
1: h=0.0344 c=0.0765
2: h=-0.2217 c=-0.5870
3: h=-0.1617 c=-0.2538
4: h=-0.1416 c=-0.2957
5: h=-0.2070 c=-0.4855
```
:::

:::exercise Padding and masked loss {medium}
Build a padded batch and its mask, and compute the loss correctly.

**Input:** `B`, then `B` sequences, each as `len`, then `len` token IDs (positive integers), then `len`
per-token losses (reals).
**Output:**

```
ids:            then B lines: the padded IDs (pad = 0) to the maximum length
mask:           then B lines: 1 for real tokens, 0 for padding
padding: P of N slots
masked mean loss: X       (4 decimals: sum of real losses / number of real tokens)
unmasked mean loss: Y     (4 decimals: sum of real losses / N, the common bug)
```

```cpp starter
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
    int b;
    std::cin >> b;
    std::vector<std::vector<int>> ids(b);
    double total = 0;
    int real = 0;
    std::size_t max_len = 0;
    for (auto& seq : ids) {
        int len;
        std::cin >> len;
        seq.resize(len);
        for (auto& id : seq) std::cin >> id;
        for (int i = 0; i < len; ++i) {
            double loss;
            std::cin >> loss;
            total += loss;
        }
        real += len;
        max_len = std::max(max_len, seq.size());
    }
    std::cout << "ids:\n";
    for (const auto& seq : ids) {
        for (std::size_t t = 0; t < max_len; ++t) std::cout << (t ? " " : "") << (t < seq.size() ? seq[t] : 0);
        std::cout << '\n';
    }
    std::cout << "mask:\n";
    for (const auto& seq : ids) {
        for (std::size_t t = 0; t < max_len; ++t) std::cout << (t ? " " : "") << (t < seq.size() ? 1 : 0);
        std::cout << '\n';
    }
    const int slots = b * static_cast<int>(max_len);
    std::cout << "padding: " << slots - real << " of " << slots << " slots\n";
    std::cout << "masked mean loss: " << fmt(total / real, 4) << '\n';
    std::cout << "unmasked mean loss: " << fmt(total / slots, 4) << '\n';
}
```

```hint
Read everything first: you only know the padded length after seeing the longest sequence.
```

```stdin
3
2 5 8 2.0 4.0
1 7 6.0
4 4 9 3 1 1 1 1 1
```

```expected
ids:
5 8 0 0
7 0 0 0
4 9 3 1
mask:
1 1 0 0
1 0 0 0
1 1 1 1
padding: 5 of 12 slots
masked mean loss: 2.2857
unmasked mean loss: 1.3333
```

```stdin
2
3 1 2 3 0.5 0.25 0.125
3 4 5 6 1 1 1
```

```expected
ids:
1 2 3
4 5 6
mask:
1 1 1
1 1 1
padding: 0 of 6 slots
masked mean loss: 0.6458
unmasked mean loss: 0.6458
```

```stdin
4
1 11 0.7
5 2 3 4 5 6 0.1 0.2 0.3 0.4 0.5
1 9 2.2
2 8 8 0.05 0.95
```

```expected hidden
ids:
11 0 0 0 0
2 3 4 5 6
9 0 0 0 0
8 8 0 0 0
mask:
1 0 0 0 0
1 1 1 1 1
1 0 0 0 0
1 1 0 0 0
padding: 11 of 20 slots
masked mean loss: 0.6000
unmasked mean loss: 0.2700
```
:::
