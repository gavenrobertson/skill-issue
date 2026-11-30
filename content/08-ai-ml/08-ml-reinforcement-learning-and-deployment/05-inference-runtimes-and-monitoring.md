---
title: Inference Runtimes, Batching and Monitoring
summary: How an inference engine executes a model as a graph of operations in topological order, why batching trades latency for throughput, how to check calibration and detect drift after deployment, and a map of the C++ machine learning ecosystem.
---

Training produces weights; **serving** turns them into answers, fast, cheaply and reliably, for months.
Most production ML code is serving code, and much of it is C++: ONNX Runtime, TensorRT, OpenVINO,
LibTorch, llama.cpp and Triton Inference Server are all C++ at their core. This lesson covers the three
things every deployment has to get right: executing the model, scheduling requests, and noticing when the
model stops working.

## A model is a graph

Exported models are **computation graphs**: nodes are operations (`MatMul`, `Add`, `Relu`, `Conv`,
`Softmax`), edges are tensors. An ONNX file contains exactly that: a list of nodes, each with an op type,
named inputs and named outputs, plus **initializers** (the weights) and the graph's inputs and outputs.

```
x ──┐
    MatMul ── h ── Add ── z ── Relu ── y
W ──┘              │
              b ───┘
```

An inference runtime loads the graph and then:

1. **Validates** it: every input of every node must be produced somewhere, shapes must agree, and there
   must be no cycles.
2. **Optimizes** it: *constant folding* precomputes nodes whose inputs are all constants; *fusion*
   replaces patterns with faster kernels (`MatMul + Add + Relu` into one GEMM with an epilogue,
   `Conv + BatchNorm` folded as in the tensors module); *dead-code elimination* removes nodes no output
   depends on.
3. **Plans memory**: computes each tensor's lifetime (from the node that produces it to the last node that
   reads it) and reuses buffers whose lifetimes don't overlap, often from a single preallocated arena.
4. **Assigns** each node to an *execution provider* (CPU, CUDA, TensorRT, CoreML...).
5. **Executes** the nodes in a **topological order**: an order in which every node comes after the nodes
   producing its inputs.

### Topological order

**Kahn's algorithm** computes it: count each node's unmet inputs; repeatedly run a node whose count is
zero and decrement the counts of the nodes consuming its output. If nodes remain but none is ready, the
graph has a **cycle** (an ill-formed model). When several nodes are ready at once, any choice is valid;
a deterministic runtime picks by a fixed rule (here: the one declared first), so runs are reproducible
and logs comparable. Independent ready nodes are also what a runtime can execute **in parallel** on
several threads (ONNX Runtime's "parallel execution mode", ggml's graph scheduler).

## Batching: latency versus throughput

A GPU or a wide SIMD CPU kernel processes 32 inputs barely slower than one: the weights are loaded once
and reused (higher arithmetic intensity, as in the tensors module). So servers **batch** requests:

```
time(batch of b) ≈ overhead + per_item * b
```

With `overhead = 20 ms` and `per_item = 1 ms`, one request takes 21 ms (48 per second), while a batch of 32
takes 52 ms (615 per second): 13 times the **throughput**, but each request now also waits for the batch to
fill and to finish, so its **latency** grows. Every serving system picks a point on this curve:

- **Static batching**: fixed batch size, wait until full. Great throughput, unbounded waiting at low load.
- **Dynamic batching** (Triton's `max_queue_delay`, TorchServe's `batch_delay`): start a batch when it is
  full **or** when the oldest request has waited a maximum delay. Bounded latency, good throughput.
- **Continuous batching** for LLMs (vLLM, TGI, TensorRT-LLM): generation takes many steps, so the batch is
  re-formed at **every token step**, finished sequences leave and new ones join immediately. Together with
  the KV cache's paging, this is why one GPU can serve hundreds of chat users at once.

Latency is reported as **percentiles** (p50, p95, p99), not averages: the slowest 1% of requests is what
users notice and what service-level objectives are written against.

## After deployment: is the model still right?

A model that was accurate on the test set can silently degrade in production. Two checks are standard.

### Calibration

A classifier is **calibrated** if, among all predictions made with confidence 0.8, about 80% are correct.
Neural networks are often **overconfident**. The **expected calibration error** (ECE) measures it: split the
predictions into `B` equal-width confidence bins (`bin = min(B - 1, floor(confidence * B))`) and average the
gap between each bin's accuracy and its mean confidence, weighted by the bin's size:

