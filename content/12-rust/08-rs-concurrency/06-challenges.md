---
title: "Concurrency: Challenges"
summary: Hard concurrent programs with deterministic output - a block-parallel matrix product, a map-reduce over channels, a multi-stage pipeline with a reorder buffer, and a level-synchronous parallel BFS with atomics and a barrier.
---

Every problem here runs real threads, and every one must print exactly the same output on every run. The
recipe from this module: give each thread its own data or tag its results, synchronize with `join`,
channels, atomics or a barrier, and only print once the order is fixed.

## Warm-up: predict the output

:::quiz
What does this print?

```rust
use std::sync::Mutex;
fn main() {
    let m = Mutex::new(5);
    let n = *m.lock().unwrap() + 1;
    let a = m.try_lock().is_ok();
    let g = m.lock().unwrap();
    let b = m.try_lock().is_ok();
    println!("{n} {a} {b} {}", *g);
}
```

- [ ] `6 false false 5`
- [x] `6 true false 5`
- [ ] `6 true true 5`
- [ ] It deadlocks on the second `lock()`

The guard in `let n = *m.lock().unwrap() + 1;` is a temporary, dropped at the end of that statement, so the
first `try_lock` succeeds (and its own guard is dropped immediately). `g` keeps the mutex locked, so the
second `try_lock` fails with `WouldBlock` instead of deadlocking.
:::

:::quiz
What does this print?

```rust
use std::sync::atomic::{AtomicU32, Ordering::SeqCst};
fn main() {
    let a = AtomicU32::new(5);
    let x = a.fetch_add(3, SeqCst);
    let y = a.swap(1, SeqCst);
    let z = a.compare_exchange(2, 9, SeqCst, SeqCst);
    println!("{x} {y} {z:?} {}", a.load(SeqCst));
}
```

- [ ] `8 1 Ok(2) 9`
- [ ] `5 8 Ok(1) 9`
- [x] `5 8 Err(1) 1`
- [ ] `8 8 Err(1) 1`

Every read-modify-write returns the **previous** value: `fetch_add` returns 5 (stores 8), `swap` returns 8
(stores 1). `compare_exchange(2, 9)` fails because the value is 1, and returns `Err(1)` without storing.
:::

## Problems

:::exercise Block-parallel matrix product {hard}
Multiply two integer matrices using `T` threads, each computing a contiguous block of rows of the result.

**Input:** `N M P T`, then matrix `A` (`N` rows of `M` integers), then matrix `B` (`M` rows of `P` integers).
All values and results fit in `i64`. `N, M, P >= 1`, `T >= 1`.

**Row blocks:** with `q = N / T` and `r = N % T`, thread `i` (0-based) gets `q + 1` rows if `i < r`, else
`q` rows, in order (thread 0 gets the first rows). A thread may get 0 rows.

**Output:**

1. for each thread, `thread I: rows A..B` (half-open range of row indices), or `thread I: idle` if empty;
2. the `N` rows of `C = A x B`, values separated by single spaces;
3. `trace: X` where `X` is the sum of `C[i][i]` for `i < min(N, P)`.

