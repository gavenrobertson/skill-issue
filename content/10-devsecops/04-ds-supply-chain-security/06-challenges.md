---
title: "Software Supply Chain Security: Challenges"
summary: Hard problems - an SBOM vulnerability report with upgrade recommendations, a SHA-256 transparency log with inclusion proofs, a release admission gate combining signatures, provenance and SBOM policy, and a dependency update reviewer.
---

These problems assemble the module's parts into the tools that guard real releases: the report that tells
you what to upgrade, the log that makes signing auditable, the gate that decides what may run, and the bot
that reviews dependency updates. You'll reuse your semantic version comparison, OSV matching, SHA-256 and
Merkle code from the lessons.

## Warm-up: predict the output

:::quiz
Does `2.0.0-rc.1` satisfy the range `^1.9.0`? And is it greater than `1.9.0`?

- [ ] yes, and yes
- [x] no, and yes
- [ ] no, and no
- [ ] yes, and no

`^1.9.0` means `>=1.9.0 <2.0.0`. Because a pre-release sorts before its release, `2.0.0-rc.1` is greater
than `1.9.0` **and** less than `2.0.0`, so it lies inside the numeric bounds. It is excluded only by the
pre-release rule: no comparator in the range mentions a pre-release of `2.0.0`. Without that rule, caret
ranges would pull in release candidates of the next major version.
:::

:::quiz
A transparency log holds 1000 entries. At most how many hashes does an inclusion proof contain?

- [ ] 1000
- [ ] 500
- [x] 10
- [ ] 32

The tree has depth `ceil(log2(1000)) = 10`, and a proof holds one sibling hash per level (some leaves in an
unbalanced tree need fewer). A billion entries need only 30.
:::

## Problems

:::exercise SBOM vulnerability report {hard}
Match an SBOM against advisories and recommend the smallest safe upgrade for each vulnerable component.

**Input** (any order):

- `component NAME VERSION`: an SBOM entry
- `advisory ID NAME SEVERITY` (`critical`, `high`, `medium`, `low`), followed by its event lines
  `introduced V` (or `introduced 0`), `fixed V`, `last_affected V`, evaluated exactly as in the lesson's
  *OSV advisory matcher*
- `available NAME VERSION`: a published version of a package

All versions are valid SemVer (pre-releases possible, no build metadata).

**Output:** per component in input order:

- `NAME@VERSION: ok` if no advisory affects it
- otherwise `NAME@VERSION: ID (SEVERITY), ID (SEVERITY) -> upgrade to X`, listing affecting advisories in
  input order, where `X` is the **lowest** available version of `NAME` that is greater than `VERSION`, has
  **no pre-release**, and is affected by **none** of the package's advisories; or
  `-> no safe version available`

Then `vulnerable V of N components; critical C, high H, medium M, low L` counting (component, advisory)
pairs by severity.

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
#include <algorithm>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct V { long long c[3] = {0, 0, 0}; std::vector<std::string> pre; bool zero = false; std::string text; };

bool isNum(const std::string& s) { return !s.empty() && s.find_first_not_of("0123456789") == std::string::npos; }

V parse(const std::string& s) {
    V v;
    v.text = s;
    if (s == "0") { v.zero = true; return v; }
    auto dash = s.find('-');
    char d;
    std::istringstream(s.substr(0, dash)) >> v.c[0] >> d >> v.c[1] >> d >> v.c[2];
    if (dash != std::string::npos) {
        std::istringstream in(s.substr(dash + 1));
        for (std::string id; std::getline(in, id, '.');) v.pre.push_back(id);
    }
    return v;
}

int cmp(const V& a, const V& b) {
    if (a.zero || b.zero) return a.zero == b.zero ? 0 : (a.zero ? -1 : 1);
    for (int i = 0; i < 3; ++i) if (a.c[i] != b.c[i]) return a.c[i] < b.c[i] ? -1 : 1;
    if (a.pre.empty() || b.pre.empty()) return a.pre.empty() == b.pre.empty() ? 0 : (a.pre.empty() ? 1 : -1);
    for (std::size_t i = 0; i < a.pre.size() && i < b.pre.size(); ++i) {
        const auto &x = a.pre[i], &y = b.pre[i];
        if (x == y) continue;
        bool nx = isNum(x), ny = isNum(y);
        if (nx && ny) return std::stoll(x) < std::stoll(y) ? -1 : 1;
        if (nx != ny) return nx ? -1 : 1;
        return x < y ? -1 : 1;
    }
    return a.pre.size() == b.pre.size() ? 0 : (a.pre.size() < b.pre.size() ? -1 : 1);
}

