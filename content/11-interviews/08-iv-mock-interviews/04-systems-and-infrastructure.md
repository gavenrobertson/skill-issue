---
title: "Mock Loop: Systems, Embedded and Infrastructure"
summary: A mock loop for embedded, firmware and backend-infrastructure C++ roles - what they probe (bytes on the wire, robustness to bad input, state machines, distributed-systems basics) - with three problems and their follow-ups - a TLV parser and a framed CRC-8 protocol with resync, button debouncing for one and eight inputs, and a consistent-hashing ring with virtual nodes.
---

## What this loop probes

"Systems" C++ roles cover a wide band: firmware on a microcontroller, drivers, storage engines, network
services, the infrastructure under a cloud product. The loops share a flavour:

- **Bytes, not objects.** Parse a wire format, pack a header, handle endianness, compute a checksum. The
  interviewer watches for out-of-bounds reads on short input and for signed `char` surprises.
- **Robustness.** Input can be truncated, corrupted or hostile. A good answer states what happens on every
  bad path and never reads past the end of a buffer.
- **State machines over time.** Debouncing, timeouts, retries, protocol states: the code is a loop over
  events with a small explicit state.
- **Distributed basics** (infrastructure roles). Sharding, consistent hashing, replication, idempotent
  retries: often as a coding problem that grows into a design discussion.
- **C++ for constrained environments.** No exceptions or heap in some firmware codebases; `volatile` for
  memory-mapped registers; `constexpr` tables; fixed-width types.

Simulate it: **25 minutes per problem plus follow-up.** Before coding, list the malformed inputs you will
handle: interviewers in this loop often ask for that list explicitly.

## Round 1: a wire format

:::exercise TLV records {easy}
A byte stream is a sequence of **TLV** records: one byte **type**, one byte **length** `L`, then `L` bytes of
**value**. Decode it.

**Input:** the stream as whitespace-separated two-digit hex bytes (for example `01 03 41 42 43`), at most
10 000 bytes.

**Output:** one line per record: `type T len L value V`, with `T` and `L` in decimal and `V` the value bytes
as uppercase hex without spaces (or `-` when `L = 0`). If the stream ends in the middle of a record
(including in the middle of its header), print `truncated` and stop.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    std::vector<int> bytes;
    unsigned x;
    while (std::cin >> std::hex >> x) bytes.push_back(static_cast<int>(x));
    for (std::size_t i = 0; i + 1 < bytes.size(); i += 2 + bytes[i + 1])
        std::cout << "type " << bytes[i] << " len " << bytes[i + 1] << " value -\n";
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <vector>

