---
title: CAN Bus
summary: How Controller Area Network frames are built, standard and extended identifiers, non-destructive bitwise arbitration where the lowest ID wins, bit stuffing and stuff errors, error confinement and bus-off, and what CAN FD changes.
---

CAN (Controller Area Network) was designed by Bosch for cars in the 1980s and is now everywhere robustness
matters: vehicles, industrial machines (CANopen), trucks (J1939), medical devices, robots. Its defining ideas
are a shared bus with **no master**, messages identified by **what they are** rather than who sends them,
and **arbitration that never destroys a frame**.

## Dominant and recessive

The bus is a differential pair (CAN_H/CAN_L) that behaves like a **wired-AND**: a `0` bit is **dominant**
(actively driven), a `1` is **recessive** (the default when nobody drives). If any node sends dominant, the
bus is dominant. Every transmitter reads back each bit it sends.

## The frame

A classic CAN **data frame** with a standard (11-bit) identifier:

| Field | Bits | Notes |
| --- | --- | --- |
| SOF | 1 | dominant start of frame |
| Identifier | 11 | MSB first; also the **priority** |
| RTR | 1 | 0 = data frame, 1 = remote request |
| IDE | 1 | 0 = standard ID (1 = extended follows) |
| r0 | 1 | reserved, dominant |
| DLC | 4 | data length code, 0 to 8 bytes |
| Data | 0-64 | |
| CRC | 15 | polynomial `0x4599`, over SOF to the end of data |
| CRC delimiter | 1 | recessive |
| ACK slot | 1 | sent recessive; **any receiver** that got the frame right overwrites it dominant |
| ACK delimiter | 1 | recessive |
| EOF | 7 | recessive |

Extended frames (CAN 2.0B) carry a 29-bit identifier: the base 11 bits, then a recessive SRR and IDE bit, then
18 more ID bits. A standard frame beats an extended frame with the same base ID because its RTR/IDE bits are
dominant where the extended frame has recessive SRR/IDE bits.

## Arbitration

When the bus becomes idle, every node with something to send starts at once. During the identifier (and RTR)
each transmitter compares the bit it sent with the bit it reads:

- sent recessive, read dominant: someone with a **lower** ID is also sending. **Lose** arbitration: stop
  transmitting, become a receiver, retry when the bus is idle again;
- otherwise continue.

The node with the **numerically lowest identifier wins**, and its frame continues **undamaged**: no time is
lost to collisions. That is why CAN IDs are assigned by urgency (e.g. 0x050 for brake pressure, 0x700 for
diagnostics), and why schedulability analysis for CAN looks like fixed-priority scheduling with
non-preemptive frames. A data frame beats a remote frame with the same ID (RTR dominant vs recessive). Two
nodes must never send data frames with the same ID: they would both "win" and collide in the data field.

## Bit stuffing

CAN has no clock line; receivers resynchronize on recessive-to-dominant edges. To guarantee edges, the
transmitter inserts a **stuff bit** of the opposite value after **five consecutive identical bits**, from SOF
through the end of the CRC sequence. The stuff bit itself counts towards the next run. Receivers remove
them. Six identical bits in a row inside the stuffed region are a **stuff error**, which is exactly what an
**error frame** uses deliberately: six dominant bits that every node detects.

```text
original:  0 1 1 1 1 1 1 1 0 0 0 0 0 0 1
stuffed:   0 1 1 1 1 1 0 1 1 0 0 0 0 0 1 0 1
                     ^ stuff         ^ stuff
```

Stuffing makes frame length data-dependent: a worst-case 8-byte standard frame grows from 111 to 135 bits
including the inter-frame space, which matters for bus load and latency calculations.

## Errors and fault confinement

Every node keeps a transmit and a receive **error counter** (TEC, REC), incremented on errors (bit, stuff, CRC,
form, ACK errors) and decremented on successes. With either counter at 128 or above, a node becomes **error
passive** (it may no longer send dominant error flags that destroy other frames); with TEC above 255 it goes
**bus off** and stops transmitting until it has seen 128 occurrences of 11 recessive bits. A single faulty
node therefore cannot take the bus down forever.

**CAN FD** (flexible data rate) keeps arbitration at the nominal bit rate, then can switch to a faster bit
rate for the data phase, carries up to 64 data bytes, and uses stronger CRCs (17 or 21 bits) with stuff-bit
counting. CAN XL extends this further for larger payloads.

