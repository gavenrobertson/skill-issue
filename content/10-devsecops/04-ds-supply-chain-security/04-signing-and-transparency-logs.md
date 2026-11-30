---
title: Signing and Transparency Logs
summary: Digital signatures for artifacts, the key-management problem, Sigstore keyless signing with Fulcio and Rekor, identity-based verification policies, and the Merkle trees behind transparency logs - including computing roots and verifying inclusion proofs.
---

The previous lesson ended with a gap: a hash proves that bytes are intact, but not **who** produced them.
Signatures close it. And transparency logs close the gap that signatures leave: proving that a signature
was made publicly, at a known time, where anyone can audit it.

## Signatures

A digital signature scheme has a **private key** that signs and a **public key** that verifies. To sign an
artifact you sign its digest; anyone with the public key can check that the signature matches *this*
digest and was made by *that* key. Common choices are Ed25519 and ECDSA P-256.

The cryptography is the easy part. The hard part is **key management**:

- the private key must be protected for years (an HSM, a cloud KMS, a hardware token), because anyone who
  steals it can sign malware as you
- users must obtain the right public key in a trustworthy way
- if the key leaks, you need to revoke it, and every verifier needs to learn that in time

Long-lived signing keys sitting in CI secrets are exactly the kind of credential lesson 3 of the previous
module warned about.

## Sigstore and keyless signing

**Sigstore** (an OpenSSF project used by npm, PyPI, Kubernetes, Homebrew and many container registries)
removes the long-lived key:

1. The signer (a developer, or a CI job) generates an **ephemeral key pair** in memory.
2. It authenticates with **OIDC** (the CI's workload identity from the previous module, or a developer's
   Google/GitHub/Microsoft login) to **Fulcio**, a certificate authority, which issues a certificate valid
   for about **10 minutes** binding the public key to that identity, e.g.
   `https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v2.4.0` issued by
   `https://token.actions.githubusercontent.com`.
3. The artifact digest is signed with the ephemeral key, and the signature plus certificate are recorded in
   **Rekor**, a public transparency log. The private key is then discarded.
4. A verifier checks the signature, the certificate chain up to Fulcio's root, that the certificate's
   **identity and issuer match its policy**, and that the entry is in Rekor (which proves the signature was
   made while the 10-minute certificate was valid).

```bash
# in CI, with id-token: write
cosign sign --yes registry.example.com/orders@sha256:3f1d...e9a2

# at deploy time (or in a Kubernetes admission policy)
cosign verify registry.example.com/orders@sha256:3f1d...e9a2 \
  --certificate-identity-regexp '^https://github.com/acme/orders/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The verification **policy** is now the security boundary: "signed by anyone" is worthless, since anyone can
get a Sigstore certificate for their own identity. "Signed by the release workflow of `acme/orders` running
on a tag, as attested by GitHub's issuer" is meaningful.

## Transparency logs and Merkle trees

A transparency log is an **append-only** list of entries (signatures, certificates) that anyone can read.
Its value is that misuse becomes **visible**: if your identity is used to sign something you didn't, the
entry is in the log and a monitor can alert you. Certificate Transparency has done this for every public
TLS certificate since 2018.

Logs are built as **Merkle trees** (RFC 6962, updated by RFC 9162): leaves are hashes of entries, each inner
node is the hash of its two children, and the **root hash** commits to the entire log. Domain separation
prefixes prevent a leaf from being confused with an inner node:

```text
leaf hash   = H(0x00 || entry)
node hash   = H(0x01 || left || right)
MTH(D[n])   = H(0x01 || MTH(D[0:k]) || MTH(D[k:n]))    with k the largest power of two smaller than n
```

For a log of 7 entries, `k = 4` splits it into a perfect left subtree of 4 and a right subtree of 3, which
splits again into 2 and 1.

An **inclusion proof** shows that a given entry is in a tree with a given root using only about `log2(n)`
hashes: the sibling hashes along the path from the leaf to the root. The verifier recomputes the root from
the leaf and the siblings and compares. With a billion entries that's 30 hashes, which is why a client can
check that "its" signature is really in a log it doesn't download. **Consistency proofs** similarly show
that a newer root extends an older one without rewriting history.

To keep this lesson's programs short we use a **toy** 64-bit hash (FNV-1a) in place of SHA-256; the tree
logic is identical, and in the challenges you will plug in your own SHA-256.

```cpp run
#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>

