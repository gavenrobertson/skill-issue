---
title: A Well-Behaved C++ Service
summary: What being PID 1 means for signals and zombies, handling SIGTERM safely in C++, the graceful shutdown sequence an orchestrator expects, logging to stdout, configuration from the environment, and liveness, readiness and startup endpoints.
---

A container platform makes a few assumptions about the process it runs: it can be **stopped politely**, it
**logs to stdout**, it **reads its configuration from the environment**, and it can **report its health**.
A C++ service that meets these assumptions deploys, scales and restarts cleanly; one that doesn't loses
requests on every deployment and is hard to debug.

## Your process is PID 1

With an exec-form `ENTRYPOINT`, your binary is the first process in the container's PID namespace. PID 1 is
special in two ways:

1. **No default signal actions.** For ordinary processes, an unhandled `SIGTERM` terminates the process.
   For PID 1, the kernel ignores any signal that has no handler installed (except `SIGKILL` and `SIGSTOP`
   sent from outside the namespace). If your service doesn't handle `SIGTERM`, `docker stop` and Kubernetes
   wait for the whole grace period (10 s and 30 s by default) and then kill it with `SIGKILL`. Every
   deployment becomes slow, and every in-flight request is lost.
2. **The orphan reaper.** When any process in the container exits, its parent must `wait()` for it, or it
   stays a **zombie** (an entry in the process table holding a PID). When a parent dies first, its children
   are reparented to PID 1. A real `init` reaps them; a C++ server that never calls `waitpid` lets zombies
   accumulate until `pids.max` is reached and nothing can start.

If your service spawns helper processes, or you can't control its signal handling, run a tiny init as
PID 1: `tini` or `dumb-init` (`ENTRYPOINT ["/tini", "--", "/app/server"]`), `docker run --init`, or
`shareProcessNamespace: true` in Kubernetes, which makes the `pause` container PID 1. They forward signals
to your process and reap zombies.

> **Pitfall:** The shell form `CMD /app/server` runs `/bin/sh -c "/app/server"`. Now the **shell** is PID 1,
> it doesn't forward `SIGTERM`, and your server never hears about the shutdown. A wrapper script must end
> with `exec /app/server "$@"` so that the server replaces the shell.

## Handling SIGTERM in C++

A signal handler can interrupt your program between any two instructions, so it may only do
**async-signal-safe** things: write to a `volatile std::sig_atomic_t` or a lock-free `std::atomic`, call
`write()` or a few other listed system calls. It must not allocate, lock a mutex, log through `iostream`, or
call `exit()` (which runs destructors and `atexit` handlers). The pattern is: **the handler only records the
request; the main loop notices it and shuts down in normal code**.

```cpp run
#include <atomic>
#include <csignal>
#include <iostream>

namespace {
std::atomic<int> g_signal{0};   // lock-free, so safe to write from a handler
static_assert(std::atomic<int>::is_always_lock_free);

extern "C" void onSignal(int sig) { g_signal.store(sig); }
}

int main() {
    std::signal(SIGTERM, onSignal);
    std::signal(SIGINT, onSignal);

    for (int tick = 1; tick <= 10; ++tick) {
        std::cout << "serving tick " << tick << '\n';
        if (tick == 3) std::raise(SIGTERM);   // simulate the orchestrator stopping us
        if (int sig = g_signal.load()) {
            std::cout << "got signal " << sig << ", shutting down gracefully\n";
            break;
        }
    }
    std::cout << "flushed state, exit 0\n";
    return 0;
}
```

```output
serving tick 1
serving tick 2
serving tick 3
got signal 15, shutting down gracefully
flushed state, exit 0
```

A real server blocks in `epoll_wait`, `accept` or a condition variable, so it also needs to be **woken up**.
Common designs: the handler writes a byte to a self-pipe or an `eventfd` that the event loop watches; or
you block the signals in every thread with `pthread_sigmask` and have one dedicated thread call `sigwait`,
which receives the signal synchronously in ordinary code, where it may lock, log and call
`std::jthread::request_stop()` freely. Libraries such as Boost.Asio provide `signal_set` for exactly this.

## The graceful shutdown sequence

When Kubernetes deletes a pod, several things happen **concurrently**:

1. The pod is marked *Terminating*, and the endpoints controller starts removing it from Services. Load
   balancers and `kube-proxy` on every node learn this over the next second or few.
2. The `preStop` hook runs if there is one, then the container receives `SIGTERM`.
3. After `terminationGracePeriodSeconds` (default 30) from the start of termination, anything still running
   gets `SIGKILL`.

