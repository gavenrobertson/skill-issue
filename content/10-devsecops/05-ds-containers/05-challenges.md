---
title: "Containers for C++ Services: Challenges"
summary: Hard container internals - a writable overlay layer with copy-up, whiteouts and opaque directories, a CFS bandwidth throttling simulator, a node image cache with garbage collection, and a multi-stage build planner with cache invalidation.
---

These problems model the machinery under `docker run` and `docker build` closely enough that their output
matches what you would observe on a real node. Read each spec twice: the edge cases are where real
incidents come from.

## Warm-up: predict the output

:::quiz
`cpu.max` is `50000 100000` (0.5 CPU) and the period has just started with its full quota. A request needs
120 ms of CPU, split evenly over 4 threads. Roughly when does it finish?

- [ ] after 30 ms, because 4 threads share the work
- [ ] after 120 ms
- [x] after about 205 ms
- [ ] after 240 ms

Four threads burn the 50 ms quota in 12.5 ms of wall time, then wait until 100 ms; the same happens at 100
to 112.5 ms; the last 20 ms of CPU take 5 ms at 200 to 205 ms. More threads than quota means bursts
followed by stalls, which is why p99 latency suffers first under CPU limits.
:::

:::quiz
An image has `/etc/app/a.conf` and `/etc/app/b.conf` in a lower layer. In a running container you run
`rm -r /etc/app`, then write `/etc/app/c.conf`. What does the upper layer contain?

- [ ] Whiteouts for `a.conf` and `b.conf`, and `c.conf`
- [x] An opaque marker on `/etc/app` and the file `c.conf`
- [ ] A whiteout for `/etc/app` and the file `c.conf`
- [ ] Only `c.conf`, because lower layers are read-only anyway

Recreating a whited-out directory turns the whiteout into an **opaque** directory: the new directory is
visible, but nothing from the lower layers shows through it.
:::

## Problems

:::exercise Container writable layer {hard}
Simulate the writable (upper) layer of a running container on top of an image's read-only layers.

**Input:** image layers from the bottom up: `layer` starts a layer, `file PATH CONTENT` adds a file, and
`whiteout PATH` hides `PATH` and everything under it from lower layers (as in lesson 1). A line `container`
ends the image. Merge the image layers into one read-only **lower view** first. Then container operations:

- `write PATH CONTENT`: create or replace the file in the upper layer. First, every **ancestor directory**
  of `PATH` that has a whiteout in the upper layer is recreated: its whiteout is replaced by an **opaque**
  marker. Then any whiteout exactly on `PATH` is removed and the file is stored.
- `append PATH CONTENT`: the file must be visible, else print `error: append PATH: no such file`. If it is
  visible only from the lower view, print `copy-up PATH (N bytes)` (`N` = its content length) and copy it
  into the upper layer first. Then append `CONTENT` to its content.
- `rm PATH`: the file must be visible, else `error: rm PATH: no such file`. Remove it from the upper layer;
  if the lower view still shows it, add a whiteout for `PATH`.
- `rm -r DIR`: at least one visible file must lie under `DIR` (`DIR/...`), else
  `error: rm -r DIR: no such directory`. Remove every upper file under `DIR`. If the lower view shows any
  file under `DIR`, add a whiteout for `DIR`, and drop any upper whiteouts and opaque markers on paths under
  `DIR` and any opaque marker on `DIR` itself (the new whiteout covers them).

**Visibility:** a path is visible if the upper layer has the file, or if the lower view has it and it is not
hidden by an upper whiteout (on the path or an ancestor) or by an upper opaque marker on an ancestor.

**Output:** errors and copy-ups as they happen. Then `upper layer:` followed by every upper entry sorted by
path: `  PATH = CONTENT`, `  PATH (whiteout)` or `  PATH (opaque)`; then `merged view:` followed by every
visible file, sorted: `  PATH = CONTENT`; then `copied up B bytes`.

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
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <tuple>
#include <vector>

