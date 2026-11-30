---
title: Sanitizers and Fuzzing in CI
summary: AddressSanitizer, UndefinedBehaviorSanitizer, ThreadSanitizer and MemorySanitizer - what each detects and which can be combined - plus libFuzzer harnesses, coverage guidance, corpus management, reproducible mutation, and how to run all of it in CI.
---

Hardening flags make bugs harder to exploit in production. **Sanitizers** make them impossible to miss in
testing: they instrument the program so that a memory error or undefined behavior that would normally
corrupt something silently instead stops the program with a precise report. **Fuzzing** then generates the
inputs that trigger those bugs, millions per hour. Together they are the most effective bug-finding
technique for C++ code that parses untrusted data.

## The sanitizers

| Sanitizer | Flag | Detects | Typical slowdown |
| --- | --- | --- | --- |
| AddressSanitizer (ASan) | `-fsanitize=address` | out-of-bounds on heap, stack and globals, use after free, double free, leaks (via LeakSanitizer) | ~2x |
| UndefinedBehaviorSanitizer (UBSan) | `-fsanitize=undefined` | signed overflow, invalid shifts, misaligned or null access, bad casts, out-of-range enum and bool | small |
| ThreadSanitizer (TSan) | `-fsanitize=thread` | data races, some deadlocks | 5-15x |
| MemorySanitizer (MSan) | `-fsanitize=memory` (Clang only) | reads of uninitialized memory | ~3x |

ASan and UBSan combine well (`-fsanitize=address,undefined`) and should run on every pull request. TSan
and MSan each need their own build: **ASan, TSan and MSan are mutually incompatible** because each one
takes over the same address-space layout and allocator. MSan additionally requires *every* linked library,
including the standard library, to be instrumented, or it reports false positives, so teams often run it
only in a dedicated nightly job.

A sanitizer build also wants debug info and frame pointers for readable stack traces, and should make the
first error fatal so CI fails instead of scrolling past it:

```bash
clang++ -std=c++20 -O1 -g -fno-omit-frame-pointer -fsanitize=address,undefined \
        -fno-sanitize-recover=all tests.cpp -o tests
ASAN_OPTIONS=detect_leaks=1:abort_on_error=1 UBSAN_OPTIONS=print_stacktrace=1 ./tests
```

In CI this becomes a **matrix**: one job per sanitizer configuration, all running the same tests.

```yaml
jobs:
  sanitize:
    runs-on: ubuntu-24.04
    strategy:
      fail-fast: false
      matrix:
        sanitizer: [address+undefined, thread]
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683  # v4.2.2
      - run: cmake --preset ci-${{ matrix.sanitizer }} && cmake --build --preset ci && ctest --preset ci
```

> **Note:** Sanitizers only find bugs on code paths your tests execute. 100% of zero is zero: a parser whose
> tests feed it three well-formed messages will pass under ASan while a crafted message still overflows it.
> That gap is what fuzzing fills.

## Fuzzing with libFuzzer

A **fuzzer** calls your code with generated inputs, looking for crashes, sanitizer reports, timeouts and
excessive memory use. **Coverage-guided** fuzzers (libFuzzer, AFL++, honggfuzz) instrument the program to
see which branches each input reached, and keep inputs that reached new ones as seeds for further
mutation. This lets them "learn" input formats one branch at a time.

A libFuzzer **harness** is a single function that receives arbitrary bytes:

```cpp
#include <cstddef>
#include <cstdint>
#include "http_parser.h"

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    http::Request req;
    (void)http::parse({reinterpret_cast<const char*>(data), size}, req);   // must not crash, leak or hang
    return 0;
}
```

```bash
clang++ -std=c++20 -g -O1 -fsanitize=fuzzer,address,undefined fuzz_http.cpp http_parser.cpp -o fuzz_http
./fuzz_http corpus/ -max_len=4096 -max_total_time=600
```

Good harnesses are **fast** (no I/O, no sleeping), **deterministic** (the same input always takes the same
path: no clocks, no global state that survives between calls, seeded PRNGs only), and **focused** on one
API that handles untrusted data. Beyond "doesn't crash", a harness can check properties: decoding what you
encoded gives back the original, two implementations agree (differential fuzzing), output is bounded.

The difference coverage guidance makes is dramatic. The program below fuzzes a target that only reaches
its bug when the input starts with `FUZZ`. Mutating the seed blindly almost never gets four characters
right at once; keeping inputs that reach *new coverage* finds it quickly:

```cpp run
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
};

// Coverage proxy: how many nested branches the input got through. 4 = the bug.
int target(const std::string& in) {
    const std::string magic = "FUZZ";
    int depth = 0;
    while (depth < 4 && depth < static_cast<int>(in.size()) && in[depth] == magic[depth]) ++depth;
    return depth;
}

std::string mutate(std::string s, SplitMix64& rng) {
    std::size_t pos = rng.next() % (s.size() + 1);
    char c = static_cast<char>('A' + rng.next() % 26);
    if (pos == s.size()) s += c;
    else s[pos] = c;
    return s;
}

int run(bool guided) {
    SplitMix64 rng{42};
    std::vector<std::string> corpus = {"AAAA"};
    int best = 0;
    for (int iter = 1; iter <= 100000; ++iter) {
        const std::string& parent = guided ? corpus[rng.next() % corpus.size()] : corpus[0];
        std::string input = mutate(parent, rng);
        int cov = target(input);
        if (cov == 4) return iter;
        if (guided && cov > best) {
            best = cov;
            corpus.push_back(input);
        }
    }
    return -1;
}

int main() {
    int blind = run(false), guided = run(true);
    std::cout << "blind:  " << (blind < 0 ? std::string("not found in 100000 runs") : "found after " + std::to_string(blind)) << '\n';
    std::cout << "guided: " << (guided < 0 ? std::string("not found in 100000 runs") : "found after " + std::to_string(guided)) << '\n';
}
```

```output
blind:  not found in 100000 runs
guided: found after 1239
```

The example uses a seeded **splitmix64** generator instead of `rand()` so the run is reproducible: the same
seed gives the same inputs on every machine. Real fuzzers print their seed (`-seed=` for libFuzzer) for the
same reason.

## Fuzzing in CI

- **On every pull request**, run each fuzz target for a short time (a few minutes) starting from the
  checked-in **corpus**, plus all previous crash inputs as regression tests. ClusterFuzzLite and the
  CIFuzz action do exactly this.
- **Continuously**, run longer campaigns (OSS-Fuzz for open-source projects, a nightly job otherwise) and
  file found crashes as bugs.
- **Minimize** the corpus regularly: keep the smallest set of inputs that preserves total coverage
  (`-merge=1`), so PR runs start fast.
- When a crash is fixed, add its input to a regression test that runs without the fuzzer, under the
  sanitizers, forever.

:::quiz
Which sanitizer combinations can be used in a **single** build?

- [x] `-fsanitize=address,undefined`
- [ ] `-fsanitize=address,thread`
- [ ] `-fsanitize=thread,memory`
- [x] `-fsanitize=thread,undefined`

UBSan combines with each of the others. ASan, TSan and MSan each need exclusive control of the memory
layout, so they need separate builds (and CI jobs).
:::

:::quiz
A fuzz harness reads the current time and takes a different branch on odd seconds. What is the main
problem?

- [ ] it's too slow
- [x] the harness is nondeterministic, so crashes may not reproduce and coverage feedback becomes noise
- [ ] libFuzzer forbids calling library functions
- [ ] none, randomness helps fuzzing

The fuzzer supplies the randomness. Anything else that changes behavior between runs makes found crashes
unreproducible and confuses coverage guidance.
:::

:::exercise Sanitizer job validator {easy}
Check a CI matrix of sanitizer jobs for configurations that can't work.

**Input:** lines `JOB COMPILER SANITIZERS`, where `SANITIZERS` is a comma-separated list or `none`.

**Checks**, reported in this order:

1. each name not in `address`, `undefined`, `thread`, `memory`, `leak`: `unknown sanitizer NAME`
2. each incompatible pair present, checked in the order (address, thread), (address, memory),
   (thread, memory): `A and B cannot be combined`
3. `memory` with a compiler that does not start with `clang`: `memory requires clang`

**Output:** `JOB: ok` or `JOB: ` followed by the problems joined with `; `. Then `valid V of N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string job, compiler, sans;
    while (std::cin >> job >> compiler >> sans) {
    }
}
```

