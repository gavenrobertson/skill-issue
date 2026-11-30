---
title: Hashing and SHA-256
summary: What cryptographic hash functions guarantee and what they don't, digests as artifact identities, verifying downloads against checksum manifests, and the SHA-256 algorithm implemented from scratch and checked against the standard test vectors.
---

Almost every supply chain control rests on one primitive: the **cryptographic hash**. Lockfile hashes,
container image digests, git commit IDs, signatures (which sign a hash), transparency logs (trees of
hashes), SBOM component hashes, provenance subjects: all of them reduce "is this the right artifact?" to
"does it have the right hash?". In this lesson you will implement SHA-256 yourself, which is the best way to
stop treating it as magic.

## What a cryptographic hash guarantees

A hash function maps input of any length to a fixed-size **digest** (256 bits for SHA-256). A
*cryptographic* hash adds three properties:

- **preimage resistance**: given a digest, you can't find an input that produces it
- **second-preimage resistance**: given an input, you can't find a *different* input with the same digest
- **collision resistance**: you can't find *any* two different inputs with the same digest

Second-preimage resistance is what makes a digest a safe identity for an artifact: an attacker can't
produce a malicious binary with the same digest as your release. Collision resistance matters when the
attacker controls both inputs (for example, they submit a harmless file for signing and later swap in its
evil twin). **MD5** and **SHA-1** are broken for collisions (a practical SHA-1 collision, SHAttered, was
published in 2017), so use **SHA-256** (or SHA-512, or BLAKE3) for anything security-relevant.

## Digests as identities

Once you trust a digest, you trust the content, wherever it came from:

```bash
docker pull registry.example.com/orders@sha256:3f1d...e9a2      # by digest: immutable
docker pull registry.example.com/orders:1.4                     # by tag: whatever the tag points to today

sha256sum -c SHA256SUMS                                          # verify downloads against a manifest
```

A **tag** is a mutable pointer, like a git branch or an action's `@v4`; a **digest** is the content itself.
Deploy by digest, pin base images by digest, pin downloaded tools by digest.

> **Warning:** A hash proves **integrity** (the bytes are the ones the digest describes), not
> **authenticity** (that the right party produced them). If an attacker can replace both the download and
> the `SHA256SUMS` file on the same server, the check passes. The digest must come from somewhere the
> attacker can't write to: your lockfile, a signed manifest, a transparency log. That's the next lesson.

## How SHA-256 works

SHA-256 (FIPS 180-4) processes the message in 64-byte blocks, updating an internal state of eight 32-bit
words.

**1. Padding.** Append the byte `0x80`, then zero bytes until the length is 56 modulo 64, then the original
length **in bits** as a 64-bit big-endian integer. The padded message is a whole number of 64-byte blocks.
The message `abc` (3 bytes) becomes one block:

```cpp run
#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>

std::vector<std::uint8_t> pad(const std::string& msg) {
    std::vector<std::uint8_t> out(msg.begin(), msg.end());
    std::uint64_t bits = static_cast<std::uint64_t>(msg.size()) * 8;
    out.push_back(0x80);
    while (out.size() % 64 != 56) out.push_back(0x00);
    for (int i = 7; i >= 0; --i) out.push_back(static_cast<std::uint8_t>(bits >> (8 * i)));
    return out;
}

int main() {
    std::vector<std::uint8_t> p = pad("abc");
    std::printf("%zu bytes:\n", p.size());
    for (std::size_t i = 0; i < p.size(); ++i) std::printf("%02x%s", p[i], i % 16 == 15 ? "\n" : " ");
}
```

```output
64 bytes:
61 62 63 80 00 00 00 00 00 00 00 00 00 00 00 00
00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 18
```

**2. Message schedule.** Each block is read as sixteen big-endian 32-bit words `W[0..15]`, extended to 64
words:

```text
σ0(x) = rotr(x, 7) ^ rotr(x, 18) ^ (x >> 3)
σ1(x) = rotr(x, 17) ^ rotr(x, 19) ^ (x >> 10)
W[t]  = σ1(W[t-2]) + W[t-7] + σ0(W[t-15]) + W[t-16]        for t = 16..63   (all mod 2^32)
```

**3. Compression.** Copy the state into `a..h` and run 64 rounds:

```text
Σ1  = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
ch  = (e & f) ^ (~e & g)
T1  = h + Σ1 + ch + K[t] + W[t]
Σ0  = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
maj = (a & b) ^ (a & c) ^ (b & c)
T2  = Σ0 + maj
h = g; g = f; f = e; e = d + T1; d = c; c = b; b = a; a = T1 + T2
```

then add `a..h` to the state words. `K[0..63]` are the first 32 bits of the fractional parts of the cube
roots of the first 64 primes, and the initial state is the first 32 bits of the fractional parts of the
square roots of the first 8 primes ("nothing up my sleeve" numbers).

**4. Output.** After the last block, the digest is the eight state words written big-endian: 32 bytes,
usually shown as 64 hex characters.

