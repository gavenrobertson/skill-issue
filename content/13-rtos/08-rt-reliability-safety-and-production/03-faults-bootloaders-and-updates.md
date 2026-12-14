---
title: Faults, Bootloaders and Firmware Updates
summary: What happens on a Cortex-M fault and how to capture useful post-mortem data, assertions and safe states in production firmware, and how bootloaders verify images and update firmware safely with A/B slots, image headers, trial boots, confirmation, rollback and anti-rollback protection.
---

Shipped firmware will meet conditions nobody tested: a cosmic-ray bit flip, a brown-out during a flash write,
a pointer bug on a path that runs once a month. Production firmware is designed so that **when** this happens,
the device ends up somewhere safe, leaves evidence, and can be fixed in the field without a technician.

## Faults on Cortex-M

When the core cannot execute something, it raises a fault exception:

| Fault | Typical causes |
| --- | --- |
| **MemManage** | MPU violation: stack guard hit, write to read-only region, execute from data |
| **BusFault** | access to an address with no memory or peripheral behind it, peripheral clock disabled |
| **UsageFault** | undefined instruction, invalid state (branch to an address with the Thumb bit clear), unaligned access or divide by zero when trapping is enabled |
| **HardFault** | any of the above when its own handler is disabled (the default) or itself faults; the only fault on ARMv6-M |

The configurable faults must be enabled in `SCB->SHCSR`, otherwise everything escalates to HardFault. The
**Configurable Fault Status Register** (`SCB->CFSR`, with MemManage, BusFault and UsageFault parts), `HFSR`, and
the fault address registers `MMFAR`/`BFAR` say what happened. The **stacked exception frame** says where: its
PC is the faulting instruction (for precise faults) and LR the caller.

```cpp
// Target code: capture post-mortem data, then reset.
struct CrashInfo { std::uint32_t magic, cfsr, hfsr, mmfar, bfar, pc, lr, psr; };
__attribute__((section(".noinit"))) CrashInfo crash;      // survives a reset (not zeroed at startup)

extern "C" void HardFault_C(const std::uint32_t* frame) {  // called by a tiny asm stub that passes
    crash = {0xDEADFA17, SCB->CFSR, SCB->HFSR, SCB->MMFAR, //  MSP or PSP depending on EXC_RETURN bit 2
             SCB->BFAR, frame[6], frame[5], frame[7]};
    enterSafeOutputs();                                     // motor off, valves closed: hardware first
    NVIC_SystemReset();
}
// At the next boot: if crash.magic is set, log/report the record, then clear it.
```

> **Note:** On many Cortex-M parts address 0 is the start of flash (the vector table), so **reading** through a
> null pointer does not fault: it quietly returns the initial stack pointer. Configure the MPU to make the first
> bytes of the address space inaccessible if you want null dereferences to be caught.

## Assertions in production

Turning assertions off in release builds (`NDEBUG`) removes exactly the checks that would have caught the field
failure. Common practice for firmware is the opposite: **keep invariant checks in production**, but route them
to a handler designed for the field: record the location (a file/line pair, or a compact ID), drive the outputs
to their **safe state**, and reset or halt. `configASSERT` in FreeRTOS and `__ASSERT` in Zephyr exist for this.

What "safe" means is a system decision, made early and written down:

- **fail-safe**: there is a state with no hazard (heater off, motor stopped, valve closed) and the system goes
  there and stays;
- **fail-operational**: stopping is itself hazardous (a flight controller, steer-by-wire), so the system needs
  redundancy to keep working in a degraded mode.

Related defensive techniques: plausibility checks on sensor values, storing critical variables twice (the value
and its complement) and comparing before use, and checking the reset cause at every boot.

## Bootloaders

A **bootloader** is the small, rarely changed program at the reset vector. It decides which application image to
run, verifies it, and jumps to it (set `VTOR` to the application's vector table, load its initial stack pointer,
branch to its reset handler). It is also what makes **firmware updates** survivable.

An application image starts with a **header** the bootloader can check before trusting anything else:

| Field | Purpose |
| --- | --- |
| magic number | "this really is an image", not erased flash (`0xFF...`) |
| header and image size | where the image ends |
| version | which image is newer; **anti-rollback** |
| CRC (or hash) | detects corruption from a broken download or a flash error |
| signature | detects **tampering**: a CRC can be recomputed by anyone, a signature (ECDSA, Ed25519, RSA) cannot |

## Updating safely: A/B slots

The cardinal rule: **never overwrite the only working image**. With two slots:

1. The running application downloads the new image into the **inactive** slot. A power loss now only loses
   the download.
2. It verifies it and asks the bootloader to try it **once** (a "test" or "trial" boot).
3. The bootloader boots the new image. If the new firmware passes its self-tests and can still reach the
   update server, it **confirms** itself.