struct Event { int kind; V v; };
struct Advisory { std::string id, pkg, sev; std::vector<Event> events; };

bool affects(const Advisory& a, const V& x) {
    std::vector<Event> ev = a.events;
    std::stable_sort(ev.begin(), ev.end(), [](const Event& p, const Event& q) {
        int c = cmp(p.v, q.v);
        return c != 0 ? c < 0 : p.kind < q.kind;
    });
    bool aff = false;
    for (const auto& e : ev) {
        int c = cmp(e.v, x);
        if (e.kind == 0 && c <= 0) aff = true;
        else if (e.kind == 1 && c <= 0) aff = false;
        else if (e.kind == 2 && c < 0) aff = false;
    }
    return aff;
}

int main() {
    std::vector<std::pair<std::string, V>> components;
    std::vector<Advisory> advs;
    std::map<std::string, std::vector<V>> available;
    std::string kind;
    while (std::cin >> kind) {
        std::string a, b, c;
        if (kind == "component") { std::cin >> a >> b; components.push_back({a, parse(b)}); }
        else if (kind == "advisory") { Advisory adv; std::cin >> adv.id >> adv.pkg >> adv.sev; advs.push_back(adv); }
        else if (kind == "introduced" || kind == "fixed" || kind == "last_affected") {
            std::cin >> a;
            advs.back().events.push_back({kind == "introduced" ? 0 : kind == "fixed" ? 1 : 2, parse(a)});
        } else if (kind == "available") { std::cin >> a >> b; available[a].push_back(parse(b)); }
    }
    std::map<std::string, int> sevCount;
    int vulnerable = 0;
    for (const auto& [name, ver] : components) {
        std::cout << name << '@' << ver.text << ": ";
        std::vector<const Advisory*> hits;
        for (const auto& a : advs) if (a.pkg == name && affects(a, ver)) hits.push_back(&a);
        if (hits.empty()) { std::cout << "ok\n"; continue; }
        ++vulnerable;
        for (std::size_t i = 0; i < hits.size(); ++i) {
            std::cout << (i ? ", " : "") << hits[i]->id << " (" << hits[i]->sev << ')';
            ++sevCount[hits[i]->sev];
        }
        const V* best = nullptr;
        for (const auto& cand : available[name]) {
            if (!cand.pre.empty() || cmp(cand, ver) <= 0) continue;
            bool safe = true;
            for (const auto& a : advs) if (a.pkg == name && affects(a, cand)) safe = false;
            if (safe && (!best || cmp(cand, *best) < 0)) best = &cand;
        }
        if (best) std::cout << " -> upgrade to " << best->text << '\n';
        else std::cout << " -> no safe version available\n";
    }
    std::cout << "vulnerable " << vulnerable << " of " << components.size() << " components; critical "
              << sevCount["critical"] << ", high " << sevCount["high"] << ", medium " << sevCount["medium"]
              << ", low " << sevCount["low"] << '\n';
}
```

```stdin
component openssl 3.0.11
component zlib 1.3.1
component fmt 10.1.0
advisory OSV-1 openssl high
introduced 3.0.0
fixed 3.0.12
advisory OSV-2 openssl critical
introduced 3.0.10
fixed 3.0.14
advisory OSV-3 fmt low
introduced 0
fixed 10.2.0
available openssl 3.0.12
available openssl 3.0.14
available openssl 3.1.0-alpha
available openssl 3.0.13
available fmt 10.2.1
available fmt 10.2.0
```

```expected
openssl@3.0.11: OSV-1 (high), OSV-2 (critical) -> upgrade to 3.0.14
zlib@1.3.1: ok
fmt@10.1.0: OSV-3 (low) -> upgrade to 10.2.0
vulnerable 2 of 3 components; critical 1, high 1, medium 0, low 1
```

```stdin
component lib 2.0.0
advisory A lib medium
introduced 0
last_affected 2.1.0
advisory B lib high
introduced 2.2.0
available lib 2.1.0
available lib 2.1.1
available lib 2.2.0
available lib 1.0.0
available lib 2.1.2-rc.1
component other 1.0.0
```

```expected hidden
lib@2.0.0: A (medium) -> upgrade to 2.1.1
other@1.0.0: ok
vulnerable 1 of 2 components; critical 0, high 0, medium 1, low 0
```

```stdin
component x 1.0.0-beta.2
advisory X1 x critical
introduced 1.0.0-beta.1
fixed 1.0.0
available x 1.0.0-beta.3
available x 1.0.0
advisory X2 x critical
introduced 1.0.0
fixed 1.0.1
available x 1.0.1
available x 1.0.10
```

```expected hidden
x@1.0.0-beta.2: X1 (critical) -> upgrade to 1.0.1
vulnerable 1 of 1 components; critical 1, high 0, medium 0, low 0
```
:::

:::exercise SHA-256 transparency log {hard}
Build a Merkle transparency log with real SHA-256: compute its root, generate inclusion proofs and verify
them.

**Input:** the log entries, one per line, then a line `---`, then queries:

- `root`: print `root HEX`
- `prove M`: print `proof M: H1 H2 ...` (or `proof M:` for an empty path, `proof M: out of range`)
- `verify M N ROOT ENTRY H1 H2 ...`: print `verify M: ok` or `verify M: FAIL`

**Hashes:** as RFC 6962/9162 with SHA-256: leaf = `SHA256(0x00 || entry)`, node =
`SHA256(0x01 || left || right)` with the raw 32-byte child hashes, empty tree = `SHA256()` of no bytes,
split at the largest power of two smaller than `n`. All hashes are printed and read as 64 lowercase hex
digits; a hash argument that is not exactly 64 hex digits makes the verification fail. Proof generation
and verification are exactly as in the lesson's *Inclusion proofs* exercise.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> entries;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") entries.push_back(line);
}
```

