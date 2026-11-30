---
title: Profiling and Flame Graphs
summary: Finding out where time and memory actually go - sampling versus instrumenting profilers, perf, Valgrind's callgrind and massif, heaptrack, inclusive versus self time, reading and building flame graphs from folded stacks, and the micro-benchmarking pitfalls that produce confident wrong answers.
---

"The program is slow" is a symptom, like "the program crashes". And just like with crashes, guessing the
cause is usually wrong: programmers are notoriously bad at predicting where time goes. The rule is
**measure, then optimize**: profile, find the hot spot, change one thing, measure again. (The "Performance
Engineering" module in the Systems track covers *how* to make code fast; this lesson is about finding
*what* to make fast.)

## Two kinds of profilers

| | Sampling | Instrumenting |
| --- | --- | --- |
| How | interrupts the program thousands of times per second and records the current call stack | inserts code at every function entry/exit (or simulates every instruction) |
| Overhead | low (a few %); profile the real optimized build | high (2x to 50x), distorts timing of small functions |
| Precision | statistical: hot spots are accurate, rare functions may be missed | exact call counts |
| Examples | `perf`, Instruments (macOS), VTune, Visual Studio profiler | callgrind, gprof (`-pg`), Tracy zones |

Start with a sampling profiler on a `RelWithDebInfo` build (`-O2 -g`, and ideally
`-fno-omit-frame-pointer` so stacks are reliable).

### perf (Linux)

```console
$ perf stat ./app input.csv                     # overall counters: time, instructions, cache misses, branch misses
 Performance counter stats for './app input.csv':
          1,203.44 msec task-clock
     4,812,331,092      instructions              #    1.62  insn per cycle
        21,904,113      cache-misses
         8,113,920      branch-misses             #    2.10% of all branches
       1.207312184 seconds time elapsed

$ perf record -g ./app input.csv                # sample with call stacks (-g); writes perf.data
$ perf report                                   # interactive: functions sorted by time, expand to see callers
Samples: 4K of event 'cycles', Event count (approx.): 3912442118
  Children      Self  Command  Symbol
+   92.31%     0.12%  app      [.] main
+   61.07%     2.40%  app      [.] parse_orders
+   48.95%    41.20%  app      [.] split_fields
+   27.80%    27.11%  app      [.] std::_Hashtable<...>::_M_find_before_node
```

**Children** (inclusive or *total* time) is the time spent in a function **and everything it calls**;
**Self** (exclusive) is time spent in the function's own code. A function with high self time is a hot
spot; a function with high total but low self time (`main`, `parse_orders`) is just on the path to one.

### Valgrind tools and heaptrack

- **callgrind** (`valgrind --tool=callgrind ./app`) counts every instruction executed in every function,
  with exact call counts. It's 20-50x slower, but deterministic, so it's good for comparing two versions of
  an algorithm. View with `callgrind_annotate` or KCachegrind.
- **massif** (`valgrind --tool=massif`) shows heap usage over time and which call stacks hold the memory at
  the peak.
- **heaptrack** records every allocation with its stack, much faster than Valgrind: which code allocates
  most often (allocation churn is a common performance problem), the peak memory, and leaks.

## Flame graphs

A profile with thousands of stacks is hard to read as a table. A **flame graph** (Brendan Gregg) draws
every stack as a tower of boxes: the bottom box is `main`, each box sits on its caller, and the **width**
of a box is the number of samples in which that function was on the stack. Wide boxes at the top are where
time goes.

```text
|            lex 45            |   |
|        parse 60        |  eval 30   |hash 10|
|                 main 100                    |
```

- The x-axis is **not time**: boxes are sorted alphabetically so identical stacks merge.
- Look for wide **plateaus** (functions with lots of self time) at the top.
- A box's width is its total time; its self time is the part of its width with nothing on top.

Flame graphs are built from **folded stacks**: one line per distinct stack, frames from root to leaf joined
by `;`, followed by the number of samples:

```text
main;eval 30
main;hash 10
main;parse 15
main;parse;lex 45
```