Because step 1 is asynchronous, requests can keep arriving for a moment **after** `SIGTERM`. A service that
closes its listening socket immediately turns those into connection errors. The robust shutdown is:

1. On `SIGTERM`, start failing the **readiness** endpoint (keep liveness healthy) and **keep serving** for
   a short drain delay (a few seconds), so traffic stops arriving. A `preStop` hook that sleeps achieves
   the same delay without code.
2. Stop accepting new connections; finish in-flight requests; close idle keep-alive connections.
3. Flush what must be flushed (logs, metrics, queued writes), close database connections.
4. Exit with status 0, well before the grace period ends.

```yaml
spec:
  terminationGracePeriodSeconds: 30
  containers:
    - name: server
      lifecycle:
        preStop:
          exec:
            command: ["/bin/sleep", "5"]   # needs a sleep binary in the image; or delay in code
```

## Logs go to stdout

The container runtime captures each container's stdout and stderr and the node's log agent ships them
(Fluent Bit, Vector, the cloud provider's agent). So the twelve-factor rule applies: **write logs to stdout
as a stream**, one event per line, preferably structured (module 8), and let the platform handle files,
rotation and shipping. Writing to files inside the container fills the writable layer and disappears with
it.

> **Note:** `std::cout` to a pipe is fully buffered, so log lines can sit in the buffer for a long time and
> are lost if the process is killed. Flush each log line (or use `std::cerr`, which is unbuffered, or set
> line buffering), and make sure the shutdown path flushes.

## Configuration from the environment

Images should be **immutable and environment-agnostic**: the same digest runs in staging and production,
and configuration comes from outside. Environment variables (from Kubernetes ConfigMaps and Secrets) suit
small settings; mounted files suit larger configuration and secrets that rotate. Read configuration
**once at startup**, validate all of it, and fail fast with a clear message: a pod that crashes at start
with "PORT must be 1-65535, got 80800" is far easier to fix than one that misbehaves at 3 a.m.

```cpp
const char* port = std::getenv("PORT");   // nullptr if unset; copy it, don't keep the pointer
```

Never log secret values; log that they are *set*.

## Health endpoints

Orchestrators ask your service three different questions, and mixing them up causes outages:

| Probe | Question | On failure | Should check |
| --- | --- | --- | --- |
| **startup** | has it finished starting? | keep waiting, then restart | initialisation done (caches loaded, migrations checked) |
| **liveness** | is it hopelessly stuck? | **restart** the container | the process's own health: event loop responsive, no deadlock |
| **readiness** | should it get traffic now? | remove from load balancing | can serve: dependencies reachable, not draining, not overloaded |

> **Warning:** Don't check downstream dependencies in **liveness**. If the database is down and every pod's
> liveness probe fails, Kubernetes restarts every pod, which fixes nothing and adds a thundering herd of
> reconnections when the database returns. Dependencies belong in readiness, if anywhere.

:::quiz
A container's entrypoint is a C++ binary with no signal handlers. `docker stop` is run. What happens?

- [ ] The process terminates immediately, because `SIGTERM`'s default action is to terminate
- [x] Nothing until the timeout, then `SIGKILL`, because PID 1 ignores signals it has no handler for
- [ ] The process gets `SIGINT` instead
- [ ] The kernel converts `SIGTERM` to `SIGKILL` for PID 1

Default signal actions don't apply to PID 1 in its namespace. Install a handler, or run an init such as
`tini` that forwards signals.
:::

:::quiz
Which of these is safe to do **inside** a signal handler?

- [ ] `std::cout << "shutting down\n";`
- [ ] `logger.info("stop")` that locks a mutex
- [x] `flag.store(true)` on a lock-free `std::atomic<bool>`
- [ ] `std::exit(0)`

Only async-signal-safe operations are allowed. The handler may interrupt code that holds the iostream or
allocator lock; touching them again deadlocks or corrupts state. Set a flag (or write to a pipe) and do the
work in normal code.
:::

:::exercise Configuration from the environment {easy}
Load and validate a service's configuration from environment variables.

**Input:** lines `NAME=VALUE` (the value may be empty or contain `=`). Later lines override earlier ones.

**Settings:**

| Name | Default | Valid |
| --- | --- | --- |
| `PORT` | `8080` | an integer 1-65535 (digits only) |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `WORKERS` | `4` | an integer 1-256 (digits only) |
| `DB_PASSWORD` | none: **required** | any non-empty value |

Other variables are ignored.

**Output:** if everything is valid, `PORT=...`, `LOG_LEVEL=...`, `WORKERS=...` and `DB_PASSWORD=<set>`, one
per line in that order. Otherwise one line per problem, in the same order of settings:
`error: NAME must be ...` with the text `an integer 1-65535`, `one of debug,info,warn,error`,
`an integer 1-256`, or `set` (for a missing or empty `DB_PASSWORD`), followed by `got "VALUE"` for the first
three, e.g. `error: PORT must be an integer 1-65535, got "80800"`. Then `config invalid`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "PORT=8080\nLOG_LEVEL=info\nWORKERS=4\nDB_PASSWORD=<set>\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

bool intIn(const std::string& s, long lo, long hi) {
    if (s.empty() || s.size() > 6 || s.find_first_not_of("0123456789") != std::string::npos) return false;
    long v = std::stol(s);
    return v >= lo && v <= hi;
}

int main() {
    std::map<std::string, std::string> env = {{"PORT", "8080"}, {"LOG_LEVEL", "info"}, {"WORKERS", "4"}};
    std::string line;
    while (std::getline(std::cin, line)) {
        auto eq = line.find('=');
        if (eq == std::string::npos) continue;
        env[line.substr(0, eq)] = line.substr(eq + 1);
    }
    std::vector<std::string> errors;
    if (!intIn(env["PORT"], 1, 65535)) errors.push_back("error: PORT must be an integer 1-65535, got \"" + env["PORT"] + "\"");
    const std::string& lvl = env["LOG_LEVEL"];
    if (lvl != "debug" && lvl != "info" && lvl != "warn" && lvl != "error")
        errors.push_back("error: LOG_LEVEL must be one of debug,info,warn,error, got \"" + lvl + "\"");
    if (!intIn(env["WORKERS"], 1, 256)) errors.push_back("error: WORKERS must be an integer 1-256, got \"" + env["WORKERS"] + "\"");
    if (env["DB_PASSWORD"].empty()) errors.push_back("error: DB_PASSWORD must be set");
    if (errors.empty()) {
        std::cout << "PORT=" << env["PORT"] << "\nLOG_LEVEL=" << lvl << "\nWORKERS=" << env["WORKERS"] << "\nDB_PASSWORD=<set>\n";
    } else {
        for (const auto& e : errors) std::cout << e << '\n';
        std::cout << "config invalid\n";
    }
}
```

```hint
Split each line at the **first** `=` only: `find('=')`, then `substr`. Start the map with the defaults so
that later lines simply overwrite them.
```

```hint
Check that a number is all digits **before** calling `std::stol`, and limit its length so huge values
can't overflow.
```

```stdin
PORT=9090
DB_PASSWORD=fake-password-for-tests
HOME=/home/app
LOG_LEVEL=debug
```

```expected
PORT=9090
LOG_LEVEL=debug
WORKERS=4
DB_PASSWORD=<set>
```

```stdin
PORT=80800
LOG_LEVEL=verbose
WORKERS=0
DB_PASSWORD=
```

```expected
error: PORT must be an integer 1-65535, got "80800"
error: LOG_LEVEL must be one of debug,info,warn,error, got "verbose"
error: WORKERS must be an integer 1-256, got "0"
error: DB_PASSWORD must be set
config invalid
```

```stdin
WORKERS=256
DB_PASSWORD=a=b=c
PORT=-1
PORT=443
```

```expected hidden
PORT=443
LOG_LEVEL=info
WORKERS=256
DB_PASSWORD=<set>
```
:::

:::exercise Zombie reaper {medium}
Simulate process exits inside a container and see why PID 1 must reap orphans.

**Input:** the first line is `init tini` or `init app`, then `pidsmax N`. Process 1 exists from the start.
Then events:

- `spawn PARENT CHILD`: process `PARENT` (alive) starts process `CHILD` (a new PID). If the container
  already has `N` processes **including zombies**, print `spawn CHILD failed: pids.max reached` instead.
- `exit PID`: the process exits and becomes a zombie of its parent. Its live children are reparented to
  PID 1, and so are its zombie children (who are then subject to PID 1's reaping).
- `wait PARENT CHILD`: `PARENT` reaps `CHILD` if `CHILD` is a zombie whose parent is `PARENT` (otherwise
  nothing happens).

**Reaping by PID 1:** with `init tini`, PID 1 immediately reaps **every** zombie whose parent is PID 1
(after each event). With `init app`, PID 1 reaps only through explicit `wait` events.

**Output:** spawn failures as they happen; then `live: P1 P2 ...` and `zombies: Z1(parent P) ...` (both
sorted by PID numerically, `none` if empty), and `slots used: K/N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
    }
    std::cout << "live: 1\nzombies: none\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

