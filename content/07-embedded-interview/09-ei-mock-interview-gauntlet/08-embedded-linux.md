---
title: "Mock: Embedded Linux Platform Team"
summary: A full 60-minute loop at a team that builds embedded Linux products - a screening round on user versus kernel space, device tree, character devices, ioctl, sysfs, mmap, PREEMPT_RT, boot flow, cross-compilation and Yocto/Buildroot, a device-tree parser (medium), a simulated poll() event loop with timers (hard), a CAN-to-cloud gateway design question with a model answer, follow-ups and a scorecard.
---

Many "embedded C++" jobs are really embedded **Linux** jobs: a Cortex-A or similar SoC, a vendor BSP,
a Yocto or Buildroot image, and C++ daemons in user space talking to drivers. The interview tests
whether you know where the line between user space and the kernel is, how hardware gets described and
found, how a board boots, and how to write an event-driven daemon that never blocks the wrong thing.
You're rarely expected to write kernel code at mid-level on such a team, but you're expected to read a
device tree and know what a driver's probe function is.

Timer on, lessons closed, talk out loud.

## Timing plan

| Minutes | Segment | What to aim for |
| --- | --- | --- |
| 0-3 | Introductions | Mention the SoC, the build system and the daemons you've worked on |
| 3-12 | Screening round | 10 answers; be clear about what runs in kernel vs user space |
| 12-27 | Coding 1 (medium) | Parse a device-tree-like file; plan the tokenizer first |
| 27-45 | Coding 2 (hard) | A poll() event loop with timers; state the loop invariants first |
| 45-57 | Design | A CAN-to-cloud gateway on embedded Linux |
| 57-60 | Your questions | Ask how they ship updates and how they keep the BSP current |

## Screening round

:::quiz
A user-space program needs to toggle a GPIO on an embedded Linux board. What's the generally recommended modern interface?

- [ ] Write the GPIO controller's registers through a pointer cast from the physical address
- [x] The GPIO character device (`/dev/gpiochipN`), usually through libgpiod
- [ ] Load a kernel module for every pin
- [ ] Call the BIOS

The old `/sys/class/gpio` sysfs interface is deprecated in favor of the character device, which supports
requesting lines by name, setting several at once and receiving edge events. A raw pointer to a physical
address doesn't work in user space at all: processes see virtual addresses.
:::

:::quiz
What does the device tree do?

- [ ] It lists the files in the root filesystem
- [x] It describes the hardware that can't be discovered by probing (memory map, peripherals, interrupts, clocks, pins), and the kernel binds drivers to nodes by matching their `compatible` strings
- [ ] It is the kernel's process tree
- [ ] It replaces device drivers

The bootloader passes a compiled device tree blob (DTB) to the kernel. When a node's `compatible`
matches a driver's match table, the driver's `probe` function is called with that node's resources
(`reg`, `interrupts`, ...). PCI and USB devices, by contrast, are discovered by enumeration.
:::

:::quiz
A device tree node has `status = "disabled";`. What happens?

- [x] The kernel doesn't create a device for it, so no driver probes it; boards typically enable the peripherals they use by overriding `status = "okay"`
- [ ] The device is powered off by the bootloader
- [ ] The kernel panics
- [ ] The node is deleted from the tree

SoC-level `.dtsi` files describe every peripheral, usually disabled; the board `.dts` includes them and
enables what the board wires up. That's exactly the merge behavior the medium coding problem models.
:::

:::quiz
What's `ioctl` for on a character device?

- [ ] Reading data faster than `read`
- [x] Device-specific control operations that don't fit `read`/`write`, identified by a request number that (by convention) encodes direction, type, number and argument size
- [ ] Setting file permissions
- [ ] Mapping memory

Example: setting a baud rate, starting a conversion, or querying capabilities. The `_IO`, `_IOR`, `_IOW`
and `_IOWR` macros build the request numbers. Many newer interfaces prefer sysfs attributes, netlink or
dedicated subsystems, but `ioctl` is everywhere.
:::

:::quiz
A user-space driver `mmap`s a peripheral's registers through `/dev/mem` (or a UIO device). Which is true? (Select all that apply.)

- [x] Accesses through the mapping must still go through `volatile` pointers
- [x] It bypasses the kernel's driver model, so nothing stops two processes from fighting over the same registers, and interrupts are hard to handle
- [ ] It's always faster and safer than a kernel driver
- [ ] It works without any privileges

Mapping registers is fine for prototyping or for very simple devices (UIO exists for this), but
production designs usually prefer a kernel driver with a proper interface. Access to `/dev/mem` needs
root and is often restricted by kernel configuration.
:::