bool under(const std::string& p, const std::string& dir) {
    return p.size() > dir.size() && p.compare(0, dir.size(), dir) == 0 && p[dir.size()] == '/';
}

std::map<std::string, std::string> lower, upper;
std::set<std::string> whiteouts, opaques;

bool hiddenByUpper(const std::string& p) {
    for (const auto& w : whiteouts)
        if (p == w || under(p, w)) return true;
    for (const auto& o : opaques)
        if (under(p, o)) return true;
    return false;
}
bool lowerVisible(const std::string& p) { return lower.count(p) && !hiddenByUpper(p); }
bool visible(const std::string& p) { return upper.count(p) || lowerVisible(p); }

int main() {
    std::string line;
    std::vector<std::map<std::string, std::string>> layerFiles;
    std::vector<std::vector<std::string>> layerWhiteouts;
    bool inContainer = false;
    long copied = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string op, a, b;
        if (!(in >> op)) continue;
        if (!inContainer) {
            if (op == "layer") { layerFiles.emplace_back(); layerWhiteouts.emplace_back(); }
            else if (op == "file") { in >> a >> b; layerFiles.back()[a] = b; }
            else if (op == "whiteout") { in >> a; layerWhiteouts.back().push_back(a); }
            else if (op == "container") {
                inContainer = true;
                for (std::size_t i = 0; i < layerFiles.size(); ++i) {
                    for (auto it = lower.begin(); it != lower.end();) {
                        bool hide = false;
                        for (const auto& w : layerWhiteouts[i]) hide = hide || it->first == w || under(it->first, w);
                        it = hide ? lower.erase(it) : std::next(it);
                    }
                    for (const auto& [p, c] : layerFiles[i]) lower[p] = c;
                }
            }
            continue;
        }
        in >> a;
        if (op == "write") {
            in >> b;
            for (std::size_t pos = a.find('/', 1); pos != std::string::npos; pos = a.find('/', pos + 1)) {
                std::string dir = a.substr(0, pos);
                if (whiteouts.erase(dir)) opaques.insert(dir);
            }
            whiteouts.erase(a);
            upper[a] = b;
        } else if (op == "append") {
            in >> b;
            if (!visible(a)) { std::cout << "error: append " << a << ": no such file\n"; continue; }
            if (!upper.count(a)) {
                std::cout << "copy-up " << a << " (" << lower[a].size() << " bytes)\n";
                copied += static_cast<long>(lower[a].size());
                upper[a] = lower[a];
            }
            upper[a] += b;
        } else if (op == "rm" && a == "-r") {
            std::string dir;
            in >> dir;
            bool any = false, lowerAny = false;
            for (const auto& [p, c] : upper) any = any || under(p, dir);
            for (const auto& [p, c] : lower)
                if (under(p, dir) && lowerVisible(p)) lowerAny = true;
            if (!any && !lowerAny) { std::cout << "error: rm -r " << dir << ": no such directory\n"; continue; }
            for (auto it = upper.begin(); it != upper.end();) it = under(it->first, dir) ? upper.erase(it) : std::next(it);
            if (lowerAny) {
                for (auto it = whiteouts.begin(); it != whiteouts.end();) it = under(*it, dir) ? whiteouts.erase(it) : std::next(it);
                for (auto it = opaques.begin(); it != opaques.end();) it = (under(*it, dir) || *it == dir) ? opaques.erase(it) : std::next(it);
                whiteouts.insert(dir);
            }
        } else if (op == "rm") {
            if (!visible(a)) { std::cout << "error: rm " << a << ": no such file\n"; continue; }
            upper.erase(a);
            if (lowerVisible(a)) whiteouts.insert(a);
        }
    }
    std::vector<std::tuple<std::string, int, std::string>> entries;
    for (const auto& [p, c] : upper) entries.emplace_back(p, 0, "  " + p + " = " + c);
    for (const auto& w : whiteouts) entries.emplace_back(w, 1, "  " + w + " (whiteout)");
    for (const auto& o : opaques) entries.emplace_back(o, 2, "  " + o + " (opaque)");
    std::sort(entries.begin(), entries.end());
    std::cout << "upper layer:\n";
    for (const auto& e : entries) std::cout << std::get<2>(e) << '\n';
    std::cout << "merged view:\n";
    std::map<std::string, std::string> merged = upper;
    for (const auto& [p, c] : lower)
        if (!upper.count(p) && lowerVisible(p)) merged[p] = c;
    for (const auto& [p, c] : merged) std::cout << "  " << p << " = " << c << '\n';
    std::cout << "copied up " << copied << " bytes\n";
}
```

```hint
Keep four structures: the merged lower view (a map), the upper files (a map), and sets of upper whiteouts
and opaque markers. Write `hiddenByUpper(path)` once and build `visible` and `lowerVisible` on it.
```

```hint
To find the ancestors of `/a/b/c`, look for each `/` after the first character: `/a`, then `/a/b`.
```

```stdin
layer
file /etc/app/a.conf alpha
file /etc/app/b.conf beta
file /var/log/app.log boot
layer
file /app/server v1
container
append /var/log/app.log +line1
append /var/log/app.log +line2
rm /app/server
rm /app/server
rm -r /etc/app
write /etc/app/c.conf gamma
write /tmp/scratch x
```

```expected
copy-up /var/log/app.log (4 bytes)
error: rm /app/server: no such file
upper layer:
  /app/server (whiteout)
  /etc/app (opaque)
  /etc/app/c.conf = gamma
  /tmp/scratch = x
  /var/log/app.log = boot+line1+line2
