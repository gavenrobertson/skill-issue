---
title: "Collections, Iterators and Closures: Challenges"
summary: Hard problems - Dijkstra with a BinaryHeap that also counts shortest paths, a leaderboard indexed by a BTreeSet, Unicode-aware text justification, and a lazy k-way merge implemented as your own Iterator.
---

Each problem needs the right container and a few iterator chains more than it needs clever code. Before
writing anything, decide which collection gives each query the complexity it needs, and whether the order
of its output is deterministic (no printing straight out of a `HashMap`).

## Warm-up: predict the output

:::quiz
What does this print?

```rust
let v = vec![1, 2, 3, 4];
let it = v.iter().map(|x| { println!("saw {x}"); x * 10 });
println!("start");
let firsts: Vec<i32> = it.take(2).collect();
println!("{firsts:?}");
```

- [ ] `saw 1`, `saw 2`, `saw 3`, `saw 4`, `start`, `[10, 20]`
- [x] `start`, `saw 1`, `saw 2`, `[10, 20]`
- [ ] `start`, `saw 1`, `saw 2`, `saw 3`, `[10, 20]`
- [ ] `start`, `[10, 20]`

`map` is lazy: building `it` runs nothing. `collect` pulls items through `take(2)`, which stops asking after
the second one, so the closure runs exactly twice. (A C++ `views::take` over a filtered view may evaluate one
step further; Rust's `Take` never calls `next()` once its count is used up.)
:::

:::quiz
What does this print?

```rust
let s = "añb";
let starts: Vec<usize> = s.char_indices().map(|(i, _)| i).collect();
let rev: String = s.chars().rev().collect();
println!("{:?} {} {}", starts, rev.len(), rev);
```

- [ ] `[0, 1, 2] 3 bña`
- [x] `[0, 1, 3] 4 bña`
- [ ] `[0, 2, 3] 4 bña`
- [ ] It panics: `ñ` can't be reversed

`ñ` takes two bytes in UTF-8, so the characters start at byte offsets 0, 1 and 3, and the string (reversed or
not) is 4 bytes long. Reversing `chars()` keeps each character's bytes together.
:::

## Problems

:::exercise Shortest paths, counted {hard}
Run Dijkstra's algorithm with a `BinaryHeap` and, along the way, count **how many** distinct shortest paths
reach each node.

**Input:** lines `A B W`: an undirected edge between nodes named `A` and `B` with weight `1 <= W <= 1000`
(parallel edges are distinct edges; a self-loop is allowed and never useful). Lines `from S` are queries;
they may appear anywhere, but are answered after the whole graph has been read, in their input order.

**Output:** per query, `from S:` and then, for every other node in alphabetical order,
`  NODE: dist=D paths=P` or `  NODE: unreachable` (two leading spaces). If `S` doesn't appear in any edge,
print `from S: unknown node` instead. Path counts fit in a `u64`.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let _ = line;
    }
}
```

```rust solution
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::io::{self, Read};

struct Graph<'a> {
    ids: HashMap<&'a str, usize>,
    names: Vec<&'a str>,
    adj: Vec<Vec<(usize, u64)>>,
}

impl<'a> Graph<'a> {
    fn intern(&mut self, name: &'a str) -> usize {
        if let Some(&id) = self.ids.get(name) {
            return id;
        }
        self.names.push(name);
        self.adj.push(Vec::new());
        self.ids.insert(name, self.names.len() - 1);
        self.names.len() - 1
    }