:::quiz
What does PREEMPT_RT change, at a high level?

- [ ] It turns Linux into a hard real-time OS with guaranteed microsecond deadlines
- [x] It makes most of the kernel preemptible (threaded interrupt handlers, sleeping spinlocks, priority inheritance on kernel locks), greatly reducing worst-case scheduling latency
- [ ] It disables the scheduler
- [ ] It only affects networking

With PREEMPT_RT (merged into the mainline kernel in recent years), worst-case latencies on suitable
hardware are often in the tens of microseconds, but they must be measured (for example with
`cyclictest`) on the actual board and workload. Hard sub-microsecond loops still belong on an MCU or
FPGA.
:::

:::quiz
A real-time thread in a Linux daemon misses deadlines on its first iterations and occasionally later. Which steps help? (Select all that apply.)

- [x] Run it with a real-time policy such as `SCHED_FIFO` at a suitable priority
- [x] Call `mlockall(MCL_CURRENT | MCL_FUTURE)` and pre-fault the stack and buffers, so page faults don't happen in the loop
- [x] Avoid allocation, blocking I/O and unbounded locks inside the loop
- [ ] Run it at nice level -20 under the default scheduler

Page faults and heap allocation are classic latency spikes. `nice` only changes the share under the
normal (CFS/EEVDF) scheduler and gives no real-time guarantee.
:::

:::quiz
What's the typical boot order of an ARM embedded Linux board?

- [ ] Kernel → bootloader → init → device tree
- [x] Boot ROM → (SPL / first-stage loader) → bootloader such as U-Boot → kernel with its device tree (and optional initramfs) → init (systemd or BusyBox init) → services
- [ ] init → kernel → U-Boot
- [ ] Boot ROM → systemd → kernel

The boot ROM in the SoC loads a small first stage from the boot medium, which sets up DRAM and loads the
full bootloader; the bootloader loads the kernel and DTB and passes the command line. PID 1 then starts
everything else.
:::

:::quiz
You cross-compile a C++ daemon on an x86 PC for an ARM board. What must match the target? (Select all that apply.)

- [x] The architecture and ABI of the toolchain (for example `aarch64-linux-gnu`, or `arm-linux-gnueabihf` for hard-float 32-bit)
- [x] The libraries and headers you link against: use the target's sysroot (from the SDK Yocto or Buildroot generates), not the host's `/usr/lib`
- [x] The C library version: building against a newer glibc than the target has can fail at run time
- [ ] The host's CPU model

Yocto can generate an SDK with a matching cross-toolchain and sysroot; Buildroot can export its
toolchain. "Works on my PC" binaries linked against host libraries are a classic first-week bug.
:::

:::quiz
How do Yocto and Buildroot compare at a high level?

- [ ] They are the same tool with different names
- [x] Both build a complete Linux image from source; Buildroot is simpler (Kconfig + make, mostly full rebuilds), Yocto is more flexible (layers, recipes, BitBake, package feeds, shared-state caching) and more complex
- [ ] Buildroot only builds bootloaders
- [ ] Yocto is a Linux distribution you install on the board

Teams pick Buildroot for small, fixed images and Yocto when they need vendor BSP layers, many product
variants, package management or long-term maintenance. Mentioning layers, recipes and `bbappend` files
is enough at this level.
:::

## Coding 1 (medium): device-tree lookup

"Our configuration tool reads a simplified device tree. Write the parser and three queries." Ask:
which syntax subset, how are repeated nodes handled, what do the queries print for missing items?

:::exercise Device tree lookup {medium}
The input starts with a simplified device tree source, ended by a line `---`. Syntax (whitespace,
including newlines, is free; `//` starts a comment to the end of the line):

- A node: `NAME { ... };`. The root is `/ { ... };`. Node names may contain letters, digits and `@ - _ . #`.
- A property: `NAME = VALUE, VALUE, ...;` where each value is a quoted string (no escapes; may contain
  spaces and commas) or a cell list `< N N ... >` of decimal or `0x` hex numbers. Or a boolean property:
  `NAME;`.
- A node opened again with the same path (for example a second `/ { ... };` block) is **the same
  node**: properties merge, and a later value replaces an earlier one. Child order is the order of first
  appearance.

Node paths: `/` for the root, `/soc`, `/soc/uart@4000`, ...

**Queries** (one per line, after `---`):

- `get PATH PROP`: print the value. Strings as written with quotes; cell lists as `<0x.. 0x..>` with
  lowercase hex; several values separated by `, `; a boolean property prints `true`. Print `not found` if
  the property doesn't exist, or `no node PATH` if the node doesn't.