merged view:
  /etc/app/c.conf = gamma
  /tmp/scratch = x
  /var/log/app.log = boot+line1+line2
copied up 4 bytes
```

```stdin
layer
file /data/x 1
file /data/sub/y 2
layer
whiteout /data/sub
container
rm -r /data/sub
write /data/sub/z 3
rm /data/x
write /data/x 4
append /nope/file z
rm -r /empty
```

```expected
error: rm -r /data/sub: no such directory
error: append /nope/file: no such file
error: rm -r /empty: no such directory
upper layer:
  /data/sub/z = 3
  /data/x = 4
merged view:
  /data/sub/z = 3
  /data/x = 4
copied up 0 bytes
```

```stdin
layer
file /a/b/c/d deep
file /a/e top
container
rm -r /a/b
write /a/b/c/new n
rm -r /a
append /a/e more
write /a/f fresh
rm /a/f
```

```expected hidden
error: append /a/e: no such file
upper layer:
  /a (opaque)
merged view:
copied up 0 bytes
```
:::

:::exercise CFS bandwidth throttling {hard}
Simulate CPU bandwidth control (`cpu.max`) and report the `cpu.stat` counters a kernel would show.

**Input:**

- `cpu.max QUOTA PERIOD`: milliseconds of CPU allowed per period of `PERIOD` ms; `QUOTA` may be `max`
  (unlimited)
- `threads N`: at most `N` requests can run in the same millisecond (each on its own CPU)
- `req ID ARRIVAL WORK`: a request arriving at millisecond `ARRIVAL` that needs `WORK` ms of CPU
  (`WORK >= 1`, total work at most 100000)

**Simulation** in 1 ms ticks starting at `t = 0`. At the start of every tick where `t % PERIOD == 0` the
remaining quota is reset to `QUOTA`. The **active** requests at tick `t` are those with `ARRIVAL <= t` and work
left, ordered by arrival time, then input order. Let `want = min(N, active)` and
`run = min(want, quota left)`. The first `run` active requests each do 1 ms of work (a request whose work
reaches 0 finishes at time `t + 1`), and the quota left decreases by `run`. The tick is **throttled** if
`run < want`. Stop when every request has finished.

**Output:** for each request in input order: `ID: arrived A, finished F, latency L ms` (`L = F - A`). Then
`nr_periods P, nr_throttled T, throttled_ms M`, where `P` counts periods in which at least one tick had an
active request, `T` counts periods with at least one throttled tick, and `M` counts throttled ticks.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string key;
    while (std::cin >> key) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <set>
#include <string>
#include <vector>

struct Req {
    std::string id;
    long arrival, left, finished = -1;
    std::size_t order;
};

int main() {
    std::string key, quotaText;
    long period = 100, threads = 1;
    std::vector<Req> reqs;
    while (std::cin >> key) {
        if (key == "cpu.max") std::cin >> quotaText >> period;
        else if (key == "threads") std::cin >> threads;
        else if (key == "req") {
            Req r;
            std::cin >> r.id >> r.arrival >> r.left;
            r.order = reqs.size();
            reqs.push_back(r);
        }
    }
    const bool unlimited = quotaText == "max";
    const long quota = unlimited ? 0 : std::stol(quotaText);
    std::vector<Req*> sorted;
    for (auto& r : reqs) sorted.push_back(&r);
    std::stable_sort(sorted.begin(), sorted.end(), [](const Req* a, const Req* b) { return a->arrival < b->arrival; });
    std::size_t remaining = reqs.size();
    long quotaLeft = 0, throttledMs = 0;
    std::set<long> activePeriods, throttledPeriods;
    for (long t = 0; remaining > 0; ++t) {
        if (t % period == 0) quotaLeft = quota;
        std::vector<Req*> active;
        for (Req* r : sorted)
            if (r->arrival <= t && r->left > 0) active.push_back(r);
        if (active.empty()) continue;
        activePeriods.insert(t / period);
        long want = std::min<long>(threads, static_cast<long>(active.size()));
        long run = unlimited ? want : std::min(want, quotaLeft);
        for (long i = 0; i < run; ++i)
            if (--active[i]->left == 0) { active[i]->finished = t + 1; --remaining; }
        if (!unlimited) quotaLeft -= run;
        if (run < want) { ++throttledMs; throttledPeriods.insert(t / period); }
    }
    for (const Req& r : reqs)
        std::cout << r.id << ": arrived " << r.arrival << ", finished " << r.finished << ", latency " << r.finished - r.arrival << " ms\n";
    std::cout << "nr_periods " << activePeriods.size() << ", nr_throttled " << throttledPeriods.size()
              << ", throttled_ms " << throttledMs << '\n';
}
```