int main() {
    std::vector<std::uint8_t> bytes;
    unsigned x;
    while (std::cin >> std::hex >> x) bytes.push_back(static_cast<std::uint8_t>(x));
    std::size_t i = 0;
    while (i < bytes.size()) {
        if (bytes.size() - i < 2) {                       // header incomplete
            std::cout << "truncated\n";
            return 0;
        }
        unsigned type = bytes[i], len = bytes[i + 1];
        if (bytes.size() - i - 2 < len) {                 // value incomplete: never read past the end
            std::cout << "truncated\n";
            return 0;
        }
        std::cout << "type " << type << " len " << len << " value ";
        if (len == 0) std::cout << '-';
        for (unsigned k = 0; k < len; ++k) {
            char buf[3];
            std::snprintf(buf, sizeof buf, "%02X", bytes[i + 2 + k]);
            std::cout << buf;
        }
        std::cout << '\n';
        i += 2 + len;
    }
}
```

```hint
Check that the header fits **before** reading the length, and that the value fits before reading it. Write
the comparison as `size - i - 2 < len` (after checking `size - i >= 2`) so no unsigned subtraction can
wrap.
```

```hint
Store bytes as `std::uint8_t` (or `unsigned char`): plain `char` may be signed, and a byte like `0xF0`
would print as a negative number.
```

```stdin
01 03 41 42 43 02 00 FF 01 F0
```

```expected
type 1 len 3 value 414243
type 2 len 0 value -
type 255 len 1 value F0
```

```stdin
07 02 AA
```

```expected hidden
truncated
```

```stdin
10 01 00 10
```

```expected hidden
type 16 len 1 value 00
truncated
```
:::

:::exercise Follow-up: framing, CRC-8 and resync {hard}
"On a serial line, bytes get corrupted and dropped. Add framing and a checksum, and recover after errors."

Each frame is now `7E TYPE LEN VALUE... CRC`, where `CRC` is CRC-8 (polynomial `0x07`, initial value `0`,
no reflection, no final XOR) computed over `TYPE`, `LEN` and the value bytes. Process the stream with a
cursor at position `i`:

1. If the byte at `i` is not `7E`, skip it and count it as **skipped**.
2. At a `7E`: first, if any bytes were skipped since the last output line, print `skipped N` and reset the
   count. Then, if the whole frame (header, value and CRC) does not fit in the remaining input, print
   `truncated` and advance `i` by one. If the CRC does not match, print `bad crc` and advance by one (so
   a `7E` inside the corrupt frame can start the next frame). Otherwise print the record as in the previous
   exercise and move past the frame.
3. At the end of input, print `skipped N` if the count is non-zero.

CRC-8 step, for each byte `b`: `crc ^= b`, then eight times: if the top bit is set,
`crc = (crc << 1) ^ 0x07`, else `crc <<= 1` (keeping 8 bits).

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    std::vector<std::uint8_t> bytes;
    unsigned x;
    while (std::cin >> std::hex >> x) bytes.push_back(static_cast<std::uint8_t>(x));
    std::cout << "skipped " << bytes.size() << '\n';
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <vector>

std::uint8_t crc8(const std::uint8_t* p, std::size_t n) {
    std::uint8_t crc = 0;
    for (std::size_t i = 0; i < n; ++i) {
        crc ^= p[i];
        for (int k = 0; k < 8; ++k)
            crc = static_cast<std::uint8_t>((crc & 0x80) ? (crc << 1) ^ 0x07 : crc << 1);
    }
    return crc;
}

int main() {
    std::vector<std::uint8_t> bytes;
    unsigned x;
    while (std::cin >> std::hex >> x) bytes.push_back(static_cast<std::uint8_t>(x));
    std::size_t i = 0, skipped = 0;
    auto flushSkipped = [&] {
        if (skipped) std::cout << "skipped " << skipped << '\n';
        skipped = 0;
    };
    while (i < bytes.size()) {
        if (bytes[i] != 0x7E) {
            ++skipped;
            ++i;
            continue;
        }
        flushSkipped();
        std::size_t left = bytes.size() - i;
        if (left < 4 || left < 4u + bytes[i + 2]) {          // 7E, type, len, crc + value
            std::cout << "truncated\n";
            ++i;
            continue;
        }
        unsigned type = bytes[i + 1], len = bytes[i + 2];
        if (crc8(&bytes[i + 1], 2 + len) != bytes[i + 3 + len]) {
            std::cout << "bad crc\n";
            ++i;
            continue;
        }
        std::cout << "type " << type << " len " << len << " value ";
        if (len == 0) std::cout << '-';
        for (unsigned k = 0; k < len; ++k) {
            char buf[3];
            std::snprintf(buf, sizeof buf, "%02X", bytes[i + 3 + k]);
            std::cout << buf;
        }
        std::cout << '\n';
        i += 4 + len;
    }
    flushSkipped();
}
```

```hint
A frame with `L` value bytes occupies `4 + L` bytes. Check `left >= 4` before reading `LEN` (which is at
`i + 2`), then `left >= 4 + L`.
```

```hint
Advancing by **one** byte after a failure, not by the claimed frame length, is the point of resync: a
corrupted `LEN` byte would otherwise make you jump over good frames.
```