- `children PATH`: child names separated by spaces, `none` if there are none, or `no node PATH`.
- `compatible STR`: the path of every node (in order of first appearance, root first) whose `compatible`
  list contains `STR` exactly, and whose `status` is absent or `"okay"`; one per line, or `none`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string text, line;
    while (std::getline(std::cin, line) && line != "---") text += line + '\n';
    // TODO: tokenize and parse `text` into a tree of nodes with properties.
    std::string q;
    while (std::cin >> q) {
        if (q == "get") {
            std::string path, prop;
            std::cin >> path >> prop;
            std::cout << "not found\n";
        } else if (q == "children" || q == "compatible") {
            std::string arg;
            std::cin >> arg;
            std::cout << "none\n";
        }
    }
}
```

```cpp solution
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

struct Node {
    std::string path;
    std::vector<std::string> childOrder;
    std::map<std::string, std::unique_ptr<Node>> children;
    std::map<std::string, std::string> props;          // formatted value
    std::map<std::string, std::vector<std::string>> strings;  // string-list props, for compatible
};

std::vector<std::string> tokenize(const std::string& text) {
    std::vector<std::string> toks;
    std::size_t i = 0;
    while (i < text.size()) {
        char c = text[i];
        if (std::isspace(static_cast<unsigned char>(c))) { ++i; continue; }
        if (c == '/' && i + 1 < text.size() && text[i + 1] == '/') {   // comment
            while (i < text.size() && text[i] != '\n') ++i;
            continue;
        }
        if (c == '"') {
            std::size_t j = text.find('"', i + 1);
            toks.push_back(text.substr(i, j - i + 1));
            i = j + 1;
            continue;
        }
        if (std::string("{};=,<>").find(c) != std::string::npos) {
            toks.push_back(std::string(1, c));
            ++i;
            continue;
        }
        std::size_t j = i;
        while (j < text.size() && !std::isspace(static_cast<unsigned char>(text[j])) &&
               std::string("{};=,<>\"").find(text[j]) == std::string::npos)
            ++j;
        toks.push_back(text.substr(i, j - i));
        i = j;
    }
    return toks;
}

class DeviceTree {
    Node root_;
    std::vector<Node*> order_;   // document order of first appearance

    Node* child(Node* parent, const std::string& name) {
        auto it = parent->children.find(name);
        if (it != parent->children.end()) return it->second.get();   // reopened: merge
        auto n = std::make_unique<Node>();
        n->path = (parent == &root_ ? "" : parent->path) + "/" + name;
        Node* raw = n.get();
        parent->childOrder.push_back(name);
        parent->children[name] = std::move(n);
        order_.push_back(raw);
        return raw;
    }

public:
    DeviceTree() { root_.path = "/"; order_.push_back(&root_); }

    void parse(const std::vector<std::string>& t) {
        std::vector<Node*> stack;
        for (std::size_t i = 0; i < t.size();) {
            if (t[i] == "}") {                 // "};"
                stack.pop_back();
                i += 2;
            } else if (i + 1 < t.size() && t[i + 1] == "{") {
                stack.push_back(t[i] == "/" && stack.empty() ? &root_ : child(stack.back(), t[i]));
                i += 2;
            } else if (i + 1 < t.size() && t[i + 1] == ";") {   // boolean property
                stack.back()->props[t[i]] = "true";
                stack.back()->strings.erase(t[i]);
                i += 2;
            } else {                           // name = value[, value...] ;
                Node* n = stack.back();
                std::string name = t[i];
                i += 2;
                std::string out;
                std::vector<std::string> strs;
                while (t[i] != ";") {
                    if (t[i] == ",") { out += ", "; ++i; continue; }
                    if (t[i] == "<") {
                        out += '<';
                        bool first = true;
                        for (++i; t[i] != ">"; ++i) {
                            char buf[24];
                            std::snprintf(buf, sizeof buf, "0x%lx", std::strtoul(t[i].c_str(), nullptr, 0));
                            out += (first ? "" : " ") + std::string(buf);
                            first = false;
                        }
                        out += '>';
                        ++i;
                    } else {
                        out += t[i];
                        strs.push_back(t[i].substr(1, t[i].size() - 2));
                        ++i;
                    }
                }
                ++i;
                n->props[name] = out;
                n->strings[name] = strs;
            }
        }
    }

    Node* find(const std::string& path) {
        if (path == "/") return &root_;
        Node* n = &root_;
        std::size_t i = 1;
        while (i <= path.size()) {
            std::size_t j = path.find('/', i);
            if (j == std::string::npos) j = path.size();
            auto it = n->children.find(path.substr(i, j - i));
            if (it == n->children.end()) return nullptr;
            n = it->second.get();
            i = j + 1;
        }
        return n;
    }