Use `thread::scope` so the threads can borrow `A` and `B`, and have each thread **return** its rows.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    println!("{} numbers", v.len());
}
```

```rust solution
use std::io::Read;
use std::thread;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<i64> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let (n, m, p, t) = (v[0] as usize, v[1] as usize, v[2] as usize, v[3] as usize);
    let a = &v[4..4 + n * m];
    let b = &v[4 + n * m..4 + n * m + m * p];

    let mut ranges = Vec::new();
    let (q, r) = (n / t, n % t);
    let mut start = 0;
    for i in 0..t {
        let len = q + usize::from(i < r);
        ranges.push(start..start + len);
        start += len;
    }

    let blocks: Vec<Vec<Vec<i64>>> = thread::scope(|s| {
        let hs: Vec<_> = ranges
            .iter()
            .cloned()
            .map(|rows| {
                s.spawn(move || {
                    rows.map(|i| {
                        (0..p)
                            .map(|j| (0..m).map(|k| a[i * m + k] * b[k * p + j]).sum())
                            .collect()
                    })
                    .collect()
                })
            })
            .collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });

    for (i, rg) in ranges.iter().enumerate() {
        if rg.is_empty() {
            println!("thread {i}: idle");
        } else {
            println!("thread {i}: rows {}..{}", rg.start, rg.end);
        }
    }
    let c: Vec<Vec<i64>> = blocks.into_iter().flatten().collect();
    for row in &c {
        let s: Vec<String> = row.iter().map(|x| x.to_string()).collect();
        println!("{}", s.join(" "));
    }
    let trace: i64 = (0..n.min(p)).map(|i| c[i][i]).sum();
    println!("trace: {trace}");
}
```

```hint
Store the matrices as flat slices: element `(i, k)` of `A` is `a[i * M + k]`. Slices are `Copy`, so a
`move` closure can take them along for free.
```

```hint
Ranges (`start..end`) are iterators themselves; `rows.map(|i| ...)` builds the rows of one block.
```

```stdin
2 3 2 2
1 2 3
4 5 6
7 8
9 10
11 12
```

```expected
thread 0: rows 0..1
thread 1: rows 1..2
58 64
139 154
trace: 212
```

```stdin
3 2 3 2
1 0
0 1
2 -1
5 6 7
8 9 10
```

```expected
thread 0: rows 0..2
thread 1: rows 2..3
5 6 7
8 9 10
2 3 4
trace: 18
```

```stdin
2 2 2 4
1000000000 1
-1 1000000000
1000000000 0
0 1000000000
```

```expected hidden
thread 0: rows 0..1
thread 1: rows 1..2
thread 2: idle
thread 3: idle
1000000000000000000 1000000000
-1000000000 1000000000000000000
trace: 2000000000000000000
```

```stdin
1 1 1 1
-7
6
```

```expected hidden
thread 0: rows 0..1
-42
trace: -42
```

```checks
must thread::scope :: Use thread::scope so the threads can borrow the matrices.
mustnot Mutex :: Each thread returns its block; no shared mutable state is needed.
```
:::

:::exercise Map-reduce over channels {hard}
Count words with a map-reduce. `K` **mapper** threads each build a local count map for their share of the
lines and send it through an `mpsc` channel; the main thread is the **reducer**, merging the maps it
receives.

**Input:** the first line is `K N` (`K >= 1` mappers, show the top `N` words). The remaining lines are the
text; line `j` (0-based, after the first line) goes to mapper `j % K`. Words are maximal runs of ASCII
letters, lowercased; everything else separates words.

**Output:**

1. `mapper I: L lines, W words` for each mapper in order (`W` counts word occurrences);
2. `distinct: D`;
3. the top `N` words as `WORD COUNT DF`, by count descending, then word ascending, where `DF` is the number
   of lines containing the word at least once (fewer lines if there are fewer than `N` distinct words).

Each mapper sends exactly one message containing its id, its line and word counts, and its local maps. The
reducer must not assume any arrival order.

```rust starter
use std::io::BufRead;

fn main() {
    let mut lines = std::io::stdin().lock().lines().map(|l| l.unwrap());
    let header = lines.next().unwrap();
    println!("{header}");
}
```

```rust solution
use std::collections::BTreeMap;
use std::io::BufRead;
use std::sync::mpsc;
use std::thread;

struct Partial {
    id: usize,
    lines: usize,
    words: usize,
    counts: BTreeMap<String, u64>,
    df: BTreeMap<String, u64>,
}

fn words(line: &str) -> Vec<String> {
    line.split(|c: char| !c.is_ascii_alphabetic())
        .filter(|w| !w.is_empty())
        .map(|w| w.to_ascii_lowercase())
        .collect()
}