```stdin
00 13 7E 01 03 41 42 43 0A 7E 03 02 10 20 A4 7E 02 00 2A 55 7E 05 02 7E 01 EB 7E 09 05 01
```

```expected
skipped 2
type 1 len 3 value 414243
bad crc
skipped 5
type 2 len 0 value -
skipped 1
type 5 len 2 value 7E01
truncated
skipped 3
```

```stdin
7E 07 01 AA 5C 7E 7E 07 01 AA 5C
```

```expected hidden
type 7 len 1 value AA
truncated
type 7 len 1 value AA
```

```stdin
7E 09 04 7E 02 03 04 0A 7E 04 01 FF 4D
```

```expected hidden
bad crc
skipped 2
bad crc
skipped 4
type 4 len 1 value FF
```
:::

## Round 2: a state machine over time

:::exercise Debounce a button {easy}
A mechanical button bounces: its raw reading flickers for a few milliseconds when pressed or released. The
firmware samples it and reports a **debounced** state that changes only after the raw reading has held a
new value for at least `D` milliseconds.

**Input:** `D`, then samples `t v` (time in ms, strictly increasing; `v` is `0` or `1`). The raw reading
keeps its value between samples. Before the first sample, the raw reading and the debounced state are `0`
and the raw value is considered to have been `0` since forever.

**Rule:** at each sample, if `v` differs from the current raw value, the raw value becomes `v` and its
**since** time becomes `t`. Then, if the raw value differs from the debounced state and
`t - since >= D`, the debounced state takes the raw value and you print `t press` (became `1`) or
`t release` (became `0`).

```cpp starter
#include <iostream>

int main() {
    long long d, t;
    int v, last = 0;
    std::cin >> d;
    while (std::cin >> t >> v) {
        if (v != last) std::cout << t << (v ? " press" : " release") << '\n';
        last = v;
    }
}
```

```cpp solution
#include <iostream>

int main() {
    long long d, t, since = 0;
    int v, raw = 0, stable = 0;
    std::cin >> d;
    while (std::cin >> t >> v) {
        if (v != raw) {
            raw = v;
            since = t;
        }
        if (raw != stable && t - since >= d) {
            stable = raw;
            std::cout << t << (stable ? " press" : " release") << '\n';
        }
    }
}
```

```hint
Two pieces of state beyond the debounced output: the current raw value and the time it last changed. A
bounce resets `since`, so the clock restarts.
```

```stdin
10
0 0
3 1
5 0
6 1
12 1
16 1
30 0
35 1
36 0
41 0
46 0
```

```expected
16 press
46 release
```

```stdin
0
1 1
2 1
3 0
```

```expected hidden
1 press
3 release
```
:::

:::exercise Follow-up: eight buttons from one port {medium}
"The buttons are wired to one 8-bit GPIO port. Debounce all eight independently from a single read of the
port per sample."

**Input:** `D`, then samples `t mask`, where bit `k` of `mask` (0 to 255, decimal) is the raw reading of
button `k`. Same rules per button.

**Output:** every debounced change as `t button K press|release`, ordered by time and, within one sample, by
button number.