    std::vector<std::string> compatible(const std::string& c) const {
        std::vector<std::string> out;
        for (Node* n : order_) {
            auto st = n->strings.find("status");
            if (st != n->strings.end() && !(st->second.size() == 1 && st->second[0] == "okay")) continue;
            auto it = n->strings.find("compatible");
            if (it == n->strings.end()) continue;
            for (auto& s : it->second)
                if (s == c) { out.push_back(n->path); break; }
        }
        return out;
    }
};

int main() {
    std::string text, line;
    while (std::getline(std::cin, line) && line != "---") text += line + '\n';
    DeviceTree dt;
    dt.parse(tokenize(text));
    std::string q;
    while (std::cin >> q) {
        if (q == "get") {
            std::string path, prop;
            std::cin >> path >> prop;
            Node* n = dt.find(path);
            if (!n) { std::cout << "no node " << path << '\n'; continue; }
            auto it = n->props.find(prop);
            std::cout << (it == n->props.end() ? "not found" : it->second) << '\n';
        } else if (q == "children") {
            std::string path;
            std::cin >> path;
            Node* n = dt.find(path);
            if (!n) { std::cout << "no node " << path << '\n'; continue; }
            if (n->childOrder.empty()) std::cout << "none";
            for (std::size_t i = 0; i < n->childOrder.size(); ++i) std::cout << (i ? " " : "") << n->childOrder[i];
            std::cout << '\n';
        } else if (q == "compatible") {
            std::string c;
            std::cin >> c;
            auto v = dt.compatible(c);
            if (v.empty()) std::cout << "none\n";
            for (auto& p : v) std::cout << p << '\n';
        }
    }
}
```

```hint
Tokenize first: `{ } ; = , < >` are single-character tokens, a quoted string is one token, anything
else up to whitespace or one of those characters is a word. Then a node starts with `WORD {`, a boolean
property is `WORD ;`, and everything else is `WORD = values ;`.
```

```hint
Store children in a `std::map` for lookup *and* a vector of names for order. When a name is opened
again, return the existing child instead of creating a new one.
```

```stdin
/ {
    model = "Acme Gateway";
    soc {
        uart@40011000 {
            compatible = "acme,uart";
            reg = <0x40011000 0x400>;
            interrupts = <37>;
            status = "okay";
        };
        uart@40004400 {
            compatible = "acme,uart";
            reg = <0x40004400 0x400>;
            status = "disabled";
        };
        can@40006400 {
            compatible = "acme,can-v2", "acme,can";
            reg = <0x40006400 1024>;
        };
    };
};
---
get / model
get /soc/uart@40011000 reg
get /soc/uart@40011000 interrupts
get /soc/can@40006400 compatible
children /soc
compatible acme,uart
compatible acme,can
get /soc/uart@40011000 clocks
get /soc/spi@0 reg
```

```expected
"Acme Gateway"
<0x40011000 0x400>
<0x25>
"acme,can-v2", "acme,can"
uart@40011000 uart@40004400 can@40006400
/soc/uart@40011000
/soc/can@40006400
not found
no node /soc/spi@0
```

```stdin
// board file: base SoC, then board overrides
/ {
    soc {
        i2c@1000 {
            compatible = "acme,i2c";
            status = "disabled";
            #address-cells = <1>;
            #size-cells = <0>;
        };
        gpio@2000 {
            compatible = "acme,gpio";
            gpio-controller;
            ngpios = <32>;
        };
    };
    leds {
        compatible = "gpio-leds";
    };
};
/ {
    soc {
        i2c@1000 {
            status = "okay"; // enabled on this board
            clock-frequency = <400000>;
            temp@48 {
                compatible = "acme,tmp", "generic,temp";
                reg = <0x48>;
            };
        };
    };
    leds {
        status = "fail";
    };
};
---
compatible acme,i2c
get /soc/i2c@1000 clock-frequency
get /soc/gpio@2000 gpio-controller
get /soc/gpio@2000 ngpios
children /soc/i2c@1000
children /soc/gpio@2000
children /
compatible generic,temp
compatible gpio-leds
get /soc/i2c@1000/temp@48 reg
get /soc/i2c@1000 #address-cells
children /nope
```

```expected hidden
/soc/i2c@1000
<0x61a80>
true
<0x20>
temp@48
none
soc leds
/soc/i2c@1000/temp@48
none
<0x48>
<0x1>
no node /nope
```

```stdin
/ {
    empty {
    };
    a {
        b {
            c {
                compatible = "x,deep";
                reg = <0 0xFFFFFFFF 16>;
                label = "has spaces, and a comma";
            };
        };
        compatible = "x,deep";
        status = "okay";
    };
};
---
compatible x,deep
get /a/b/c reg
get /a/b/c label
children /empty
get /empty compatible
compatible x,none
get / compatible
```

```expected hidden
/a
/a/b/c
<0x0 0xffffffff 0x10>
"has spaces, and a comma"
none
not found
none
not found
```
:::

## Coding 2 (hard): a poll() event loop

"Most of our daemons are a single-threaded event loop around `poll()` or `epoll`. Here's a simulated
kernel: write the loop." Before coding, say the invariants: never block while something is ready,
sleep exactly until the next event or deadline, read in bounded chunks so one busy descriptor can't
starve the others, and schedule periodic timers from their deadline, not from "now".

:::exercise Simulated poll loop with timers {hard}
Simulate a daemon's event loop with integer time starting at `now = 0`.

**Input** (any order; the program reads everything, then simulates):

- `fd N`: a registered file descriptor.
- `data T FD N`: at time `T`, `N >= 1` bytes become readable on `FD`.
- `hup T FD`: at time `T`, `FD`'s peer hangs up.
- `timer NAME P`: a periodic timer, first deadline `P`, then every `P` (`P >= 1`).
- `oneshot NAME AT`: a one-shot timer with deadline `AT`.
- `chunk C` (default 64): the most bytes one read handler call consumes.
- `cost C` (default 0): each read handler call advances `now` by `C`.
- `end T`: the simulation ends at `T`.

**Delivering events:** every `data`/`hup` event with time `<= now` is applied (in time order, input
order for ties) before each step that needs it. Events for a descriptor that isn't registered (never
was, or already closed) are dropped.

**Each loop iteration:**

1. If `now >= END`, print `t=<now> stop` and finish. Deliver events.
2. If no descriptors are registered and no timers remain, print `t=<now> idle exit` and finish.
3. **poll:** a descriptor is ready if it has unread bytes or a hang-up. If none is ready, let `wake` be
   the earliest of the next deliverable event time (for a registered descriptor) and the earliest timer
   deadline. If `wake >= END`, print `t=<END> stop` and finish. Otherwise set `now = max(now, wake)` and
   deliver events.
4. **Descriptors**, in ascending number: if it has unread bytes, consume `k = min(bytes, chunk)`, print
   `t=<now> read fd=<FD> n=<k>` and add `cost` to `now`. Otherwise, if it has a hang-up, print
   `t=<now> hup fd=<FD>` and unregister it (data is always read before the hang-up is reported).
5. **Timers** whose deadline is `<= now`, ordered by (deadline, name): print `t=<now> timer <NAME>`,
   then ` late=<now - deadline>` if it's late. A one-shot timer is removed. A periodic timer's next
   deadline is `deadline + P`; while that is `<= now`, add `P` again and count a missed period; if any
   were missed, append ` missed=<count>`. Then end the line.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        // TODO: read the fd, data, hup, timer, oneshot, cost, chunk and end lines,
        // then run the simulated poll() loop.
    }
    std::cout << "t=0 stop\n";
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <limits>
#include <map>
#include <sstream>
#include <string>
#include <vector>

using Time = std::int64_t;
constexpr Time NEVER = std::numeric_limits<Time>::max();

struct Event {
    Time t;
    int fd;
    std::int64_t bytes;   // 0 means hang-up
};

struct FdState {
    std::int64_t pending = 0;
    bool hup = false;
};

struct Timer {
    std::string name;
    Time period;   // 0 = one-shot
    Time expiry;
};

class EventLoop {
    std::map<int, FdState> fds_;   // registered descriptors, ascending
    std::vector<Event> events_;    // sorted by time, stable
    std::size_t nextEvent_ = 0;
    std::vector<Timer> timers_;
    Time now_ = 0, end_ = NEVER, cost_ = 0;
    std::int64_t chunk_ = 64;

    // The "kernel" side: deliver everything that happened up to now.
    void deliver() {
        while (nextEvent_ < events_.size() && events_[nextEvent_].t <= now_) {
            const Event& e = events_[nextEvent_++];
            auto it = fds_.find(e.fd);
            if (it == fds_.end()) continue;   // closed or never opened: dropped
            if (e.bytes) it->second.pending += e.bytes;
            else it->second.hup = true;
        }
    }
    bool anyReady() const {
        for (auto& [fd, s] : fds_)
            if (s.pending > 0 || s.hup) return true;
        return false;
    }
    Time nextFdEvent() const {
        for (std::size_t i = nextEvent_; i < events_.size(); ++i)
            if (fds_.count(events_[i].fd)) return events_[i].t;
        return NEVER;
    }
    Time nextDeadline() const {
        Time d = NEVER;
        for (auto& t : timers_) d = std::min(d, t.expiry);
        return d;
    }

public:
    void addFd(int fd) { fds_[fd]; }
    void addEvent(Event e) { events_.push_back(e); }
    void addTimer(Timer t) { timers_.push_back(t); }
    void setEnd(Time t) { end_ = t; }
    void setCost(Time c) { cost_ = c; }
    void setChunk(std::int64_t c) { chunk_ = c; }

    void run() {
        std::stable_sort(events_.begin(), events_.end(), [](const Event& a, const Event& b) { return a.t < b.t; });
        for (;;) {
            if (now_ >= end_) { std::cout << "t=" << now_ << " stop\n"; return; }
            deliver();
            if (fds_.empty() && timers_.empty()) { std::cout << "t=" << now_ << " idle exit\n"; return; }
            // poll(): return at once if something is ready, else sleep until the
            // first fd event or timer deadline.
            if (!anyReady()) {
                Time wake = std::min(nextFdEvent(), nextDeadline());
                if (wake >= end_) { std::cout << "t=" << end_ << " stop\n"; return; }
                now_ = std::max(now_, wake);
                deliver();
            }
            // Dispatch readable / hung-up descriptors in ascending order.
            for (auto it = fds_.begin(); it != fds_.end();) {
                FdState& s = it->second;
                if (s.pending > 0) {
                    std::int64_t k = std::min(s.pending, chunk_);
                    s.pending -= k;
                    std::cout << "t=" << now_ << " read fd=" << it->first << " n=" << k << '\n';
                    now_ += cost_;
                    ++it;
                } else if (s.hup) {
                    std::cout << "t=" << now_ << " hup fd=" << it->first << '\n';
                    it = fds_.erase(it);
                } else {
                    ++it;
                }
            }
            // Expired timers, by (expiry, name).
            std::vector<std::size_t> due;
            for (std::size_t i = 0; i < timers_.size(); ++i)
                if (timers_[i].expiry <= now_) due.push_back(i);
            std::sort(due.begin(), due.end(), [&](std::size_t a, std::size_t b) {
                return timers_[a].expiry != timers_[b].expiry ? timers_[a].expiry < timers_[b].expiry
                                                              : timers_[a].name < timers_[b].name;
            });
            std::vector<bool> remove(timers_.size(), false);
            for (std::size_t i : due) {
                Timer& t = timers_[i];
                std::cout << "t=" << now_ << " timer " << t.name;
                if (now_ > t.expiry) std::cout << " late=" << now_ - t.expiry;
                if (t.period == 0) {
                    remove[i] = true;
                } else {
                    Time next = t.expiry + t.period;   // no drift: based on the deadline
                    std::int64_t missed = 0;
                    while (next <= now_) { next += t.period; ++missed; }
                    if (missed) std::cout << " missed=" << missed;
                    t.expiry = next;
                }
                std::cout << '\n';
            }
            std::vector<Timer> keep;
            for (std::size_t i = 0; i < timers_.size(); ++i)
                if (!remove[i]) keep.push_back(timers_[i]);
            timers_ = keep;
        }
    }
};

int main() {
    EventLoop loop;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "fd") { int fd; std::cin >> fd; loop.addFd(fd); }
        else if (cmd == "data") { Time t; int fd; std::int64_t n; std::cin >> t >> fd >> n; loop.addEvent({t, fd, n}); }
        else if (cmd == "hup") { Time t; int fd; std::cin >> t >> fd; loop.addEvent({t, fd, 0}); }
        else if (cmd == "timer") { std::string n; Time p; std::cin >> n >> p; loop.addTimer({n, p, p}); }
        else if (cmd == "oneshot") { std::string n; Time at; std::cin >> n >> at; loop.addTimer({n, 0, at}); }
        else if (cmd == "end") { Time t; std::cin >> t; loop.setEnd(t); }
        else if (cmd == "cost") { Time c; std::cin >> c; loop.setCost(c); }
        else if (cmd == "chunk") { std::int64_t c; std::cin >> c; loop.setChunk(c); }
    }
    loop.run();
}
```