```hint
A straightforward tick-by-tick loop is fast enough: total work is bounded, and idle stretches between
arrivals are at most a few hundred thousand cheap iterations.
```

```hint
Use `std::stable_sort` by arrival so that requests arriving at the same time keep their input order.
```

```stdin
cpu.max 20 100
threads 4
req a 0 30
req b 0 10
```

```expected
a: arrived 0, finished 120, latency 120 ms
b: arrived 0, finished 10, latency 10 ms
nr_periods 2, nr_throttled 1, throttled_ms 90
```

```stdin
cpu.max max 100
threads 2
req x 5 3
req y 5 3
req z 6 1
```

```expected
x: arrived 5, finished 8, latency 3 ms
y: arrived 5, finished 8, latency 3 ms
z: arrived 6, finished 9, latency 3 ms
nr_periods 1, nr_throttled 0, throttled_ms 0
```

```stdin
cpu.max 50 100
threads 1
req first 0 40
req second 30 20
req third 250 5
```

```expected hidden
first: arrived 0, finished 40, latency 40 ms
second: arrived 30, finished 110, latency 80 ms
third: arrived 250, finished 255, latency 5 ms
nr_periods 3, nr_throttled 1, throttled_ms 50
```

```stdin
cpu.max 1 10
threads 8
req p 0 3
req q 0 1
```