```cpp starter
#include <iostream>

int main() {
    long long d, t, since = 0;
    int mask, raw = 0, stable = 0;
    std::cin >> d;
    while (std::cin >> t >> mask) {
        int v = mask & 1;   // TODO: only button 0 is handled
        if (v != raw) {
            raw = v;
            since = t;
        }
        if (raw != stable && t - since >= d) {
            stable = raw;
            std::cout << t << " button 0" << (stable ? " press" : " release") << '\n';
        }
    }
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <iostream>

int main() {
    long long d, t;
    unsigned mask;
    std::cin >> d;
    std::uint8_t raw = 0, stable = 0;
    std::array<long long, 8> since{};
    while (std::cin >> t >> mask) {
        std::uint8_t now = static_cast<std::uint8_t>(mask);
        std::uint8_t changed = now ^ raw;         // buttons whose raw reading flipped this sample
        for (int k = 0; k < 8; ++k)
            if (changed >> k & 1) since[k] = t;
        raw = now;
        std::uint8_t pending = raw ^ stable;      // raw disagrees with the debounced state
        for (int k = 0; k < 8; ++k) {
            if ((pending >> k & 1) && t - since[k] >= d) {
                stable ^= static_cast<std::uint8_t>(1u << k);
                std::cout << t << " button " << k << ((stable >> k & 1) ? " press" : " release") << '\n';
            }
        }
    }
}
```

```hint
Keep `raw` and `stable` as 8-bit masks and a `since` time per button. `now ^ raw` is the set of buttons
that bounced this sample; `raw ^ stable` is the set waiting to be confirmed.
```

```hint
Real firmware often uses the "vertical counter" trick (two or three bit-planes forming a per-button counter
updated with bitwise logic) to debounce eight buttons in a handful of instructions. Mention it; you don't
need it here.
```

```stdin
5
0 0
1 3
2 1
7 1
8 3
13 3
20 2
25 2
```

```expected
7 button 0 press
13 button 1 press
25 button 0 release
```

```stdin
0
1 255
2 0
```

```expected hidden
1 button 0 press
1 button 1 press
1 button 2 press
1 button 3 press
1 button 4 press
1 button 5 press
1 button 6 press
1 button 7 press
2 button 0 release
2 button 1 release
2 button 2 release
2 button 3 release
2 button 4 release
2 button 5 release
2 button 6 release
2 button 7 release
```
:::

:::quiz
A firmware engineer reads a hardware status register in a loop:
`while (*reinterpret_cast<std::uint32_t*>(0x40020010) & 1) {}`. With optimization on, the loop never
exits. What is the fix?

- [ ] Make the loop variable `std::atomic`
- [x] Access the register through a `volatile std::uint32_t*`, so every read is a real load
- [ ] Add `-O0` for that file
- [ ] Use `std::launder`

`volatile` tells the compiler each access is an observable side effect (the hardware can change the value),
so it must not cache the load. It is the right tool for memory-mapped I/O and the **wrong** tool for
inter-thread synchronization, which needs atomics.
:::

## Round 3: sharding

:::exercise Consistent hashing ring {medium}
A cache cluster assigns keys to servers with a **consistent-hashing ring**. Every server is placed on a
ring of 64-bit positions at `hash(name)`. A key goes to the first server at or after `hash(key)`
clockwise, wrapping around past the largest position.

`hash` is 64-bit FNV-1a followed by a mixing step. FNV-1a: start with `h = 14695981039346656037`, and for
each byte `b` of the string, `h = (h ^ b) * 1099511628211` (mod `2^64`). Then apply MurmurHash3's `fmix64`
finalizer: `h ^= h >> 33; h *= 0xff51afd7ed558ccd; h ^= h >> 33; h *= 0xc4ceb9fe1a85ec53; h ^= h >> 33;`.
(Plain FNV-1a puts strings that differ only in their last character close together, which would make
the ring badly unbalanced.)

**Commands** (one per line):

- `add NAME`: add a server (ignored if already present)
- `remove NAME`: remove it (ignored if absent)
- `get KEY`: print the server for `KEY`, or `none` if there are no servers

If two servers land on the same position, the one with the smaller name comes first on the ring.