struct P {
    int parent = 0;
    bool zombie = false;
};

int main() {
    std::string word, init;
    int pidsMax = 0;
    std::cin >> word >> init >> word >> pidsMax;
    std::map<int, P> procs;
    procs[1] = P{};
    auto reapByInit = [&] {
        if (init != "tini") return;
        for (auto it = procs.begin(); it != procs.end();)
            it = (it->second.zombie && it->second.parent == 1) ? procs.erase(it) : std::next(it);
    };
    std::string op;
    while (std::cin >> op) {
        if (op == "spawn") {
            int parent, child;
            std::cin >> parent >> child;
            if (static_cast<int>(procs.size()) >= pidsMax) {
                std::cout << "spawn " << child << " failed: pids.max reached\n";
                continue;
            }
            procs[child] = P{parent, false};
        } else if (op == "exit") {
            int pid;
            std::cin >> pid;
            procs[pid].zombie = true;
            for (auto& [q, p] : procs)
                if (p.parent == pid) p.parent = 1;
        } else if (op == "wait") {
            int parent, child;
            std::cin >> parent >> child;
            auto it = procs.find(child);
            if (it != procs.end() && it->second.zombie && it->second.parent == parent) procs.erase(it);
        }
        reapByInit();
    }
    std::string live, zombies;
    for (const auto& [pid, p] : procs) {
        if (p.zombie) zombies += " " + std::to_string(pid) + "(parent " + std::to_string(p.parent) + ")";
        else live += " " + std::to_string(pid);
    }
    std::cout << "live:" << (live.empty() ? " none" : live) << '\n';
    std::cout << "zombies:" << (zombies.empty() ? " none" : zombies) << '\n';
    std::cout << "slots used: " << procs.size() << '/' << pidsMax << '\n';
}
```

```hint
Keep a `std::map<int, Proc>` with each process's parent and a zombie flag. A zombie still occupies a slot;
it is only erased from the map when it is reaped.
```

```hint
On `exit PID`, every process whose parent was `PID` gets parent `1`. With `tini`, then sweep the map for
zombies whose parent is `1`.
```

```stdin
init app
pidsmax 6
spawn 1 10
spawn 10 11
spawn 10 12
exit 11
exit 10
exit 12
spawn 1 13
spawn 1 14
spawn 1 15
wait 1 10
spawn 1 15
```

```expected
spawn 15 failed: pids.max reached
live: 1 13 14 15
zombies: 11(parent 1) 12(parent 1)
slots used: 6/6
```

```stdin
init tini
pidsmax 6
spawn 1 10
spawn 10 11
spawn 10 12
exit 11
exit 10
exit 12
spawn 1 13
spawn 1 14
spawn 1 15
```

```expected
live: 1 13 14 15
zombies: none
slots used: 4/6
```

```stdin
init app
pidsmax 3
spawn 1 2
spawn 2 3
spawn 3 4
exit 3
wait 1 3
wait 2 3
spawn 2 5
```

```expected hidden
spawn 4 failed: pids.max reached
live: 1 2 5
zombies: none
slots used: 3/3
```
:::

:::exercise Graceful shutdown state machine {hard}
Drive a server's shutdown logic from a script of timed events and report what happens to every request.

**Input:** the first line is `config grace G delay D` (seconds). Then events, one per line, with
non-decreasing integer times `T`:

- `T request ID`: a new request arrives
- `T done ID`: an accepted request finishes
- `T probe`: the readiness probe runs
- `T sigterm`: the orchestrator sends `SIGTERM` (at most once)

**Behaviour:** the server starts *serving*. When `SIGTERM` arrives at time `S` it prints
`S sigterm: readiness off, draining until S+D` (computed) and keeps accepting requests while `T < S + D`.
At time `S + D` it closes its listener (`X listener closed`, `X` = `S + D`), and from then on new requests
are `rejected`. It exits (`X exit 0, drained`) at the first moment the listener is closed and no requests
are in flight: either at `S + D` itself or at the `done` that finishes the last request. If it is still
running at `S + G` (the grace period, `G > D`), it is killed: `X SIGKILL, N request(s) lost` where `N` is
the number in flight; the lost IDs are not reported further.

Timed transitions at time `X` happen **before** any event at time `>= X`, and after the input ends the
clock keeps running until the server has exited or been killed (if it got `SIGTERM`). Events after the
process has ended are ignored.

**Output per event:** `T request ID accepted` / `T request ID rejected (503)`, `T done ID`, and
`T probe 200` (serving) or `T probe 503` (after `SIGTERM`), plus the transition lines above in time order.
Finally `accepted A, rejected R, completed C, lost L`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    long grace, delay;
    std::cin >> word >> word >> grace >> word >> delay;
    // process the events
}
```