```cpp solution
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

int main() {
    const std::set<std::string> known = {"address", "undefined", "thread", "memory", "leak"};
    const std::vector<std::pair<std::string, std::string>> bad = {
        {"address", "thread"}, {"address", "memory"}, {"thread", "memory"}};
    int total = 0, valid = 0;
    std::string job, compiler, sans;
    while (std::cin >> job >> compiler >> sans) {
        ++total;
        std::vector<std::string> problems;
        std::set<std::string> on;
        if (sans != "none") {
            std::istringstream in(sans);
            for (std::string s; std::getline(in, s, ',');) {
                if (!known.count(s)) problems.push_back("unknown sanitizer " + s);
                on.insert(s);
            }
        }
        for (const auto& [a, b] : bad)
            if (on.count(a) && on.count(b)) problems.push_back(a + " and " + b + " cannot be combined");
        if (on.count("memory") && compiler.rfind("clang", 0) != 0) problems.push_back("memory requires clang");
        std::cout << job << ": ";
        if (problems.empty()) {
            std::cout << "ok\n";
            ++valid;
        } else {
            for (std::size_t i = 0; i < problems.size(); ++i) std::cout << (i ? "; " : "") << problems[i];
            std::cout << '\n';
        }
    }
    std::cout << "valid " << valid << " of " << total << '\n';
}
```

```hint
Split the list with `std::getline(stream, part, ',')` into a `std::set`, then each check is a couple of
`count` calls.
```

```stdin
asan-ubsan clang++-18 address,undefined
tsan g++-14 thread
msan g++-14 memory
everything clang++ address,thread,memory
```

```expected
asan-ubsan: ok
tsan: ok
msan: memory requires clang
everything: address and thread cannot be combined; address and memory cannot be combined; thread and memory cannot be combined
valid 2 of 4
```

```stdin
plain g++ none
typo clang++ adress,undefined
lsan g++ leak
mixed g++ thread,memory,cfi
```

```expected hidden
plain: ok
typo: unknown sanitizer adress
lsan: ok
mixed: unknown sanitizer cfi; thread and memory cannot be combined; memory requires clang
valid 2 of 4
```
:::

:::exercise Corpus minimization {medium}
Minimize a fuzzing corpus: keep the smallest inputs that together reach every edge the full corpus
reaches, the way `libFuzzer -merge=1` does.

**Input:** lines `NAME SIZE EDGE EDGE ...` where edges are integers (an input may list no edges).

**Algorithm:** sort inputs by size (smallest first), ties by name. Walk them in that order and keep an input
if it reaches at least one edge not reached by the inputs kept so far.

**Output:** `keep NAME (+K new)` for each kept input in that order, then
`kept X of N inputs, E edges, B bytes` where `E` is the number of distinct edges and `B` the total size of
the kept inputs.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Input { std::string name; long long size; std::vector<int> edges; };