```cpp starter
#include <iostream>
#include <set>
#include <string>

int main() {
    std::set<std::string> servers;
    std::string cmd, arg;
    while (std::cin >> cmd >> arg) {
        if (cmd == "add") servers.insert(arg);
        else if (cmd == "remove") servers.erase(arg);
        else std::cout << (servers.empty() ? "none" : *servers.begin()) << '\n';
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <set>
#include <string>
#include <utility>

std::uint64_t ringHash(const std::string& s) {
    std::uint64_t h = 14695981039346656037ull;
    for (unsigned char c : s) {
        h ^= c;
        h *= 1099511628211ull;
    }
    h ^= h >> 33;                    // fmix64: spread similar strings across the ring
    h *= 0xff51afd7ed558ccdull;
    h ^= h >> 33;
    h *= 0xc4ceb9fe1a85ec53ull;
    h ^= h >> 33;
    return h;
}

int main() {
    std::set<std::pair<std::uint64_t, std::string>> ring;   // ordered by position, then name
    std::string cmd, arg;
    while (std::cin >> cmd >> arg) {
        if (cmd == "add") {
            ring.insert({ringHash(arg), arg});
        } else if (cmd == "remove") {
            ring.erase({ringHash(arg), arg});
        } else if (ring.empty()) {
            std::cout << "none\n";
        } else {
            auto it = ring.lower_bound({ringHash(arg), std::string()});   // first position >= hash(key)
            if (it == ring.end()) it = ring.begin();                     // wrap around
            std::cout << it->second << '\n';
        }
    }
}
```

```hint
An ordered container keyed by `(position, name)` is the ring. `lower_bound({hash(key), ""})` finds the first
server at or after the key's position; `end()` means wrap to `begin()`.
```

```hint
Hash bytes as `unsigned char`: with a signed `char`, a non-ASCII byte would be sign-extended before the
XOR.
```

```stdin
get k1
add alpha
add beta
add gamma
get user:1
get user:2
get user:3
get user:4
remove beta
get user:1
get user:2
get user:3
get user:4
```

```expected
none
gamma
gamma
alpha
alpha
gamma
gamma
alpha
alpha
```

```stdin
add a
add b
add c
add d
get x
get y
get z
remove a
remove a
remove c
get x
get y
get z
remove b
remove d
get x
```

```expected hidden
b
b
d
b
b
d
none
```
:::

:::exercise Follow-up: virtual nodes and balance {medium}
"With three servers the load is lopsided. Fix that, and show me the distribution."

Each server now owns `V` positions on the ring: `hash(NAME + "#" + i)` for `i = 0 .. V-1` (so server
`alpha` with `V = 2` sits at `hash("alpha#0")` and `hash("alpha#1")`). Ties on a position go to the smaller
name, as before.

**Input:** `V` on the first line, then the commands from before plus:

- `stats K`: assign the keys `k0`, `k1`, ..., `k{K-1}` (`K <= 10^5`) and print one line `NAME COUNT` per
  server in name order (servers with zero keys included), or `none` if there are no servers.

