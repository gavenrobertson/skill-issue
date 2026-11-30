---
title: "Writing Safe Code: Challenges"
summary: Build a SafeInt<T> that reports overflow, hunt five planted bugs in a leaderboard, parse an untrusted binary packet with bounds checks everywhere, implement a slot map whose handles detect dangling, and parse durations with checked arithmetic.
---

These problems are about writing code that **stays correct when the input is hostile**: values at the
limits of their types, malformed data, stale handles. Each spec says exactly what to do at the edges, and
the hidden tests go there. Undefined behavior in your solution isn't just a style problem here: it can
make a hidden test fail on one compiler and pass on another, so check before you compute.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::vector<int> v{1, 2, 3};
int i = -1;
std::cout << (i < v.size()) << std::cmp_less(i, v.size()) << '\n';
```

- [ ] `11`
- [x] `01`
- [ ] `10`
- [ ] `00`

The built-in `<` converts `-1` to `std::size_t`, a huge value, so the first comparison is false.
`std::cmp_less` compares the mathematical values, so the second is true.
:::

:::quiz
What does this print?

```cpp
std::vector<int> v{1, 2, 3, 4};
int* p = &v[1];
std::ranges::reverse(v);
std::cout << *p << '\n';
```

- [ ] `2`
- [x] `3`
- [ ] It's undefined behavior: `p` dangles.
- [ ] It doesn't compile.

`reverse` swaps values within the same storage, so `p` still points at a live `int` (no UB), but that
slot now holds `3`. Pointers into containers follow **slots**, not values.
:::

## Problems

:::exercise SafeInt {hard}
Write a class template `SafeInt<T>` for the integer types `std::int32_t`, `std::uint32_t`, `std::int64_t`
and `std::uint64_t`, with operators `+`, `-`, `*`, `/` and `%` that **never** perform an undefined or
wrapping operation:

- if the mathematically exact result doesn't fit in `T`, the operator throws an exception for overflow;
- division or remainder by zero throws a different exception;
- `MIN / -1` and `MIN % -1` for signed types count as overflow.

Unsigned subtraction below zero is an overflow too: a `SafeInt` exists to forbid wrapping.

**Input:** lines `TYPE A OP B` where `TYPE` is `i32`, `u32`, `i64` or `u64`, `OP` is one of `+ - * / %`,
and `A` and `B` are decimal values that fit in `TYPE`.
**Output:** per line, the result, `error: overflow in A OP B` (with `A`, `OP`, `B` as written in the
input), or `error: division by zero`. Remainders follow C++'s rule (the sign of the dividend).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string type, a, op, b;
    while (std::cin >> type >> a >> op >> b) {
    }
}
```

```cpp solution
#include <concepts>
#include <cstdint>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <type_traits>

struct OverflowError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

struct DivisionByZero : std::runtime_error {
    DivisionByZero() : std::runtime_error("division by zero") {}
};

template <std::integral T>
class SafeInt {
public:
    constexpr explicit SafeInt(T value) : value_(value) {}
    constexpr T value() const { return value_; }

    friend SafeInt operator+(SafeInt a, SafeInt b) {
        T r{};
        if (__builtin_add_overflow(a.value_, b.value_, &r)) throw OverflowError("+");
        return SafeInt(r);
    }
    friend SafeInt operator-(SafeInt a, SafeInt b) {
        T r{};
        if (__builtin_sub_overflow(a.value_, b.value_, &r)) throw OverflowError("-");
        return SafeInt(r);
    }
    friend SafeInt operator*(SafeInt a, SafeInt b) {
        T r{};
        if (__builtin_mul_overflow(a.value_, b.value_, &r)) throw OverflowError("*");
        return SafeInt(r);
    }
    friend SafeInt operator/(SafeInt a, SafeInt b) {
        check_division(a, b);
        return SafeInt(static_cast<T>(a.value_ / b.value_));
    }
    friend SafeInt operator%(SafeInt a, SafeInt b) {
        check_division(a, b);
        return SafeInt(static_cast<T>(a.value_ % b.value_));
    }

private:
    static void check_division(SafeInt a, SafeInt b) {
        if (b.value_ == 0) throw DivisionByZero{};
        if constexpr (std::is_signed_v<T>) {
            if (a.value_ == std::numeric_limits<T>::min() && b.value_ == -1) throw OverflowError("/");
        }
    }

    T value_;
};

template <std::integral T>
T parse(const std::string& text) {
    if constexpr (std::is_signed_v<T>) return static_cast<T>(std::stoll(text));
    else return static_cast<T>(std::stoull(text));
}

template <std::integral T>
void evaluate(const std::string& a_text, const std::string& op, const std::string& b_text) {
    const SafeInt<T> a(parse<T>(a_text));
    const SafeInt<T> b(parse<T>(b_text));
    try {
        SafeInt<T> result(0);
        if (op == "+") result = a + b;
        else if (op == "-") result = a - b;
        else if (op == "*") result = a * b;
        else if (op == "/") result = a / b;
        else result = a % b;
        std::cout << result.value() << '\n';
    } catch (const OverflowError&) {
        std::cout << "error: overflow in " << a_text << ' ' << op << ' ' << b_text << '\n';
    } catch (const DivisionByZero& e) {
        std::cout << "error: " << e.what() << '\n';
    }
}

int main() {
    std::string type, a, op, b;
    while (std::cin >> type >> a >> op >> b) {
        if (type == "i32") evaluate<std::int32_t>(a, op, b);
        else if (type == "u32") evaluate<std::uint32_t>(a, op, b);
        else if (type == "i64") evaluate<std::int64_t>(a, op, b);
        else evaluate<std::uint64_t>(a, op, b);
    }
}
```