// Toy hash for illustration only: FNV-1a 64 (NOT collision resistant).
std::uint64_t H(const std::vector<std::uint8_t>& bytes) {
    std::uint64_t h = 0xcbf29ce484222325ULL;
    for (auto b : bytes) { h ^= b; h *= 0x100000001b3ULL; }
    return h;
}

void put64(std::vector<std::uint8_t>& out, std::uint64_t v) {
    for (int i = 7; i >= 0; --i) out.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
}

std::uint64_t leafHash(const std::string& entry) {
    std::vector<std::uint8_t> b{0x00};
    b.insert(b.end(), entry.begin(), entry.end());
    return H(b);
}

std::uint64_t nodeHash(std::uint64_t l, std::uint64_t r) {
    std::vector<std::uint8_t> b{0x01};
    put64(b, l);
    put64(b, r);
    return H(b);
}

std::uint64_t mth(const std::vector<std::string>& d, std::size_t lo, std::size_t hi) {
    if (hi - lo == 1) return leafHash(d[lo]);
    std::size_t k = 1;
    while (k * 2 < hi - lo) k *= 2;
    return nodeHash(mth(d, lo, lo + k), mth(d, lo + k, hi));
}

int main() {
    std::vector<std::string> log = {"sig:orders@2.4.0", "sig:billing@1.1.0", "sig:gateway@3.0.2"};
    for (const auto& e : log) std::printf("leaf %-20s %016llx\n", e.c_str(), static_cast<unsigned long long>(leafHash(e)));
    std::printf("root of 3 entries        %016llx\n", static_cast<unsigned long long>(mth(log, 0, 3)));
    log[1] = "sig:billing@1.1.1";   // tamper with one entry
    std::printf("root after tampering     %016llx\n", static_cast<unsigned long long>(mth(log, 0, 3)));
}
```

```output
leaf sig:orders@2.4.0     c3fa0d3d4b57c5d1
leaf sig:billing@1.1.0    9b3fc5d0dff093ed
leaf sig:gateway@3.0.2    4cc4d4862aaa0ee3
root of 3 entries        0a47a298d010c24d
root after tampering     ca2535a954ac7fd1
```

:::quiz
A policy verifies container signatures with `cosign verify` but accepts **any** certificate identity and
issuer. What does a successful verification prove?

- [ ] the image was built by your release workflow
- [x] only that *someone* with *some* Sigstore identity signed this digest
- [ ] that the image has no vulnerabilities
- [ ] nothing, cosign doesn't check signatures without keys

Anyone can obtain a Fulcio certificate for their own email or repository. The identity and issuer
constraints are what tie the signature to *your* build.
:::

:::quiz
Why do RFC 6962 trees hash leaves as `H(0x00 || entry)` and inner nodes as `H(0x01 || left || right)`?

- [ ] to make hashing faster
- [x] so that an inner node can never be passed off as a leaf (or vice versa) in a forged proof
- [ ] because SHA-256 needs a prefix byte
- [ ] to sort the leaves

Without domain separation, an attacker could present the concatenation of two child hashes as a "leaf" and
prove inclusion of an entry that was never logged (a second-preimage attack on the tree structure).
:::

:::exercise Signature identity policy {medium}
Evaluate keyless-signing verification results against an identity policy, like `cosign verify` with
`--certificate-identity-regexp` and `--certificate-oidc-issuer`.

**Input:** first the policy lines:

- `issuer URL`: the required OIDC issuer (exact match)
- `identity PATTERN` (one or more): allowed certificate identities; `*` matches any sequence of
  characters, everything else matches itself, and the whole identity must match some pattern

Then one line per signature: `sig DIGEST ISSUER IDENTITY TLOG` where `TLOG` is `yes` if the entry was found
in the transparency log, and `DIGEST` is the signed digest. The last line is `artifact DIGEST`, the digest of
the artifact being verified.

**Output:** for each signature in order, `sig N: ` (from 1) followed by the first applicable result:
`wrong digest`, `not in transparency log`, `untrusted issuer ISSUER`, `untrusted identity IDENTITY`, or
`valid`. Then `verified` if at least one signature is valid, else `verification failed`.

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

int main() {
    std::string kind, issuer, artifact;
    std::vector<std::string> identities;
    std::vector<Sig> sigs;
    while (std::cin >> kind) {
        if (kind == "issuer") std::cin >> issuer;
        else if (kind == "identity") { std::string p; std::cin >> p; identities.push_back(p); }
        else if (kind == "sig") { Sig s; std::cin >> s.digest >> s.issuer >> s.identity >> s.tlog; sigs.push_back(s); }
        else if (kind == "artifact") std::cin >> artifact;
    }
    bool any = false;
    for (std::size_t i = 0; i < sigs.size(); ++i) {
        const Sig& s = sigs[i];
        std::cout << "sig " << i + 1 << ": ";
        bool idOk = false;
        for (const auto& p : identities) idOk = idOk || match(p, 0, s.identity, 0);
        if (s.digest != artifact) std::cout << "wrong digest\n";
        else if (s.tlog != "yes") std::cout << "not in transparency log\n";
        else if (s.issuer != issuer) std::cout << "untrusted issuer " << s.issuer << '\n';
        else if (!idOk) std::cout << "untrusted identity " << s.identity << '\n';
        else { std::cout << "valid\n"; any = true; }
    }
    std::cout << (any ? "verified" : "verification failed") << '\n';
}
```