```
ECE = sum over bins of (n_b / n) * |accuracy_b - confidence_b|
```

A **reliability diagram** plots `accuracy_b` against `confidence_b`; a calibrated model lies on the
diagonal. Temperature scaling (dividing the logits by a `T` fitted on validation data, the same `T` as in
LLM sampling) is the usual one-parameter fix.

### Drift

**Data drift** means the inputs changed (a new camera, a new user population, inflation shifting prices);
**concept drift** means the relationship changed (what counts as spam). You often can't measure accuracy in
production (labels arrive late or never), but you can compare input distributions. The **population
stability index** compares the fraction of values in each bin between a reference window `e` and a recent
window `a`:

```
PSI = sum over bins of (a_i - e_i) * ln(a_i / e_i)
```

A common rule of thumb: below 0.1 no significant change, 0.1 to 0.25 moderate, above 0.25 major drift
(investigate, maybe retrain). Teams also deploy new models in **shadow** mode (run on live traffic,
answers discarded, compared offline) or as a **canary** for a small fraction of users before a full
rollout.

## The C++ machine learning ecosystem

You have now built small versions of most of these. When a project needs the real thing:

| Need | Library (C++ core) | What you built in this track |
| --- | --- | --- |
| tensors, autograd, training in C++ | **LibTorch** (PyTorch's ATen and autograd) | Tensor with strides, autodiff engine |
| portable inference of exported models | **ONNX Runtime** | graph executor, fusion, quantized matmul |
| fastest NVIDIA inference | **TensorRT** (+ TensorRT-LLM) | int8 calibration, layer fusion, KV cache |
| Intel CPU/GPU inference | **OpenVINO**, oneDNN | blocked GEMM, NHWC layouts |
| mobile and embedded | **LiteRT** (TensorFlow Lite), **ExecuTorch** | int8 quantization, small runtimes |
| LLMs on laptops and phones | **llama.cpp / ggml**, whisper.cpp | Q4_0/Q8_0 blocks, mmap, RoPE, sampling |
| gradient-boosted trees | **XGBoost**, LightGBM, CatBoost | decision trees |
| classical ML in C++ | **mlpack**, dlib | kNN, k-means, PCA, regression |
| linear algebra and kernels | **Eigen**, OpenBLAS, MKL, cuBLAS, CUTLASS | GEMM, im2col |
| vector search | **FAISS**, hnswlib | embeddings, cosine nearest neighbors |
| serving many models | **Triton Inference Server** | dynamic batching |
| RL environments and agents | MuJoCo (physics), Gymnasium (Python API) | MDPs, value iteration, Q-learning |

:::quiz
A graph has nodes `a` (no inputs), `b` (input `a`), `c` (input `a`), `d` (inputs `b`, `c`). Which of these is
**not** a valid topological order?

- [ ] `a b c d`
- [ ] `a c b d`
- [x] `a b d c`
- [ ] all three are valid

`d` needs both `b` and `c`, so it can't run before `c`. The first two orders are both valid; a runtime
chooses between them with a fixed tie rule, or runs `b` and `c` in parallel.
:::

:::quiz
A model's predictions with confidence in `[0.9, 1.0)` are correct 70% of the time, with mean confidence
0.95. What does that bin say?

- [ ] the model is underconfident there
- [x] the model is overconfident there, by 0.25
- [ ] the model is calibrated, because 70% is a good accuracy
- [ ] nothing: calibration needs labels for every class

It claims 95% and delivers 70%: overconfident by `0.95 - 0.70 = 0.25`. Such a bin adds `0.25` times its
share of the predictions to the ECE.
:::

:::exercise Execution order {easy}
Compute the execution order of a model graph with Kahn's algorithm. When several nodes are ready, run
the one **declared first**.

**Input:** `n`, then `n` lines `name k in1 ... ink`: a node, its number of inputs and the names of the nodes
whose outputs it reads (nodes with `k = 0` are graph inputs or constants).
**Output:** `order:` followed by the names in execution order; or `error: unknown input X` (for the first
reference, in declaration order, to a name that no node declares); or `error: cycle` if not every node can
run.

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
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> names(n);
    std::vector<std::vector<std::string>> inputs(n);
    std::map<std::string, int> index;
    for (int i = 0; i < n; ++i) {
        int k;
        std::cin >> names[i] >> k;
        inputs[i].resize(k);
        for (auto& s : inputs[i]) std::cin >> s;
        index[names[i]] = i;
    }
    std::vector<int> pending(n, 0);
    std::vector<std::vector<int>> consumers(n);
    for (int i = 0; i < n; ++i)
        for (const auto& s : inputs[i]) {
            auto it = index.find(s);
            if (it == index.end()) {
                std::cout << "error: unknown input " << s << '\n';
                return 0;
            }
            ++pending[i];
            consumers[it->second].push_back(i);
        }
    std::vector<bool> done(n, false);
    std::vector<std::string> order;
    while (static_cast<int>(order.size()) < n) {
        int next = -1;
        for (int i = 0; i < n && next < 0; ++i)
            if (!done[i] && pending[i] == 0) next = i;          // first declared ready node
        if (next < 0) {
            std::cout << "error: cycle\n";
            return 0;
        }
        done[next] = true;
        order.push_back(names[next]);
        for (int c : consumers[next]) --pending[c];
    }
    std::cout << "order:";
    for (const auto& s : order) std::cout << ' ' << s;
    std::cout << '\n';
}
```

```hint
Count, for every node, how many of its inputs haven't been produced yet. A node is ready when its count
is 0. Running it decrements the counts of its consumers.
```

```hint
A node may read the same input twice (`mul 2 x x`): count it twice, and decrement twice.
```

```stdin
6
y 1 z
x 0
z 2 h b
h 2 x W
W 0
b 0
```

```expected
order: x W h b z y
```

```stdin
3
b 0
a 1 c
c 1 a
```

```expected
error: cycle
```

```stdin
4
x 0
sq 2 x x
out 2 sq bias
w 0
```

```expected hidden
error: unknown input bias
```

```stdin
5
d 2 b c
a 0
c 1 a
b 1 a
e 1 a
```

```expected hidden
order: a c b d e
```
:::

:::exercise Dynamic batching {medium}
Simulate a dynamic batcher in front of a model server and report what each batch and request experienced.

**Rules:** requests arrive at the given times (milliseconds, nondecreasing). There is one server, free at
time 0. When it is free at time `t`, it considers the waiting requests (those with arrival `<= t` not yet
served):

- If none are waiting, it waits until the next arrival.
- It starts a batch at `t` if at least `B` requests are waiting, or if the oldest waiting request arrived
  at or before `t - W`.
- Otherwise it waits until whichever comes first: the oldest request's deadline (`arrival + W`), or the
  arrival that brings the waiting count to `B`.

A batch takes the (up to) `B` oldest waiting requests and runs from `t` to `t + overhead + per_item * size`;
the server is free again at that end time. A request's latency is its batch's end time minus its arrival.

**Input:** `n B W overhead per_item`, then the `n` arrival times.
**Output:** one line per batch, `batch i: start S size N end E`; then `mean latency: M` (2 decimals),
`max latency: X` and `throughput: R req/s` (`n * 1000 / (end of the last batch)`, 2 decimals).

```cpp starter
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    long long b, w, overhead, per_item;
    std::cin >> n >> b >> w >> overhead >> per_item;
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <deque>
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
    int n;
    long long b, w, overhead, per_item;
    std::cin >> n >> b >> w >> overhead >> per_item;
    std::vector<long long> arrival(n);
    for (auto& a : arrival) std::cin >> a;

    long long t = 0, total_latency = 0, max_latency = 0, last_end = 0;
    std::size_t next = 0;                       // first request not yet queued
    std::deque<std::size_t> queue;
    int batch_no = 0;
    while (next < arrival.size() || !queue.empty()) {
        if (queue.empty()) t = std::max(t, arrival[next]);
        while (next < arrival.size() && arrival[next] <= t) queue.push_back(next++);
        long long waiting = static_cast<long long>(queue.size());
        if (waiting < b && t < arrival[queue.front()] + w) {
            long long wake = arrival[queue.front()] + w;
            std::size_t fill = next + static_cast<std::size_t>(b - waiting) - 1;   // arrival that reaches B
            if (fill < arrival.size()) wake = std::min(wake, arrival[fill]);
            t = wake;
            continue;
        }
        long long size = std::min(waiting, b);
        long long end = t + overhead + per_item * size;
        std::cout << "batch " << batch_no++ << ": start " << t << " size " << size << " end " << end << '\n';
        for (long long i = 0; i < size; ++i) {
            long long lat = end - arrival[queue.front()];
            total_latency += lat;
            max_latency = std::max(max_latency, lat);
            queue.pop_front();
        }
        t = last_end = end;
    }
    std::cout << "mean latency: " << fmt(static_cast<double>(total_latency) / n, 2) << '\n';
    std::cout << "max latency: " << max_latency << '\n';
    std::cout << "throughput: " << fmt(n * 1000.0 / static_cast<double>(last_end), 2) << " req/s\n";
}
```

```hint
Model the server as a loop over decision times `t`: move every request with `arrival <= t` into a queue,
then either start a batch or jump `t` forward to the next moment something can change.
```

```hint
The arrival that would bring the queue to `B` is `B - waiting` requests after the next unqueued one. If
there aren't that many requests left, only the deadline can trigger the batch.
```

```stdin
6 4 10 20 1
0 1 2 3 30 31
```

```expected
batch 0: start 3 size 4 end 27
batch 1: start 40 size 2 end 62
mean latency: 27.50
max latency: 32
throughput: 96.77 req/s
```

```stdin
5 2 100 5 5
0 50 60 61 300
```

```expected
batch 0: start 50 size 2 end 65
batch 1: start 65 size 2 end 80
batch 2: start 400 size 1 end 410
mean latency: 45.80
max latency: 110
throughput: 12.20 req/s
```

```stdin
7 3 0 10 2
0 0 0 0 5 5 40
```

```expected hidden
batch 0: start 0 size 3 end 16
batch 1: start 16 size 3 end 32
batch 2: start 40 size 1 end 52
mean latency: 20.86
max latency: 32
throughput: 134.62 req/s
```

```stdin
1 8 25 3 1
7
```

```expected hidden
batch 0: start 32 size 1 end 36
mean latency: 29.00
max latency: 29
throughput: 27.78 req/s
```
:::

:::exercise Expected calibration error {medium}
Measure how well a classifier's confidences match its accuracy.

**Input:** `n B`, then `n` lines `confidence correct` (`0 <= confidence <= 1`, `correct` is 0 or 1).
Bin `b = min(B - 1, floor(confidence * B))`.
**Output:** for each **non-empty** bin in increasing order, `bin b: n=N conf=C acc=A` (mean confidence and
accuracy with 4 decimals); then `ECE: E` (4 decimals).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, b;
    std::cin >> n >> b;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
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
    int n, b;
    std::cin >> n >> b;
    std::vector<int> count(b, 0), correct(b, 0);
    std::vector<double> conf_sum(b, 0.0);
    for (int i = 0; i < n; ++i) {
        double conf;
        int ok;
        std::cin >> conf >> ok;
        int bin = std::min(b - 1, static_cast<int>(std::floor(conf * b)));
        ++count[bin];
        correct[bin] += ok;
        conf_sum[bin] += conf;
    }
    double ece = 0;
    for (int k = 0; k < b; ++k) {
        if (count[k] == 0) continue;
        double conf = conf_sum[k] / count[k], acc = static_cast<double>(correct[k]) / count[k];
        ece += static_cast<double>(count[k]) / n * std::abs(acc - conf);
        std::cout << "bin " << k << ": n=" << count[k] << " conf=" << fmt(conf, 4) << " acc=" << fmt(acc, 4) << '\n';
    }
    std::cout << "ECE: " << fmt(ece, 4) << '\n';
}
```

```hint
Accumulate, per bin, the count, the number correct and the sum of confidences. Confidence `1.0` would
land in bin `B`, which doesn't exist: that's what the `min` is for.
```

```stdin
6 5
0.95 1
0.92 0
0.85 1
0.55 1
0.61 0
0.33 1
```

```expected
bin 1: n=1 conf=0.3300 acc=1.0000
bin 2: n=1 conf=0.5500 acc=1.0000
bin 3: n=1 conf=0.6100 acc=0.0000
bin 4: n=3 conf=0.9067 acc=0.6667
ECE: 0.4083
```

```stdin
4 2
1.0 1
0.75 1
0.25 0
0.15 0
```

```expected
bin 0: n=2 conf=0.2000 acc=0.0000
bin 1: n=2 conf=0.8750 acc=1.0000
ECE: 0.1625
```

```stdin
5 10
0.97 0
0.99 0
0.91 1
0.12 1
0.48 0
```

```expected hidden
bin 1: n=1 conf=0.1200 acc=1.0000
bin 4: n=1 conf=0.4800 acc=0.0000
bin 9: n=3 conf=0.9567 acc=0.3333
ECE: 0.6460
```
:::
