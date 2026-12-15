---
title: Parsing and State Machines
summary: Day 25 - the "model this device" and "parse this stream" questions - traffic light, vending machine and elevator state machines, a byte-at-a-time AT-command parser, an NMEA sentence parser with its XOR checksum, a key debouncer and run-length encoding - and how to structure each so it survives bad input.
---

The second family of embedded coding questions is about **behavior over time**: a device that reacts
to events, or a parser that receives bytes one at a time from an interrupt. The interviewer wants to see
an explicit state machine (not a nest of flags), bounded buffers, and a plan for every malformed input.

## How to approach these

1. **List the states and events first**, on the whiteboard, before any code. A table of
   *state x event -> action, next state* is the clearest answer and lets the interviewer agree with your
   model before you code it.
2. **Ask about bad input and timing:** what if the line is too long, a byte is corrupted, two events
   arrive at once, the button bounces? What happens on power-up?
3. **Choose the implementation:** an `enum class` state plus a `switch` for small machines; a table of
   function pointers or a `transition[state][event]` array for large ones; the state pattern (classes)
   only if states carry a lot of behavior.
4. **Keep the ISR short:** the interrupt pushes the byte or the event into a ring buffer; the state
   machine runs in the main loop or a task.
5. **Test the transitions out loud:** walk the happy path, then one illegal event in each state.