```console
$ perf record -g ./app && perf script > out.perf
$ stackcollapse-perf.pl out.perf > out.folded      # from the FlameGraph repository
$ flamegraph.pl out.folded > profile.svg
```

The folded format is simple enough to produce and analyze yourself, as the exercises below show.

## Micro-benchmarking pitfalls

When you zoom in on one function and time it in a loop, it's easy to measure the wrong thing:

- **The optimizer deletes it.** A result that's never used, or inputs known at compile time, let the compiler
  compute everything in advance or skip the work. Benchmark libraries provide `benchmark::DoNotOptimize`
  and `benchmark::ClobberMemory` for this.
- **Unrealistic data.** Sorting already-sorted data, hashing the same key, a 1 KB input when production
  sees 1 GB (it all fits in cache), branch patterns the predictor learns perfectly.
- **Cold versus warm.** The first iteration pays for page faults, cache misses and lazy initialization.
  Warm up, and decide which case you care about.
- **Noise.** CPU frequency scaling, turbo boost, other processes, thermal throttling. Repeat, report the
  median (or minimum) and the spread, and compare runs on the same machine.
- **Debug builds.** `-O0` timings say nothing about `-O2` timings.
- **The benchmark isn't the program.** A 3x faster function that accounts for 2% of the run time saves
  1.3%. Profile the whole program first.

A typical Google Benchmark micro-benchmark:

```cpp
#include <benchmark/benchmark.h>

static void BM_SplitFields(benchmark::State& state) {
    std::string line = make_realistic_line(state.range(0));   // set-up is not timed
    for (auto _ : state) {
        auto fields = split_fields(line);
        benchmark::DoNotOptimize(fields);                      // the result "is used"
    }
    state.SetBytesProcessed(state.iterations() * static_cast<int64_t>(line.size()));
}
BENCHMARK(BM_SplitFields)->Arg(64)->Arg(4096);
BENCHMARK_MAIN();
```

```text
-------------------------------------------------------------------
Benchmark                         Time             CPU   Iterations
-------------------------------------------------------------------
BM_SplitFields/64              98.4 ns         98.3 ns      7104521   bytes_per_second=621.1M/s
BM_SplitFields/4096            5172 ns         5170 ns       135331   bytes_per_second=755.6M/s
```

## Common mistakes

- Optimizing without profiling, or profiling a Debug build.
- Reading total (inclusive) time as if it were self time: `main` is always at 100%.
- Profiling with a tiny input where start-up dominates.
- "Fixing" a hot spot without re-measuring, so nobody knows if it helped.
- Micro-benchmarks whose result is never used.

:::quiz
In a profile, `process_batch` has 70% total (inclusive) time and 1% self time. What does that tell you?

- [ ] `process_batch` itself is the bottleneck: optimize its loop
- [x] Almost all of that time is spent in functions `process_batch` calls; look at its callees
- [ ] The profile is broken: total and self time should be equal
- [ ] `process_batch` is called very often

Self time is the function's own code; total time includes callees. 70% total with 1% self means the hot
spots are below it in the call tree.
:::

:::quiz
In a flame graph, what does the horizontal position of a box mean?

- [ ] When during the run the function executed
- [ ] How deep the call stack was
- [x] Nothing in particular: siblings are sorted alphabetically; only the width (sample count) matters
- [ ] The function's address in memory

Flame graphs merge identical stacks and sort siblings by name, so the x-axis has no time meaning. Width is
the number of samples. (A "flame chart", in contrast, does put time on the x-axis.)
:::

:::exercise Fold stack samples {easy}
Turn raw stack samples into the folded format used by flame graph tools.

**Input:** one sample per line, until the end of input. Like `perf script`, each sample lists its frames
**leaf first**, separated by single spaces: `lex parse main` means `main` called `parse`, which called
`lex`, which was running. Empty lines are ignored.