    // Shortest distance and number of shortest paths from `src` to every node.
    fn dijkstra(&self, src: usize) -> (Vec<Option<u64>>, Vec<u64>) {
        let n = self.names.len();
        let mut dist: Vec<Option<u64>> = vec![None; n];
        let mut ways = vec![0u64; n];
        let mut heap = BinaryHeap::new();
        dist[src] = Some(0);
        ways[src] = 1;
        heap.push(Reverse((0u64, src)));
        while let Some(Reverse((d, u))) = heap.pop() {
            if dist[u] != Some(d) {
                continue; // a stale entry: u was already settled with a shorter distance
            }
            for &(v, w) in &self.adj[u] {
                let nd = d + w;
                match dist[v] {
                    Some(old) if old < nd => {}
                    Some(old) if old == nd => ways[v] += ways[u],
                    _ => {
                        dist[v] = Some(nd);
                        ways[v] = ways[u];
                        heap.push(Reverse((nd, v)));
                    }
                }
            }
        }
        (dist, ways)
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut g = Graph { ids: HashMap::new(), names: Vec::new(), adj: Vec::new() };
    let mut queries = Vec::new();
    for line in input.lines() {
        match line.split_whitespace().collect::<Vec<_>>().as_slice() {
            [a, b, w] => {
                let (u, v) = (g.intern(a), g.intern(b));
                let w: u64 = w.parse().unwrap();
                g.adj[u].push((v, w));
                g.adj[v].push((u, w));
            }
            ["from", s] => queries.push(*s),
            _ => {}
        }
    }
    let mut order: Vec<usize> = (0..g.names.len()).collect();
    order.sort_by_key(|&i| g.names[i]);
    for s in queries {
        let Some(&src) = g.ids.get(s) else {
            println!("from {s}: unknown node");
            continue;
        };
        println!("from {s}:");
        let (dist, ways) = g.dijkstra(src);
        for &v in order.iter().filter(|&&v| v != src) {
            match dist[v] {
                Some(d) => println!("  {}: dist={} paths={}", g.names[v], d, ways[v]),
                None => println!("  {}: unreachable", g.names[v]),
            }
        }
    }
}
```

```hint
`BinaryHeap<Reverse<(u64, usize)>>` is a min-heap of `(distance, node)`. When you pop an entry whose
distance is larger than the node's best known distance, skip it: that's the lazy-deletion trick that
replaces decrease-key.
```

```hint
Counting: when relaxing edge `u -> v` with a strictly shorter distance, set `ways[v] = ways[u]`; with an
equal distance, `ways[v] += ways[u]`. Because weights are positive, `ways[u]` is final when `u` is popped.
```

```hint
Intern node names into indices with a `HashMap<&str, usize>` plus a `Vec<&str>` of names. For the output,
sort the indices by name: never iterate over the `HashMap`.
```

```stdin
a b 1
b d 1
a c 1
c d 1
d e 5
a e 7
x y 2
from a
from e
from q
```

```expected
from a:
  b: dist=1 paths=1
  c: dist=1 paths=1
  d: dist=2 paths=2
  e: dist=7 paths=3
  x: unreachable
  y: unreachable
from e:
  a: dist=7 paths=3
  b: dist=6 paths=1
  c: dist=6 paths=1
  d: dist=5 paths=1
  x: unreachable
  y: unreachable
from q: unknown node
```

```stdin
s m1 1
s m2 1
s m3 1
m1 t 1
m2 t 1
m3 t 1
t u 1
t u 1
s s 4
from s
from u
```

```expected hidden
from s:
  m1: dist=1 paths=1
  m2: dist=1 paths=1
  m3: dist=1 paths=1
  t: dist=2 paths=3
  u: dist=3 paths=6
from u:
  m1: dist=2 paths=2
  m2: dist=2 paths=2
  m3: dist=2 paths=2
  s: dist=3 paths=6
  t: dist=1 paths=2
```

```stdin
p q 3
q r 3
p r 6
r s 1
p s 8
from s
from p
```

```expected hidden
from s:
  p: dist=7 paths=2
  q: dist=4 paths=1
  r: dist=1 paths=1
from p:
  q: dist=3 paths=1
  r: dist=6 paths=2
  s: dist=7 paths=2
```

```checks
must BinaryHeap :: Use a BinaryHeap as the priority queue.
must Reverse :: Turn the max-heap into a min-heap with Reverse.
```
:::

:::exercise Leaderboard {hard}
Maintain a leaderboard that supports score updates, top-K, rank and score-range queries, all without
re-sorting. Keep a `HashMap<String, i64>` of scores **and** a `BTreeSet<(Reverse<i64>, String)>` ordering
the players best-first (ties by name); every update must keep the two in sync.

**Input:** commands, one per line:

- `score NAME DELTA`: add `DELTA` (may be negative) to `NAME`'s score; new players start at 0. Print
  `NAME -> SCORE`.
- `remove NAME`: delete the player; prints `no player NAME` if absent, otherwise nothing.
- `top K`: `top: NAME=SCORE ...` for the first `K` players in order (score descending, then name).
- `rank NAME`: `NAME: rank R with SCORE`, where `R` is 1 plus the number of players with a strictly higher
  score (tied players share a rank), or `no player NAME`.
- `between LO HI`: `between LO HI: NAME=SCORE ...`, every player with `LO <= score <= HI`, in leaderboard
  order (empty if none, or if `LO > HI`).

Lists may be empty; then nothing follows the colon and space.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let _ = line;
    }
}
```

```rust solution
use std::cmp::Reverse;
use std::collections::{BTreeSet, HashMap};
use std::io::{self, Read};

#[derive(Default)]
struct Board {
    scores: HashMap<String, i64>,
    ranking: BTreeSet<(Reverse<i64>, String)>, // best first, then by name
}

impl Board {
    fn add(&mut self, player: &str, delta: i64) -> i64 {
        let score = self.scores.entry(player.to_string()).or_insert(0);
        self.ranking.remove(&(Reverse(*score), player.to_string()));
        *score += delta;
        self.ranking.insert((Reverse(*score), player.to_string()));
        *score
    }

    fn remove(&mut self, player: &str) -> bool {
        match self.scores.remove(player) {
            Some(s) => self.ranking.remove(&(Reverse(s), player.to_string())),
            None => false,
        }
    }

    fn rank(&self, player: &str) -> Option<(usize, i64)> {
        let &s = self.scores.get(player)?;
        let better = self.ranking.range(..(Reverse(s), String::new())).count();
        Some((better + 1, s))
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut b = Board::default();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["score", name, delta] => {
                let s = b.add(name, delta.parse().unwrap());
                println!("{name} -> {s}");
            }
            ["remove", name] => {
                if !b.remove(name) {
                    println!("no player {name}");
                }
            }
            ["top", k] => {
                let k: usize = k.parse().unwrap();
                let rows: Vec<String> = b.ranking.iter().take(k).map(|(Reverse(s), n)| format!("{n}={s}")).collect();
                println!("top: {}", rows.join(" "));
            }
            ["rank", name] => match b.rank(name) {
                Some((r, s)) => println!("{name}: rank {r} with {s}"),
                None => println!("no player {name}"),
            },
            ["between", lo, hi] => {
                let (lo, hi): (i64, i64) = (lo.parse().unwrap(), hi.parse().unwrap());
                let rows: Vec<String> = b
                    .ranking
                    .range((Reverse(hi), String::new())..)
                    .take_while(|(Reverse(s), _)| *s >= lo)
                    .map(|(Reverse(s), n)| format!("{n}={s}"))
                    .collect();
                println!("between {lo} {hi}: {}", rows.join(" "));
            }
            _ => {}
        }
    }
}
```

```hint
To update a score, remove the old `(Reverse(old), name)` from the set, change the map, insert the new
tuple. The entry API gives you the old score and inserts 0 for new players in one lookup.
```

```hint
`rank` is the number of set elements before `(Reverse(score), String::new())` plus one:
`set.range(..(Reverse(s), String::new())).count() + 1` (the empty string sorts before every name).
```

```hint
`between` starts at `set.range((Reverse(hi), String::new())..)` and continues with
`take_while(|(Reverse(s), _)| *s >= lo)`.
```

```stdin
score ann 50
score bob 70
score cy 50
score dee 10
top 3
rank cy
rank ann
rank bob
score dee 60
top 10
between 50 70
rank zed
remove bob
remove bob
top 2
```

```expected
ann -> 50
bob -> 70
cy -> 50
dee -> 10
top: bob=70 ann=50 cy=50
cy: rank 2 with 50
ann: rank 2 with 50
bob: rank 1 with 70
dee -> 70
top: bob=70 dee=70 ann=50 cy=50
between 50 70: bob=70 dee=70 ann=50 cy=50
no player zed
no player bob
top: dee=70 ann=50
```

```stdin
top 5
between 0 100
score zed -5
score amy -5
score zed 5
score amy 0
rank zed
rank amy
between -5 -5
between 10 0
top 0
remove amy
score amy 3
top 5
rank amy
```

```expected hidden
top: 
between 0 100: 
zed -> -5
amy -> -5
zed -> 0
amy -> -5
zed: rank 1 with 0
amy: rank 2 with -5
between -5 -5: amy=-5
between 10 0: 
top: 
amy -> 3
top: amy=3 zed=0
amy: rank 1 with 3
```

```stdin
score a 1
score b 2
score c 3
score d 4
score a 10
score b -2
between 0 4
rank b
rank a
score c -3
score d -4
top 4
between 0 0
```

```expected hidden
a -> 1
b -> 2
c -> 3
d -> 4
a -> 11
b -> 0
between 0 4: d=4 c=3 b=0
b: rank 4 with 0
a: rank 1 with 11
c -> 0
d -> 0
top: a=11 b=0 c=0 d=0
between 0 0: b=0 c=0 d=0
```

```checks
must BTreeSet\s*<\s*\(\s*Reverse :: Index the players in a BTreeSet of (Reverse<score>, name).
must \.entry\( :: Update scores with the entry API.
```
:::

:::exercise Unicode text justification {hard}
Format text into fully justified lines of exactly `W` characters (counted in `char`s, not bytes).

**Input:** the first line is `W` (`1 <= W <= 80`). The rest is text; blank lines separate paragraphs
(several blank lines count as one separator, and leading or trailing blank lines are ignored). Within a
paragraph, words are separated by any whitespace, including line breaks.

**Per paragraph:**

1. **Wrap greedily:** put as many words on a line as fit with single spaces between them. A word longer than
   `W` goes on a line of its own.
2. **Justify** every line except the paragraph's last: distribute spaces between the words so the line is
   exactly `W` chars, as evenly as possible, giving the extra spaces to the **leftmost** gaps.
3. The paragraph's last line, and any line with a single word, is left-aligned: words separated by single
   spaces, padded with spaces on the right to `W` (a too-long word is not padded or cut).

**Output:** each line between `|` characters. Print an empty line between paragraphs.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let _ = line;
    }
}
```

```rust solution
use std::io::{self, Read};