Go deeper: [Embedded state machines](#/learn/rt-reliability-safety-and-production/embedded-state-machines),
[Protocol state machines](#/learn/rt-communication-protocols/protocol-state-machines).

## Device state machines

**Traffic light:** states `Red`, `Green`, `Yellow` with durations, a tick event, and usually a
pedestrian button and a fault mode (flashing). Follow-ups: "add a pedestrian request" (latch it, act on it
only in the right state), "what does it do at power-up?" (start in a safe state: red, or flashing).

**Vending machine:** states `Idle`, `Collecting`, `Dispensing`; events `coin`, `select`, `refund`,
`sold out`. The traps are change-making, an invalid coin, selecting with too little credit, and refunding
in the middle.

**Elevator:** states `Idle`, `MovingUp`, `MovingDown`, `DoorsOpen`; the interesting part is the request
scheduling (the "SCAN" policy: keep going in the current direction while there are requests ahead, then
reverse). Interviewers usually want the state diagram and the data structure for pending requests (a
bitmask of floors per direction) more than code.

```cpp
enum class Light { Red, Green, Yellow, Flashing };

Light next(Light s) {
    switch (s) {
    case Light::Red:      return Light::Green;
    case Light::Green:    return Light::Yellow;
    case Light::Yellow:   return Light::Red;
    case Light::Flashing: return Light::Flashing;   // only a reset leaves it
    }
    return Light::Flashing;                          // unreachable; fail safe
}
```

With `-Wall`, a `switch` over an `enum class` without a `default:` warns when you forget a state: a
reason to leave the `default` out and handle the impossible case after the switch.

## Byte-stream parsers

A UART delivers one byte at a time. The parser is a state machine that consumes a byte and returns
"nothing yet", "complete message" or "error", with:

- a **fixed buffer** and an explicit check for overflow (discard until the next terminator, then report
  an error, never write past the end);
- a **resynchronization** rule (wait for the next `$`, `\r` or frame start);
- **no `strtok`** (it modifies the buffer and keeps hidden static state, so it's not reentrant), and no
  `sscanf` if code size matters; parse fields by hand.

**AT commands:** lines like `AT+BAUD=115200\r`. The parser collects a line up to `\r`, then dispatches on
the command name and the suffix: `=value` sets, `?` queries, nothing executes. Replies are `OK`, `ERROR`
or `+NAME: value`.

**NMEA 0183** (GPS): `$GPGGA,123519,4807.038,N,...*47\r\n`. The checksum is the **XOR of every character
between `$` and `*`** (exclusive), written as two hex digits. Fields are comma-separated and **can be
empty** (`,,`), which breaks naive `strtok`-based parsing because it skips empty fields.

## Debouncing

A mechanical contact bounces for roughly 1-20 ms. Two standard answers:

- **Counter / integrator:** sample every 1-5 ms from a timer; accept a new level only after it has been
  seen for `N` consecutive samples.
- **Shift register:** shift each sample into a byte; the state is pressed when the byte is `0xFF`,
  released at `0x00`.

The wrong answer is debouncing inside the GPIO edge interrupt: a bouncing contact fires dozens of
interrupts, and `delay()` in an ISR blocks everything. Use the edge interrupt only to wake up and start
sampling. Go deeper: [Debouncing inputs](#/learn/rt-interrupts-and-drivers/debouncing-inputs).

## Run-length encoding

Encode runs of equal bytes as (count, value) pairs. The questions: what is the **maximum run** a count
can represent (split longer runs), what is the **worst case** (no runs: the output doubles), and how does
the decoder handle **malformed input** (an odd number of bytes, a zero count, output buffer too small).

## Interview answers

**"How would you structure firmware for a vending machine?"**
"As an explicit state machine. I'd draw the states, Idle, Collecting and Dispensing, and the events,
coin, select, refund and timeout, as a table, then implement it as an `enum class` and a `switch` in a
function that takes one event. The coin acceptor ISR and the keypad only post events into a queue; the
state machine runs in the main loop, so it's never re-entered and it's easy to unit test on a PC by
feeding it event sequences."

**"Write a parser for commands arriving over UART."**
"The ISR pushes bytes into a ring buffer. The parser pulls bytes and appends them to a fixed line buffer
until it sees the terminator. If the line overflows, it sets a flag, drops bytes until the terminator, and
replies `ERROR` instead of writing past the buffer. On a complete line it splits the command name and the
argument by hand, validates the argument range, and dispatches through a table of handlers. No `strtok`,
because it's not reentrant and it can't see empty fields."

**"How do you debounce a button?"**
"Sample it from a periodic timer, every millisecond or so, and only accept a new level after it's been
stable for, say, 5-20 ms of consecutive samples. Not in the edge interrupt, because bounce generates a
burst of interrupts; at most I'd use the edge to wake up from sleep."

## Quizzes

:::quiz
Why do embedded engineers prefer an explicit state variable over a set of boolean flags
(`isMoving`, `doorOpen`, `goingUp`)?

- [ ] Booleans use more RAM
- [x] Flags allow impossible combinations (moving with the door open) and make transitions implicit
- [ ] `switch` statements are faster than `if`s
- [ ] The compiler can't optimize booleans

Three flags give eight combinations, several of them illegal. One `enum class` state makes the legal
states explicit and every transition visible in one place.
:::

:::quiz
Where should the state machine for a UART command parser run?

- [ ] Entirely inside the UART receive ISR, including executing commands
- [x] In the main loop or a task, fed by a ring buffer the ISR fills
- [ ] In the hard fault handler
- [ ] In a separate thread with a mutex per byte

Keep the ISR short: store the byte and return. Executing commands (which may write flash or print
replies) in the ISR blocks other interrupts and makes the parser hard to test.
:::

:::quiz
What is the NMEA checksum computed over?

- [ ] Every byte of the sentence including `$` and `*`
- [x] The XOR of every character strictly between `$` and `*`
- [ ] The sum of all bytes modulo 256
- [ ] A CRC-16 of the fields

For `$GPGGA,...*47`, XOR every character from `G` up to the character before `*`. The result is written
as two hex digits after `*`.
:::

:::quiz
Why is `strtok` a poor choice for splitting NMEA fields?

- [ ] It's too slow
- [x] It skips empty fields (`,,` is treated as one delimiter), modifies the buffer and isn't reentrant
- [ ] It doesn't compile in C++
- [ ] It only splits on spaces

NMEA sentences routinely have empty fields. `strtok` merges adjacent delimiters, so every later field
shifts by one. It also keeps hidden static state, a problem if an ISR or another task parses too.
:::

:::quiz
A line parser has a 32-byte buffer and a 40-byte line arrives. What is the right behavior?

- [ ] Keep writing; the next variables in memory are unused
- [ ] Reset the device
- [x] Stop storing, discard bytes until the terminator, then report an error for that line
- [ ] Execute the first 32 bytes as a command

Writing past the buffer is the classic memory corruption bug. Truncating and executing is dangerous (a
cut-off number is still a valid number). Discard and resynchronize on the terminator.
:::

:::quiz
Roughly how long does a typical mechanical switch bounce?

- [ ] A few nanoseconds
- [ ] A few microseconds
- [x] About 1 to 20 milliseconds
- [ ] About one second

Bounce times of a few milliseconds are typical; cheap or worn switches can be worse. Debounce windows of
10-50 ms are common, short enough that a human doesn't notice.
:::

:::quiz
Why is debouncing with `delay(20)` inside the GPIO edge ISR a bad idea?

- [ ] ISRs can't call functions
- [x] Bouncing fires many interrupts, and blocking in an ISR delays every other interrupt and task
- [ ] It debounces too well
- [ ] The edge interrupt doesn't fire on bounces

Each bounce edge can re-trigger the interrupt, and 20 ms in an ISR can make UART bytes overflow and
miss deadlines. Sample from a periodic timer instead.
:::

:::quiz
A shift-register debouncer does `history = (history << 1) | sample;` every 2 ms with `uint8_t history`.
When does it report "pressed" (active high)?

- [ ] On the first 1 sample
- [x] When `history == 0xFF`: eight consecutive 1 samples, about 16 ms
- [ ] When `history > 0x80`
- [ ] When any bit is set

Eight consecutive samples at 2 ms each: the level has been stable for 16 ms. Released at `0x00`. Any other
value means it's still bouncing.
:::

:::quiz
What is the worst-case output size of RLE with (count, value) byte pairs on `n` input bytes?

- [ ] `n`
- [x] `2n`
- [ ] `n / 2`
- [ ] `n + 1`

If no two neighbors are equal, every byte becomes a pair. That's why real formats (PackBits) also have a
"literal run" code. Always size the output buffer for the worst case or check its bound.
:::

:::quiz
In a `switch` over an `enum class State`, why might you deliberately omit `default:`?

- [ ] `default` is not allowed with `enum class`
- [x] Without it, `-Wall` (`-Wswitch`) warns when a newly added state isn't handled
- [ ] It makes the switch faster
- [ ] `default` would catch valid states

With a `default`, adding a state silently falls into it. Without one, the compiler lists every unhandled
enumerator. Handle "impossible" values after the switch (for example, go to a safe state).
:::

:::quiz
The traffic light receives a pedestrian button press while it is red. What should a good design do?

- [ ] Ignore it forever
- [ ] Switch to green immediately
- [x] Latch the request and act on it when the cycle reaches the state where it applies
- [ ] Reset the controller

Events that arrive in a state where they can't be handled yet are latched (a flag or a queue) and
consumed later. Dropping them loses user input; acting immediately breaks the safety sequence.
:::

:::quiz
An elevator controller uses the "SCAN" policy. Moving up at floor 3, there are requests for floors 1
and 6. Where does it go next?

- [ ] Floor 1, because it's closer to the start
- [x] Floor 6, continuing in the current direction, then down to 1
- [ ] Back to floor 0 first
- [ ] Whichever request came first

SCAN (the elevator algorithm) keeps going in the current direction while requests exist ahead of it,
then reverses. It avoids starving far floors and is easy to state as a state machine with a request
bitmask per direction.
:::

:::quiz
Which representation scales best for a protocol state machine with 12 states and 15 events?

- [ ] Nested `if`/`else` on boolean flags
- [x] A transition table `next[state][event]` (plus an action table or function pointers)
- [ ] One function per event containing a switch over states, duplicated in each
- [ ] `goto` labels per state

A table makes every transition visible and reviewable, keeps illegal transitions explicit (an error
entry), and can live in flash as `const` data. Switches are fine for small machines.
:::

## Exercises

:::exercise Traffic light controller {easy}
Model a traffic light with `enum class Light { Red, Green, Yellow, Flashing }` and a `switch`:

- Durations in ticks: `Red` 3, `Green` 4, `Yellow` 1. Start in `Red` with its full duration remaining.
- `tick`: decrement the remaining time; when it reaches 0, move to the next state (`Red -> Green ->
  Yellow -> Red`) with that state's full duration. Print the state after the tick.
- `button` (pedestrian request): if the light is `Green` with more than 1 tick remaining, set the
  remaining time to 1. Otherwise ignore it. Print nothing.
- `fault`: go to `Flashing` (ticks keep it there). Print nothing.
- `reset`: from `Flashing` only, go to `Red` with full duration. Print nothing.

**Input:** one event per line. **Output:** for each `tick`, the state name in uppercase.

```cpp starter
#include <iostream>
#include <string>

enum class Light { Red, Green, Yellow, Flashing };

const char* name(Light l) {
    switch (l) {
    case Light::Red: return "RED";
    case Light::Green: return "GREEN";
    case Light::Yellow: return "YELLOW";
    case Light::Flashing: return "FLASHING";
    }
    return "?";
}

int main() {
    Light s = Light::Red;
    std::string ev;
    while (std::cin >> ev) {
        if (ev == "tick") std::cout << name(s) << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>

enum class Light { Red, Green, Yellow, Flashing };

const char* name(Light l) {
    switch (l) {
    case Light::Red: return "RED";
    case Light::Green: return "GREEN";
    case Light::Yellow: return "YELLOW";
    case Light::Flashing: return "FLASHING";
    }
    return "?";
}

int duration(Light l) {
    switch (l) {
    case Light::Red: return 3;
    case Light::Green: return 4;
    case Light::Yellow: return 1;
    case Light::Flashing: return 0;
    }
    return 0;
}

Light next(Light l) {
    switch (l) {
    case Light::Red: return Light::Green;
    case Light::Green: return Light::Yellow;
    case Light::Yellow: return Light::Red;
    case Light::Flashing: return Light::Flashing;
    }
    return Light::Flashing;
}

int main() {
    Light s = Light::Red;
    int remaining = duration(s);
    std::string ev;
    while (std::cin >> ev) {
        if (ev == "tick") {
            if (s != Light::Flashing && --remaining == 0) {
                s = next(s);
                remaining = duration(s);
            }
            std::cout << name(s) << '\n';
        } else if (ev == "button") {
            if (s == Light::Green && remaining > 1) remaining = 1;
        } else if (ev == "fault") {
            s = Light::Flashing;
        } else if (ev == "reset") {
            if (s == Light::Flashing) {
                s = Light::Red;
                remaining = duration(s);
            }
        }
    }
}
```

```hint
Keep two variables: the state and the ticks remaining in it. On `tick`, decrement; at zero, take the
next state and reload its duration.
```

```checks
must switch\s*\( :: Use a switch over the state.
must enum\s+class :: Keep the state in an enum class.
```

```stdin
tick
tick
tick
tick
button
tick
tick
tick
```

```expected
RED
RED
GREEN
GREEN
YELLOW
RED
RED
```

```stdin
reset
tick
fault
tick
tick
button
reset
tick
tick
tick
button
tick
tick
tick
tick
tick
```

```expected hidden
RED
FLASHING
FLASHING
RED
RED
GREEN
YELLOW
RED
RED
RED
GREEN
```
:::

:::exercise Vending machine {medium}
A vending machine accepts coins of 5, 10 and 25 cents and sells item `A` (35 cents) and item `B`
(50 cents). It has stock counts given at the start.

Events and responses:

- `coin V`: if `V` is 5, 10 or 25, add it to the credit and print `credit C`; otherwise print
  `reject V` (the coin is returned).
- `select X`: if `X` is not `A` or `B`, print `invalid`. If item `X` is out of stock, print `sold out`.
  If the credit is less than the price, print `need N` (the missing amount). Otherwise decrement stock,
  print `dispense X change K` (`K` is the credit minus the price) and reset the credit to 0.
- `refund`: print `refund C` and reset credit to 0 (print `refund 0` if there was none).

**Input:** the stock of `A` and `B`, then events.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int stockA, stockB;
    std::cin >> stockA >> stockB;
    int credit = 0;
    std::string ev;
    while (std::cin >> ev) {
        if (ev == "coin") {
            int v;
            std::cin >> v;
            credit += v;
            std::cout << "credit " << credit << '\n';
        } else if (ev == "select") {
            std::string x;
            std::cin >> x;
            std::cout << "dispense " << x << " change 0\n";
        } else if (ev == "refund") {
            std::cout << "refund " << credit << '\n';
        }
    }
}
```

```cpp solution
#include <iostream>
#include <string>

struct Item {
    char code;
    int price;
    int stock;
};

class VendingMachine {
    Item items_[2];
    int credit_ = 0;

    Item* find(const std::string& x) {
        if (x.size() != 1) return nullptr;
        for (auto& it : items_)
            if (it.code == x[0]) return &it;
        return nullptr;
    }

public:
    VendingMachine(int a, int b) : items_{{'A', 35, a}, {'B', 50, b}} {}

    void coin(int v) {
        if (v != 5 && v != 10 && v != 25) {
            std::cout << "reject " << v << '\n';
            return;
        }
        credit_ += v;
        std::cout << "credit " << credit_ << '\n';
    }
    void select(const std::string& x) {
        Item* it = find(x);
        if (!it) { std::cout << "invalid\n"; return; }
        if (it->stock == 0) { std::cout << "sold out\n"; return; }
        if (credit_ < it->price) { std::cout << "need " << it->price - credit_ << '\n'; return; }
        --it->stock;
        std::cout << "dispense " << it->code << " change " << credit_ - it->price << '\n';
        credit_ = 0;
    }
    void refund() {
        std::cout << "refund " << credit_ << '\n';
        credit_ = 0;
    }
};

int main() {
    int a, b;
    std::cin >> a >> b;
    VendingMachine vm(a, b);
    std::string ev;
    while (std::cin >> ev) {
        if (ev == "coin") {
            int v;
            std::cin >> v;
            vm.coin(v);
        } else if (ev == "select") {
            std::string x;
            std::cin >> x;
            vm.select(x);
        } else if (ev == "refund") {
            vm.refund();
        }
    }
}
```

```hint
Check in this order on `select`: valid code, in stock, enough credit. Only then change any state.
```

```stdin
1 1
coin 25
select A
coin 10
select A
coin 25
coin 3
select A
```

```expected
credit 25
need 10
credit 35
dispense A change 0
credit 25
reject 3
sold out
```

```stdin
0 2
refund
coin 25
coin 25
coin 10
select A
select C
select B
coin 5
refund
select B
coin 1
coin 25
coin 25
select B
select B
```

```expected hidden
refund 0
credit 25
credit 50
credit 60
sold out
invalid
dispense B change 10
credit 5
refund 5
need 50
reject 1
credit 25
credit 50
dispense B change 0
sold out
```
:::

:::exercise AT command parser {medium}
A modem-style parser receives **one byte at a time** through `void feed(char c)`. Lines end with `'\r'`
(the harness converts each newline of the input to `'\r'` and sends one more `'\r'` at the end of input). The line buffer holds **at most 24
characters**: if a line is longer, discard the rest and reply `ERROR` when its `'\r'` arrives (never
write past the buffer). An empty line produces no reply.

Supported commands (exact, uppercase):

| Line | Reply |
| --- | --- |
| `AT` | `OK` |
| `AT+BAUD=N` with N one of 9600, 19200, 57600, 115200 | `OK` (store it) |
| `AT+BAUD?` | `+BAUD: N` then `OK` |
| `AT+LED=0` or `AT+LED=1` | `OK` |
| `AT+LED?` | `+LED: V` then `OK` |
| anything else | `ERROR` |

Initial values: baud 115200, LED 0. Parse the number yourself (digits only, at most 6 of them).

```cpp starter
#include <iostream>

class AtParser {
public:
    void feed(char c) {
        if (c == '\r') std::cout << "OK\n";
    }
};

int main() {
    AtParser p;
    char c;
    while (std::cin.get(c)) p.feed(c == '\n' ? '\r' : c);
    p.feed('\r');   // end of input terminates a pending line (an empty line is ignored)
}
```

```cpp solution
#include <cstring>
#include <iostream>

class AtParser {
    static constexpr std::size_t CAP = 24;
    char line_[CAP + 1];
    std::size_t len_ = 0;
    bool overflow_ = false;
    long baud_ = 115200;
    int led_ = 0;

    static bool parseNumber(const char* s, long& out) {
        if (!*s) return false;
        long v = 0;
        int digits = 0;
        for (; *s; ++s) {
            if (*s < '0' || *s > '9' || ++digits > 6) return false;
            v = v * 10 + (*s - '0');
        }
        out = v;
        return true;
    }
    static bool startsWith(const char* s, const char* prefix) {
        return std::strncmp(s, prefix, std::strlen(prefix)) == 0;
    }

    bool execute(const char* s) {
        if (std::strcmp(s, "AT") == 0) return true;
        if (std::strcmp(s, "AT+BAUD?") == 0) {
            std::cout << "+BAUD: " << baud_ << '\n';
            return true;
        }
        if (std::strcmp(s, "AT+LED?") == 0) {
            std::cout << "+LED: " << led_ << '\n';
            return true;
        }
        long v;
        if (startsWith(s, "AT+BAUD=") && parseNumber(s + 8, v) &&
            (v == 9600 || v == 19200 || v == 57600 || v == 115200)) {
            baud_ = v;
            return true;
        }
        if (startsWith(s, "AT+LED=") && parseNumber(s + 7, v) && (v == 0 || v == 1) && std::strlen(s) == 8) {
            led_ = static_cast<int>(v);
            return true;
        }
        return false;
    }

public:
    void feed(char c) {
        if (c != '\r') {
            if (len_ < CAP) line_[len_++] = c;
            else overflow_ = true;          // drop it, remember to report
            return;
        }
        line_[len_] = '\0';
        if (overflow_) std::cout << "ERROR\n";
        else if (len_ > 0) std::cout << (execute(line_) ? "OK" : "ERROR") << '\n';
        len_ = 0;
        overflow_ = false;
    }
};

int main() {
    AtParser p;
    char c;
    while (std::cin.get(c)) p.feed(c == '\n' ? '\r' : c);
    p.feed('\r');   // end of input terminates a pending line (an empty line is ignored)
}
```

```hint
Two pieces of state survive between bytes: the buffer with its length, and an "overflowed" flag. On
`'\r'`, decide the reply, then reset both.
```

```hint
`AT+LED=01` must be `ERROR`: check that exactly one digit follows `=`.
```

```checks
mustnot strtok|sscanf|stoi|stol|atoi|strtol|std::string :: Parse the fixed buffer by hand.
```

```stdin
AT
AT+BAUD?
AT+BAUD=9600
AT+BAUD?
AT+LED=1
AT+LED?
AT+FOO
```

```expected
OK
+BAUD: 115200
OK
OK
+BAUD: 9600
OK
OK
+LED: 1
OK
ERROR
```

```stdin
AT+BAUD=1200

AT+BAUD=
AT+LED=2
AT+LED=01
AT+BAUD=00000000000000009600
AT+BAUD=57600
AT+BAUD?
at
ATAT
AT+LED=1AT+LED=1AT+LED=1AT+LED=1
AT
```

```expected hidden
ERROR
ERROR
ERROR
ERROR
ERROR
OK
+BAUD: 57600
OK
ERROR
ERROR
ERROR
OK
```
:::

:::exercise NMEA sentence checker {medium}
Check and parse NMEA 0183 sentences, one per line:

1. A sentence must start with `$`, contain a `*`, and have **exactly two** hex digits after the `*`
   (upper or lower case). Otherwise print `malformed`.
2. The checksum is the XOR of all characters strictly between `$` and `*`. If it doesn't match, print
   `bad checksum got XX want YY` (`XX` from the sentence, `YY` computed; both two uppercase hex digits).
3. Otherwise split the part between `$` and `*` by commas. **Empty fields count.** Print
   `ok TYPE fields=N` where `TYPE` is the first field and `N` is the number of fields after it. If `TYPE`
   ends in `GGA` and has at least 7 fields after it, also print ` sats=S` where `S` is field 7 (counting
   the type as field 0), printed as it appears (or `?` if empty).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "malformed\n";
    }
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <string>

int hexVal(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

void check(const std::string& s) {
    std::size_t star = s.find('*');
    if (s.empty() || s[0] != '$' || star == std::string::npos || s.size() != star + 3) {
        std::cout << "malformed\n";
        return;
    }
    int hi = hexVal(s[star + 1]), lo = hexVal(s[star + 2]);
    if (hi < 0 || lo < 0) {
        std::cout << "malformed\n";
        return;
    }
    unsigned got = static_cast<unsigned>(hi * 16 + lo), want = 0;
    for (std::size_t i = 1; i < star; ++i) want ^= static_cast<unsigned char>(s[i]);
    if (got != want) {
        char buf[48];
        std::snprintf(buf, sizeof buf, "bad checksum got %02X want %02X", got, want);
        std::cout << buf << '\n';
        return;
    }
    // Split [1, star) on commas, keeping empty fields.
    std::string body = s.substr(1, star - 1), type, sats;
    std::size_t fields = 0, start = 0;
    for (std::size_t i = 0; i <= body.size(); ++i) {
        if (i == body.size() || body[i] == ',') {
            std::string f = body.substr(start, i - start);
            if (fields == 0) type = f;
            if (fields == 7) sats = f.empty() ? "?" : f;
            ++fields;
            start = i + 1;
        }
    }
    std::cout << "ok " << type << " fields=" << fields - 1;
    if (type.size() >= 3 && type.compare(type.size() - 3, 3, "GGA") == 0 && fields - 1 >= 7)
        std::cout << " sats=" << sats;
    std::cout << '\n';
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) check(line);
}
```

```hint
Find `*` first. The two characters after it are the transmitted checksum; the loop for the computed one
runs from index 1 up to (not including) the `*`.
```

```hint
To keep empty fields, walk the characters and cut a field at every comma and at the end; don't use
`>>` or `strtok`, which skip empties.
```

```checks
mustnot strtok :: strtok skips empty fields.
```

```stdin
$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47
$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*48
GPGGA,123519*47
```

```expected
ok GPGGA fields=14 sats=08
bad checksum got 48 want 47
malformed
```

```stdin
$GPRMC,,V,,,,,,,,,,N*53
$GNGGA,,,,,,0,,,,,,,,*78
$GPGGA,1*4
$GPGGA,1*zz
$*01
$GPTXT,01,01,02,hello*2f
```

```expected hidden
ok GPRMC fields=12
ok GNGGA fields=14 sats=?
malformed
malformed
bad checksum got 01 want 00
ok GPTXT fields=4
```
:::

:::exercise Debounce a button {medium}
A button is sampled every millisecond (1 = pressed, 0 = released). Report debounced transitions: the
debounced state starts as released and changes only after the raw input has been at the new level for
`N` **consecutive** samples. Implement it with a counter, not by storing the history.

**Input:** `N` (1 to 50), then a string of `0`/`1` samples (possibly split over several lines; ignore
whitespace). Sample times start at 0.

**Output:** one line per debounced transition: `press at T` or `release at T`, where `T` is the time of
the sample that completed the `N` consecutive samples. Print `none` if there were no transitions.

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    char c;
    int t = 0, last = 0;
    while (std::cin >> c) {
        int s = c - '0';
        if (s != last) std::cout << (s ? "press" : "release") << " at " << t << '\n';
        last = s;
        ++t;
    }
}
```

```cpp solution
#include <iostream>

class Debouncer {
    int n_;
    int count_ = 0;
    bool state_ = false;

public:
    explicit Debouncer(int n) : n_(n) {}
    // Returns true when the debounced state changed on this sample.
    bool sample(bool raw) {
        if (raw == state_) {
            count_ = 0;   // agrees with the current state: any pending change is cancelled
            return false;
        }
        if (++count_ >= n_) {
            state_ = raw;
            count_ = 0;
            return true;
        }
        return false;
    }
    bool state() const { return state_; }
};

int main() {
    int n;
    std::cin >> n;
    Debouncer d(n);
    char c;
    int t = 0;
    bool any = false;
    while (std::cin >> c) {
        if (d.sample(c == '1')) {
            std::cout << (d.state() ? "press" : "release") << " at " << t << '\n';
            any = true;
        }
        ++t;
    }
    if (!any) std::cout << "none\n";
}
```

```hint
Count consecutive samples that **disagree** with the debounced state. Any sample that agrees resets the
count to 0.
```

```stdin
3
0010111110001000
```

```expected
press at 6
release at 11
```

```stdin
1
0110
```

```expected hidden
press at 1
release at 3
```

```stdin
5
0101010101
1111
0000
```

```expected hidden
press at 13
```

```stdin
4
000111011110000111
```

```expected hidden
press at 10
release at 14
```
:::

:::exercise Run-length encoding {easy}
A display controller stores text lines run-length encoded as pairs of a **count digit** (`1`-`9`) and a
letter. Runs longer than 9 are split (`12` `a`s become `9a3a`).

- `enc S`: `S` is lowercase letters. Print the encoding.
- `dec S`: decode. If `S` is not a sequence of (digit `1`-`9`, lowercase letter) pairs, print `invalid`.

**Input:** one command per line. **Output:** one line per command.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd, s;
    while (std::cin >> cmd >> s) {
        if (cmd == "enc") {
            std::string out;
            for (char c : s) { out += '1'; out += c; }
            std::cout << out << '\n';
        } else {
            std::cout << "invalid\n";
        }
    }
}
```

```cpp solution
#include <iostream>
#include <string>

std::string encode(const std::string& s) {
    std::string out;
    for (std::size_t i = 0; i < s.size();) {
        std::size_t j = i;
        while (j < s.size() && s[j] == s[i] && j - i < 9) ++j;   // cap each run at 9
        out += static_cast<char>('0' + (j - i));
        out += s[i];
        i = j;
    }
    return out;
}

bool decode(const std::string& s, std::string& out) {
    if (s.size() % 2) return false;
    for (std::size_t i = 0; i < s.size(); i += 2) {
        char n = s[i], c = s[i + 1];
        if (n < '1' || n > '9' || c < 'a' || c > 'z') return false;
        out.append(static_cast<std::size_t>(n - '0'), c);
    }
    return true;
}

int main() {
    std::string cmd, s;
    while (std::cin >> cmd >> s) {
        if (cmd == "enc") {
            std::cout << encode(s) << '\n';
        } else {
            std::string out;
            std::cout << (decode(s, out) ? out : "invalid") << '\n';
        }
    }
}
```

```hint
Scan with two indices: `j` advances while the character equals `s[i]` and the run is shorter than 9.
```

```stdin
enc aaabccccc
enc aaaaaaaaaaaa
dec 3a1b
```

```expected
3a1b5c
9a3a
aaab
```

```stdin
enc abc
enc zzzzzzzzzzzzzzzzzz
dec 9z9z
dec 0a
dec 3
dec a3
dec 2A
dec 1x1y1z
```

```expected hidden
1a1b1c
9z9z
zzzzzzzzzzzzzzzzzz
invalid
invalid
invalid
invalid
xyz
```
:::