fn main() {
    let mut lines = std::io::stdin().lock().lines().map(|l| l.unwrap());
    let header = lines.next().unwrap();
    let mut h = header.split_whitespace().map(|t| t.parse::<usize>().unwrap());
    let (k, n) = (h.next().unwrap(), h.next().unwrap());
    let text: Vec<String> = lines.collect();

    let (tx, rx) = mpsc::channel::<Partial>();
    let mut handles = Vec::new();
    for id in 0..k {
        let mine: Vec<String> = text.iter().skip(id).step_by(k).cloned().collect();
        let tx = tx.clone();
        handles.push(thread::spawn(move || {
            let mut p = Partial { id, lines: mine.len(), words: 0, counts: BTreeMap::new(), df: BTreeMap::new() };
            for line in &mine {
                let ws = words(line);
                p.words += ws.len();
                let mut seen: Vec<&String> = Vec::new();
                for w in &ws {
                    *p.counts.entry(w.clone()).or_insert(0) += 1;
                    if !seen.contains(&w) {
                        seen.push(w);
                        *p.df.entry(w.clone()).or_insert(0) += 1;
                    }
                }
            }
            tx.send(p).unwrap();
        }));
    }
    drop(tx);

    let mut stats = vec![(0, 0); k];
    let mut counts: BTreeMap<String, u64> = BTreeMap::new();
    let mut df: BTreeMap<String, u64> = BTreeMap::new();
    for p in rx {
        stats[p.id] = (p.lines, p.words);
        for (w, c) in p.counts {
            *counts.entry(w).or_insert(0) += c;
        }
        for (w, c) in p.df {
            *df.entry(w).or_insert(0) += c;
        }
    }
    for h in handles {
        h.join().unwrap();
    }
    for (i, (l, w)) in stats.iter().enumerate() {
        println!("mapper {i}: {l} lines, {w} words");
    }
    println!("distinct: {}", counts.len());
    let mut all: Vec<(&String, &u64)> = counts.iter().collect();
    all.sort_by(|a, b| b.1.cmp(a.1).then_with(|| a.0.cmp(b.0)));
    for (w, c) in all.into_iter().take(n) {
        println!("{w} {c} {}", df[w]);
    }
}
```

```hint
Send one struct per mapper that carries its id, so the reducer can put the per-mapper statistics in order no
matter when each message arrives.
```

```hint
For the document frequency, count each word at most once per line: track the words already seen on the
current line.
```

```stdin
2 3
The cat; the hat.
A cat sat.
the end
```

```expected
mapper 0: 2 lines, 6 words
mapper 1: 1 lines, 3 words
distinct: 6
the 3 2
cat 2 2
a 1 1
```

```stdin
3 5
x
```

```expected
mapper 0: 1 lines, 1 words
mapper 1: 0 lines, 0 words
mapper 2: 0 lines, 0 words
distinct: 1
x 1 1
```

```stdin
1 4
it's 42 o'clock, isn't it?
IT IS
--
```

```expected hidden
mapper 0: 3 lines, 9 words
distinct: 7
it 3 2
clock 1 1
is 1 1
isn 1 1
```

```stdin
4 2
b a
a b
c
```

```expected hidden
mapper 0: 1 lines, 2 words
mapper 1: 1 lines, 2 words
mapper 2: 1 lines, 1 words
mapper 3: 0 lines, 0 words
distinct: 3
a 2 2
b 2 2
```

```checks
must mpsc :: Send the partial results through an mpsc channel.
mustnot HashMap :: Use BTreeMap so iteration order is deterministic.
mustnot Mutex :: The mappers communicate only through the channel.
```
:::

:::exercise Pipeline with a reorder buffer {hard}
Build a three-stage pipeline:

1. a **reader** thread sends `(seq, line)` pairs into a **bounded** channel (`sync_channel(2)`);
2. `W` **worker** threads share that channel's receiver and compute, for each line, its 64-bit FNV-1a hash
   (start with `0xcbf29ce484222325`; for each byte: `h ^= byte; h = h.wrapping_mul(0x100000001b3)`) and its
   number of bytes; they send `(seq, hash, len)` to a result channel;
3. the **main** thread receives results in whatever order they arrive and prints them strictly in `seq`
   order, holding early arrivals in a **reorder buffer** (a `BTreeMap<usize, ...>`) until all earlier ones
   have been printed.

**Input:** the first line is `W` (at least 1); every following line is a record (lines may be empty).
**Output:** for each record, `SEQ: HASH (LEN bytes)` with `SEQ` starting at 0 and `HASH` as 16 lowercase hex
digits, then `records: N, xor: X` where `X` is the XOR of all hashes in 16-digit hex
(`0000000000000000` if there are no records).

```rust starter
use std::io::BufRead;

