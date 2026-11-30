---
title: What a Container Really Is
summary: A container is an ordinary Linux process with a restricted view - namespaces decide what it can see, cgroups decide how much it can use, an overlay filesystem gives it a root directory, and the OCI specs describe how all of it is packaged and started.
---

"Container" sounds like a small virtual machine. It is not. There is no second kernel, no emulated
hardware, no boot. A container is **a normal Linux process** that the kernel has been told to lie to: it
sees its own process list, its own network interfaces and its own root filesystem, and it is only allowed to
use a slice of the machine's CPU and memory. Three kernel features do the work:

| Feature | Question it answers | Example |
| --- | --- | --- |
| **namespaces** | what can the process *see*? | its own PID 1, its own `eth0`, its own `/` |
| **cgroups** | how much can it *use*? | at most 1.5 CPUs and 512 MiB of memory |
| **overlay filesystem** | what is its *root directory*? | read-only image layers plus a thin writable layer |

Everything else (Docker, containerd, CRI-O, Podman, Kubernetes) is tooling that sets these up for you.
Understanding the three primitives tells you what a container does and does not protect against.

## Namespaces: a private view

A **namespace** wraps one kind of global resource so that processes inside it see their own instance. Linux
has eight kinds:

| Namespace | Isolates | Inside the container you see |
| --- | --- | --- |
| `pid` | process IDs | your entrypoint is PID 1; host processes are invisible |
| `net` | interfaces, routes, ports, firewall rules | your own `lo` and `eth0`; port 8080 is yours alone |
| `mnt` | the mount table | the image's filesystem as `/` |
| `uts` | hostname and domain name | `hostname` prints the container ID or pod name |
| `ipc` | System V IPC, POSIX message queues | your own shared-memory segments |
| `user` | user and group IDs | UID 0 inside can map to an unprivileged UID outside |
| `cgroup` | the view of the cgroup tree | your cgroup appears as the root |
| `time` | the boot and monotonic clocks | (rarely used) |

A process's namespaces are visible as symlinks under `/proc/<pid>/ns/`. Two processes share a namespace when
those links point to the same inode:

```bash
$ ls -l /proc/self/ns/net
lrwxrwxrwx 1 app app 0 ... /proc/self/ns/net -> 'net:[4026532281]'
```

Namespaces are not all-or-nothing. Kubernetes puts all containers of a **pod** into the same `net`, `uts`
and `ipc` namespaces (so they talk over `localhost`) but gives each its own `mnt` namespace, and its own
`pid` namespace unless `shareProcessNamespace: true` is set. A debugging sidecar that shares the PID
namespace can see (and signal) your process; one that doesn't, can't.

The PID namespace is easy to picture as a translation table: the kernel keeps the real (host) PID, and
each namespace has its own numbering starting at 1.

```cpp run
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Process {
    int hostPid;
    std::string pidns;   // which PID namespace it lives in
    std::string name;
};

int main() {
    std::vector<Process> procs = {{1, "host", "systemd"},    {812, "host", "containerd"},
                                  {4310, "ctr-a", "server"}, {4377, "ctr-a", "worker"},
                                  {5120, "ctr-b", "server"}};
    std::map<std::string, int> nextPid;   // per-namespace PID counter
    for (const Process& p : procs) {
        int inner = ++nextPid[p.pidns];
        std::cout << p.name << ": host pid " << p.hostPid << ", pid " << inner << " in namespace " << p.pidns << '\n';
    }
    std::cout << "ctr-a can see " << nextPid["ctr-a"] << " processes; the host sees " << procs.size() << '\n';
}
```

```output
systemd: host pid 1, pid 1 in namespace host
containerd: host pid 812, pid 2 in namespace host
server: host pid 4310, pid 1 in namespace ctr-a
worker: host pid 4377, pid 2 in namespace ctr-a
server: host pid 5120, pid 1 in namespace ctr-b
ctr-a can see 2 processes; the host sees 5
```

Both containers have a process that believes it is PID 1. From the host you see all five, with their real
PIDs; this is why `ps` on a Kubernetes node shows every container's processes.

> **Warning:** Namespaces hide things; they do not make the kernel smaller. Every container on a node shares
> **one kernel**, so a kernel vulnerability reachable from inside a container is a host compromise. This is
> the main reason containers are a weaker boundary than virtual machines, and why sandboxed runtimes such as
> gVisor and Kata Containers exist for untrusted code.

### The user namespace and "root in a container"