```cpp solution
#include <array>
#include <bit>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

using Hash = std::array<std::uint8_t, 32>;

const std::uint32_t K[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};

Hash sha256(std::vector<std::uint8_t> data) {
    std::uint32_t h[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
    std::uint64_t bits = static_cast<std::uint64_t>(data.size()) * 8;
    data.push_back(0x80);
    while (data.size() % 64 != 56) data.push_back(0);
    for (int i = 7; i >= 0; --i) data.push_back(static_cast<std::uint8_t>(bits >> (8 * i)));
    for (std::size_t blk = 0; blk < data.size(); blk += 64) {
        std::uint32_t w[64];
        for (std::size_t t = 0; t < 16; ++t) {
            const std::uint8_t* p = &data[blk + 4 * t];
            w[t] = std::uint32_t{p[0]} << 24 | std::uint32_t{p[1]} << 16 | std::uint32_t{p[2]} << 8 | p[3];
        }
        for (int t = 16; t < 64; ++t)
            w[t] = (std::rotr(w[t - 2], 17) ^ std::rotr(w[t - 2], 19) ^ (w[t - 2] >> 10)) + w[t - 7] +
                   (std::rotr(w[t - 15], 7) ^ std::rotr(w[t - 15], 18) ^ (w[t - 15] >> 3)) + w[t - 16];
        std::uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
        for (int t = 0; t < 64; ++t) {
            std::uint32_t t1 = hh + (std::rotr(e, 6) ^ std::rotr(e, 11) ^ std::rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + w[t];
            std::uint32_t t2 = (std::rotr(a, 2) ^ std::rotr(a, 13) ^ std::rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
            hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    Hash out{};
    for (int i = 0; i < 32; ++i) out[static_cast<std::size_t>(i)] = static_cast<std::uint8_t>(h[i / 4] >> (24 - 8 * (i % 4)));
    return out;
}

Hash leafHash(const std::string& e) {
    std::vector<std::uint8_t> b{0x00};
    b.insert(b.end(), e.begin(), e.end());
    return sha256(b);
}

Hash nodeHash(const Hash& l, const Hash& r) {
    std::vector<std::uint8_t> b{0x01};
    b.insert(b.end(), l.begin(), l.end());
    b.insert(b.end(), r.begin(), r.end());
    return sha256(b);
}

std::string hex(const Hash& h) {
    std::string s;
    char buf[3];
    for (auto x : h) { std::snprintf(buf, sizeof buf, "%02x", x); s += buf; }
    return s;
}

std::optional<Hash> unhex(const std::string& s) {
    if (s.size() != 64) return std::nullopt;
    Hash h{};
    for (std::size_t i = 0; i < 32; ++i) {
        int v = 0;
        for (int k = 0; k < 2; ++k) {
            char c = s[2 * i + static_cast<std::size_t>(k)];
            int d = (c >= '0' && c <= '9') ? c - '0' : (c >= 'a' && c <= 'f') ? c - 'a' + 10 : -1;
            if (d < 0) return std::nullopt;
            v = v * 16 + d;
        }
        h[i] = static_cast<std::uint8_t>(v);
    }
    return h;
}

std::vector<Hash> leaves;

std::size_t split(std::size_t n) {
    std::size_t k = 1;
    while (k * 2 < n) k *= 2;
    return k;
}

Hash mth(std::size_t lo, std::size_t hi) {
    if (hi - lo == 1) return leaves[lo];
    std::size_t k = split(hi - lo);
    return nodeHash(mth(lo, lo + k), mth(lo + k, hi));
}

void path(std::size_t m, std::size_t lo, std::size_t hi, std::vector<Hash>& out) {
    if (hi - lo == 1) return;
    std::size_t k = split(hi - lo);
    if (m < k) { path(m, lo, lo + k, out); out.push_back(mth(lo + k, hi)); }
    else { path(m - k, lo + k, hi, out); out.push_back(mth(lo, lo + k)); }
}

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") leaves.push_back(leafHash(line));
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "root") {
            std::cout << "root " << hex(leaves.empty() ? sha256({}) : mth(0, leaves.size())) << '\n';
        } else if (cmd == "prove") {
            std::size_t m = 0;
            in >> m;
            std::cout << "proof " << m << ':';
            if (m >= leaves.size()) { std::cout << " out of range\n"; continue; }
            std::vector<Hash> p;
            path(m, 0, leaves.size(), p);
            for (const auto& h : p) std::cout << ' ' << hex(h);
            std::cout << '\n';
        } else if (cmd == "verify") {
            std::uint64_t m = 0, n = 0;
            std::string rootHex, entry;
            in >> m >> n >> rootHex >> entry;
            auto root = unhex(rootHex);
            bool ok = root.has_value() && m < n;
            std::vector<Hash> proof;
            for (std::string h; in >> h;) {
                auto p = unhex(h);
                if (!p) ok = false;
                else proof.push_back(*p);
            }
            std::uint64_t fn = m, sn = n - 1;
            Hash r = leafHash(entry);
            for (std::size_t i = 0; ok && i < proof.size(); ++i) {
                if (sn == 0) { ok = false; break; }
                if ((fn & 1) || fn == sn) {
                    r = nodeHash(proof[i], r);
                    if (!(fn & 1))
                        while (!(fn & 1) && fn != 0) { fn >>= 1; sn >>= 1; }
                } else {
                    r = nodeHash(r, proof[i]);
                }
                fn >>= 1;
                sn >>= 1;
            }
            ok = ok && sn == 0 && r == *root;
            std::cout << "verify " << m << ": " << (ok ? "ok" : "FAIL") << '\n';
        }
    }
}
```