```hint
`__builtin_add_overflow`, `__builtin_sub_overflow` and `__builtin_mul_overflow` work for every integer
type, signed or unsigned, and report unsigned wrap-around too. Write the operators as `friend` functions
inside the template.
```

```hint
Division has two traps: a zero divisor (any type) and `MIN / -1` (signed types only). Put both checks in
one helper and call it from `/` and `%`. Use `if constexpr (std::is_signed_v<T>)` so the `-1` comparison
isn't compiled for unsigned types.
```

```hint
Parse with `std::stoll` for signed types and `std::stoull` for unsigned ones: `std::stoll` can't hold
`18446744073709551615`.
```

```stdin
i32 2147483647 + 1
i32 -7 / 2
i32 -7 % 3
u32 3 - 5
u32 4294967295 + 0
```

```expected
error: overflow in 2147483647 + 1
-3
-1
error: overflow in 3 - 5
4294967295
```

```stdin
i64 9223372036854775807 * 2
i64 -9223372036854775808 / -1
i32 5 / 0
u64 18446744073709551615 - 1
```

```expected
error: overflow in 9223372036854775807 * 2
error: overflow in -9223372036854775808 / -1
error: division by zero
18446744073709551614
```

```stdin
i32 -2147483648 % -1
i32 -2147483648 - 1
i32 -2147483648 + 2147483647
u64 4294967296 * 4294967296
u64 4294967295 * 4294967297
u32 0 % 0
i64 -9223372036854775808 * -1
i64 -3037000499 * 3037000499
```

```expected hidden
error: overflow in -2147483648 % -1
error: overflow in -2147483648 - 1
-1
error: overflow in 4294967296 * 4294967296
18446744073709551615
error: division by zero
error: overflow in -9223372036854775808 * -1
-9223372030926249001
```

```checks
must template\s*<[^>]*>\s*class\s+SafeInt :: Write a class template SafeInt.
must operator\s*\+ :: Overload operator+ for SafeInt.
must operator\s*% :: Overload operator% for SafeInt.
```
:::

:::exercise Leaderboard bug hunt {hard}
This leaderboard compiles cleanly and works on a quick manual test. It contains **five** bugs. Find and
fix all of them; each hidden test exposes at least one. Keep the program's structure: this is a bug hunt,
not a rewrite.

**Commands** until the end of input:

| Command | Effect and output |
| --- | --- |
| `score NAME POINTS` | adds `POINTS` (may be negative) to `NAME`; a new player starts at 0 |
| `ban NAME` | removes the player, or prints `unknown NAME` |
| `top K` | prints the best `K` players (all of them if there are fewer): points descending, ties by name ascending, as `RANK. NAME POINTS` with ranks from 1 |
| `stats` | prints `players N, total T, average A` (`A` with one decimal), or `players 0` if there are none |