Without a user namespace, UID 0 inside the container **is** UID 0 on the host; it is only the other
namespaces, dropped capabilities and seccomp filters that stop it from doing damage. If any of those is
missing (a `--privileged` container, a mounted Docker socket, a writable host path), container root becomes
host root. With a user namespace, UID 0 inside maps to, say, UID 100000 outside, which owns nothing on the
host. The simplest defence still applies everywhere: **don't run as root in the first place** (lesson 2).

## cgroups: a budget

**Control groups** (cgroups; modern systems use the unified **cgroup v2** hierarchy) put processes into a
tree of groups and enforce limits per group. They are files under `/sys/fs/cgroup`:

| File | Meaning |
| --- | --- |
| `memory.max` | hard memory limit in bytes; exceeding it triggers the **OOM killer** inside the group |
| `memory.current` | bytes currently charged to the group (page cache included) |
| `cpu.max` | `QUOTA PERIOD`, e.g. `150000 100000` = 150 ms of CPU every 100 ms = 1.5 CPUs |
| `cpu.weight` | relative share when CPUs are contended (Kubernetes derives it from CPU requests) |
| `pids.max` | maximum number of processes: stops fork bombs |

Two limits behave very differently when hit:

- **CPU is compressible.** A group that uses its quota early in the period is **throttled** (not scheduled)
  until the next period starts. The process gets slower, nothing crashes. Throttling shows up as latency.
- **Memory is not compressible.** When a charge would exceed `memory.max` and the kernel cannot reclaim
  enough, the OOM killer picks a process in the group and kills it with `SIGKILL`. Your C++ service gets no
  chance to clean up: exit code 137 (128 + 9), `OOMKilled` in Kubernetes.

```cpp run
#include <iostream>

int main() {
    const int quotaUs = 150000, periodUs = 100000;   // cpu.max "150000 100000"
    const int threads = 4;                           // 4 busy threads
    // Each period, 4 threads could burn 4 * 100 ms, but the group may use only 150 ms.
    int wantedUs = threads * periodUs;
    int ranUs = wantedUs < quotaUs ? wantedUs : quotaUs;
    // Running 4 threads in parallel, the quota is gone after 150 / 4 = 37.5 ms of wall time.
    std::cout << "limit: " << quotaUs / 1000 << " ms per " << periodUs / 1000 << " ms ("
              << quotaUs * 10 / periodUs / 10 << '.' << quotaUs * 10 / periodUs % 10 << " CPUs)\n";
    std::cout << "wanted " << wantedUs / 1000 << " ms, ran " << ranUs / 1000 << " ms\n";
    std::cout << "quota exhausted after " << quotaUs / threads / 1000 << '.' << quotaUs / threads / 100 % 10
              << " ms of wall time; throttled for the remaining "
              << (periodUs - quotaUs / threads) / 1000 << '.' << (periodUs - quotaUs / threads) / 100 % 10 << " ms\n";
}
```

```output
limit: 150 ms per 100 ms (1.5 CPUs)
wanted 400 ms, ran 150 ms
quota exhausted after 37.5 ms of wall time; throttled for the remaining 62.5 ms
```

That last line is a classic C++ performance mystery: a service with a thread pool sized to the *node's* 32
cores, in a container limited to 1.5 CPUs, burns its quota in the first few milliseconds of every period and
then stalls. Size thread pools from the cgroup limit, not from `std::thread::hardware_concurrency()`, which
reports the host's CPUs.

## Overlay filesystems: layers plus a scratch pad

An image is a stack of read-only **layers**, each a tarball of the files one build step added, changed or
deleted. At run time, **overlayfs** mounts them as one directory tree:

- the image layers are `lowerdir`s (read-only, shared by every container from that image);
- each container gets its own empty, writable `upperdir`;
- a lookup checks the upper layer first, then the lower layers from top to bottom; the first hit wins.

Writes never touch the lower layers. Modifying a lower file triggers **copy-up**: the whole file is copied
into the upper layer first. Deleting a lower file can't remove it from the read-only layer, so overlayfs
writes a **whiteout** (a special entry, `.wh.<name>` inside image tarballs) that hides it. Deleting a whole
directory and recreating it writes an **opaque** directory marker (`.wh..wh..opq`), which hides everything
that lower layers had under it.

```text
layer 3 (upper):  /app/config.yaml (modified)   whiteout /etc/apt
layer 2:          /app/server                   /app/config.yaml
layer 1 (base):   /etc/os-release   /etc/apt/sources.list   /usr/lib/libc.so.6
merged view:      /app/config.yaml (from 3)  /app/server  /etc/os-release  /usr/lib/libc.so.6
```