```stdin
rekor:1
rekor:2
rekor:3
rekor:4
rekor:5
---
root
prove 2
prove 4
verify 2 5 278cb0db47966d943a81b5b36200986463e12cda292907e523602ad8fe6d161d rekor:3 598554d54d3d8e6834c53ddddc1c1a5fb2707efaf747bb142b82895fb3eca1f3 45d49d44541d053cbb56d5b75514d44c0c6c5259e359e19a8e5cb3d638bc914d 89752b5532ee251e267dfd2e3413c11cb7c623b42eeec8ef5d9b882fceeb3a4c
verify 2 5 278cb0db47966d943a81b5b36200986463e12cda292907e523602ad8fe6d161d rekor:9 598554d54d3d8e6834c53ddddc1c1a5fb2707efaf747bb142b82895fb3eca1f3 45d49d44541d053cbb56d5b75514d44c0c6c5259e359e19a8e5cb3d638bc914d 89752b5532ee251e267dfd2e3413c11cb7c623b42eeec8ef5d9b882fceeb3a4c
```

```expected
root 278cb0db47966d943a81b5b36200986463e12cda292907e523602ad8fe6d161d
proof 2: 598554d54d3d8e6834c53ddddc1c1a5fb2707efaf747bb142b82895fb3eca1f3 45d49d44541d053cbb56d5b75514d44c0c6c5259e359e19a8e5cb3d638bc914d 89752b5532ee251e267dfd2e3413c11cb7c623b42eeec8ef5d9b882fceeb3a4c
proof 4: be72068f90024ba74b9e39418148f73356988c5cd55ce3ee3e14025edd72b431
verify 2: ok
verify 2: FAIL
```