fn width(s: &str) -> usize {
    s.chars().count()
}

fn justify(line: &[&str], w: usize, last: bool) -> String {
    let letters: usize = line.iter().map(|s| width(s)).sum();
    let gaps = line.len() - 1;
    if last || gaps == 0 {
        let text = line.join(" ");
        let pad = w.saturating_sub(width(&text));
        return text + &" ".repeat(pad);
    }
    let spaces = w - letters;
    let (each, extra) = (spaces / gaps, spaces % gaps);
    let mut out = String::new();
    for (i, word) in line.iter().enumerate() {
        out.push_str(word);
        if i < gaps {
            out.push_str(&" ".repeat(each + usize::from(i < extra)));
        }
    }
    out
}

fn wrap<'a>(words: &[&'a str], w: usize) -> Vec<Vec<&'a str>> {
    let mut lines: Vec<Vec<&str>> = Vec::new();
    let mut cur: Vec<&str> = Vec::new();
    let mut len = 0;
    for &word in words {
        let wl = width(word);
        if !cur.is_empty() && len + 1 + wl > w {
            lines.push(std::mem::take(&mut cur));
            len = 0;
        }
        len += if cur.is_empty() { wl } else { 1 + wl };
        cur.push(word);
    }
    if !cur.is_empty() {
        lines.push(cur);
    }
    lines
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let (first, text) = input.split_once('\n').unwrap_or((&input, ""));
    let w: usize = first.trim().parse().unwrap();
    let mut paragraphs: Vec<Vec<&str>> = vec![Vec::new()];
    for line in text.lines() {
        if line.trim().is_empty() {
            if !paragraphs.last().unwrap().is_empty() {
                paragraphs.push(Vec::new());
            }
        } else {
            paragraphs.last_mut().unwrap().extend(line.split_whitespace());
        }
    }
    let paragraphs: Vec<Vec<&str>> = paragraphs.into_iter().filter(|p| !p.is_empty()).collect();
    for (pi, words) in paragraphs.iter().enumerate() {
        if pi > 0 {
            println!();
        }
        let lines = wrap(words, w);
        for (li, line) in lines.iter().enumerate() {
            println!("|{}|", justify(line, w, li + 1 == lines.len()));
        }
    }
}
```

```hint
Measure with `s.chars().count()`. `"é".len()` is 2, which would make every accented line one column short.
```

```hint
Wrapping and justifying are separate steps: first build `Vec<Vec<&str>>` (the words of each line), then
format each line knowing whether it is the paragraph's last.
```

```hint
With `spaces = W - letters` and `gaps = words - 1`, gap `i` gets `spaces / gaps` spaces, plus one more if
`i < spaces % gaps`. `" ".repeat(n)` builds the padding.
```

```stdin
16
This is an example of text justification.
```

```expected
|This    is    an|
|example  of text|
|justification.  |
```

```stdin
10
Über naïve café
résumé déjà vu