Two consequences matter for security and size:

> **Pitfall:** Deleting a file in a later layer does **not** remove it from the image. `RUN rm secret.pem`
> adds a whiteout; the key is still inside the earlier layer's tarball, and anyone who pulls the image can
> extract it. Secrets must never enter a layer at all (lesson 3 shows how).

> **Note:** A file deleted in a later layer still counts towards the image size, for the same reason. This
> is why cleanup (`rm -rf /var/lib/apt/lists/*`) must happen in the **same** `RUN` instruction that
> created the files.

## OCI: the standard formats

The **Open Container Initiative** standardised the pieces so that any builder works with any registry and
any runtime:

- **Image spec.** An image is a **manifest** (JSON listing a config blob and layer blobs) plus those blobs.
  Every blob is named by its **digest**, `sha256:` followed by the hash of its bytes, so content is
  addressed by what it *is*, not what it's called. A tag like `myapp:1.4` is a mutable pointer to a
  manifest digest; the digest itself can never change meaning.
- **Runtime spec.** A **bundle** is a root filesystem plus a `config.json` describing the process to run:
  arguments, environment, user, namespaces, cgroup limits, capabilities, seccomp profile, mounts. A
  low-level runtime such as `runc` or `crun` reads the bundle and makes the system calls (`clone`,
  `unshare`, `pivot_root`, writes to `/sys/fs/cgroup`, `execve`).
- **Distribution spec.** The HTTP API registries speak for pushing and pulling blobs and manifests.

The layering of tools is: Kubernetes talks to a **high-level runtime** (containerd or CRI-O) over the
Container Runtime Interface; it pulls images, unpacks layers into overlay mounts and writes the bundle; then
it calls the **low-level runtime**, which creates the namespaces and cgroups and starts your process.

:::quiz
A container has `cpu.max` set to `50000 100000`. Its single thread runs a tight loop. What happens?

- [ ] It is killed after using half a CPU
- [x] It runs for about 50 ms, is throttled for about 50 ms, and repeats every period
- [ ] It runs normally because CPU limits are advisory
- [ ] It gets 50% of the CPU only when other containers are busy

CPU is compressible: exceeding the quota throttles the group until the next period. Killing happens for
memory, not CPU. (`cpu.weight` is the setting that only matters under contention.)
:::

:::quiz
A Dockerfile has `COPY id_ed25519 /root/.ssh/` followed later by `RUN rm /root/.ssh/id_ed25519`. Is the key
in the final image?

- [ ] No, it was deleted
- [ ] Only if the container runs as root
- [x] Yes, it is still in the earlier layer; the later layer only adds a whiteout
- [ ] Only until the image is pushed, because registries squash layers

Layers are immutable tarballs. The deletion hides the file in the merged view but the bytes remain in the
image and can be extracted with standard tools.
:::

:::exercise Namespace neighbours {easy}
Decide which namespaces two processes share, and what that means for them.

**Input:** first a line with an integer `N`, then `N` process lines `NAME PID NET MNT UTS`, where the last four
fields are namespace identifiers (inode numbers as text). Then query lines `A B` naming two processes.

**Output:** for each query, `A B: shared T1,T2,...` listing the namespace types the two processes share, in the
order `pid,net,mnt,uts`, or `A B: isolated` if they share none. If they share the `net` namespace, add
` (localhost reachable)` at the end of the line.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int n;
    std::cin >> n;
    // read the processes, then answer the queries
}
```

```cpp solution
#include <array>
#include <iostream>
#include <map>
#include <string>