```stdin
a
b
---
root
prove 1
verify 1 2 b137985ff484fb600db93107c77b0365c80d78f5b429ded0fd97361d077999eb b 022a6979e6dab7aa5ae4c3e5e45f7e977112a7e63593820dbec1ec738a24f93c
verify 1 3 b137985ff484fb600db93107c77b0365c80d78f5b429ded0fd97361d077999eb b 022a6979e6dab7aa5ae4c3e5e45f7e977112a7e63593820dbec1ec738a24f93c
verify 0 2 b137985ff484fb600db93107c77b0365c80d78f5b429ded0fd97361d077999eb a 022a6979e6dab7aa5ae4c3e5e45f7e977112a7e63593820dbec1ec738a24f93c
verify 0 2 b137985ff484fb600db93107c77b0365c80d78f5b429ded0fd97361d077999eb a 57eb35615d47f34ec714cacdf5fd74608a5e8e102724e80b24b287c0c27b6a31
verify 0 2 B137985FF484FB600DB93107C77B0365C80D78F5B429DED0FD97361D077999EB a 57eb35615d47f34ec714cacdf5fd74608a5e8e102724e80b24b287c0c27b6a31
```

```expected hidden
root b137985ff484fb600db93107c77b0365c80d78f5b429ded0fd97361d077999eb
proof 1: 022a6979e6dab7aa5ae4c3e5e45f7e977112a7e63593820dbec1ec738a24f93c
verify 1: ok
verify 1: FAIL
verify 0: FAIL
verify 0: ok
verify 0: FAIL
```

```stdin
---
root
prove 0
```

```expected hidden
root e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
proof 0: out of range
```
:::

:::exercise Release admission gate {hard}
Decide which container images may be deployed, combining signature, provenance and SBOM policy.

**Input:** policy lines first:

- `issuer URL`, `identity PATTERN` (one or more; `*` matches any sequence): signature policy as in the
  lesson's *Signature identity policy*
- `builder ID LEVEL`, `repo URL`, `require-level N`: provenance policy as in *Provenance verification*
  (without the ref check)
- `max-critical N`, `max-high N`: vulnerability limits

Then images, each starting with `image NAME DIGEST`, followed by any of:

- `sig DIGEST ISSUER IDENTITY TLOG` (any number)
- `provenance subject=D builder=B repo=R signed=yes|no` (at most one)
- `sbom DIGEST critical=C high=H` (at most one)

**Checks** for each image (report **all** that fail, in this order):

1. no signature is valid (digest equals the image digest, `TLOG` is `yes`, issuer equal, identity
   matches): `no valid signature`
2. provenance: missing gives level 0; subject not the image digest: `provenance subject mismatch`; repo
   wrong: `provenance from unexpected repo R`; otherwise the level is 1 if unsigned or the builder is
   untrusted, else the builder's level. If there was no mismatch and the level is below `require-level`:
   `SLSA level L < N`
3. SBOM missing or for another digest: `no SBOM for this digest`; otherwise `C critical > MAX` and/or
   `H high > MAX` when over the limits

**Output:** `NAME: admit` or `NAME: deny (` + reasons joined by `; ` + `)`, then `admitted A of N`.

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
#include <sstream>
#include <string>
#include <vector>

bool match(const std::string& p, std::size_t pi, const std::string& s, std::size_t si) {
    if (pi == p.size()) return si == s.size();
    if (p[pi] == '*') {
        for (std::size_t k = si; k <= s.size(); ++k)
            if (match(p, pi + 1, s, k)) return true;
        return false;
    }
    return si < s.size() && p[pi] == s[si] && match(p, pi + 1, s, si + 1);
}

struct Sig { std::string digest, issuer, identity, tlog; };
struct Image {
    std::string name, digest;
    std::vector<Sig> sigs;
    bool hasProv = false, hasSbom = false;
    std::map<std::string, std::string> prov;
    std::string sbomDigest;
    long long critical = 0, high = 0;
};