```cpp solution
#include <iostream>
#include <set>
#include <sstream>
#include <string>

int main() {
    std::string word;
    long grace = 0, delay = 0;
    std::cin >> word >> word >> grace >> word >> delay;
    long sigtermAt = -1;
    bool listenerClosed = false, ended = false;
    std::set<std::string> inflight;
    int accepted = 0, rejected = 0, completed = 0, lost = 0;

    // Fire timed transitions that happen at or before time `now`.
    auto advance = [&](long now) {
        if (sigtermAt < 0 || ended) return;
        long closeAt = sigtermAt + delay, killAt = sigtermAt + grace;
        if (!listenerClosed && closeAt <= now) {
            listenerClosed = true;
            std::cout << closeAt << " listener closed\n";
            if (inflight.empty()) {
                std::cout << closeAt << " exit 0, drained\n";
                ended = true;
                return;
            }
        }
        if (killAt <= now) {
            lost = static_cast<int>(inflight.size());
            std::cout << killAt << " SIGKILL, " << lost << " request(s) lost\n";
            inflight.clear();
            ended = true;
        }
    };

    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        long t;
        std::string ev, id;
        if (!(in >> t >> ev)) continue;
        in >> id;
        advance(t);
        if (ended) break;
        if (ev == "request") {
            if (listenerClosed) { std::cout << t << " request " << id << " rejected (503)\n"; ++rejected; }
            else { std::cout << t << " request " << id << " accepted\n"; ++accepted; inflight.insert(id); }
        } else if (ev == "done") {
            if (inflight.erase(id)) {
                ++completed;
                std::cout << t << " done " << id << '\n';
                if (listenerClosed && inflight.empty()) { std::cout << t << " exit 0, drained\n"; ended = true; }
            }
        } else if (ev == "probe") {
            std::cout << t << " probe " << (sigtermAt < 0 ? 200 : 503) << '\n';
        } else if (ev == "sigterm" && sigtermAt < 0) {
            sigtermAt = t;
            std::cout << t << " sigterm: readiness off, draining until " << t + delay << '\n';
        }
    }
    advance(sigtermAt < 0 ? -1 : sigtermAt + grace);
    std::cout << "accepted " << accepted << ", rejected " << rejected << ", completed " << completed << ", lost " << lost << '\n';
}
```