```cpp starter
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Player {
    std::string name;
    long long points = 0;
};

std::vector<Player> players;
std::map<std::string, std::size_t> index_of;

Player& get_or_add(const std::string& name) {
    const auto it = index_of.find(name);
    if (it != index_of.end()) return players.at(it->second);
    index_of[name] = players.size();
    players.push_back({name, 0});
    return players.back();
}

void ban(const std::string& name) {
    const auto it = index_of.find(name);
    if (it == index_of.end()) {
        std::cout << "unknown " << name << '\n';
        return;
    }
    players.erase(players.begin() + static_cast<long>(it->second));
    index_of.erase(it);
}

void top(int k) {
    std::vector<Player> ranking = players;
    std::stable_sort(ranking.begin(), ranking.end(),
                     [](const Player& a, const Player& b) { return a.points > b.points; });
    for (int i = 0; i + 1 < k && i < static_cast<int>(ranking.size()); ++i) {
        const Player& p = ranking[static_cast<std::size_t>(i)];
        std::cout << i + 1 << ". " << p.name << ' ' << p.points << '\n';
    }
}

void stats() {
    if (players.empty()) {
        std::cout << "players 0\n";
        return;
    }
    long long total = 0;
    for (const Player& p : players) total += p.points;
    const long long count = static_cast<long long>(players.size());
    std::cout << "players " << count << ", total " << total << ", average " << std::fixed
              << std::setprecision(1) << static_cast<double>(total / count) << '\n';
}

int main() {
    std::string command;
    while (std::cin >> command) {
        if (command == "score") {
            std::string name;
            unsigned points = 0;
            std::cin >> name >> points;
            get_or_add(name).points += points;
        } else if (command == "ban") {
            std::string name;
            std::cin >> name;
            ban(name);
        } else if (command == "top") {
            int k = 0;
            std::cin >> k;
            top(k);
        } else if (command == "stats") {
            stats();
        }
    }
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Player {
    std::string name;
    long long points = 0;
};

std::vector<Player> players;
std::map<std::string, std::size_t> index_of;

Player& get_or_add(const std::string& name) {
    const auto it = index_of.find(name);
    if (it != index_of.end()) return players.at(it->second);
    index_of[name] = players.size();
    players.push_back({name, 0});
    return players.back();
}

void ban(const std::string& name) {
    const auto it = index_of.find(name);
    if (it == index_of.end()) {
        std::cout << "unknown " << name << '\n';
        return;
    }
    players.erase(players.begin() + static_cast<long>(it->second));
    index_of.erase(it);
    // fix: erasing shifted every later player down by one, so rebuild the index
    for (std::size_t i = 0; i < players.size(); ++i) index_of[players[i].name] = i;
}

void top(int k) {
    std::vector<Player> ranking = players;
    std::sort(ranking.begin(), ranking.end(), [](const Player& a, const Player& b) {
        if (a.points != b.points) return a.points > b.points;
        return a.name < b.name;   // fix: ties by name
    });
    for (int i = 0; i < k && i < static_cast<int>(ranking.size()); ++i) {   // fix: off by one
        const Player& p = ranking[static_cast<std::size_t>(i)];
        std::cout << i + 1 << ". " << p.name << ' ' << p.points << '\n';
    }
}

void stats() {
    if (players.empty()) {
        std::cout << "players 0\n";
        return;
    }
    long long total = 0;
    for (const Player& p : players) total += p.points;
    const long long count = static_cast<long long>(players.size());
    std::cout << "players " << count << ", total " << total << ", average " << std::fixed
              << std::setprecision(1) << static_cast<double>(total) / static_cast<double>(count)
              << '\n';   // fix: no integer division
}

int main() {
    std::string command;
    while (std::cin >> command) {
        if (command == "score") {
            std::string name;
            long long points = 0;   // fix: points can be negative
            std::cin >> name >> points;
            get_or_add(name).points += points;
        } else if (command == "ban") {
            std::string name;
            std::cin >> name;
            ban(name);
        } else if (command == "top") {
            int k = 0;
            std::cin >> k;
            top(k);
        } else if (command == "stats") {
            stats();
        }
    }
}
```

```hint
Go through the spec one command at a time and ask "what input would break this line?". Small,
adversarial inputs help: two players with equal points, a negative score, a ban followed by a score.
```

```hint
Two of the bugs are integer bugs from this module: a type that can't hold the input's values, and a
division done in the wrong type.
```

```hint
After `players.erase(...)`, every player after the erased one has moved down one slot, but `index_of`
still stores their old positions.
```

```stdin
score ann 10
score bob 30
score cy 20
top 2
```

```expected
1. bob 30
2. cy 20
```

```stdin
score ann 3
score bob 4
stats
top 5
```

```expected
players 2, total 7, average 3.5
1. bob 4
2. ann 3
```

```stdin
score ann 10
score ann -15
stats
top 1
```

```expected hidden
players 1, total -5, average -5.0
1. ann -5
```