supercalifragilistic is long
```

```expected hidden
|Über naïve|
|café      |
|résumé    |
|déjà vu   |

|supercalifragilistic|
|is long   |
```

```stdin
5
a b c d e f g h i j k
```

```expected hidden
|a b c|
|d e f|
|g h i|
|j k  |
```

```stdin
7
ab   cd
ef

日本語 の テキスト を 揃える
```

```expected hidden
|ab   cd|
|ef     |

|日本語   の|
|テキスト  を|
|揃える    |
```

```checks
must chars\(\)\s*\.count\(\) :: Measure widths in chars, not bytes.
```
:::

:::exercise Lazy k-way merge {hard}
Implement an iterator that lazily merges `k` sorted lists, and answer queries with standard adapters on top
of it.

`MergeK` borrows the lists and keeps a min-heap with one `(value, list, position)` entry per non-exhausted
list; `next()` pops the smallest and pushes that list's next element. It must implement `Iterator`.

**Input:** lines `list V1 V2 ...` add a sorted (non-decreasing) list, possibly empty. Query lines may appear
between them and see only the lists added so far. Every query builds a fresh `MergeK`:

- `take N`: `take N: ...` the first `N` merged values;
- `count`: `count: C`, the total number of values;
- `distinct`: `distinct: D`, the number of distinct values;
- `nth K`: `nth K: V`, the value at 0-based position `K` of the merged sequence, or `nth K: none`;
- `runs`: `runs: ...` the merged sequence with runs of equal values written `VxC` (count `C > 1`) or `V`;
- `between LO HI`: `between LO HI: ...` the merged values `v` with `LO <= v <= HI`.

Lists of values are separated by spaces; when empty, nothing follows the colon and space.

```rust starter
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    for line in input.lines() {
        let _ = line;
    }
}
```

```rust solution
use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::io::{self, Read};