```hint
Write an `advance(now)` function that fires the timed transitions (listener close at `S + D`, kill at
`S + G`) whose time is `<= now`, and call it before handling each event and once more at the end.
```

```hint
The exit can happen in two places: inside `advance` when the listener closes with nothing in flight, and
in the `done` handler when the last in-flight request finishes after the listener has closed.
```

```stdin
config grace 30 delay 5
0 request a
1 probe
2 sigterm
3 probe
4 request b
6 request c
7 done a
9 done b
```

```expected
0 request a accepted
1 probe 200
2 sigterm: readiness off, draining until 7
3 probe 503
4 request b accepted
6 request c accepted
7 listener closed
7 done a
9 done b
32 SIGKILL, 1 request(s) lost
accepted 3, rejected 0, completed 2, lost 1
```

```stdin
config grace 10 delay 2
0 request slow
1 request quick
2 sigterm
3 done quick
5 request late
20 done slow
```

```expected
0 request slow accepted
1 request quick accepted
2 sigterm: readiness off, draining until 4
3 done quick
4 listener closed
5 request late rejected (503)
12 SIGKILL, 1 request(s) lost
accepted 2, rejected 1, completed 1, lost 1
```

```stdin
config grace 30 delay 5
0 request a
1 done a
2 sigterm
3 request b
4 done b
50 request ghost
```

```expected hidden
0 request a accepted
1 done a
2 sigterm: readiness off, draining until 7
3 request b accepted
4 done b
7 listener closed
7 exit 0, drained
accepted 2, rejected 0, completed 2, lost 0
```

```stdin
config grace 30 delay 0
0 probe
1 request x
1 sigterm
1 request y
1 done x
```

```expected hidden
0 probe 200
1 request x accepted
1 sigterm: readiness off, draining until 1
1 listener closed
1 request y rejected (503)
1 done x
1 exit 0, drained
accepted 1, rejected 1, completed 1, lost 0
```
:::