```stdin
score zed 5
score amy 5
score kim 7
top 3
ban kim
ban nobody
top 2
```

```expected hidden
1. kim 7
2. amy 5
3. zed 5
unknown nobody
1. amy 5
2. zed 5
```

```stdin
score a 1
score b 2
score c 3
ban a
score c 10
score b 1
stats
top 2
```

```expected hidden
players 2, total 16, average 8.0
1. c 13
2. b 3
```
:::

:::exercise Parse an untrusted packet {hard}
Parsing untrusted binary data is where bounds bugs become security holes. Write a validator for this
packet format, where every length and count comes from the attacker:

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 1 | magic, must be `0xC5` (197) |
| 1 | 1 | version, must be `1` |
| 2 | 1 | record count `C` |
| 3 | ... | `C` records, then nothing else |

Each **record** is: type (1 byte), payload length `L` (2 bytes, big-endian: `high * 256 + low`), then `L`
payload bytes. Types: `1` = text (every byte printable ASCII, 32 to 126), `2` = list of 32-bit unsigned
integers (4 bytes each, big-endian), `3` = list of 16-bit signed integers (2 bytes each, big-endian,
two's complement).

**Input:** the packet as decimal byte values separated by whitespace. If a token is not a decimal number
from 0 to 255, print `error: invalid byte 'TOKEN'` and nothing else.

**Validation** stops at the first error and prints only `error at offset N: MESSAGE`:

| Problem | Offset | Message |
| --- | --- | --- |
| fewer than 3 bytes | 0 | `truncated header` |
| wrong magic | 0 | `bad magic 0xHH` (two uppercase hex digits) |
| wrong version | 1 | `unsupported version V` |
| fewer than 3 bytes left for a record header | record start | `truncated record header` |
| type not 1, 2 or 3 | record start | `unknown record type T` |
| `L` larger than the bytes after the length field | record start + 1 | `length L exceeds remaining R` |
| type 2 with `L` not a multiple of 4 | record start + 1 | `length L is not a multiple of 4` |
| type 3 with `L` not a multiple of 2 | record start + 1 | `length L is not a multiple of 2` |
| a text byte outside 32 to 126 | that byte | `non-printable byte 0xHH` |
| bytes left after `C` records | first extra byte | `N trailing byte(s)` |

Only if the whole packet is valid, print each record as `record K: text "..."`,
`record K: u32 [a, b, ...]` or `record K: i16 [a, b, ...]` (`[]` for an empty list), with `K` from 1, then
`ok: C record(s)`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::uint8_t> bytes;
    std::string token;
    while (std::cin >> token) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

namespace {

struct ParseError : std::runtime_error {
    std::size_t offset;
    ParseError(std::size_t at, const std::string& message) : std::runtime_error(message), offset(at) {}
};

std::string hex_byte(std::uint8_t b) {
    constexpr std::string_view kDigits = "0123456789ABCDEF";
    return std::string("0x") + kDigits[b >> 4] + kDigits[b & 0xF];
}

// A cursor over untrusted bytes: every read is bounds-checked.
class Reader {
public:
    explicit Reader(std::span<const std::uint8_t> data) : data_(data) {}
    std::size_t offset() const { return pos_; }
    std::size_t remaining() const { return data_.size() - pos_; }
    std::uint8_t u8() {
        require(1);
        return data_[pos_++];
    }
    std::uint16_t u16_be() {
        require(2);
        const auto value = static_cast<std::uint16_t>(data_[pos_] << 8 | data_[pos_ + 1]);
        pos_ += 2;
        return value;
    }
    std::span<const std::uint8_t> bytes(std::size_t n) {
        require(n);
        const auto out = data_.subspan(pos_, n);
        pos_ += n;
        return out;
    }

private:
    void require(std::size_t n) const {
        if (n > remaining()) throw std::logic_error("unchecked read");   // callers check first
    }
    std::span<const std::uint8_t> data_;
    std::size_t pos_ = 0;
};

struct TextRecord { std::string text; };
struct U32Record { std::vector<std::uint32_t> values; };
struct I16Record { std::vector<std::int16_t> values; };
using Record = std::variant<TextRecord, U32Record, I16Record>;

Record parse_record(Reader& in) {
    const std::size_t start = in.offset();
    if (in.remaining() < 3) throw ParseError(start, "truncated record header");
    const std::uint8_t type = in.u8();
    if (type < 1 || type > 3) throw ParseError(start, "unknown record type " + std::to_string(type));
    const std::uint16_t length = in.u16_be();
    if (length > in.remaining())
        throw ParseError(start + 1, "length " + std::to_string(length) + " exceeds remaining " +
                                        std::to_string(in.remaining()));
    if (type == 2 && length % 4 != 0)
        throw ParseError(start + 1, "length " + std::to_string(length) + " is not a multiple of 4");
    if (type == 3 && length % 2 != 0)
        throw ParseError(start + 1, "length " + std::to_string(length) + " is not a multiple of 2");

    const std::size_t payload_start = in.offset();
    const std::span<const std::uint8_t> payload = in.bytes(length);
    if (type == 1) {
        TextRecord rec;
        for (std::size_t i = 0; i < payload.size(); ++i) {
            const std::uint8_t b = payload[i];
            if (b < 32 || b > 126) throw ParseError(payload_start + i, "non-printable byte " + hex_byte(b));
            rec.text += static_cast<char>(b);
        }
        return rec;
    }
    if (type == 2) {
        U32Record rec;
        for (std::size_t i = 0; i < payload.size(); i += 4) {
            rec.values.push_back(static_cast<std::uint32_t>(payload[i]) << 24 |
                                 static_cast<std::uint32_t>(payload[i + 1]) << 16 |
                                 static_cast<std::uint32_t>(payload[i + 2]) << 8 | payload[i + 3]);
        }
        return rec;
    }
    I16Record rec;
    for (std::size_t i = 0; i < payload.size(); i += 2) {
        const auto raw = static_cast<std::uint16_t>(payload[i] << 8 | payload[i + 1]);
        rec.values.push_back(static_cast<std::int16_t>(raw));   // two's complement, defined in C++20
    }
    return rec;
}

std::vector<Record> parse_packet(std::span<const std::uint8_t> data) {
    Reader in(data);
    if (in.remaining() < 3) throw ParseError(0, "truncated header");
    const std::uint8_t magic = in.u8();
    if (magic != 0xC5) throw ParseError(0, "bad magic " + hex_byte(magic));
    const std::uint8_t version = in.u8();
    if (version != 1) throw ParseError(1, "unsupported version " + std::to_string(version));
    const std::uint8_t count = in.u8();
    std::vector<Record> records;
    for (int i = 0; i < count; ++i) records.push_back(parse_record(in));
    if (in.remaining() != 0)
        throw ParseError(in.offset(), std::to_string(in.remaining()) + " trailing byte(s)");
    return records;
}

std::optional<std::uint8_t> parse_byte(const std::string& token) {
    if (token.empty() || token.size() > 3) return std::nullopt;
    int value = 0;
    for (char c : token) {
        if (c < '0' || c > '9') return std::nullopt;
        value = value * 10 + (c - '0');
    }
    if (value > 255) return std::nullopt;
    return static_cast<std::uint8_t>(value);
}

template <class T>
void print_list(const std::vector<T>& values) {
    std::cout << '[';
    for (std::size_t i = 0; i < values.size(); ++i) std::cout << (i ? ", " : "") << values[i];
    std::cout << ']';
}

}  // namespace

int main() {
    std::vector<std::uint8_t> bytes;
    std::string token;
    while (std::cin >> token) {
        const auto b = parse_byte(token);
        if (!b) {
            std::cout << "error: invalid byte '" << token << "'\n";
            return 0;
        }
        bytes.push_back(*b);
    }
    try {
        const std::vector<Record> records = parse_packet(bytes);
        for (std::size_t k = 0; k < records.size(); ++k) {
            std::cout << "record " << k + 1 << ": ";
            if (const auto* t = std::get_if<TextRecord>(&records[k])) {
                std::cout << "text \"" << t->text << '"';
            } else if (const auto* u = std::get_if<U32Record>(&records[k])) {
                std::cout << "u32 ";
                print_list(u->values);
            } else {
                std::cout << "i16 ";
                print_list(std::get<I16Record>(records[k]).values);
            }
            std::cout << '\n';
        }
        std::cout << "ok: " << records.size() << " record(s)\n";
    } catch (const ParseError& e) {
        std::cout << "error at offset " << e.offset << ": " << e.what() << '\n';
    }
}
```

```hint
Wrap the bytes in a `std::span<const std::uint8_t>` and write a small `Reader` with `remaining()`,
`u8()`, `u16_be()` and `bytes(n)`. Check `remaining()` before every read, and the parser can't run off the
end no matter what the lengths say.
```

```hint
Validate first, print later: collect the parsed records in a `std::vector` and print only after the whole
packet passed. Acting on half-validated input is a classic security bug.
```

```hint
Decode big-endian integers with shifts on **unsigned** values: `uint32_t(b0) << 24 | ...`. Shifting a
promoted `int` left by 24 can overflow into the sign bit.
```

```stdin
197 1 2 1 0 2 104 105 2 0 8 0 0 0 1 0 1 0 0
```

```expected
record 1: text "hi"
record 2: u32 [1, 65536]
ok: 2 record(s)
```

```stdin
197 1 1 3 0 4 255 255 128 0
```

```expected
record 1: i16 [-1, -32768]
ok: 1 record(s)
```

```stdin
197 1 1 1 0 9 104 105
```

```expected
error at offset 4: length 9 exceeds remaining 2
```

```stdin
197 1 0
```

```expected hidden
ok: 0 record(s)
```

```stdin
198 1 0
```

```expected hidden
error at offset 0: bad magic 0xC6
```

```stdin
197 2 0
```

```expected hidden
error at offset 1: unsupported version 2
```

```stdin
197 1 1 2 0 6 0 0 0 1 0 0
```

```expected hidden
error at offset 4: length 6 is not a multiple of 4
```

```stdin
197 1 2 1 0 3 65 9 66 1 0 0
```

```expected hidden
error at offset 7: non-printable byte 0x09
```

```stdin
197 1 1 1 0 0 7 7
```

```expected hidden
error at offset 6: 2 trailing byte(s)
```

```stdin
197 1 2 3 0 0 4 0 0
```

```expected hidden
error at offset 6: unknown record type 4
```

```stdin
197 1 1 1 0
```

```expected hidden
error at offset 3: truncated record header
```

```stdin
197 1 1 1 0 1 256
```

```expected hidden
error: invalid byte '256'
```

```stdin
197
```

```expected hidden
error at offset 0: truncated header
```

```checks
must std::span :: Read the bytes through a std::span.
```
:::

:::exercise Slot map with generation checks {hard}
A **slot map** stores objects in a vector and hands out **handles** `INDEX.GENERATION` instead of
pointers. When an object is erased, its slot's generation is incremented, so any old handle to that slot
is detected as **stale** instead of silently reaching whatever object reuses the slot. Game engines and
entity systems use this to make dangling references detectable.

Implement it:

- each slot has a generation (starting at 0) and either holds a value or is free;
- `insert VALUE` reuses the **most recently freed** slot if there is one, otherwise appends a new slot;
  prints `handle INDEX.GENERATION`;
- a handle is **valid** if its index is an existing slot, that slot holds a value, and the generations
  match;
- `get H` prints the value; `set H VALUE` replaces it and prints `ok`; `erase H` frees the slot,
  increments its generation and prints `erased H`. For an invalid handle, all three print `stale H`;
- `size` prints `size N` (the number of stored values);
- `list` prints every stored value in slot order as `INDEX.GENERATION=VALUE` separated by spaces, or
  `(empty)`.

**Input:** commands until the end of input. Values are words; handles are written `I.G` with `I` and `G`
non-negative integers below 10^9.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string command;
    while (std::cin >> command) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

struct Handle {
    std::size_t index = 0;
    std::uint64_t generation = 0;
};

Handle parse_handle(const std::string& text) {
    const auto dot = text.find('.');
    return {std::stoull(text.substr(0, dot)), std::stoull(text.substr(dot + 1))};
}

std::string to_string(Handle h) {
    return std::to_string(h.index) + "." + std::to_string(h.generation);
}

template <class T>
class SlotMap {
public:
    Handle insert(T value) {
        std::size_t index = 0;
        if (!free_list_.empty()) {
            index = free_list_.back();
            free_list_.pop_back();
        } else {
            index = slots_.size();
            slots_.emplace_back();
        }
        slots_[index].value = std::move(value);
        ++size_;
        return {index, slots_[index].generation};
    }

    T* get(Handle h) {
        if (h.index >= slots_.size()) return nullptr;
        Slot& slot = slots_[h.index];
        if (!slot.value || slot.generation != h.generation) return nullptr;
        return &*slot.value;
    }

    bool erase(Handle h) {
        if (get(h) == nullptr) return false;
        Slot& slot = slots_[h.index];
        slot.value.reset();
        ++slot.generation;
        free_list_.push_back(h.index);
        --size_;
        return true;
    }

    std::size_t size() const { return size_; }

    template <class F>
    void for_each(F f) const {
        for (std::size_t i = 0; i < slots_.size(); ++i)
            if (slots_[i].value) f(Handle{i, slots_[i].generation}, *slots_[i].value);
    }

private:
    struct Slot {
        std::uint64_t generation = 0;
        std::optional<T> value;
    };
    std::vector<Slot> slots_;
    std::vector<std::size_t> free_list_;   // most recently freed at the back
    std::size_t size_ = 0;
};

int main() {
    SlotMap<std::string> map;
    std::string command;
    while (std::cin >> command) {
        if (command == "insert") {
            std::string value;
            std::cin >> value;
            std::cout << "handle " << to_string(map.insert(value)) << '\n';
        } else if (command == "get" || command == "set" || command == "erase") {
            std::string text;
            std::cin >> text;
            const Handle h = parse_handle(text);
            std::string new_value;
            if (command == "set") std::cin >> new_value;
            std::string* value = map.get(h);
            if (value == nullptr) {
                std::cout << "stale " << text << '\n';
            } else if (command == "get") {
                std::cout << *value << '\n';
            } else if (command == "set") {
                *value = new_value;
                std::cout << "ok\n";
            } else {
                map.erase(h);
                std::cout << "erased " << text << '\n';
            }
        } else if (command == "size") {
            std::cout << "size " << map.size() << '\n';
        } else if (command == "list") {
            bool any = false;
            map.for_each([&any](Handle h, const std::string& value) {
                std::cout << (any ? " " : "") << to_string(h) << '=' << value;
                any = true;
            });
            std::cout << (any ? "" : "(empty)") << '\n';
        }
    }
}
```

```hint
Each slot is a generation counter plus a `std::optional<T>` (empty = free). A separate
`std::vector<std::size_t>` used as a stack holds the free slot indices.
```

```hint
Validation is three checks: index in range, slot occupied, generation equal. Put them in one `get` that
returns a pointer (or `nullptr`), and build `set` and `erase` on it.
```

```hint
Read the `set` command's value even when the handle is stale, or the next command will be misread.
```

```stdin
insert apple
insert pear
get 0.0
erase 0.0
get 0.0
insert plum
get 0.1
list
size
```

```expected
handle 0.0
handle 1.0
apple
erased 0.0
stale 0.0
handle 0.1
plum
0.1=plum 1.0=pear
size 2
```

```stdin
list
get 5.0
erase 0.0
insert a
set 0.0 b
get 0.0
```

```expected
(empty)
stale 5.0
stale 0.0
handle 0.0
ok
b
```

```stdin
insert a
insert b
insert c
erase 0.0
erase 2.0
erase 2.0
insert d
insert e
insert f
set 1.0 B
set 7.0 x
get 0.1
list
erase 2.1
erase 0.1
erase 1.0
list
size
```

```expected hidden
handle 0.0
handle 1.0
handle 2.0
erased 0.0
erased 2.0
stale 2.0
handle 2.1
handle 0.1
handle 3.0
ok
stale 7.0
e
0.1=e 1.0=B 2.1=d 3.0=f
erased 2.1
erased 0.1
erased 1.0
3.0=f
size 1
```
:::

:::exercise Checked durations {hard}
Parse human-written durations such as `1d2h30m15s` into seconds, without ever overflowing.

A duration is one or more groups of **digits followed by a unit**: `d` (86400 s), `h` (3600 s),
`m` (60 s), `s` (1 s). Leading zeros are allowed. Check each line from left to right and report the first
problem:

| Problem | Output |
| --- | --- |
| empty line | `error: empty` |
| a character that is neither a digit nor a unit | `error: unknown unit 'C'` |
| a unit with no digits before it | `error: missing number before 'U'` |
| a unit that is not smaller than the previous unit (units must appear in the order d, h, m, s, each at most once) | `error: unit 'U' out of order` |
| digits at the end with no unit | `error: missing unit after 'DIGITS'` |
| any number, product or sum that doesn't fit in a signed 64-bit integer | `error: overflow` |

For a valid line, print its normalized form and its total: `NORMALIZED = N s`, where the normalized form
writes the total as days, hours, minutes and seconds (`hours < 24`, `minutes < 60`, `seconds < 60`),
omitting zero parts, or `0s` for zero.

After the last line, print `total: NORMALIZED = N s` for the sum of all valid lines, or `total: overflow`
if that sum doesn't fit in a signed 64-bit integer.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <optional>
#include <string>

namespace {

struct ParseResult {
    std::optional<std::int64_t> seconds;
    std::string error;
};

int unit_rank(char unit) {
    switch (unit) {
        case 'd': return 0;
        case 'h': return 1;
        case 'm': return 2;
        case 's': return 3;
        default: return -1;
    }
}

std::int64_t unit_seconds(char unit) {
    switch (unit) {
        case 'd': return 86400;
        case 'h': return 3600;
        case 'm': return 60;
        default: return 1;
    }
}

bool is_digit(char c) { return c >= '0' && c <= '9'; }

ParseResult parse_duration(const std::string& text) {
    if (text.empty()) return {std::nullopt, "empty"};
    std::int64_t total = 0;
    std::int64_t number = 0;
    std::string digits;
    int last_rank = -1;
    bool overflow = false;
    for (char c : text) {
        if (is_digit(c)) {
            digits += c;
            if (__builtin_mul_overflow(number, 10, &number) || __builtin_add_overflow(number, c - '0', &number))
                overflow = true;
            continue;
        }
        const int rank = unit_rank(c);
        if (rank < 0) return {std::nullopt, std::string("unknown unit '") + c + "'"};
        if (digits.empty()) return {std::nullopt, std::string("missing number before '") + c + "'"};
        if (rank <= last_rank) return {std::nullopt, std::string("unit '") + c + "' out of order"};
        std::int64_t part = 0;
        if (overflow || __builtin_mul_overflow(number, unit_seconds(c), &part) ||
            __builtin_add_overflow(total, part, &total))
            return {std::nullopt, "overflow"};
        last_rank = rank;
        number = 0;
        digits.clear();
    }
    if (!digits.empty()) return {std::nullopt, "missing unit after '" + digits + "'"};
    return {total, ""};
}

std::string normalize(std::int64_t seconds) {
    const std::int64_t days = seconds / 86400;
    const std::int64_t hours = seconds % 86400 / 3600;
    const std::int64_t minutes = seconds % 3600 / 60;
    const std::int64_t secs = seconds % 60;
    std::string out;
    if (days) out += std::to_string(days) + "d";
    if (hours) out += std::to_string(hours) + "h";
    if (minutes) out += std::to_string(minutes) + "m";
    if (secs || out.empty()) out += std::to_string(secs) + "s";
    return out;
}

}  // namespace

int main() {
    std::string line;
    std::int64_t sum = 0;
    bool sum_overflow = false;
    while (std::getline(std::cin, line)) {
        const ParseResult r = parse_duration(line);
        if (!r.seconds) {
            std::cout << "error: " << r.error << '\n';
            continue;
        }
        std::cout << normalize(*r.seconds) << " = " << *r.seconds << " s\n";
        if (!sum_overflow && __builtin_add_overflow(sum, *r.seconds, &sum)) sum_overflow = true;
    }
    if (sum_overflow) std::cout << "total: overflow\n";
    else std::cout << "total: " << normalize(sum) << " = " << sum << " s\n";
}
```

```hint
Scan character by character, accumulating digits into a number. On a unit, run the checks in the order of
the table, then add `number * unit_seconds` to the total. Every multiplication and addition goes through
`__builtin_mul_overflow` / `__builtin_add_overflow` (or a manual check against
`std::numeric_limits<std::int64_t>::max()`).
```

```hint
"Report the first problem from left to right": a number with too many digits only becomes an overflow
error when its unit is reached. `99999999999999999999x` is an unknown unit, not an overflow.
```

```stdin
1d2h30m15s
90m
0s
45
```

```expected
1d2h30m15s = 95415 s
1h30m = 5400 s
0s = 0 s
error: missing unit after '45'
total: 1d4h15s = 100815 s
```

```stdin
1h1d
2x
h
1m1m

007s
```

```expected
error: unit 'd' out of order
error: unknown unit 'x'
error: missing number before 'h'
error: unit 'm' out of order
error: empty
7s = 7 s
total: 7s = 7 s
```

```stdin
9223372036854775807s
106751991167300d
106751991167301d
99999999999999999999s
99999999999999999999x
1s
```

```expected hidden
106751991167300d15h30m7s = 9223372036854775807 s
106751991167300d = 9223372036854720000 s
error: overflow
error: overflow
error: unknown unit 'x'
1s = 1 s
total: overflow
```

```stdin
106751991167300d
106751991167300d
```

```expected hidden
106751991167300d = 9223372036854720000 s
106751991167300d = 9223372036854720000 s
total: overflow
```

```checks
must __builtin_\w+_overflow|numeric_limits :: Check for overflow before it happens.
```
:::