**Output:** one line per distinct stack: the frames **root first** joined by `;`, a space, and the number
of samples with that stack. Sort the lines by the stack text (plain string comparison).

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, int> folded;
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    for (const auto& [stack, count] : folded) std::cout << stack << ' ' << count << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::map<std::string, int> folded;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::vector<std::string> frames;
        std::string f;
        while (in >> f) frames.push_back(f);
        if (frames.empty()) continue;
        std::reverse(frames.begin(), frames.end());
        std::string stack = frames[0];
        for (std::size_t i = 1; i < frames.size(); ++i) stack += ';' + frames[i];
        ++folded[stack];
    }
    for (const auto& [stack, count] : folded) std::cout << stack << ' ' << count << '\n';
}
```

```hint
Read a line's frames into a vector, `std::reverse` it, join with `;`, and count with a
`std::map<std::string, int>`, which also sorts the stacks for you.
```

```stdin
lex parse main
lex parse main
eval main
parse main
hash main
lex parse main
eval main
```

```expected
main;eval 2
main;hash 1
main;parse 1
main;parse;lex 3
```

```stdin
main

compute compute compute main
compute compute main
```

```expected
main 1
main;compute;compute 1
main;compute;compute;compute 1
```

```stdin
b a
a
c a
b a
```

```expected hidden
a 1
a;b 2
a;c 1
```
:::

:::exercise Self and total time {medium}
Compute a profiler's "Self" and "Children" columns from folded stacks.

**Input:** folded lines `STACK COUNT` (frames root first, joined by `;`), until the end of input. The same
stack may appear on several lines; add their counts.

**Definitions:** the **total** of a function is the number of samples whose stack contains it **anywhere**
(a sample counts once even if the function appears several times, as in recursion). Its **self** is the
number of samples where it's the **last** (leaf) frame. Percentages are relative to the total number of
samples `N` and printed with one decimal, computed with integers to avoid rounding surprises:
`tenths = (1000 * count + N / 2) / N` (integer division), printed as `tenths / 10`, `.`, `tenths % 10`.

**Output:** one line per function, `NAME total=T (P%) self=S (Q%)`, sorted by total (highest first), then
self (highest first), then name.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string stack;
    long long count;
    while (std::cin >> stack >> count) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

std::string percent(long long count, long long total) {
    long long tenths = (1000 * count + total / 2) / total;
    return std::to_string(tenths / 10) + '.' + std::to_string(tenths % 10) + '%';
}

int main() {
    std::map<std::string, long long> totals, selfs;
    long long n = 0;
    std::string stack;
    long long count;
    while (std::cin >> stack >> count) {
        n += count;
        std::istringstream in(stack);
        std::string frame, last;
        std::set<std::string> seen;
        while (std::getline(in, frame, ';')) {
            if (seen.insert(frame).second) totals[frame] += count;
            last = frame;
        }
        selfs[last] += count;
    }
    struct Row {
        std::string name;
        long long total, self;
    };
    std::vector<Row> rows;
    for (const auto& [name, t] : totals) rows.push_back({name, t, selfs.count(name) ? selfs[name] : 0});
    std::sort(rows.begin(), rows.end(), [](const Row& a, const Row& b) {
        if (a.total != b.total) return a.total > b.total;
        if (a.self != b.self) return a.self > b.self;
        return a.name < b.name;
    });
    for (const auto& r : rows)
        std::cout << r.name << " total=" << r.total << " (" << percent(r.total, n) << ") self=" << r.self << " ("
                  << percent(r.self, n) << ")\n";
}
```

```hint
For each line, split the stack on `;`. Add the count to the total of each **distinct** frame (a
`std::set` per line handles recursion) and to the self of the last frame.
```

```hint
Write the percentage helper once and test it: 1 of 3 samples is `(1000 + 1) / 3 = 333` tenths, printed
`33.3%`; 2 of 3 is `(2000 + 1) / 3 = 667`, printed `66.7%`.
```

```stdin
main;eval 30
main;hash 10
main;parse 15
main;parse;lex 45
```