In C++ the natural type is `std::uint32_t`: unsigned arithmetic wraps modulo 2^32 exactly as the algorithm
requires, with no undefined behavior. C++20's `std::rotr` from `<bit>` gives you the rotation.

> **Note:** Implementing SHA-256 is an exercise in understanding. In production use a vetted library
> (OpenSSL, BoringSSL, libsodium, or your platform's crypto API), which is faster, constant-time where it
> matters, and has been reviewed far more than your code ever will be.

:::quiz
Why is it unsafe to verify a download using a `SHA256SUMS` file fetched from the same server?

- [ ] SHA-256 is too weak
- [x] an attacker who can replace the download can usually replace the checksum file too
- [ ] checksum files are often out of date
- [ ] `sha256sum -c` doesn't check every file

A checksum only helps if it comes through a channel the attacker doesn't control: a signed manifest, a
pinned lockfile, a transparency log.
:::

:::quiz
How many 64-byte blocks does SHA-256 process for a 56-byte message?

- [ ] 1
- [x] 2
- [ ] 3
- [ ] 0, it fits in the state

56 bytes plus the `0x80` byte plus the 8-byte length is 65 bytes, which no longer fits in one block. Any
message of 56 to 119 bytes needs two blocks.
:::

:::exercise Verify a checksum manifest {easy}
Implement the core of `sha256sum -c`: compare computed digests with a manifest.

**Input:** lines `manifest DIGEST NAME` (the expected digest of each file) and `computed NAME DIGEST`
(what was actually computed), in any order.

**Output:** for each manifest line in order:

- `NAME: improperly formatted` if `DIGEST` is not exactly 64 lowercase hex characters
- `NAME: MISSING` if nothing was computed for `NAME`
- `NAME: OK` if the computed digest equals the expected one
- `NAME: FAILED` otherwise

Then, if anything failed or was missing: `WARNING: F failed, M missing`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

bool validDigest(const std::string& d) {
    if (d.size() != 64) return false;
    for (char c : d) if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
    return true;
}

int main() {
    std::vector<std::pair<std::string, std::string>> manifest;   // name, digest
    std::map<std::string, std::string> computed;
    std::string kind, a, b;
    while (std::cin >> kind >> a >> b) {
        if (kind == "manifest") manifest.push_back({b, a});
        else if (kind == "computed") computed[a] = b;
    }
    int failed = 0, missing = 0;
    for (const auto& [name, digest] : manifest) {
        std::cout << name << ": ";
        if (!validDigest(digest)) std::cout << "improperly formatted\n";
        else if (!computed.count(name)) { std::cout << "MISSING\n"; ++missing; }
        else if (computed[name] == digest) std::cout << "OK\n";
        else { std::cout << "FAILED\n"; ++failed; }
    }
    if (failed || missing) std::cout << "WARNING: " << failed << " failed, " << missing << " missing\n";
}
```

```hint
Store the computed digests in a `std::map` from name to digest, then walk the manifest in order.
```

```stdin
manifest ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad server.tar.gz
manifest e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 empty.txt
computed server.tar.gz ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
computed empty.txt e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

```expected
server.tar.gz: OK
empty.txt: OK
```

```stdin
manifest ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad a.bin
manifest BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD b.bin
manifest e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 c.bin
manifest e3b0c442 d.bin
computed a.bin ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ae
computed b.bin ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
```

```expected hidden
a.bin: FAILED
b.bin: improperly formatted
c.bin: MISSING
d.bin: improperly formatted
WARNING: 1 failed, 1 missing
```
:::

:::exercise Padding arithmetic {medium}
Compute the SHA-256 padding layout for messages of a given length, without building the padded message.

**Input:** one message length in bytes per line, `0 <= L < 2^61`.

**Output:** `L bytes: B blocks, Z zero bytes, length field 0xHHHHHHHHHHHHHHHH` where `B` is the number of
64-byte blocks of the padded message, `Z` the number of `0x00` padding bytes between `0x80` and the length
field, and the length field is `8 * L` as 16 lowercase hex digits.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t len;
    while (std::cin >> len) {
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>

int main() {
    std::uint64_t len;
    while (std::cin >> len) {
        std::uint64_t r = (len + 1) % 64;                  // position after the 0x80 byte
        std::uint64_t zeros = r <= 56 ? 56 - r : 120 - r;
        std::uint64_t blocks = (len + 1 + zeros + 8) / 64;
        std::printf("%llu bytes: %llu blocks, %llu zero bytes, length field 0x%016llx\n",
                    static_cast<unsigned long long>(len), static_cast<unsigned long long>(blocks),
                    static_cast<unsigned long long>(zeros), static_cast<unsigned long long>(len * 8));
    }
}
```

```hint
After the message and the `0x80` byte, the position within the block is `(L + 1) % 64`. You need zeros up
to position 56; if you are already past 56, that means 56 of the *next* block.
```

```stdin
3
55
56
64
```

```expected
3 bytes: 1 blocks, 52 zero bytes, length field 0x0000000000000018
55 bytes: 1 blocks, 0 zero bytes, length field 0x00000000000001b8
56 bytes: 2 blocks, 63 zero bytes, length field 0x00000000000001c0
64 bytes: 2 blocks, 55 zero bytes, length field 0x0000000000000200
```

```stdin
0
119
120
1000000
2305843009213693951
```

```expected hidden
0 bytes: 1 blocks, 55 zero bytes, length field 0x0000000000000000
119 bytes: 2 blocks, 0 zero bytes, length field 0x00000000000003b8
120 bytes: 3 blocks, 63 zero bytes, length field 0x00000000000003c0
1000000 bytes: 15626 blocks, 55 zero bytes, length field 0x00000000007a1200
2305843009213693951 bytes: 36028797018963969 blocks, 56 zero bytes, length field 0xfffffffffffffff8
```
:::

:::exercise SHA-256 from scratch {hard}
Implement SHA-256 and check it against the standard test vectors.

**Input:** one command per line:

- `text MESSAGE`: hash the rest of the line after `text ` (if the line is just `text`, the message is
  empty)
- `repeat N C`: hash the character `C` repeated `N` times (`N` up to 10^6)

**Output:** the 64-character lowercase hex digest of each message.

The starter contains the round constants and the initial state, so you only need to write the algorithm.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

const std::uint32_t K[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};

const std::uint32_t H0[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                             0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};

std::string sha256(const std::string& msg) {
    (void)msg;
    return "";   // TODO
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << sha256(line) << '\n';
    }
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

const std::uint32_t K[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};

const std::uint32_t H0[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                             0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};

std::string sha256(const std::string& msg) {
    std::vector<std::uint8_t> data(msg.begin(), msg.end());
    std::uint64_t bits = static_cast<std::uint64_t>(msg.size()) * 8;
    data.push_back(0x80);
    while (data.size() % 64 != 56) data.push_back(0);
    for (int i = 7; i >= 0; --i) data.push_back(static_cast<std::uint8_t>(bits >> (8 * i)));
    std::uint32_t h[8];
    for (int i = 0; i < 8; ++i) h[i] = H0[i];
    for (std::size_t block = 0; block < data.size(); block += 64) {
        std::uint32_t w[64];
        for (int t = 0; t < 16; ++t) {
            const std::uint8_t* p = &data[block + 4 * static_cast<std::size_t>(t)];
            w[t] = std::uint32_t{p[0]} << 24 | std::uint32_t{p[1]} << 16 | std::uint32_t{p[2]} << 8 | p[3];
        }
        for (int t = 16; t < 64; ++t) {
            std::uint32_t s0 = std::rotr(w[t - 15], 7) ^ std::rotr(w[t - 15], 18) ^ (w[t - 15] >> 3);
            std::uint32_t s1 = std::rotr(w[t - 2], 17) ^ std::rotr(w[t - 2], 19) ^ (w[t - 2] >> 10);
            w[t] = s1 + w[t - 7] + s0 + w[t - 16];
        }
        std::uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
        for (int t = 0; t < 64; ++t) {
            std::uint32_t S1 = std::rotr(e, 6) ^ std::rotr(e, 11) ^ std::rotr(e, 25);
            std::uint32_t ch = (e & f) ^ (~e & g);
            std::uint32_t t1 = hh + S1 + ch + K[t] + w[t];
            std::uint32_t S0 = std::rotr(a, 2) ^ std::rotr(a, 13) ^ std::rotr(a, 22);
            std::uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            std::uint32_t t2 = S0 + maj;
            hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    char buf[65];
    for (int i = 0; i < 8; ++i) std::snprintf(buf + 8 * i, 9, "%08x", static_cast<unsigned>(h[i]));
    return std::string(buf, 64);
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line == "text") std::cout << sha256("") << '\n';
        else if (line.rfind("text ", 0) == 0) std::cout << sha256(line.substr(5)) << '\n';
        else if (line.rfind("repeat ", 0) == 0) {
            auto sp = line.rfind(' ');
            long long n = std::stoll(line.substr(7, sp - 7));
            std::cout << sha256(std::string(static_cast<std::size_t>(n), line[sp + 1])) << '\n';
        }
    }
}
```

```hint
Use `std::uint32_t` for every word and `std::rotr` from `<bit>` for the rotations. Build `W[0..15]` from the
block's bytes in **big-endian** order: `p[0] << 24 | p[1] << 16 | p[2] << 8 | p[3]`.
```

```hint
If `abc` gives the wrong digest, print the padded block and `W[16]`, and check them by hand: padding and
endianness are where nearly all bugs are.
```

```stdin
text abc
text
text abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq
```

```expected
ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1
```

```stdin
text The quick brown fox jumps over the lazy dog
repeat 55 a
repeat 56 a
repeat 64 a
```

```expected
d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592
9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318
b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a
ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb
```

```stdin
repeat 119 a
repeat 1000000 a
repeat 0 x
```

```expected hidden
31eba51c313a5c08226adf18d4a359cfdfd8d2e816b13f4af952f7ea6584dcfb
cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```
:::