```cpp run
#include <bitset>
#include <iostream>
#include <vector>

// Bitwise arbitration between standard IDs: the bus is the AND of all transmitted bits.
int main() {
    std::vector<unsigned> ids{0x65A, 0x123, 0x125};
    std::vector<bool> active(ids.size(), true);
    for (int bit = 10; bit >= 0; --bit) {
        unsigned bus = 1;
        for (std::size_t i = 0; i < ids.size(); ++i)
            if (active[i]) bus &= (ids[i] >> bit) & 1;
        for (std::size_t i = 0; i < ids.size(); ++i)
            if (active[i] && ((ids[i] >> bit) & 1) != bus) {
                active[i] = false;
                std::cout << "0x" << std::hex << ids[i] << std::dec << " loses at ID bit " << bit << '\n';
            }
    }
    for (std::size_t i = 0; i < ids.size(); ++i)
        if (active[i]) std::cout << "winner 0x" << std::hex << ids[i] << " = " << std::bitset<11>(ids[i]) << '\n';
}
```

```output
0x65a loses at ID bit 10
0x125 loses at ID bit 2
winner 0x123 = 00100100011
```

:::quiz
Three nodes start transmitting standard data frames with IDs 0x101, 0x0FF and 0x100 at the same time. In
what order are the three frames sent (assuming each loser retries at the next idle)?

- [x] 0x0FF, 0x100, 0x101
- [ ] 0x101, 0x100, 0x0FF
- [ ] 0x100, 0x0FF, 0x101
- [ ] Undefined: the frames collide

Lowest ID first. Arbitration is non-destructive, so the winner's frame goes through intact and the others
simply retry.
:::

:::quiz
How many stuff bits does the transmitter insert into the stuffed region `0000011111` (ten bits)?

- [ ] 0
- [ ] 1
- [x] 2
- [ ] 3

After `00000` a `1` is stuffed. That stuff bit counts as the first bit of the next run, so it plus the
first four original 1s make five 1s, and a `0` is stuffed before the last original `1`:
`00000 1 1111 0 1`, two stuff bits.
:::

:::exercise CAN arbitration rounds {medium}
Simulate bit-level CAN arbitration over several rounds until every queued frame has been sent.

**Input:** lines `NAME ID data|remote` (standard IDs in hex, `0x000` to `0x7FF`). Each line is one frame
waiting to be sent; no two frames have the same ID and type.

**Rules:** in each round, all frames not yet sent compete. The arbitration field is the 11 ID bits (MSB first)
followed by the RTR bit (0 for data, 1 for remote). At each of the 12 bits the bus value is the AND of the bits
sent by the frames still competing; a frame that sent 1 and reads 0 **loses** at that bit. The one remaining
frame wins the round and is sent.

**Output:** for each round, `round R: NAME wins`, followed by the losers in input order as
` (LOSER@B ...)` where `B` is the bit position at which it lost: 10 down to 0 for ID bits, `rtr` for the RTR
bit. If nobody lost, nothing is added. Example: `round 1: brake wins (diag@9 door@rtr)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string name, id, type;
    while (std::cin >> name >> id >> type) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Frame {
    std::string name;
    unsigned bits;        // 11 ID bits then RTR: 12 bits
    bool sent = false;
};

int main() {
    std::vector<Frame> frames;
    std::string name, id, type;
    while (std::cin >> name >> id >> type) {
        unsigned v = std::stoul(id, nullptr, 16);
        frames.push_back({name, (v << 1) | (type == "remote" ? 1u : 0u)});
    }
    for (int round = 1;; ++round) {
        std::vector<int> competing;
        for (int i = 0; i < static_cast<int>(frames.size()); ++i)
            if (!frames[i].sent) competing.push_back(i);
        if (competing.empty()) break;
        std::vector<std::string> lostAt(frames.size());
        std::vector<bool> active(frames.size(), false);
        for (int i : competing) active[i] = true;
        for (int bit = 11; bit >= 0; --bit) {
            unsigned bus = 1;
            for (int i : competing)
                if (active[i]) bus &= (frames[i].bits >> bit) & 1;
            for (int i : competing)
                if (active[i] && ((frames[i].bits >> bit) & 1) != bus) {
                    active[i] = false;
                    lostAt[i] = bit == 0 ? "rtr" : std::to_string(bit - 1);
                }
        }
        int winner = -1;
        for (int i : competing)
            if (active[i]) winner = i;
        frames[winner].sent = true;
        std::cout << "round " << round << ": " << frames[winner].name << " wins";
        std::string losers;
        for (int i : competing)
            if (!lostAt[i].empty()) losers += (losers.empty() ? "" : " ") + frames[i].name + '@' + lostAt[i];
        if (!losers.empty()) std::cout << " (" << losers << ')';
        std::cout << '\n';
    }
}
```