```expected hidden
p: arrived 0, finished 21, latency 21 ms
q: arrived 0, finished 31, latency 31 ms
nr_periods 4, nr_throttled 3, throttled_ms 30
```
:::

:::exercise Node image cache with garbage collection {hard}
Simulate a node's image store: shared layers, pulls, running containers, and the kubelet's image garbage
collector.

**Input:** `disk CAPACITY` (MB), then `gc high H low L` (percent), then image definitions
`image NAME DIGEST:SIZE ...` (layers, sizes in MB; layers with the same digest are shared). Then events
`T pull NAME`, `T run NAME`, `T stop NAME` with non-decreasing times.

**State:** the store holds images and the layers they reference; a layer is stored once and takes space
while any stored image references it. Each stored image has a last-used time and a count of running
containers.

**GC(target):** while usage `> target`, remove the **unused** stored image (no running containers, and last used **before** `T`, the
kubelet's minimum image age) with the smallest last-used time (ties: smallest name), freeing its layers that no other
stored image references; **protected** layers are never freed (they stay stored and keep counting
towards usage). Print `T gc: removed NAME (freed X MB)`. If no
candidate remains, print `T gc: could not reach target (usage U MB)` and stop.

**Events:**

- `pull`: if the image is stored, set its last-used time to `T` and print `T pull NAME: up to date`.
  Otherwise `need` = total size of its layers not stored. If `usage + need > CAPACITY`, run
  `GC(CAPACITY - need)` with the image's own layers protected; if it still doesn't fit print
  `T pull NAME failed: no space` and stop handling the event. Otherwise store it (last-used `T`) and print
  `T pull NAME: N MB downloaded, K layer(s) reused`. Finally, if `usage * 100 > H * CAPACITY`, run
  `GC(L * CAPACITY / 100)` (integer division) with nothing protected.
- `run`: if the image isn't stored, print `T run NAME failed: image not present`; else increment its
  running count, set last-used to `T` and print `T run NAME`.
- `stop`: decrement the running count (never below 0) and print `T stop NAME`.

**Output:** event lines (and GC lines) as they happen, then `usage U/CAPACITY MB` and `stored: NAMES`
(sorted, or `none`).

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
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Stored {
    long lastUsed = 0;
    int running = 0;
};

std::map<std::string, std::vector<std::string>> defs;   // image -> layer digests
std::map<std::string, long> layerSize;
std::map<std::string, Stored> stored;
std::set<std::string> keep;   // protected layers that must survive a GC

bool layerStored(const std::string& digest) {
    for (const auto& [n, s] : stored)
        for (const auto& d : defs[n])
            if (d == digest) return true;
    return false;
}

long usage() {
    std::set<std::string> layers = keep;
    for (const auto& [n, s] : stored) layers.insert(defs[n].begin(), defs[n].end());
    long u = 0;
    for (const auto& d : layers) u += layerSize[d];
    return u;
}

void gc(long t, long target) {
    while (usage() > target) {
        std::string victim;
        for (const auto& [n, s] : stored)
            if (s.running == 0 && s.lastUsed < t && (victim.empty() || s.lastUsed < stored[victim].lastUsed)) victim = n;
        if (victim.empty()) {
            std::cout << t << " gc: could not reach target (usage " << usage() << " MB)\n";
            return;
        }
        long before = usage();
        stored.erase(victim);
        std::cout << t << " gc: removed " << victim << " (freed " << before - usage() << " MB)\n";
    }
}

int main() {
    std::string line, word;
    long capacity = 0, high = 85, low = 80;
    std::cin >> word >> capacity >> word >> word >> high >> word >> low;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "image") {
            std::string name, layer;
            in >> name;
            while (in >> layer) {
                auto c = layer.rfind(':');
                defs[name].push_back(layer.substr(0, c));
                layerSize[layer.substr(0, c)] = std::stol(layer.substr(c + 1));
            }
            continue;
        }
        long t = std::stol(first);
        std::string ev, name;
        in >> ev >> name;
        if (ev == "pull") {
            if (stored.count(name)) {
                stored[name].lastUsed = t;
                std::cout << t << " pull " << name << ": up to date\n";
                continue;
            }
            keep.clear();
            long need = 0;
            for (const auto& d : defs[name]) {
                if (layerStored(d)) keep.insert(d);
                else if (!keep.count(d)) need += layerSize[d];
            }
            if (usage() + need > capacity) gc(t, capacity - need);
            std::size_t reused = keep.size();
            if (usage() + need > capacity) {
                keep.clear();
                std::cout << t << " pull " << name << " failed: no space\n";
                continue;
            }
            stored[name] = Stored{t, 0};
            keep.clear();
            std::cout << t << " pull " << name << ": " << need << " MB downloaded, " << reused << " layer(s) reused\n";
            if (usage() * 100 > high * capacity) gc(t, low * capacity / 100);
        } else if (ev == "run") {
            if (!stored.count(name)) { std::cout << t << " run " << name << " failed: image not present\n"; continue; }
            ++stored[name].running;
            stored[name].lastUsed = t;
            std::cout << t << " run " << name << '\n';
        } else if (ev == "stop") {
            if (stored.count(name) && stored[name].running > 0) --stored[name].running;
            std::cout << t << " stop " << name << '\n';
        }
    }
    std::cout << "usage " << usage() << '/' << capacity << " MB\nstored:";
    if (stored.empty()) std::cout << " none";
    for (const auto& [n, s] : stored) std::cout << ' ' << n;
    std::cout << '\n';
}
```

```hint
Compute usage from scratch whenever you need it: collect the set of layer digests referenced by stored
images and add up their sizes. With a handful of images that's plenty fast, and it can't get out of sync.
```

```hint
"Protected" layers are the layers of the image being pulled. When GC removes an image that shares such a
layer, the layer must stay (it would only be downloaded again), and it must not count as freed space.
```

```stdin
disk 1000
gc high 85 low 60
image base sha-os:100 sha-cc:50
image api sha-os:100 sha-cc:50 sha-api:200
image worker sha-os:100 sha-wk:300
image tools sha-tools:350
1 pull api
2 run api
3 pull worker
4 pull base
5 pull tools
6 stop api
7 pull tools
8 pull worker
9 run ghost
```

```expected
1 pull api: 350 MB downloaded, 0 layer(s) reused
2 run api
3 pull worker: 300 MB downloaded, 1 layer(s) reused
4 pull base: 0 MB downloaded, 2 layer(s) reused
5 pull tools: 350 MB downloaded, 0 layer(s) reused
5 gc: removed worker (freed 300 MB)
5 gc: removed base (freed 0 MB)
5 gc: could not reach target (usage 700 MB)
6 stop api
7 pull tools: up to date
8 pull worker: 300 MB downloaded, 1 layer(s) reused
8 gc: removed api (freed 250 MB)
8 gc: removed tools (freed 350 MB)
9 run ghost failed: image not present
usage 400/1000 MB
stored: worker
```

```stdin
disk 500
gc high 90 low 50
image a sha-shared:200 sha-a:100
image b sha-shared:200 sha-b:150
image c sha-c:300
1 pull a
2 pull b
3 pull c
4 run c
5 pull a
```

```expected
1 pull a: 300 MB downloaded, 0 layer(s) reused
2 pull b: 150 MB downloaded, 1 layer(s) reused
3 gc: removed a (freed 100 MB)
3 gc: removed b (freed 350 MB)
3 pull c: 300 MB downloaded, 0 layer(s) reused
4 run c
5 gc: could not reach target (usage 300 MB)
5 pull a failed: no space
usage 300/500 MB
stored: c
```

```stdin
disk 300
gc high 100 low 100
image x sha-x:200
image y sha-y:200
1 pull x
2 run x
3 pull y
4 stop x
5 pull y
6 pull y
```

```expected hidden
1 pull x: 200 MB downloaded, 0 layer(s) reused
2 run x
3 gc: could not reach target (usage 200 MB)
3 pull y failed: no space
4 stop x
5 gc: removed x (freed 200 MB)
5 pull y: 200 MB downloaded, 0 layer(s) reused
6 pull y: up to date
usage 200/300 MB
stored: y
```

```stdin
disk 400
gc high 100 low 100
image p sha-os:100 sha-p:200
image q sha-os:100 sha-q:250
1 pull p
2 pull q
```

```expected hidden
1 pull p: 300 MB downloaded, 0 layer(s) reused
2 gc: removed p (freed 200 MB)
2 pull q: 250 MB downloaded, 1 layer(s) reused
usage 350/400 MB
stored: q
```
:::

:::exercise Multi-stage build planner {hard}
Decide which stages of a multi-stage Dockerfile a build will run for a given target, and which of their
steps the cache can skip after some files changed.

**Input:** Dockerfile lines until `---`: `FROM IMAGE [AS NAME]`, `COPY [--from=SRC] ARGS... DEST`,
`RUN ...`. Then optional lines `target NAME` and `changed PATH` (any number).

**Stages:** every `FROM` starts a stage. A stage is called by its `AS` name, or else by its index
(`0`, `1`, ...). `FROM X` depends on an **earlier** stage if `X` equals that stage's name (or index);
otherwise `X` is an external image. `COPY --from=X` likewise depends on an earlier stage named (or numbered)
`X`, and otherwise copies from an external image. The target is the named stage, or the last stage when
there is no `target` line; an unknown target prints `error: unknown target NAME` and nothing else.

**Which stages run:** the target and, transitively, every stage it depends on. Other stages are skipped.

**Cache:** within a running stage, a step **misses** if the step before it (in the same stage) missed, or:

- its `FROM` references a stage that had any miss;
- a `COPY --from=` references a stage that had any miss;
- a plain `COPY` has a source covering a changed path: equal to it, a directory source ending in `/` that
  is a prefix of it, or `.` (sources are all arguments except the last).

**Output:** one line per stage, in Dockerfile order: `stage NAME: skipped`, `stage NAME: cached` (no misses),
or `stage NAME: R/S steps rebuilt` (`S` = steps in the stage including `FROM`). Then
`total: N steps rebuilt`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Stage {
    std::string name;
    std::vector<std::vector<std::string>> steps;   // words of each instruction
    std::set<int> deps;
};

int main() {
    std::vector<Stage> stages;
    std::string line;
    auto findStage = [&](const std::string& ref, std::size_t before) -> int {
        for (std::size_t i = 0; i < before; ++i)
            if (stages[i].name == ref) return static_cast<int>(i);
        return -1;
    };
    while (std::getline(std::cin, line) && line != "---") {
        std::istringstream in(line);
        std::vector<std::string> w;
        for (std::string x; in >> x;) w.push_back(x);
        if (w.empty()) continue;
        if (w[0] == "FROM") {
            Stage s;
            s.name = w.size() >= 4 ? w[3] : std::to_string(stages.size());
            int dep = findStage(w[1], stages.size());
            if (dep >= 0) s.deps.insert(dep);
            s.steps.push_back(w);
            stages.push_back(s);
        } else if (!stages.empty()) {
            if (w[0] == "COPY" && w.size() > 1 && w[1].rfind("--from=", 0) == 0) {
                int dep = findStage(w[1].substr(7), stages.size() - 1);
                if (dep >= 0) stages.back().deps.insert(dep);
            }
            stages.back().steps.push_back(w);
        }
    }
    std::string target = stages.empty() ? "" : stages.back().name;
    std::set<std::string> changed;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string k, v;
        if (!(in >> k >> v)) continue;
        if (k == "target") target = v;
        else if (k == "changed") changed.insert(v);
    }
    int targetIdx = findStage(target, stages.size());
    if (targetIdx < 0) {
        std::cout << "error: unknown target " << target << '\n';
        return 0;
    }
    std::vector<bool> needed(stages.size(), false);
    std::vector<int> todo = {targetIdx};
    while (!todo.empty()) {
        int i = todo.back();
        todo.pop_back();
        if (needed[i]) continue;
        needed[i] = true;
        for (int d : stages[i].deps) todo.push_back(d);
    }
    std::vector<bool> dirty(stages.size(), false);
    int total = 0;
    for (std::size_t i = 0; i < stages.size(); ++i) {
        const Stage& s = stages[i];
        if (!needed[i]) { std::cout << "stage " << s.name << ": skipped\n"; continue; }
        bool missed = false;
        int rebuilt = 0;
        for (const auto& w : s.steps) {
            if (!missed) {
                if (w[0] == "FROM") {
                    int d = findStage(w[1], i);
                    missed = d >= 0 && dirty[d];
                } else if (w[0] == "COPY" && w.size() > 1 && w[1].rfind("--from=", 0) == 0) {
                    int d = findStage(w[1].substr(7), i);
                    missed = d >= 0 && dirty[d];
                } else if (w[0] == "COPY") {
                    for (std::size_t k = 1; k + 1 < w.size() && !missed; ++k)
                        for (const auto& c : changed)
                            if (w[k] == "." || c == w[k] || (w[k].back() == '/' && c.rfind(w[k], 0) == 0)) { missed = true; break; }
                }
            }
            rebuilt += missed;
        }
        dirty[i] = rebuilt > 0;
        total += rebuilt;
        std::cout << "stage " << s.name << ": ";
        if (rebuilt) std::cout << rebuilt << '/' << s.steps.size() << " steps rebuilt\n";
        else std::cout << "cached\n";
    }
    std::cout << "total: " << total << " steps rebuilt\n";
}
```