struct MergeK<'a> {
    lists: &'a [Vec<i64>],
    heap: BinaryHeap<Reverse<(i64, usize, usize)>>, // (value, list, position)
}

impl<'a> MergeK<'a> {
    fn new(lists: &'a [Vec<i64>]) -> Self {
        let heap = lists
            .iter()
            .enumerate()
            .filter_map(|(i, l)| l.first().map(|&v| Reverse((v, i, 0))))
            .collect();
        MergeK { lists, heap }
    }
}

impl Iterator for MergeK<'_> {
    type Item = i64;
    fn next(&mut self) -> Option<i64> {
        let Reverse((v, i, pos)) = self.heap.pop()?;
        if let Some(&nv) = self.lists[i].get(pos + 1) {
            self.heap.push(Reverse((nv, i, pos + 1)));
        }
        Some(v)
    }
}

fn join(it: impl Iterator<Item = String>) -> String {
    it.collect::<Vec<_>>().join(" ")
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut lists: Vec<Vec<i64>> = Vec::new();
    for line in input.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        match p.as_slice() {
            ["list", rest @ ..] => lists.push(rest.iter().map(|w| w.parse().unwrap()).collect()),
            ["take", n] => {
                let n: usize = n.parse().unwrap();
                println!("take {n}: {}", join(MergeK::new(&lists).take(n).map(|v| v.to_string())));
            }
            ["count"] => println!("count: {}", MergeK::new(&lists).count()),
            ["distinct"] => {
                let mut it = MergeK::new(&lists).peekable();
                let mut n = 0;
                while let Some(v) = it.next() {
                    while it.peek() == Some(&v) {
                        it.next();
                    }
                    n += 1;
                }
                println!("distinct: {n}");
            }
            ["nth", k] => match MergeK::new(&lists).nth(k.parse().unwrap()) {
                Some(v) => println!("nth {k}: {v}"),
                None => println!("nth {k}: none"),
            },
            ["runs"] => {
                let mut it = MergeK::new(&lists).peekable();
                let mut runs = Vec::new();
                while let Some(v) = it.next() {
                    let mut c = 1;
                    while it.next_if_eq(&v).is_some() {
                        c += 1;
                    }
                    runs.push(if c == 1 { v.to_string() } else { format!("{v}x{c}") });
                }
                println!("runs: {}", runs.join(" "));
            }
            ["between", lo, hi] => {
                let (lo, hi): (i64, i64) = (lo.parse().unwrap(), hi.parse().unwrap());
                let vals = MergeK::new(&lists).skip_while(|&v| v < lo).take_while(|&v| v <= hi);
                println!("between {lo} {hi}: {}", join(vals.map(|v| v.to_string())));
            }
            _ => {}
        }
    }
}
```

```hint
`struct MergeK<'a> { lists: &'a [Vec<i64>], heap: BinaryHeap<Reverse<(i64, usize, usize)>> }`. Tuples
compare field by field, so the heap pops the smallest value (ties by list index, which doesn't matter).
```

```hint
Once `next` works, every query is an adapter chain: `take(n)`, `count()`, `nth(k)`,
`skip_while(..).take_while(..)`. For runs, `peekable()` and `next_if_eq(&v)` count equal neighbours.
```

```stdin
list 1 4 9
list 2 4 4 10
list
list -3 4
take 5
count
distinct
nth 0
nth 8
nth 9
runs
between 4 9
```

```expected
take 5: -3 1 2 4 4
count: 9
distinct: 6
nth 0: -3
nth 8: 10
nth 9: none
runs: -3 1 2 4x4 9 10
between 4 9: 4 4 4 4 9
```

```stdin
take 3
count
distinct
runs
nth 0
list 5
list 5
list 5
runs
between 6 100
between -100 5
```

```expected hidden
take 3: 
count: 0
distinct: 0
runs: 
nth 0: none
runs: 5x3
between 6 100: 
between -100 5: 5 5 5
```

```stdin
list 1 1 1
list 2 2
list 1 3
runs
distinct
nth 4
between 2 2
take 100
list -9 -9 0 0
runs
count
```

```expected hidden
runs: 1x4 2x2 3
distinct: 3
nth 4: 2
between 2 2: 2 2
take 100: 1 1 1 1 2 2 3
runs: -9x2 0x2 1x4 2x2 3
count: 11
```

```checks
must impl(<[^>]*>)?\s+Iterator\s+for\s+MergeK :: Implement Iterator for MergeK.
must BinaryHeap :: Use a BinaryHeap inside the iterator.
```
:::