```hint
Keep descriptors in a `std::map<int, State>` (sorted iteration for free), events sorted with
`std::stable_sort` and an index to the next undelivered one, and timers in a vector you sort per
iteration.
```

```hint
"Ready" means poll returns immediately: don't advance time. When a descriptor has 100 bytes and the chunk
is 64, the first iteration reads 64 and the next one (which doesn't sleep) reads 36. That's
level-triggered behavior.
```

```stdin
fd 3
fd 5
chunk 64
timer heartbeat 100
data 30 5 10
data 30 3 20
data 150 3 100
hup 260 5
end 320
```

```expected
t=30 read fd=3 n=20
t=30 read fd=5 n=10
t=100 timer heartbeat
t=150 read fd=3 n=64
t=150 read fd=3 n=36
t=200 timer heartbeat
t=260 hup fd=5
t=300 timer heartbeat
t=320 stop
```

```stdin
fd 4
fd 7
chunk 16
cost 7
timer ctrl 20
oneshot watchdog 45
data 5 7 40
data 18 4 8
data 60 9 99
hup 70 7
data 72 7 5
end 130
```

```expected hidden
t=5 read fd=7 n=16
t=12 read fd=7 n=16
t=19 read fd=4 n=8
t=26 read fd=7 n=8
t=33 timer ctrl late=13
t=40 timer ctrl
t=45 timer watchdog
t=60 timer ctrl
t=70 hup fd=7
t=80 timer ctrl
t=100 timer ctrl
t=120 timer ctrl
t=130 stop
```