4. If it crashes, hangs (the watchdog fires) or simply reboots without confirming, the bootloader **reverts** to
   the previous slot at the next boot.
5. Once confirmed, the bootloader raises its **minimum allowed version** (a security counter), so an attacker
   cannot install an older image with known vulnerabilities.

**MCUboot**, the open-source bootloader used by Zephyr and others, implements this model: images can be marked
for a test boot and are reverted unless the application confirms them (in Zephyr, `boot_request_upgrade()` and
`boot_write_img_confirmed()`), with swap-based and overwrite-only update modes and an optional security counter for
rollback protection. Swap modes move images between slots with progress recorded in flash, so a power loss in the
middle of the swap is resumed at the next boot.

```cpp run
#include <array>
#include <cstdint>
#include <iostream>
#include <tuple>

struct Version { int major, minor, patch; };

// Lexicographic comparison of (major, minor, patch): std::tie gives it for free.
bool newer(const Version& a, const Version& b) {
    return std::tie(a.major, a.minor, a.patch) > std::tie(b.major, b.minor, b.patch);
}

int main() {
    const Version running{2, 4, 1};
    const std::array<Version, 4> candidates{{{2, 4, 2}, {2, 3, 9}, {3, 0, 0}, {2, 4, 1}}};
    for (const Version& v : candidates)
        std::cout << v.major << '.' << v.minor << '.' << v.patch
                  << (newer(v, running) ? ": install" : ": reject (not newer)") << '\n';
}
```

```output
2.4.2: install
2.3.9: reject (not newer)
3.0.0: install
2.4.1: reject (not newer)
```

:::quiz
Why does a bootloader check a **signature** in addition to a CRC?

- [ ] The CRC cannot detect random bit errors
- [x] Anyone can compute a valid CRC for modified firmware; only the key holder can produce a valid signature
- [ ] Signatures are faster to verify than CRCs
- [ ] The CRC only covers the header

A CRC detects accidental corruption. Against deliberate modification it is useless, because the attacker simply
recomputes it.
:::

:::quiz
An A/B system boots a new image in trial mode. The new firmware hangs in its initialization and the watchdog
resets the chip before it confirms itself. What should the bootloader do?

- [ ] Boot the new image again until it confirms
- [x] Revert to the previously confirmed image
- [ ] Erase both slots and wait for a technician
- [ ] Boot the new image with the watchdog disabled

An unconfirmed trial image that resets is treated as failed. Reverting keeps the device working and still
updatable.
:::

:::exercise Image header validator {medium}
Validate firmware images (header plus payload) before installing them.

**Image format** (all little-endian): `magic` u32 = `0xFEEDC0DE`, `major` u8, `minor` u8, `patch` u16,
`size` u32 (payload length), `crc` u32 (standard CRC-32 of the payload), then the payload. The header is 16 bytes.

**Input:** the first line is `running MAJOR.MINOR.PATCH`. Then lines `image HEX` (uppercase hex pairs).

**Checks, in order:** fewer than 16 bytes: `truncated header`; wrong magic: `bad magic`; payload length not equal
to `size`: `size mismatch (header N, actual M)`; CRC mismatch: `crc mismatch`; version not strictly newer than
the running one: `rejected: vX.Y.Z is not newer (rollback protection)`. Otherwise `accept vX.Y.Z (N bytes)`.