```hint
Parse into a vector of stages, each with its instructions and the set of earlier stages it depends on. The
"which stages run" question is reachability from the target over those dependency edges.
```

```hint
Process stages in Dockerfile order: a stage can only depend on earlier ones, so when you reach it you
already know whether each dependency had a miss.
```

```stdin
FROM gcc:14.2.0 AS deps
COPY vcpkg.json ./
RUN vcpkg install
FROM deps AS build
COPY src/ src/
RUN cmake --build /b
FROM build AS test
RUN ctest
FROM gcr.io/distroless/cc-debian12:nonroot AS runtime
COPY --from=build /b/server /server
---
changed src/http.cpp
```

```expected
stage deps: cached
stage build: 2/3 steps rebuilt
stage test: skipped
stage runtime: 1/2 steps rebuilt
total: 3 steps rebuilt
```

```stdin
FROM gcc:14.2.0 AS deps
COPY vcpkg.json ./
RUN vcpkg install
FROM deps AS build
COPY src/ src/
RUN cmake --build /b
FROM build AS test
RUN ctest
FROM gcr.io/distroless/cc-debian12:nonroot AS runtime
COPY --from=build /b/server /server
---
target test
changed vcpkg.json
```

```expected
stage deps: 2/3 steps rebuilt
stage build: 3/3 steps rebuilt
stage test: 2/2 steps rebuilt
stage runtime: skipped
total: 7 steps rebuilt
```

```stdin
FROM alpine:3.20
COPY . /src
RUN build
FROM scratch
COPY --from=0 /out/app /app
COPY --from=docker.io/library/busybox:1.36 /bin/sh /bin/sh
---
target 1
changed README.md
```

```expected hidden
stage 0: 2/3 steps rebuilt
stage 1: 2/3 steps rebuilt
total: 4 steps rebuilt
```

```stdin
FROM gcc:14.2.0 AS build
RUN make
---
target release
```

```expected hidden
error: unknown target release
```
:::