```stdin
fd 6
cost 25
chunk 10
timer fast 10
timer slow 30
data 0 6 35
hup 0 6
oneshot once 10
end 200
```

```expected hidden
t=0 read fd=6 n=10
t=25 timer fast late=15 missed=1
t=25 timer once late=15
t=25 read fd=6 n=10
t=50 timer fast late=20 missed=2
t=50 timer slow late=20
t=50 read fd=6 n=10
t=75 timer fast late=15 missed=1
t=75 timer slow late=15
t=75 read fd=6 n=5
t=100 timer fast late=20 missed=2
t=100 timer slow late=10
t=100 hup fd=6
t=110 timer fast
t=120 timer fast
t=120 timer slow
t=130 timer fast
t=140 timer fast
t=150 timer fast
t=150 timer slow
t=160 timer fast
t=170 timer fast
t=180 timer fast
t=180 timer slow
t=190 timer fast
t=200 stop
```

```stdin
fd 1
data 5 1 3
end 4
```

```expected hidden
t=4 stop
```
:::

Things worth saying out loud: on real Linux, `timerfd` turns timers into descriptors so `poll` handles
them uniformly, and `eventfd` lets another thread wake the loop. The `cost` in the third test is a slow
handler: the timers become late and periods get skipped. That's the argument for keeping handlers
short and moving heavy work to a worker thread.