std::map<std::string, std::string> kvs(std::istringstream& in) {
    std::map<std::string, std::string> m;
    for (std::string kv; in >> kv;) {
        auto eq = kv.find('=');
        if (eq != std::string::npos) m[kv.substr(0, eq)] = kv.substr(eq + 1);
    }
    return m;
}

int main() {
    std::string issuer, repo;
    std::vector<std::string> identities;
    std::map<std::string, int> builders;
    long long requireLevel = 0, maxCritical = 0, maxHigh = 0;
    std::vector<Image> images;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "issuer") in >> issuer;
        else if (kind == "identity") { std::string p; in >> p; identities.push_back(p); }
        else if (kind == "builder") { std::string id; int lvl; in >> id >> lvl; builders[id] = lvl; }
        else if (kind == "repo") in >> repo;
        else if (kind == "require-level") in >> requireLevel;
        else if (kind == "max-critical") in >> maxCritical;
        else if (kind == "max-high") in >> maxHigh;
        else if (kind == "image") { images.push_back({}); in >> images.back().name >> images.back().digest; }
        else if (images.empty()) continue;
        else if (kind == "sig") { Sig s; in >> s.digest >> s.issuer >> s.identity >> s.tlog; images.back().sigs.push_back(s); }
        else if (kind == "provenance") { images.back().hasProv = true; images.back().prov = kvs(in); }
        else if (kind == "sbom") {
            Image& im = images.back();
            im.hasSbom = true;
            in >> im.sbomDigest;
            auto m = kvs(in);
            im.critical = std::stoll(m["critical"]);
            im.high = std::stoll(m["high"]);
        }
    }
    int admitted = 0;
    for (auto& im : images) {
        std::vector<std::string> reasons;
        bool sigOk = false;
        for (const auto& s : im.sigs) {
            bool idOk = false;
            for (const auto& p : identities) idOk = idOk || match(p, 0, s.identity, 0);
            sigOk = sigOk || (s.digest == im.digest && s.tlog == "yes" && s.issuer == issuer && idOk);
        }
        if (!sigOk) reasons.push_back("no valid signature");
        long long level = 0;
        bool mismatch = false;
        if (im.hasProv) {
            auto& p = im.prov;
            if (p["subject"] != im.digest) { reasons.push_back("provenance subject mismatch"); mismatch = true; }
            else if (p["repo"] != repo) { reasons.push_back("provenance from unexpected repo " + p["repo"]); mismatch = true; }
            else if (p["signed"] != "yes" || !builders.count(p["builder"])) level = 1;
            else level = builders[p["builder"]];
        }
        if (!mismatch && level < requireLevel)
            reasons.push_back("SLSA level " + std::to_string(level) + " < " + std::to_string(requireLevel));
        if (!im.hasSbom || im.sbomDigest != im.digest) reasons.push_back("no SBOM for this digest");
        else {
            if (im.critical > maxCritical) reasons.push_back(std::to_string(im.critical) + " critical > " + std::to_string(maxCritical));
            if (im.high > maxHigh) reasons.push_back(std::to_string(im.high) + " high > " + std::to_string(maxHigh));
        }
        std::cout << im.name << ": ";
        if (reasons.empty()) { std::cout << "admit\n"; ++admitted; continue; }
        std::cout << "deny (";
        for (std::size_t i = 0; i < reasons.size(); ++i) std::cout << (i ? "; " : "") << reasons[i];
        std::cout << ")\n";
    }
    std::cout << "admitted " << admitted << " of " << images.size() << '\n';
}
```

```stdin
issuer https://token.actions.githubusercontent.com
identity https://github.com/acme/*/.github/workflows/release.yml@refs/tags/v*
builder https://github.com/actions/runner/github-hosted 3
repo https://github.com/acme/orders
require-level 3
max-critical 0
max-high 2
image orders sha256:aa11
sig sha256:aa11 https://token.actions.githubusercontent.com https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v2.4.0 yes
provenance subject=sha256:aa11 builder=https://github.com/actions/runner/github-hosted repo=https://github.com/acme/orders signed=yes
sbom sha256:aa11 critical=0 high=1
image debug-shell sha256:bb22
sbom sha256:bb22 critical=3 high=7
```

```expected
orders: admit
debug-shell: deny (no valid signature; SLSA level 0 < 3; 3 critical > 0; 7 high > 2)
admitted 1 of 2
```

```stdin
issuer https://token.actions.githubusercontent.com
identity https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v*
builder https://github.com/actions/runner/github-hosted 3
builder https://ci.internal.example 2
repo https://github.com/acme/orders
require-level 2
max-critical 0
max-high 0
image a sha256:01
sig sha256:01 https://token.actions.githubusercontent.com https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v1 no
sig sha256:01 https://token.actions.githubusercontent.com https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v1 yes
provenance subject=sha256:01 builder=https://ci.internal.example repo=https://github.com/acme/orders signed=yes
sbom sha256:01 critical=0 high=0
image b sha256:02
sig sha256:02 https://token.actions.githubusercontent.com https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v1 yes
provenance subject=sha256:99 builder=https://ci.internal.example repo=https://github.com/acme/orders signed=yes
sbom sha256:99 critical=0 high=0
image c sha256:03
sig sha256:03 https://token.actions.githubusercontent.com https://github.com/acme/orders/.github/workflows/release.yml@refs/heads/main yes
provenance subject=sha256:03 builder=https://github.com/actions/runner/github-hosted repo=https://github.com/fork/orders signed=yes
sbom sha256:03 critical=1 high=0
image d sha256:04
sig sha256:04 https://token.actions.githubusercontent.com https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v9 yes
provenance subject=sha256:04 builder=https://github.com/actions/runner/github-hosted repo=https://github.com/acme/orders signed=no
sbom sha256:04 critical=0 high=0
```

```expected hidden
a: admit
b: deny (provenance subject mismatch; no SBOM for this digest)
c: deny (no valid signature; provenance from unexpected repo https://github.com/fork/orders; 1 critical > 0)
d: deny (SLSA level 1 < 2)
admitted 1 of 4
```

```stdin
image lonely sha256:ff
```

```expected hidden
lonely: deny (no valid signature; no SBOM for this digest)
admitted 0 of 1
```
:::

:::exercise Dependency update reviewer {hard}
Review a lockfile change the way a careful supply chain bot would.

**Input** (any order):

- `popular NAME`: well-known package names (for typosquatting checks)
- `internal NAME`: names that must always come from the internal registry
- `old NAME VERSION HASH REGISTRY` and `new NAME VERSION HASH REGISTRY`: the lockfile before and after
  (`REGISTRY` is `internal` or `public`; versions are `MAJOR.MINOR.PATCH`; each name appears at most once
  per side)

**Changes**, one line per name that differs, sorted by name:

- `+ NAME VERSION (REGISTRY)`: added
- `- NAME VERSION`: removed
- `^ NAME OLD -> NEW`: upgraded; `v NAME OLD -> NEW`: downgraded (numeric version comparison)
- `= NAME VERSION`: same version but a different hash or registry

**Findings**, after all changes, by name and then in this order per name:

- `error: NAME VERSION hash changed` (same version, different hash)
- `error: NAME moved from OLDREG to NEWREG` (package present on both sides with different registries)
- `error: NAME is internal but resolved from public` (in the new lockfile)
- `warning: NAME downgraded`
- `warning: NAME looks like POPULAR`: for **added** names that are not themselves popular, if the optimal
  string alignment distance to a popular name is 1 or 2 and the popular name has at least 5 characters
  (the first such popular name in input order)

**Verdict:** `verdict: block` if there is any error, `verdict: review` if only warnings, else
`verdict: approve`.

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
#include <algorithm>
#include <array>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Entry { std::string version, hash, reg; };

std::array<long long, 3> ver(const std::string& s) {
    std::array<long long, 3> v{};
    char d;
    std::istringstream(s) >> v[0] >> d >> v[1] >> d >> v[2];
    return v;
}

int osa(const std::string& a, const std::string& b) {
    std::vector<std::vector<int>> d(a.size() + 1, std::vector<int>(b.size() + 1));
    for (std::size_t i = 0; i <= a.size(); ++i) d[i][0] = static_cast<int>(i);
    for (std::size_t j = 0; j <= b.size(); ++j) d[0][j] = static_cast<int>(j);
    for (std::size_t i = 1; i <= a.size(); ++i)
        for (std::size_t j = 1; j <= b.size(); ++j) {
            int cost = a[i - 1] == b[j - 1] ? 0 : 1;
            d[i][j] = std::min({d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost});
            if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1])
                d[i][j] = std::min(d[i][j], d[i - 2][j - 2] + 1);
        }
    return d[a.size()][b.size()];
}

int main() {
    std::vector<std::string> popular;
    std::set<std::string> internal, names;
    std::map<std::string, Entry> oldL, newL;
    std::string kind, name;
    while (std::cin >> kind >> name) {
        if (kind == "popular") popular.push_back(name);
        else if (kind == "internal") internal.insert(name);
        else if (kind == "old" || kind == "new") {
            Entry e;
            std::cin >> e.version >> e.hash >> e.reg;
            (kind == "old" ? oldL : newL)[name] = e;
            names.insert(name);
        }
    }
    std::vector<std::string> findings;
    bool error = false, warning = false;
    for (const auto& n : names) {
        bool inOld = oldL.count(n), inNew = newL.count(n);
        if (!inOld) {
            const Entry& e = newL[n];
            std::cout << "+ " << n << ' ' << e.version << " (" << e.reg << ")\n";
        } else if (!inNew) {
            std::cout << "- " << n << ' ' << oldL[n].version << '\n';
        } else {
            const Entry &o = oldL[n], &e = newL[n];
            auto ov = ver(o.version), nv = ver(e.version);
            if (nv > ov) std::cout << "^ " << n << ' ' << o.version << " -> " << e.version << '\n';
            else if (nv < ov) std::cout << "v " << n << ' ' << o.version << " -> " << e.version << '\n';
            else if (o.hash != e.hash || o.reg != e.reg) std::cout << "= " << n << ' ' << e.version << '\n';
        }
        if (inOld && inNew) {
            const Entry &o = oldL[n], &e = newL[n];
            if (o.version == e.version && o.hash != e.hash) { findings.push_back("error: " + n + " " + e.version + " hash changed"); error = true; }
            if (o.reg != e.reg) { findings.push_back("error: " + n + " moved from " + o.reg + " to " + e.reg); error = true; }
        }
        if (inNew && internal.count(n) && newL[n].reg == "public") {
            findings.push_back("error: " + n + " is internal but resolved from public");
            error = true;
        }
        if (inOld && inNew && ver(newL[n].version) < ver(oldL[n].version)) { findings.push_back("warning: " + n + " downgraded"); warning = true; }
        if (!inOld && inNew && std::find(popular.begin(), popular.end(), n) == popular.end())
            for (const auto& p : popular) {
                int d = osa(n, p);
                if (p.size() >= 5 && d >= 1 && d <= 2) {
                    findings.push_back("warning: " + n + " looks like " + p);
                    warning = true;
                    break;
                }
            }
    }
    for (const auto& f : findings) std::cout << f << '\n';
    std::cout << "verdict: " << (error ? "block" : warning ? "review" : "approve") << '\n';
}
```

```stdin
popular requests
popular protobuf
internal acme-auth
old fmt 10.1.0 h1 public
new fmt 10.2.1 h2 public
old acme-auth 2.0.0 h3 internal
new acme-auth 2.0.0 h3 internal
new protobuff 3.0.0 h4 public
```

```expected
^ fmt 10.1.0 -> 10.2.1
+ protobuff 3.0.0 (public)
warning: protobuff looks like protobuf
verdict: review
```

```stdin
popular numpy
internal acme-auth
internal acme-db
old acme-auth 2.0.0 h1 internal
new acme-auth 99.0.0 h9 public
old zlib 1.3.1 z1 public
new zlib 1.3.1 z2 public
old spdlog 1.13.0 s1 public
new spdlog 1.12.0 s0 public
old boost 1.84.0 b1 public
new acme-db 1.0.0 d1 public
new numpy 1.26.4 n1 public
new nunpy 1.0.0 x1 public
```

```expected hidden
^ acme-auth 2.0.0 -> 99.0.0
+ acme-db 1.0.0 (public)
- boost 1.84.0
+ numpy 1.26.4 (public)
+ nunpy 1.0.0 (public)
v spdlog 1.13.0 -> 1.12.0
= zlib 1.3.1
error: acme-auth moved from internal to public
error: acme-auth is internal but resolved from public
error: acme-db is internal but resolved from public
warning: nunpy looks like numpy
warning: spdlog downgraded
error: zlib 1.3.1 hash changed
verdict: block
```

```stdin
old a 1.0.0 x public
new a 1.0.0 x public
new b 0.1.0 y internal
```

```expected hidden
+ b 0.1.0 (internal)
verdict: approve
```
:::