```hint
Read everything first, since the artifact digest comes last. Then check each signature against the
conditions in the listed order and stop at the first that fails.
```

```stdin
issuer https://token.actions.githubusercontent.com
identity https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v*
sig sha256:aaa1 https://token.actions.githubusercontent.com https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v2.4.0 yes
sig sha256:aaa1 https://accounts.google.com mallory@example.com yes
artifact sha256:aaa1
```

```expected
sig 1: valid
sig 2: untrusted issuer https://accounts.google.com
verified
```

```stdin
issuer https://token.actions.githubusercontent.com
identity https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v*
identity https://github.com/acme/orders/.github/workflows/hotfix.yml@refs/heads/main
sig sha256:bbb2 https://token.actions.githubusercontent.com https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v2.4.0 yes
sig sha256:aaa1 https://token.actions.githubusercontent.com https://github.com/acme/orders/.github/workflows/release.yml@refs/tags/v2.4.0 no
sig sha256:aaa1 https://token.actions.githubusercontent.com https://github.com/acme/orders/.github/workflows/release.yml@refs/heads/main yes
sig sha256:aaa1 https://token.actions.githubusercontent.com https://github.com/evil/orders/.github/workflows/release.yml@refs/tags/v9 yes
artifact sha256:aaa1
```

```expected hidden
sig 1: wrong digest
sig 2: not in transparency log
sig 3: untrusted identity https://github.com/acme/orders/.github/workflows/release.yml@refs/heads/main
sig 4: untrusted identity https://github.com/evil/orders/.github/workflows/release.yml@refs/tags/v9
verification failed
```
:::

:::exercise Merkle tree root {medium}
Compute the RFC 6962 Merkle tree hash of a log, using the lesson's toy hash.

**Hashes:** `H` is 64-bit FNV-1a over bytes (offset basis `0xcbf29ce484222325`, prime `0x100000001b3`).
Leaf hash = `H(0x00 || entry bytes)`; node hash = `H(0x01 || left || right)` with `left` and `right` as 8
bytes each, big-endian. The hash of an **empty** tree is `H()` of no bytes. For `n > 1` entries, split at
`k`, the largest power of two smaller than `n`.

**Input:** one log entry per line (the whole line).

**Output:** `leaf I HASH` for each entry (from 0), then `size N root HASH`, hashes as 16 lowercase hex
digits. For empty input, only `size 0 root ...`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> entries;
    for (std::string line; std::getline(std::cin, line);) entries.push_back(line);
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t H(const std::vector<std::uint8_t>& bytes) {
    std::uint64_t h = 0xcbf29ce484222325ULL;
    for (auto b : bytes) { h ^= b; h *= 0x100000001b3ULL; }
    return h;
}

std::uint64_t leafHash(const std::string& e) {
    std::vector<std::uint8_t> b{0x00};
    b.insert(b.end(), e.begin(), e.end());
    return H(b);
}