## Design (12 minutes): a CAN-to-cloud gateway

"Design the software for an embedded Linux gateway in a vehicle or a machine: it reads sensors on two CAN
buses, keeps the latest values and statistics, and sends them to a cloud service over LTE. Connectivity
is intermittent. It must be updatable in the field and run unattended for years."

### Model answer

**Clarifying questions:** CAN bit rates and bus load (how many frames per second)? Classic CAN or CAN
FD? Is there a signal database (a DBC file) that defines how to decode the frames? What latency does the
cloud need (seconds or minutes)? How long must data survive offline? Power: does the gateway lose power
abruptly when the ignition goes off? Security requirements?

**Platform:** a Cortex-A SoC with two CAN controllers (or SPI CAN controllers with kernel drivers), an
LTE modem, eMMC, a hardware watchdog. Linux with SocketCAN: the CAN controllers appear as network
interfaces (`can0`, `can1`) configured with `ip link`, and user space reads frames from raw CAN sockets,
with kernel-side filters so only the needed IDs reach the daemon.

**Processes** (small, separate, supervised by systemd):

- `canreader`: one event loop (`epoll` over both CAN sockets plus a `timerfd`), decodes frames with the
  signal database, updates the latest values and aggregates (min, max, mean per period), and publishes
  a compact batch every N seconds to the uplink through a local IPC channel (a Unix socket).
- `uplink`: an MQTT (or HTTPS) client over TLS with per-device certificates; a **store-and-forward
  queue** on disk with a size limit and a drop-oldest policy, written in batches to limit flash wear;
  exponential backoff with jitter when the network is down.
- `updater`: an A/B (dual rootfs) update agent with signed images and automatic rollback if the new
  image doesn't confirm itself healthy after boot (tools like RAUC, SWUpdate or Mender implement this).
- `health`: collects metrics (bus errors, bus-off events, queue depth, modem signal) and reports them.

**Reliability:** systemd restarts crashed services, and its watchdog support requires each service to
ping it; systemd in turn feeds the hardware watchdog, so a hung system resets. Read-only root filesystem
with a separate writable data partition; journaling filesystem settings chosen for power loss; the
queue file format tolerates a torn last record (checksums per record). Handle CAN bus-off by logging and
letting the controller recover (automatic restart can be configured), without flooding logs.