**Output:** one line per image.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w, running;
    std::cin >> w >> running;
    std::string hex;
    while (std::cin >> w >> hex) {
        std::cout << "truncated header\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <tuple>
#include <vector>

std::uint32_t crc32(const std::uint8_t* d, std::size_t n) {
    std::uint32_t crc = 0xFFFFFFFFu;
    for (std::size_t i = 0; i < n; ++i) {
        crc ^= d[i];
        for (int b = 0; b < 8; ++b) crc = (crc & 1) ? (crc >> 1) ^ 0xEDB88320u : crc >> 1;
    }
    return crc ^ 0xFFFFFFFFu;
}

int main() {
    std::string w, running;
    std::cin >> w >> running;
    int rMaj = 0, rMin = 0, rPat = 0;
    std::sscanf(running.c_str(), "%d.%d.%d", &rMaj, &rMin, &rPat);
    std::string hex;
    while (std::cin >> w >> hex) {
        std::vector<std::uint8_t> b;
        for (std::size_t i = 0; i + 1 < hex.size(); i += 2) b.push_back(static_cast<std::uint8_t>(std::stoul(hex.substr(i, 2), nullptr, 16)));
        auto u32 = [&](std::size_t i) { return std::uint32_t{b[i]} | std::uint32_t{b[i + 1]} << 8 | std::uint32_t{b[i + 2]} << 16 | std::uint32_t{b[i + 3]} << 24; };
        if (b.size() < 16) { std::cout << "truncated header\n"; continue; }
        if (u32(0) != 0xFEEDC0DEu) { std::cout << "bad magic\n"; continue; }
        int maj = b[4], min = b[5], pat = b[6] | b[7] << 8;
        std::uint32_t size = u32(8), crc = u32(12);
        std::size_t actual = b.size() - 16;
        if (size != actual) { std::cout << "size mismatch (header " << size << ", actual " << actual << ")\n"; continue; }
        if (crc32(b.data() + 16, actual) != crc) { std::cout << "crc mismatch\n"; continue; }
        std::string v = std::to_string(maj) + '.' + std::to_string(min) + '.' + std::to_string(pat);
        if (std::tie(maj, min, pat) <= std::tie(rMaj, rMin, rPat)) {
            std::cout << "rejected: v" << v << " is not newer (rollback protection)\n";
            continue;
        }
        std::cout << "accept v" << v << " (" << actual << " bytes)\n";
    }
}
```

```hint
Check in the stated order and stop at the first failure: there is no point computing a CRC over a payload whose
length is already wrong.
```

```hint
Compare versions as tuples: `std::tie(major, minor, patch) > std::tie(...)` compares lexicographically, so
`2.10.0` is newer than `2.9.9`.
```

```stdin
running 2.4.1
image DEC0EDFE0205000008000000EF01E6C448454C4C4F204657
image DEC0EDFE020401000400000044F150FC73616D65
image DEC0EDFE020A0000030000001D80BC55010203
image DEC0EDFE020600000300000061D440AB616263
image DEC0EDFE030000000500000011CD82ED61626364
image FFFFFFFF03000000010000008316DC8C78
image FEEDC0DE0102
```

```expected
accept v2.5.0 (8 bytes)
rejected: v2.4.1 is not newer (rollback protection)
accept v2.10.0 (3 bytes)
crc mismatch
size mismatch (header 5, actual 4)
bad magic
truncated header
```

```stdin
running 1.9.300
image DEC0EDFE01092B0103000000E5D45D3F6F6C64
image DEC0EDFE01092D01140000008D9BD50F0000000000000000000000000000000000000000
image DEC0EDFE010A00000000000000000000
image DEC0EDFE0063E70301000000AF77D2627A
image DEC0EDFE020000000700000000000000FFFFFFFFFFFFFF
image DEC0EDFE000000000000000000000000
image DEC0EDFE040001000100000047DDDC796F6B
```

```expected hidden
rejected: v1.9.299 is not newer (rollback protection)
accept v1.9.301 (20 bytes)
accept v1.10.0 (0 bytes)
rejected: v0.99.999 is not newer (rollback protection)
crc mismatch
rejected: v0.0.0 is not newer (rollback protection)
size mismatch (header 1, actual 2)
```
:::

:::exercise A/B update with trial boot and rollback {hard}
Simulate a dual-slot bootloader and an update agent through downloads, trial boots, confirmations, crashes,
corruption and anti-rollback.

**Model:** slots `A` and `B` each hold nothing (`empty`), or an image with a version and a validity flag.
Bootloader metadata: the **active** slot, a **pending** flag (try the other slot at the next boot), a **trial**
flag (the running image is unconfirmed), a **trial boot count**, and the **minimum version** (starts at 0).

**Input:** `config tries N` (how many boots a trial image gets, `N >= 1`), `init VERSION` (slot A holds a valid,
confirmed image, active = A, and it boots: print `boot A vVERSION`), then commands:

- `download VERSION` / `download VERSION corrupt` / `download VERSION interrupted`: write the image to the
  **inactive** slot (clearing any pending request): valid, invalid (CRC fails), or invalid (power lost mid-write).
  Print `download vVERSION -> SLOT`.
- `install`: if the inactive slot is empty or invalid, print `install rejected (invalid image)`; else if its version
  is below the minimum version print `install rejected (rollback)`; else set pending and print
  `install pending vVERSION`.
- `confirm`: if trial, clear it, set the minimum version to the running version if that is higher, print
  `confirmed vVERSION`; else print `nothing to confirm`.
- `corrupt SLOT`: that slot's image becomes invalid.
- `reboot` and `crash` (a watchdog reset): both run the bootloader.

**Bootloader,** in this order:

1. If pending and the other slot is valid: active = other, trial on, trial boot count = 1, pending off; boot it and
   print `boot SLOT vV (trial)`.
2. Else if trial: if the count is below `tries` and the active image is valid, count + 1 and print
   `boot SLOT vV (trial)`. Otherwise revert: active = other slot, trial off, print `revert to SLOT` and continue at
   step 3.
3. Normal boot: if the active slot is valid, print `boot SLOT vV`. Else, if the other slot is valid, switch to it
   and print `fallback to SLOT` then `boot SLOT vV`. Else print `no valid image: safe mode`.

(Pending is cleared at every boot.)

**Output:** the lines above, then `final active SLOT, trial yes|no, min version M`.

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
#include <sstream>
#include <string>

struct Slot {
    bool present = false, valid = false;
    long version = 0;
};

int main() {
    Slot slots[2];
    int active = 0, tries = 1, trialCount = 0;
    bool pending = false, trial = false;
    long minVersion = 0;
    auto name = [](int s) { return s == 0 ? 'A' : 'B'; };
    auto boot = [&] {
        bool doPending = pending;
        pending = false;
        int other = 1 - active;
        if (doPending && slots[other].valid) {
            active = other;
            trial = true;
            trialCount = 1;
            std::cout << "boot " << name(active) << " v" << slots[active].version << " (trial)\n";
            return;
        }
        if (trial) {
            if (trialCount < tries && slots[active].valid) {
                ++trialCount;
                std::cout << "boot " << name(active) << " v" << slots[active].version << " (trial)\n";
                return;
            }
            active = 1 - active;
            trial = false;
            std::cout << "revert to " << name(active) << '\n';
        }
        if (slots[active].valid) {
            std::cout << "boot " << name(active) << " v" << slots[active].version << '\n';
        } else if (slots[1 - active].valid) {
            active = 1 - active;
            std::cout << "fallback to " << name(active) << '\n';
            std::cout << "boot " << name(active) << " v" << slots[active].version << '\n';
        } else {
            std::cout << "no valid image: safe mode\n";
        }
    };
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "config") {
            std::string w;
            in >> w >> tries;
        } else if (cmd == "init") {
            in >> slots[0].version;
            slots[0].present = slots[0].valid = true;
            active = 0;
            std::cout << "boot A v" << slots[0].version << '\n';
        } else if (cmd == "download") {
            long v;
            std::string mode;
            in >> v >> mode;
            Slot& s = slots[1 - active];
            s.present = true;
            s.version = v;
            s.valid = mode.empty();
            pending = false;
            std::cout << "download v" << v << " -> " << name(1 - active) << '\n';
        } else if (cmd == "install") {
            const Slot& s = slots[1 - active];
            if (!s.present || !s.valid) std::cout << "install rejected (invalid image)\n";
            else if (s.version < minVersion) std::cout << "install rejected (rollback)\n";
            else {
                pending = true;
                std::cout << "install pending v" << s.version << '\n';
            }
        } else if (cmd == "confirm") {
            if (!trial) {
                std::cout << "nothing to confirm\n";
            } else {
                trial = false;
                if (slots[active].version > minVersion) minVersion = slots[active].version;
                std::cout << "confirmed v" << slots[active].version << '\n';
            }
        } else if (cmd == "corrupt") {
            char s;
            in >> s;
            slots[s == 'A' ? 0 : 1].valid = false;
        } else if (cmd == "reboot" || cmd == "crash") {
            boot();
        }
    }
    std::cout << "final active " << name(active) << ", trial " << (trial ? "yes" : "no") << ", min version " << minVersion << '\n';
}
```

```hint
Keep the bootloader decision in one function with the three steps in order; `reboot` and `crash` both call it.
A revert falls through into the normal boot path, which also handles a reverted-to slot that turns out to be
invalid.
```

```hint
Downloads always go to the slot that is **not** active, so after a successful update and confirm, the next
download overwrites the old image.
```

```stdin
config tries 1
init 1
download 2
install
reboot
confirm
download 3 corrupt
install
download 3
install
crash
crash
download 1
install
reboot
```

```expected
boot A v1
download v2 -> B
install pending v2
boot B v2 (trial)
confirmed v2
download v3 -> A
install rejected (invalid image)
download v3 -> A
install pending v3
boot A v3 (trial)
revert to B
boot B v2
download v1 -> A
install rejected (rollback)
boot B v2
final active B, trial no, min version 2
```

```stdin
config tries 2
init 5
download 6 interrupted
install
download 6
install
reboot
crash
crash
corrupt A
reboot
```

```expected
boot A v5
download v6 -> B
install rejected (invalid image)
download v6 -> B
install pending v6
boot B v6 (trial)
boot B v6 (trial)
revert to A
boot A v5
fallback to B
boot B v6
final active B, trial no, min version 0
```

```stdin
config tries 1
init 10
confirm
download 11
install
reboot
corrupt B
reboot
corrupt A
reboot
download 12
reboot
```

```expected hidden
boot A v10
nothing to confirm
download v11 -> B
install pending v11
boot B v11 (trial)
revert to A
boot A v10
no valid image: safe mode
download v12 -> B
fallback to B
boot B v12
final active B, trial no, min version 0
```
:::