std::uint64_t nodeHash(std::uint64_t l, std::uint64_t r) {
    std::vector<std::uint8_t> b{0x01};
    for (int i = 7; i >= 0; --i) b.push_back(static_cast<std::uint8_t>(l >> (8 * i)));
    for (int i = 7; i >= 0; --i) b.push_back(static_cast<std::uint8_t>(r >> (8 * i)));
    return H(b);
}

std::uint64_t mth(const std::vector<std::uint64_t>& leaves, std::size_t lo, std::size_t hi) {
    if (hi - lo == 1) return leaves[lo];
    std::size_t k = 1;
    while (k * 2 < hi - lo) k *= 2;
    return nodeHash(mth(leaves, lo, lo + k), mth(leaves, lo + k, hi));
}

int main() {
    std::vector<std::uint64_t> leaves;
    for (std::string line; std::getline(std::cin, line);) {
        leaves.push_back(leafHash(line));
        std::printf("leaf %zu %016llx\n", leaves.size() - 1, static_cast<unsigned long long>(leaves.back()));
    }
    std::uint64_t root = leaves.empty() ? H({}) : mth(leaves, 0, leaves.size());
    std::printf("size %zu root %016llx\n", leaves.size(), static_cast<unsigned long long>(root));
}
```

```hint
Hash the leaves once, then write the recursive `mth(lo, hi)` over leaf hashes, splitting at the largest
power of two **strictly** smaller than `hi - lo`.
```

```stdin
sig:orders@2.4.0
sig:billing@1.1.0
sig:gateway@3.0.2
```

```expected
leaf 0 c3fa0d3d4b57c5d1
leaf 1 9b3fc5d0dff093ed
leaf 2 4cc4d4862aaa0ee3
size 3 root 0a47a298d010c24d
```

```stdin
a
b
c
d
e
```

```expected hidden
leaf 0 08326707b4eb37da
leaf 1 08326607b4eb3627
leaf 2 08326507b4eb3474
leaf 3 08326407b4eb32c1
leaf 4 08326307b4eb310e
size 5 root 24997fbf2f86a1e1
```

```stdin
only-one
```

```expected hidden
leaf 0 4c23ffc90aaed778
size 1 root 4c23ffc90aaed778
```
:::

:::exercise Inclusion proofs {hard}
Generate and verify Merkle inclusion proofs for a transparency log, with the toy hash from the previous
exercise.

**Input:** first the log entries, one per line, up to a line `---`. Then queries:

- `prove M`: output the inclusion proof for entry `M` in the full log
- `verify M N ROOT ENTRY_HEX? ...`: see below

**Proof generation** (RFC 6962 `PATH(m, D[n])`): for `n = 1` the path is empty. Otherwise with `k` the
largest power of two smaller than `n`: if `m < k`, the path is `PATH(m, D[0:k])` followed by `MTH(D[k:n])`;
otherwise `PATH(m - k, D[k:n])` followed by `MTH(D[0:k])`. Output `proof M: H1 H2 ...` (hashes in path
order; `proof M:` with nothing after the colon for an empty path), or `proof M: out of range`.

**Verification:** a line `verify M N ROOT ENTRY H1 H2 ...` where `ENTRY` is the entry text (one word) and
the hashes are the path. Run the RFC 9162 algorithm with `r = leafHash(ENTRY)`, `fn = M`, `sn = N - 1`:

1. if `M >= N`, fail
2. for each path hash `p`: if `sn == 0`, fail. If `fn` is odd or `fn == sn`: `r = nodeHash(p, r)`, and
   if `fn` is even, shift `fn` and `sn` right together until `fn` is odd or `fn == 0`. Otherwise
   `r = nodeHash(r, p)`. Then shift `fn` and `sn` right once.
3. succeed if `sn == 0` and `r == ROOT`

Output `verify M: ok` or `verify M: FAIL`.

```cpp starter
#include <cstdint>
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
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::uint64_t H(const std::vector<std::uint8_t>& bytes) {
    std::uint64_t h = 0xcbf29ce484222325ULL;
    for (auto b : bytes) { h ^= b; h *= 0x100000001b3ULL; }
    return h;
}

std::uint64_t leafHash(const std::string& e) {
    std::vector<std::uint8_t> b{0x00};
    b.insert(b.end(), e.begin(), e.end());
    return H(b);
}