**Security:** secure boot chain (signed bootloader, kernel, rootfs or dm-verity), TLS with keys in a
secure element or TPM if available, no open debug services in production, minimal packages, and a plan
for CVE updates (the BSP and Yocto layers must be maintained, not frozen).

**Testing:** decode logic unit-tested on the host against recorded CAN logs (candump format); a virtual
CAN interface (`vcan`) for integration tests in CI; replay of real traffic at full bus load to measure
CPU and latency; power-cut testing on real hardware for the queue and update logic.

:::quiz
How do CAN controllers usually appear to user space on Linux?

- [ ] As character devices `/dev/canN` that you `read` byte by byte
- [x] As network interfaces (SocketCAN), configured with `ip link` and accessed through `AF_CAN` sockets
- [ ] Only through `/dev/mem`
- [ ] As USB serial ports

SocketCAN reuses the networking stack: interfaces, sockets, filters, and tools like `candump` and
`cansend` from can-utils. A `vcan` virtual interface lets you test without hardware.
:::

:::quiz
The LTE link is down for a day. What should the uplink's on-disk queue do? (Select all that apply.)

- [x] Have a fixed maximum size with a documented policy (for example drop oldest, or downsample old data) when full
- [x] Write in batches and checksum records, so flash wear stays low and a power cut corrupts at most the last record
- [ ] Grow without limit until the disk is full
- [ ] Write each CAN frame to its own file

A full root or data partition takes down logging, updates and sometimes the whole system. Bounded queues
and per-record checksums are the standard answer.
:::

:::quiz
Why use an A/B (dual partition) update scheme with automatic rollback?

- [ ] It halves the flash needed
- [x] The update writes the inactive partition while the system runs; a power cut can't brick the device, and if the new image fails its health check after reboot, the bootloader falls back to the old one
- [ ] It makes updates download faster
- [ ] It removes the need to sign images

The bootloader tracks a "tries remaining" counter; user space marks the new slot good only after the
services are healthy. Signing is still required.
:::

:::quiz
How does the hardware watchdog usually fit with systemd?

- [ ] Every service writes to `/dev/watchdog` directly
- [x] systemd (PID 1) can open and feed the hardware watchdog, and services use systemd's own watchdog notifications, so a hung service is restarted and a hung system is reset
- [ ] The watchdog is only used during boot
- [ ] Linux doesn't support hardware watchdogs

This layering means one process owns the hardware device, and individual services are monitored
through `WatchdogSec=` and `sd_notify("WATCHDOG=1")`.
:::

### Follow-up questions

**"The CPU usage of `canreader` is 40% at full bus load. How do you investigate?"** Measure with `perf`
(or `perf top`) on the target: likely per-frame syscalls, per-frame allocation or logging. Use kernel CAN
filters, batch reads (`recvmmsg`), avoid `std::string` formatting per frame, and preallocate.

**"How would you make the gateway's time correct when it boots without network?"** An RTC with a backup
battery if the board has one; otherwise mark timestamps as monotonic-relative until NTP (or GNSS, or the
LTE network time) syncs, and convert them later. Never let the clock jump backwards confuse the queue
ordering: use monotonic time for intervals.

**"What lives in the kernel and what in user space here?"** Kernel: CAN controller drivers, SocketCAN,
the modem's network driver, filesystems, the watchdog driver. User space: decoding, aggregation,
buffering, the cloud protocol, updates. Kernel code should be the minimum needed to expose the hardware;
everything with business logic stays in user space, where it's easier to test and crashes are
contained.

## Scorecard

| Area | Strong signal | Weak signal |
| --- | --- | --- |
| Linux fundamentals | Knows user/kernel split, device tree binding, char devices, sysfs | Pokes physical addresses from user space |
| Boot and build | Explains boot stages, sysroots, Yocto vs Buildroot trade-offs | "We just flash an image someone gives us" |
| Real time | Knows what PREEMPT_RT does and doesn't promise; `SCHED_FIFO`, `mlockall` | Thinks `nice` makes things real-time |
| Coding | Clean tokenizer; event loop that never sleeps while ready, deadline-based timers | Busy-waits, drifting timers, one fd starves others |
| Design | Bounded queues, A/B updates, watchdog layering, security, power-cut thinking | Happy path only, unbounded buffers |
| Communication | Separates what they've done from what they've read about | Overclaims kernel experience |

On embedded Linux teams, a mid-level engineer is often the person who can bring up a daemon on a new
board without help: cross-compile it, get it into the image, debug it with `strace` and `gdbserver`, and
explain what systemd is doing to it. Have a story ready about one of those.