```hint
Pack each frame's arbitration field into one 12-bit number: `(id << 1) | rtr`. Then bit 11 of that number is
ID bit 10, and bit 0 is RTR.
```

```stdin
diag 0x7DF data
brake 0x050 data
door 0x051 data
speed 0x050 remote
```

```expected
round 1: brake wins (diag@10 door@0 speed@rtr)
round 2: speed wins (diag@10 door@0)
round 3: door wins (diag@10)
round 4: diag wins
```

```stdin
only 0x000 remote
```

```expected
round 1: only wins
```

```stdin
a 0x400 data
b 0x3FF data
c 0x3FE remote
d 0x3FE data
```

```expected hidden
round 1: d wins (a@10 b@0 c@rtr)
round 2: c wins (a@10 b@0)
round 3: b wins (a@10)
round 4: a wins
```
:::

:::exercise Bit stuffing and destuffing {hard}
Implement CAN bit stuffing for a transmitter and destuffing with stuff-error detection for a receiver.

**Input:** lines `stuff BITS` or `unstuff BITS` (`BITS` is a non-empty string of `0`/`1`).

**Rules:** while stuffing, after **five** consecutive identical bits (counting stuff bits already inserted) insert
the complementary bit; this includes a stuff bit after the last original bit if it completes a run of five.
While destuffing, after five consecutive identical bits the next bit must be the complement and is removed; if
it is the same value, that is a stuff error at that position (0-based index in the received string). A stuff
bit that is expected but missing because the input ended is **not** an error.

**Output:**

- `stuff`: `STUFFED (+N)` where `N` is the number of stuff bits inserted.
- `unstuff`: `ORIGINAL (-N)`, or `stuff error at bit I`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string op, bits;
    while (std::cin >> op >> bits) {
        std::cout << bits << " (+0)\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string op, bits;
    while (std::cin >> op >> bits) {
        if (op == "stuff") {
            std::string out;
            int run = 0, added = 0;
            char last = 0;
            for (char b : bits) {
                out += b;
                run = b == last ? run + 1 : 1;
                last = b;
                if (run == 5) {
                    char s = b == '0' ? '1' : '0';
                    out += s;
                    ++added;
                    last = s;
                    run = 1;
                }
            }
            std::cout << out << " (+" << added << ")\n";
        } else {
            std::string out;
            int run = 0, removed = 0;
            char last = 0;
            bool error = false;
            for (std::size_t i = 0; i < bits.size(); ++i) {
                char b = bits[i];
                if (run == 5) {                    // this bit must be a stuff bit
                    if (b == last) {
                        std::cout << "stuff error at bit " << i << '\n';
                        error = true;
                        break;
                    }
                    ++removed;
                    last = b;
                    run = 1;
                    continue;
                }
                out += b;
                run = b == last ? run + 1 : 1;
                last = b;
            }
            if (!error) std::cout << out << " (-" << removed << ")\n";
        }
    }
}
```

```hint
Track the current run length and value **on the wire**. When you insert a stuff bit, it becomes the start of
a new run of length 1.
```

```hint
The receiver mirrors the transmitter: after five equal bits on the wire, the next wire bit is the stuff bit.
Check it, drop it, and let it start a new run.
```

```stdin
stuff 011111110000001
unstuff 01111101100000101
stuff 0000011111
unstuff 0000001
```

```expected
01111101100000101 (+2)
011111110000001 (-2)
000001111101 (+2)
stuff error at bit 5
```

```stdin
stuff 00000
stuff 1010101
unstuff 11111
unstuff 000001000001
```

```expected
000001 (+1)
1010101 (+0)
11111 (-0)
0000000000 (-2)
```

```stdin
stuff 0000000000000000
unstuff 0000010000010000010
unstuff 1111110
```

```expected hidden
0000010000010000010 (+3)
0000000000000000 (-3)
stuff error at bit 5
```
:::