std::uint64_t nodeHash(std::uint64_t l, std::uint64_t r) {
    std::vector<std::uint8_t> b{0x01};
    for (int i = 7; i >= 0; --i) b.push_back(static_cast<std::uint8_t>(l >> (8 * i)));
    for (int i = 7; i >= 0; --i) b.push_back(static_cast<std::uint8_t>(r >> (8 * i)));
    return H(b);
}

std::vector<std::uint64_t> leaves;

std::size_t split(std::size_t n) {
    std::size_t k = 1;
    while (k * 2 < n) k *= 2;
    return k;
}

std::uint64_t mth(std::size_t lo, std::size_t hi) {
    if (hi - lo == 1) return leaves[lo];
    std::size_t k = split(hi - lo);
    return nodeHash(mth(lo, lo + k), mth(lo + k, hi));
}

void path(std::size_t m, std::size_t lo, std::size_t hi, std::vector<std::uint64_t>& out) {
    if (hi - lo == 1) return;
    std::size_t k = split(hi - lo);
    if (m < k) {
        path(m, lo, lo + k, out);
        out.push_back(mth(lo + k, hi));
    } else {
        path(m - k, lo + k, hi, out);
        out.push_back(mth(lo, lo + k));
    }
}

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") leaves.push_back(leafHash(line));
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        std::size_t m = 0;
        if (!(in >> cmd >> m)) continue;
        if (cmd == "prove") {
            std::printf("proof %zu:", m);
            if (m >= leaves.size()) { std::printf(" out of range\n"); continue; }
            std::vector<std::uint64_t> p;
            path(m, 0, leaves.size(), p);
            for (auto h : p) std::printf(" %016llx", static_cast<unsigned long long>(h));
            std::printf("\n");
        } else if (cmd == "verify") {
            std::uint64_t n = 0;
            std::string rootHex, entry;
            in >> n >> rootHex >> entry;
            std::uint64_t root = std::stoull(rootHex, nullptr, 16);
            std::vector<std::uint64_t> proof;
            for (std::string h; in >> h;) proof.push_back(std::stoull(h, nullptr, 16));
            bool ok = m < n;
            std::uint64_t fn = m, sn = n - 1, r = leafHash(entry);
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
            ok = ok && sn == 0 && r == root;
            std::printf("verify %zu: %s\n", m, ok ? "ok" : "FAIL");
        }
    }
}
```

```hint
Implement `PATH` recursively over index ranges `[lo, hi)` of the leaf array, reusing `mth(lo, hi)` for the
sibling subtree hashes.
```

```hint
Test your verifier with proofs from your own generator first: every `prove` output, fed back into `verify`
with the right root and entry, must give `ok`; changing any single input must give `FAIL`.
```

```stdin
e0
e1
e2
e3
e4
e5
e6
---
prove 0
prove 6
prove 4
prove 7
```

```expected
proof 0: d8cf85186ba4ae0d dace947f66d09faa 99fb8eecd2aaf520
proof 6: a9f6045ab611f076 22f50320c99cb5a0
proof 4: d8cf81186ba4a741 d8cf7e186ba4a228 22f50320c99cb5a0
proof 7: out of range
```

```stdin
e0
e1
e2
e3
e4
e5
e6
---
verify 4 7 869ef5db69012549 e4 d8cf81186ba4a741 d8cf7e186ba4a228 22f50320c99cb5a0
verify 4 7 869ef5db69012549 e5 d8cf81186ba4a741 d8cf7e186ba4a228 22f50320c99cb5a0
verify 6 7 869ef5db69012549 e6 a9f6045ab611f076 22f50320c99cb5a0
verify 6 8 869ef5db69012549 e6 a9f6045ab611f076 22f50320c99cb5a0
verify 7 7 869ef5db69012549 e6 a9f6045ab611f076 22f50320c99cb5a0
```

```expected hidden
verify 4: ok
verify 4: FAIL
verify 6: ok
verify 6: FAIL
verify 7: FAIL
```

```stdin
only
---
prove 0
verify 0 1 3fc2b5536e082881 only
verify 0 1 3fc2b5536e082881 only 0000000000000000
```

```expected hidden
proof 0:
verify 0: ok
verify 0: FAIL
```
:::