fn fnv1a(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn main() {
    let mut lines = std::io::stdin().lock().lines().map(|l| l.unwrap());
    let _w: usize = lines.next().unwrap().trim().parse().unwrap();
    println!("{:016x}", fnv1a(""));
}
```

```rust solution
use std::collections::BTreeMap;
use std::io::BufRead;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;

fn fnv1a(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn main() {
    let mut lines = std::io::stdin().lock().lines().map(|l| l.unwrap());
    let w: usize = lines.next().unwrap().trim().parse().unwrap();
    let records: Vec<String> = lines.collect();

    let (in_tx, in_rx) = mpsc::sync_channel::<(usize, String)>(2);
    let in_rx = Arc::new(Mutex::new(in_rx));
    let (out_tx, out_rx) = mpsc::channel::<(usize, u64, usize)>();

    let reader = thread::spawn(move || {
        for (seq, line) in records.into_iter().enumerate() {
            in_tx.send((seq, line)).unwrap();
        }
    });
    let mut workers = Vec::new();
    for _ in 0..w {
        let in_rx = Arc::clone(&in_rx);
        let out_tx = out_tx.clone();
        workers.push(thread::spawn(move || loop {
            let msg = in_rx.lock().unwrap().recv();
            let Ok((seq, line)) = msg else { break };
            out_tx.send((seq, fnv1a(&line), line.len())).unwrap();
        }));
    }
    drop(out_tx);

    let mut pending: BTreeMap<usize, (u64, usize)> = BTreeMap::new();
    let (mut next, mut xor) = (0, 0u64);
    for (seq, hash, len) in out_rx {
        pending.insert(seq, (hash, len));
        while let Some((hash, len)) = pending.remove(&next) {
            println!("{next}: {hash:016x} ({len} bytes)");
            xor ^= hash;
            next += 1;
        }
    }
    reader.join().unwrap();
    for t in workers {
        t.join().unwrap();
    }
    println!("records: {next}, xor: {xor:016x}");
}
```

```hint
The reorder loop: insert each arrival into the buffer, then print and remove `next`, `next + 1`, ... for as
long as they are present.
```

```hint
Release the receiver's lock before hashing: `let msg = rx.lock().unwrap().recv();` as its own statement.
Drop the main thread's copy of the result sender, or the final loop never ends.
```

```stdin
2
hello
world
```

```expected
0: a430d84680aabd0b (5 bytes)
1: 4f59ff5e730c8af3 (5 bytes)
records: 2, xor: eb692718f3a637f8
```

```stdin
3
```

```expected
records: 0, xor: 0000000000000000
```

```stdin
1

a
a
```

```expected hidden
0: cbf29ce484222325 (0 bytes)
1: af63dc4c8601ec8c (1 bytes)
2: af63dc4c8601ec8c (1 bytes)
records: 3, xor: cbf29ce484222325
```

```stdin
4
alpha
beta
gamma
delta
epsilon
zeta
```

```expected hidden
0: 8ac625bb85ed202b (5 bytes)
1: 7627619b954620a7 (4 bytes)
2: 229176bd1f6ba96a (5 bytes)
3: 52076675ec13a0c1 (5 bytes)
4: 23d316013d60439d (7 bytes)
5: 2230c2613766819f (4 bytes)
records: 6, xor: 8d948088e9d5cb25
```

```checks
must sync_channel :: The first stage uses a bounded sync_channel.
must BTreeMap :: Hold early results in a BTreeMap reorder buffer.
must Arc<Mutex<|Arc::new\(Mutex::new\( :: Share the input receiver between the workers.
```
:::

:::exercise Level-synchronous parallel BFS {hard}
Compute shortest path lengths (in edges) from node 0 in an undirected graph with a **level-synchronous
parallel BFS**:

- distances live in a `Vec<AtomicU32>` (`u32::MAX` = unvisited);
- in each level, `T` threads split the current frontier (thread `i` takes positions with `p % T == i`); for
  each neighbor, a thread **claims** it with `compare_exchange(u32::MAX, level + 1, ...)`; only the winner
  adds it to its local next-frontier list;
- a `Barrier` separates "expand" from "merge": after the barrier, the leader (`is_leader()`) builds the next
  frontier from all threads' lists, **sorted ascending**; a second barrier lets everyone see it before the
  next level. The threads stop when the frontier is empty.

**Input:** `N E T`, then `E` lines `U V` (0-based, `0 <= U, V < N`; self-loops and duplicate edges may
appear). `N >= 1`, `T >= 1`.
**Output:** `level L: NODES` for each non-empty frontier, starting with `level 0: 0` (nodes in ascending
order, separated by spaces), then `dist: D0 D1 ...` with `-1` for unreachable nodes.

The output is the same as a sequential BFS's, but your solution must use the threads, atomics and barrier as
described.

```rust starter
use std::io::Read;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<usize> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    println!("level 0: 0");
    println!("dist: 0{}", " -1".repeat(v[0] - 1));
}
```

```rust solution
use std::io::Read;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Barrier, Mutex};
use std::thread;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    let v: Vec<usize> = input.split_whitespace().map(|t| t.parse().unwrap()).collect();
    let (n, e, t) = (v[0], v[1], v[2]);
    let mut adj = vec![Vec::new(); n];
    for i in 0..e {
        let (a, b) = (v[3 + 2 * i], v[4 + 2 * i]);
        adj[a].push(b);
        adj[b].push(a);
    }
    let dist: Vec<AtomicU32> = (0..n).map(|_| AtomicU32::new(u32::MAX)).collect();
    dist[0].store(0, Ordering::Relaxed);
    let frontier = Mutex::new(vec![0usize]);
    let found: Vec<Mutex<Vec<usize>>> = (0..t).map(|_| Mutex::new(Vec::new())).collect();
    let levels = Mutex::new(vec![vec![0usize]]);
    let barrier = Barrier::new(t);

    thread::scope(|s| {
        for i in 0..t {
            let (adj, dist, frontier, found, levels, barrier) = (&adj, &dist, &frontier, &found, &levels, &barrier);
            s.spawn(move || {
                let mut level = 0u32;
                loop {
                    let current = frontier.lock().unwrap().clone();
                    if current.is_empty() {
                        break;
                    }
                    let mut mine = Vec::new();
                    for &u in current.iter().skip(i).step_by(t) {
                        for &w in &adj[u] {
                            if dist[w]
                                .compare_exchange(u32::MAX, level + 1, Ordering::Relaxed, Ordering::Relaxed)
                                .is_ok()
                            {
                                mine.push(w);
                            }
                        }
                    }
                    *found[i].lock().unwrap() = mine;
                    if barrier.wait().is_leader() {
                        let mut next: Vec<usize> =
                            found.iter().flat_map(|f| std::mem::take(&mut *f.lock().unwrap())).collect();
                        next.sort_unstable();
                        if !next.is_empty() {
                            levels.lock().unwrap().push(next.clone());
                        }
                        *frontier.lock().unwrap() = next;
                    }
                    barrier.wait();
                    level += 1;
                }
            });
        }
    });

    for (l, nodes) in levels.into_inner().unwrap().iter().enumerate() {
        let s: Vec<String> = nodes.iter().map(|x| x.to_string()).collect();
        println!("level {l}: {}", s.join(" "));
    }
    let d: Vec<String> = dist
        .iter()
        .map(|a| match a.load(Ordering::Relaxed) {
            u32::MAX => "-1".to_string(),
            x => x.to_string(),
        })
        .collect();
    println!("dist: {}", d.join(" "));
}
```

```hint
Every thread must reach both `barrier.wait()` calls in every level, including threads whose share of the
frontier is empty, or the others wait forever.
```

```hint
All threads read the frontier at the start of a level, after the second barrier of the previous level, so
they all see the same frontier and all stop in the same round.
```

```stdin
6 6 2
0 1
0 2
1 3
2 3
3 4
5 5
```

```expected
level 0: 0
level 1: 1 2
level 2: 3
level 3: 4
dist: 0 1 1 2 3 -1
```

```stdin
1 0 3
```

```expected
level 0: 0
dist: 0
```

```stdin
7 8 3
0 1
0 1
1 2
0 3
3 2
2 4
4 5
5 0
```

```expected hidden
level 0: 0
level 1: 1 3 5
level 2: 2 4
dist: 0 1 2 1 2 1 -1
```

```stdin
5 4 8
4 3
3 2
2 1
1 0
```

```expected hidden
level 0: 0
level 1: 1
level 2: 2
level 3: 3
level 4: 4
dist: 0 1 2 3 4
```

```checks
must compare_exchange :: Claim nodes with compare_exchange on the atomic distances.
must Barrier :: Separate the phases with a Barrier.
must AtomicU32 :: Store the distances in atomics.
```
:::