```cpp starter
#include <cstdint>
#include <iostream>
#include <set>
#include <string>
#include <utility>

std::uint64_t ringHash(const std::string& s) {
    std::uint64_t h = 14695981039346656037ull;
    for (unsigned char c : s) {
        h ^= c;
        h *= 1099511628211ull;
    }
    h ^= h >> 33;                    // fmix64: spread similar strings across the ring
    h *= 0xff51afd7ed558ccdull;
    h ^= h >> 33;
    h *= 0xc4ceb9fe1a85ec53ull;
    h ^= h >> 33;
    return h;
}

int main() {
    int v;
    std::cin >> v;
    std::set<std::pair<std::uint64_t, std::string>> ring;
    std::string cmd, arg;
    while (std::cin >> cmd >> arg) {
        if (cmd == "add") ring.insert({ringHash(arg), arg});         // TODO: virtual nodes
        else if (cmd == "remove") ring.erase({ringHash(arg), arg});
        else if (cmd == "get") {
            if (ring.empty()) { std::cout << "none\n"; continue; }
            auto it = ring.lower_bound({ringHash(arg), std::string()});
            if (it == ring.end()) it = ring.begin();
            std::cout << it->second << '\n';
        }
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <utility>

std::uint64_t ringHash(const std::string& s) {
    std::uint64_t h = 14695981039346656037ull;
    for (unsigned char c : s) {
        h ^= c;
        h *= 1099511628211ull;
    }
    h ^= h >> 33;                    // fmix64: spread similar strings across the ring
    h *= 0xff51afd7ed558ccdull;
    h ^= h >> 33;
    h *= 0xc4ceb9fe1a85ec53ull;
    h ^= h >> 33;
    return h;
}

std::set<std::pair<std::uint64_t, std::string>> ring;
std::set<std::string> servers;

const std::string* owner(const std::string& key) {
    if (ring.empty()) return nullptr;
    auto it = ring.lower_bound({ringHash(key), std::string()});
    if (it == ring.end()) it = ring.begin();
    return &it->second;
}

int main() {
    int v;
    std::cin >> v;
    std::string cmd, arg;
    while (std::cin >> cmd >> arg) {
        if (cmd == "add" || cmd == "remove") {
            bool add = cmd == "add";
            if (add == (servers.count(arg) > 0)) continue;   // already present / already absent
            if (add) servers.insert(arg);
            else servers.erase(arg);
            for (int i = 0; i < v; ++i) {
                std::pair<std::uint64_t, std::string> point{ringHash(arg + "#" + std::to_string(i)), arg};
                if (add) ring.insert(point);
                else ring.erase(point);
            }
        } else if (cmd == "get") {
            const std::string* s = owner(arg);
            std::cout << (s ? *s : "none") << '\n';
        } else if (cmd == "stats") {
            if (servers.empty()) {
                std::cout << "none\n";
                continue;
            }
            std::map<std::string, int> count;
            for (const auto& s : servers) count[s] = 0;
            int k = std::stoi(arg);
            for (int i = 0; i < k; ++i) ++count[*owner("k" + std::to_string(i))];
            for (const auto& [name, c] : count) std::cout << name << ' ' << c << '\n';
        }
    }
}
```

```hint
The ring holds `V` entries per server; keep a separate set of server names so `add`/`remove` stay
idempotent and `stats` can list servers that received nothing.
```

```hint
Discussion points the interviewer wants: with `n` servers and `V` virtual nodes each, the load imbalance
shrinks roughly like `1 / sqrt(V)`; adding a server moves only about `1 / (n + 1)` of the keys; and
weighted servers simply get more virtual nodes.
```

```stdin
1
add alpha
add beta
add gamma
stats 1000
get user:1
```

```expected
alpha 973
beta 9
gamma 18
alpha
```

```stdin
100
stats 5
add alpha
add beta
add gamma
stats 30000
remove beta
stats 30000
get user:1
```

```expected
none
alpha 10066
beta 9216
gamma 10718
alpha 14618
gamma 15382
gamma
```

```stdin
50
add s1
add s2
add s3
add s4
add s1
stats 20000
remove s3
remove s3
stats 20000
```

```expected hidden
s1 5340
s2 5493
s3 4547
s4 4620
s1 6692
s2 7101
s4 6207
```
:::

:::quiz
A candidate defines a wire header as `struct Header { std::uint8_t type; std::uint32_t length; std::uint16_t crc; };`
and plans to `memcpy` it straight onto the socket. On x86-64 Linux (LP64), what is `sizeof(Header)`, and
what is the bigger problem?

- [ ] 7, and nothing is wrong
- [ ] 8, and the only problem is endianness
- [x] 12, because of padding after `type` and at the end, and the padding bytes plus host byte order become
  part of the protocol
- [ ] 16, because structs are aligned to 8

`type` at 0, three padding bytes, `length` at 4, `crc` at 8, two tail-padding bytes: 12. Serialize field by
field into a byte buffer in an explicit byte order instead (or use `#pragma pack` knowingly and convert
endianness), and never send uninitialized padding bytes.
:::