```expected
main total=100 (100.0%) self=0 (0.0%)
parse total=60 (60.0%) self=15 (15.0%)
lex total=45 (45.0%) self=45 (45.0%)
eval total=30 (30.0%) self=30 (30.0%)
hash total=10 (10.0%) self=10 (10.0%)
```

```stdin
main;fib;fib;fib 6
main;fib;fib 2
main;fib 1
main;print 1
main;fib;fib;fib 2
```

```expected
main total=12 (100.0%) self=0 (0.0%)
fib total=11 (91.7%) self=11 (91.7%)
print total=1 (8.3%) self=1 (8.3%)
```

```stdin
a 1
b 2
```

```expected hidden
b total=2 (66.7%) self=2 (66.7%)
a total=1 (33.3%) self=1 (33.3%)
```
:::

:::exercise Find the hot path {medium}
Starting from the root, follow the heaviest call at every level: that's the path a profiler's "expand hot
path" button shows.

**Input:** folded lines `STACK COUNT` as in the previous exercise (repeated stacks add up).

**Algorithm:** think of the stacks as a tree (a frame's children are the frames called directly below it at
that position in the stacks). The inclusive count of a node is the sum of the counts of all stacks passing
through it. Start at the virtual root (whose children are the first frames of the stacks) and repeatedly move
to the child with the **largest inclusive count** (ties: the alphabetically smaller name) until you reach a
node without children.

**Output:** one line per node on the path, indented by two spaces per depth (the first frame has no
indentation): `NAME COUNT (P%)` with `P` relative to the total number of samples, formatted as in the
previous exercise. Then a final line `self of NAME: S` for the last node (its samples where it is the leaf).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string stack;
    long long count;
    while (std::cin >> stack >> count) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <memory>
#include <sstream>
#include <string>

struct Node {
    long long inclusive = 0;
    long long self = 0;
    std::map<std::string, std::unique_ptr<Node>> children;   // sorted by name
};

std::string percent(long long count, long long total) {
    long long tenths = (1000 * count + total / 2) / total;
    return std::to_string(tenths / 10) + '.' + std::to_string(tenths % 10) + '%';
}

int main() {
    Node root;
    std::string stack;
    long long count;
    while (std::cin >> stack >> count) {
        root.inclusive += count;
        Node* node = &root;
        std::istringstream in(stack);
        std::string frame;
        while (std::getline(in, frame, ';')) {
            auto& child = node->children[frame];
            if (!child) child = std::make_unique<Node>();
            node = child.get();
            node->inclusive += count;
        }
        node->self += count;
    }
    const Node* node = &root;
    std::string name;
    int depth = 0;
    while (!node->children.empty()) {
        const Node* best = nullptr;
        for (const auto& [childName, child] : node->children) {
            if (!best || child->inclusive > best->inclusive) {   // strict >: ties keep the earlier name
                best = child.get();
                name = childName;
            }
        }
        std::cout << std::string(2 * depth, ' ') << name << ' ' << best->inclusive << " ("
                  << percent(best->inclusive, root.inclusive) << ")\n";
        node = best;
        ++depth;
    }
    std::cout << "self of " << name << ": " << node->self << '\n';
}
```

```hint
Build a tree: each node holds its inclusive count, its self count and a `std::map` from child name to child
node. A `std::map` iterates names alphabetically, so with a strict `>` comparison the first child with the
maximum count wins ties automatically.
```

```stdin
main;eval 30
main;hash 10
main;parse 15
main;parse;lex 45
```

```expected
main 100 (100.0%)
  parse 60 (60.0%)
    lex 45 (45.0%)
self of lex: 45
```

```stdin
main;a;x 5
main;b;y 5
main;b 1
start;main;a 20
```

```expected
start 20 (64.5%)
  main 20 (64.5%)
    a 20 (64.5%)
self of a: 20
```

```stdin
root 3
root;a;deep;deeper 2
root;b 2
root;a 1
```

```expected hidden
root 8 (100.0%)
  a 3 (37.5%)
    deep 2 (25.0%)
      deeper 2 (25.0%)
self of deeper: 2
```
:::