int main() {
    std::vector<Input> inputs;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Input i;
        if (!(in >> i.name >> i.size)) continue;
        for (int e; in >> e;) i.edges.push_back(e);
        inputs.push_back(i);
    }
    std::sort(inputs.begin(), inputs.end(), [](const Input& a, const Input& b) {
        return a.size != b.size ? a.size < b.size : a.name < b.name;
    });
    std::set<int> covered;
    int kept = 0;
    long long bytes = 0;
    for (const auto& i : inputs) {
        int added = 0;
        for (int e : i.edges) if (covered.insert(e).second) ++added;
        if (added > 0) {
            std::cout << "keep " << i.name << " (+" << added << " new)\n";
            ++kept;
            bytes += i.size;
        }
    }
    std::cout << "kept " << kept << " of " << inputs.size() << " inputs, " << covered.size() << " edges, "
              << bytes << " bytes\n";
}
```

```hint
`std::set::insert` returns a pair whose `.second` is `true` if the element was new, which counts new edges
and records them in one step.
```

```stdin
crash-1 120 1 2 3 4 9
seed-a 10 1 2
seed-b 12 2 3
seed-c 12 1 2
big 4000 1 2 3 4 5 6
```

```expected
keep seed-a (+2 new)
keep seed-b (+1 new)
keep crash-1 (+2 new)
keep big (+2 new)
kept 4 of 5 inputs, 7 edges, 4142 bytes
```

```stdin
b 5 7
a 5 7
empty 0
c 6 7 7 8
d 6 8
```

```expected hidden
keep a (+1 new)
keep c (+1 new)
kept 2 of 5 inputs, 2 edges, 11 bytes
```
:::

:::exercise Reproducible mutator {medium}
Implement a deterministic byte mutator driven by splitmix64, so that a fuzzing run can be replayed exactly
from its seed.

**splitmix64:** state `s` (64-bit unsigned, initialized to the seed). `next()`:
`s += 0x9e3779b97f4a7c15; z = s; z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9; z = (z ^ (z >> 27)) * 0x94d049bb133111eb; return z ^ (z >> 31);`
(all arithmetic modulo 2^64).

**Input:** first line `SEED N`; second line: the initial data as lowercase hex (possibly empty).

**Each of the N steps**, drawing numbers with `next()` in exactly this order:

1. `r = next()`. The operation is `insert` if the data is empty, otherwise `r % 3`: 0 `flip`, 1 `insert`,
   2 `erase`.
2. `flip`: `pos = next() % size`, `bit = next() % 8`; toggle that bit of that byte.
   `insert`: `pos = next() % (size + 1)`, `byte = next() % 256`; insert the byte before position `pos`.
   `erase`: `pos = next() % size`; remove that byte.

**Output:** per step, `K: flip pos P bit B -> HEX`, `K: insert pos P byte BB -> HEX` or
`K: erase pos P -> HEX`, where `K` counts from 1, `BB` is two lowercase hex digits, and `HEX` is the data
after the step (lowercase hex, or `(empty)`).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::uint64_t seed;
    int n;
    std::cin >> seed >> n;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
};

std::string hex(const std::vector<std::uint8_t>& d) {
    if (d.empty()) return "(empty)";
    const char* digits = "0123456789abcdef";
    std::string out;
    for (auto b : d) { out += digits[b >> 4]; out += digits[b & 15]; }
    return out;
}

int main() {
    std::uint64_t seed;
    int n;
    std::cin >> seed >> n;
    std::string h;
    std::getline(std::cin, h);   // rest of first line
    std::getline(std::cin, h);
    std::vector<std::uint8_t> data;
    for (std::size_t i = 0; i + 1 < h.size(); i += 2) data.push_back(static_cast<std::uint8_t>(std::stoi(h.substr(i, 2), nullptr, 16)));
    SplitMix64 rng{seed};
    for (int k = 1; k <= n; ++k) {
        std::uint64_t r = rng.next();
        int op = data.empty() ? 1 : static_cast<int>(r % 3);
        std::cout << k << ": ";
        if (op == 0) {
            std::size_t pos = rng.next() % data.size();
            int bit = static_cast<int>(rng.next() % 8);
            data[pos] ^= static_cast<std::uint8_t>(1u << bit);
            std::cout << "flip pos " << pos << " bit " << bit;
        } else if (op == 1) {
            std::size_t pos = rng.next() % (data.size() + 1);
            auto byte = static_cast<std::uint8_t>(rng.next() % 256);
            data.insert(data.begin() + static_cast<std::ptrdiff_t>(pos), byte);
            std::cout << "insert pos " << pos << " byte " << hex({byte});
        } else {
            std::size_t pos = rng.next() % data.size();
            data.erase(data.begin() + static_cast<std::ptrdiff_t>(pos));
            std::cout << "erase pos " << pos;
        }
        std::cout << " -> " << hex(data) << '\n';
    }
}
```

```hint
Check your generator first: with seed `0`, the first `next()` returns `0xe220a8397b1dcdaf`
(16294208416658607535).
```

```hint
Draw the random numbers in exactly the order the spec lists them, and draw `r` even when the data is empty:
replaying a run depends on consuming the same sequence.
```

```stdin
0 8
46555a5a
```

```expected
1: insert pos 0 byte 4f -> 4f46555a5a
2: insert pos 1 byte ea -> 4fea46555a5a
3: erase pos 2 -> 4fea555a5a
4: erase pos 0 -> ea555a5a
5: insert pos 1 byte 7b -> ea7b555a5a
6: flip pos 2 bit 3 -> ea7b5d5a5a
7: flip pos 2 bit 4 -> ea7b4d5a5a
8: insert pos 3 byte 0d -> ea7b4d0d5a5a
```

```stdin
7 5

```

```expected hidden
1: insert pos 0 byte 02 -> 02
2: flip pos 0 bit 1 -> 00
3: insert pos 0 byte 61 -> 6100
4: erase pos 1 -> 61
5: insert pos 0 byte 30 -> 3061
```
:::