int main() {
    int n;
    std::cin >> n;
    std::map<std::string, std::array<std::string, 4>> ns;
    for (int i = 0; i < n; ++i) {
        std::string name;
        std::array<std::string, 4> ids;
        std::cin >> name >> ids[0] >> ids[1] >> ids[2] >> ids[3];
        ns[name] = ids;
    }
    const char* kinds[] = {"pid", "net", "mnt", "uts"};
    std::string a, b;
    while (std::cin >> a >> b) {
        const auto& x = ns[a];
        const auto& y = ns[b];
        std::string shared;
        for (int k = 0; k < 4; ++k)
            if (x[k] == y[k]) shared += (shared.empty() ? "" : ",") + std::string(kinds[k]);
        std::cout << a << ' ' << b << ": ";
        if (shared.empty()) std::cout << "isolated";
        else std::cout << "shared " << shared;
        if (x[1] == y[1]) std::cout << " (localhost reachable)";
        std::cout << '\n';
    }
}
```

```hint
Store the four identifiers per process in a `std::array<std::string, 4>` and compare them position by
position.
```

```stdin
4
app 4026531 4026600 4026701 4026801
sidecar 4026532 4026600 4026702 4026801
debug 4026531 4026600 4026703 4026801
other 4026533 4026601 4026704 4026802
app sidecar
app debug
app other
```

```expected
app sidecar: shared net,uts (localhost reachable)
app debug: shared pid,net,uts (localhost reachable)
app other: isolated
```

```stdin
2
a 1 2 3 4
b 1 2 3 4
a b
b a
```

```expected hidden
a b: shared pid,net,mnt,uts (localhost reachable)
b a: shared pid,net,mnt,uts (localhost reachable)
```
:::

:::exercise Overlay merge with whiteouts {medium}
Compute the merged view of an overlay filesystem.

**Input:** layers from the **bottom** (base) up. A line `layer` starts the next layer; layers are numbered
from 1. Inside a layer:

- `file PATH CONTENT` adds or replaces the file `PATH` (absolute, no trailing `/`) with the single-word `CONTENT`
- `whiteout PATH` hides `PATH` **and everything below it** (`PATH/...`) from lower layers
- `opaque DIR` hides everything below `DIR` (`DIR/...`) from lower layers, but not a file named `DIR` itself

Whiteouts and opaque markers only affect lower layers: files added in the same layer stay visible, whatever
order the lines come in.

**Output:** every visible file, sorted by path, as `PATH = CONTENT (layer N)`, then a line `N files`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
    }
    std::cout << "0 files\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Layer {
    std::vector<std::pair<std::string, std::string>> files;
    std::vector<std::string> whiteouts, opaques;
};

bool under(const std::string& path, const std::string& dir) {
    return path.size() > dir.size() && path.compare(0, dir.size(), dir) == 0 && path[dir.size()] == '/';
}

int main() {
    std::vector<Layer> layers;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string op, path, content;
        if (!(in >> op)) continue;
        if (op == "layer") { layers.emplace_back(); continue; }
        if (layers.empty()) layers.emplace_back();
        in >> path;
        if (op == "file") { in >> content; layers.back().files.push_back({path, content}); }
        else if (op == "whiteout") layers.back().whiteouts.push_back(path);
        else if (op == "opaque") layers.back().opaques.push_back(path);
    }
    std::map<std::string, std::pair<std::string, int>> view;
    for (std::size_t i = 0; i < layers.size(); ++i) {
        for (auto it = view.begin(); it != view.end();) {
            bool hide = false;
            for (const auto& w : layers[i].whiteouts) hide = hide || it->first == w || under(it->first, w);
            for (const auto& o : layers[i].opaques) hide = hide || under(it->first, o);
            it = hide ? view.erase(it) : std::next(it);
        }
        for (const auto& [p, c] : layers[i].files) view[p] = {c, static_cast<int>(i + 1)};
    }
    for (const auto& [p, v] : view) std::cout << p << " = " << v.first << " (layer " << v.second << ")\n";
    std::cout << view.size() << " files\n";
}
```

```hint
Walk the layers bottom-up, keeping a `std::map` of visible files. For each layer, first remove what its
whiteouts and opaque markers hide, then add its own files.
```

```hint
Be careful with prefixes: a whiteout of `/etc/app` must hide `/etc/app/x` but **not** `/etc/apples`.
Check that the character after the prefix is `/`.
```

```stdin
layer
file /etc/os-release debian12
file /etc/apt/sources.list deb
file /usr/lib/libssl.so.3 v3.0.11
layer
file /app/server v1
file /app/config.yaml dev
layer
file /app/config.yaml prod
whiteout /etc/apt
```

```expected
/app/config.yaml = prod (layer 3)
/app/server = v1 (layer 2)
/etc/os-release = debian12 (layer 1)
/usr/lib/libssl.so.3 = v3.0.11 (layer 1)
4 files
```

```stdin
layer
file /data/a 1
file /data/b 2
file /data 0
file /database x
layer
opaque /data
file /data/c 3
layer
whiteout /data/c
file /data/c 4
```

```expected
/data = 0 (layer 1)
/data/c = 4 (layer 3)
/database = x (layer 1)
3 files
```

```stdin
layer
file /x 1
layer
whiteout /x
whiteout /nothing/here
```

```expected hidden
0 files
```
:::

:::exercise Memory cgroup OOM killer {medium}
Simulate memory accounting in cgroups and the per-cgroup OOM killer.

**Input:**

- `cgroup NAME LIMIT` declares a cgroup with a `memory.max` of `LIMIT` MiB
- `proc NAME CGROUP ADJ` declares a process in a cgroup with an `oom_score_adj` between -1000 and 1000
- `alloc PROC MIB` charges `MIB` to the process (and so to its cgroup)
- `free PROC MIB` releases memory (never more than the process holds)

**Rules for `alloc`:** add the charge. If the cgroup's usage now exceeds its limit, the OOM killer runs
**inside that cgroup**: among its live processes whose `ADJ` is not `-1000`, pick the highest **badness**
`usage * 1000 + ADJ * LIMIT` (ties: the name that sorts first), kill it (its usage drops to 0 and it is gone
for good) and print `oom-kill PROC in CGROUP (usage U MiB)`. Repeat while the cgroup is still over its limit.
If no process can be killed, undo the allocation that caused it (the allocating process keeps its earlier
usage) and print `alloc PROC MIB failed: CGROUP has no killable process`. Events naming a killed process
print `PROC is dead` instead.

Otherwise events print nothing. At the end print each cgroup, sorted by name, as `NAME usage U/LIMIT MiB`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string op;
    while (std::cin >> op) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

struct Proc {
    std::string cg;
    long adj = 0, usage = 0;
    bool dead = false;
};

int main() {
    std::map<std::string, long> limit, usage;
    std::map<std::string, Proc> procs;
    std::string op;
    while (std::cin >> op) {
        if (op == "cgroup") {
            std::string name;
            long lim;
            std::cin >> name >> lim;
            limit[name] = lim;
            usage[name] = 0;
        } else if (op == "proc") {
            std::string name;
            Proc p;
            std::cin >> name >> p.cg >> p.adj;
            procs[name] = p;
        } else if (op == "alloc" || op == "free") {
            std::string name;
            long mib;
            std::cin >> name >> mib;
            Proc& p = procs[name];
            if (p.dead) { std::cout << name << " is dead\n"; continue; }
            if (op == "free") { p.usage -= mib; usage[p.cg] -= mib; continue; }
            p.usage += mib;
            usage[p.cg] += mib;
            while (usage[p.cg] > limit[p.cg]) {
                std::string victim;
                long best = 0;
                for (auto& [n, q] : procs) {
                    if (q.dead || q.cg != p.cg || q.adj == -1000) continue;
                    long badness = q.usage * 1000 + q.adj * limit[p.cg];
                    if (victim.empty() || badness > best) { victim = n; best = badness; }
                }
                if (victim.empty()) {
                    p.usage -= mib;
                    usage[p.cg] -= mib;
                    std::cout << "alloc " << name << ' ' << mib << " failed: " << p.cg << " has no killable process\n";
                    break;
                }
                Proc& v = procs[victim];
                std::cout << "oom-kill " << victim << " in " << v.cg << " (usage " << v.usage << " MiB)\n";
                usage[v.cg] -= v.usage;
                v.usage = 0;
                v.dead = true;
            }
        }
    }
    for (const auto& [n, l] : limit) std::cout << n << " usage " << usage[n] << '/' << l << " MiB\n";
}
```

```hint
Keep usage per process and per cgroup. The kill loop is a `while (usage > limit)` that selects the best victim
each time; iterating a `std::map` in name order makes "ties go to the first name" automatic if you only
replace the victim on a strictly greater badness.
```

```hint
The allocating process can be its own victim. After it is killed, its usage (including the new charge) is
gone, so there is nothing to undo.
```

```stdin
cgroup web 512
cgroup batch 256
proc server web 0
proc cache web 500
proc agent web -1000
proc job batch 0
alloc server 300
alloc cache 150
alloc agent 40
alloc server 50
alloc job 200
free job 50
alloc job 100
alloc cache 10
```

```expected
oom-kill cache in web (usage 150 MiB)
cache is dead
batch usage 250/256 MiB
web usage 390/512 MiB
```

```stdin
cgroup tiny 100
proc guard tiny -1000
proc app tiny 0
alloc guard 80
alloc app 10
alloc guard 30
alloc app 25
alloc app 1
```

```expected hidden
oom-kill app in tiny (usage 10 MiB)
alloc guard 30 failed: tiny has no killable process
app is dead
app is dead
tiny usage 80/100 MiB
```
:::
