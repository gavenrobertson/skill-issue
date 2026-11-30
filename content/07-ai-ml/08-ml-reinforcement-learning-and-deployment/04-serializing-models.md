---
title: Saving Models in a Versioned Binary Format
summary: Design a portable weight file with a magic number, a version, explicit little-endian fields and a checksum; write it and read it back with binary streams; and validate untrusted files the way safetensors and GGUF loaders do.
---

A trained model is just numbers, but those numbers have to leave the training process: into a file,
across machines and operating systems, into a C++ inference server, maybe onto a phone. The file format
decides whether that works reliably, loads quickly and is safe to open. This lesson designs a small one,
the **SKWT** format, with the same ingredients as the real ones.

## What real formats do

| Format | Used by | Layout |
| --- | --- | --- |
| PyTorch `.pt` / `.bin` | PyTorch | a zip of Python **pickles**: loading can run arbitrary code |
| **safetensors** | Hugging Face | 8-byte header length, a JSON header (names, dtypes, shapes, offsets), raw little-endian data |
| **GGUF** | llama.cpp | magic `GGUF`, version, counts, typed key-value metadata, tensor table, aligned data |
| ONNX `.onnx` | ONNX Runtime, TensorRT | a Protocol Buffers message holding the graph **and** the weights |

The trend is clear: plain data with a small, strictly parsed header. safetensors exists because
unpickling a downloaded model is equivalent to running a downloaded program. GGUF and safetensors also
keep tensor data **aligned** so it can be memory-mapped and used in place, as the transformers module
described for llama.cpp.

## The SKWT format, version 1

All integers are **unsigned 32-bit little-endian**, floats are IEEE **float32 little-endian**:

```
offset  size     field
0       4        magic: the bytes 'S' 'K' 'W' 'T'
4       4        version (1)
8       4        tensor count T
                 then T times:
        4          name length L
        L          name (ASCII bytes, no terminator)
        4          rows
        4          cols
        4*rows*cols  values, row-major
end     4        checksum: FNV-1a 32-bit hash of every byte before it
```

Each field is there for a reason:

- **Magic number.** The first bytes identify the file type, so a loader fails clearly on a JPEG or a
  truncated download instead of misinterpreting garbage. (PNG starts with `\x89PNG`, GGUF with `GGUF`.)
- **Version.** Formats evolve. A reader checks the version first and either handles it or refuses with a
  clear message. Newer readers usually keep reading old versions (you'll write an upgrader in the
  challenges); old readers must reject newer files rather than guess.
- **Explicit endianness and sizes.** Never `fwrite` a C++ struct: its padding, alignment, the size of
  `int` and the byte order are implementation details. Write every field byte by byte in a defined order.
  x86 and ARM are both little-endian today, but the format must not depend on that.
- **Checksum.** Detects corruption (bad disks, partial copies). FNV-1a is tiny and fast; real systems use
  CRC32 or a cryptographic hash (SHA-256) when the file comes from an untrusted source.

**FNV-1a (32-bit):** start with `h = 2166136261`; for each byte `b`: `h ^= b; h *= 16777619` (in
`std::uint32_t`, so the multiplication wraps modulo `2^32`).

## Writing and reading bytes

`std::bit_cast` (from the quantization lesson) turns a `float` into its `std::uint32_t` bits; shifts and
masks split that into bytes. Reading reverses it. Using an in-memory buffer keeps the encoding separate
from the file I/O:

```cpp run
#include <bit>
#include <cstddef>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

using Bytes = std::vector<std::uint8_t>;

void put_u32(Bytes& out, std::uint32_t v) {
    for (int i = 0; i < 4; ++i) out.push_back(static_cast<std::uint8_t>(v >> (8 * i)));   // little-endian
}
void put_f32(Bytes& out, float f) { put_u32(out, std::bit_cast<std::uint32_t>(f)); }

std::uint32_t fnv1a(const Bytes& data) {
    std::uint32_t h = 2166136261u;
    for (std::uint8_t b : data) {
        h ^= b;
        h *= 16777619u;
    }
    return h;
}

int main() {
    Bytes file{'S', 'K', 'W', 'T'};
    put_u32(file, 1);                  // version
    put_u32(file, 1);                  // one tensor
    std::string name = "bias";
    put_u32(file, static_cast<std::uint32_t>(name.size()));
    file.insert(file.end(), name.begin(), name.end());
    put_u32(file, 1);                  // rows
    put_u32(file, 2);                  // cols
    put_f32(file, 1.0f);
    put_f32(file, -0.5f);
    put_u32(file, fnv1a(file));        // checksum of everything so far

    for (std::size_t i = 0; i < file.size(); ++i)
        std::cout << std::format("{:02x}", file[i]) << ((i + 1) % 16 == 0 ? '\n' : ' ');
    std::cout << "\n" << file.size() << " bytes\n";
}
```

```output
53 4b 57 54 01 00 00 00 01 00 00 00 04 00 00 00
62 69 61 73 01 00 00 00 02 00 00 00 00 00 80 3f
00 00 00 bf ca 4d f1 a2
40 bytes
```

Reading it back means doing the opposite with a **cursor** that checks it never runs past the end:

```cpp
struct Reader {
    const Bytes& data;
    std::size_t pos = 0;
    bool ok = true;                                  // false once we ran past the end
    std::uint32_t u32() {
        if (data.size() - pos < 4) { ok = false; pos = data.size(); return 0; }
        std::uint32_t v = 0;
        for (int i = 0; i < 4; ++i) v |= std::uint32_t{data[pos + i]} << (8 * i);
        pos += 4;
        return v;
    }
    float f32() { return std::bit_cast<float>(u32()); }
};
```

> **Warning:** A loader reads **untrusted input**. A corrupted header can claim a name length of 4 billion
> or `rows * cols` that overflows. Check every length against the bytes actually remaining **before**
> allocating or reading, compute sizes in 64-bit, and never index the buffer with an unchecked offset.
> Bugs here are real vulnerabilities: model loaders have had heap overflows reported against them.

## Files on disk

With `std::ofstream out(path, std::ios::binary)` and `out.write(reinterpret_cast<const char*>(bytes.data()),
size)`, the buffer goes to disk unchanged (`std::ios::binary` matters on Windows, where text mode would
translate `\n` bytes). Reading uses `std::ifstream in(path, std::ios::binary)` and either `read` into a
sized buffer or `std::istreambuf_iterator<char>`. Writing to a temporary name and then renaming it over the
real file (`std::filesystem::rename`) makes the update atomic: a crash halfway never leaves a half-written
model behind.

:::quiz
Why should a weight file **not** be written with `out.write(reinterpret_cast<const char*>(&header), sizeof(header))`
for a `struct Header { char magic[4]; std::uint32_t version; std::uint64_t count; };`?

- [ ] `reinterpret_cast` to `const char*` is undefined behavior
- [x] the struct's padding and byte order are implementation details, so the file layout would depend on the compiler and CPU
- [ ] `sizeof(header)` is always 16, which is too large
- [ ] binary streams can't write structs

Casting to `const char*` to inspect bytes is allowed. The problem is portability: the compiler may insert
padding (here 4 bytes after `version` on most 64-bit platforms), and the integers are stored in the
machine's byte order. A format should define every byte explicitly.
:::

:::quiz
A reader of version 2 of a format receives a file with version 3. What should it do?

- [ ] read it as version 2: the first fields are probably the same
- [x] refuse with a clear "unsupported version 3" error
- [ ] silently skip the unknown parts
- [ ] upgrade the file to version 2

An old reader cannot know what changed. Guessing may load wrong weights with no error at all, which is
much worse than refusing. (Formats can be designed with extensible sections that old readers may skip,
like GGUF's key-value metadata, but only where the format explicitly allows it.)
:::

:::exercise Little-endian fields {easy}
Encode fields the way the SKWT format does and print their bytes.

**Input:** commands until end of input: `u32 N` (an unsigned 32-bit integer), `f32 X` (a decimal number,
read into a `float`), `str S` (a word: its length as `u32`, then its ASCII bytes).
**Output:** for each command one line with its bytes as two-digit lowercase hex, separated by spaces.

```cpp starter
#include <bit>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <bit>
#include <cstddef>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

void put_u32(std::vector<std::uint8_t>& out, std::uint32_t v) {
    for (int i = 0; i < 4; ++i) out.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        std::vector<std::uint8_t> bytes;
        if (cmd == "u32") {
            std::uint32_t v;
            std::cin >> v;
            put_u32(bytes, v);
        } else if (cmd == "f32") {
            float f;
            std::cin >> f;
            put_u32(bytes, std::bit_cast<std::uint32_t>(f));
        } else if (cmd == "str") {
            std::string s;
            std::cin >> s;
            put_u32(bytes, static_cast<std::uint32_t>(s.size()));
            bytes.insert(bytes.end(), s.begin(), s.end());
        }
        for (std::size_t i = 0; i < bytes.size(); ++i) std::cout << (i ? " " : "") << std::format("{:02x}", bytes[i]);
        std::cout << '\n';
    }
}
```

```hint
Little-endian means the **least** significant byte first: byte `i` is `(v >> (8 * i)) & 0xFF`.
```

```hint
Read the number into a `float` directly (`float f; std::cin >> f;`), then take its bits with
`std::bit_cast<std::uint32_t>(f)`.
```

```stdin
u32 1
u32 305419896
f32 1
f32 -0.5
str bias
```

```expected
01 00 00 00
78 56 34 12
00 00 80 3f
00 00 00 bf
04 00 00 00 62 69 61 73
```

```stdin
u32 0
u32 4294967295
f32 0.1
str w
```

```expected hidden
00 00 00 00
ff ff ff ff
cd cc cc 3d
01 00 00 00 77
```
:::

:::exercise Save and load weights {medium}
Write a set of tensors to an SKWT version 1 file on disk, read the file back, check it, and print what
was loaded. Then delete the file.

Use a file name that won't clash with anything else (for example `"skwt_" + std::to_string(std::random_device{}()) + ".bin"`
in the current directory) and remove it with `std::filesystem::remove` before the program ends.

**Input:** `T`, then `T` tensors: `name rows cols` and `rows * cols` values (stored as `float`).
**Output:**

```
file: N bytes, checksum XXXXXXXX     (8 lowercase hex digits)
name [rows x cols]: v v v ...        (one line per tensor, as read back from the file, 4 decimals)
checksum ok: yes|no                  (recomputed while loading)
removed: yes|no
```

```cpp starter
#include <bit>
#include <cstdint>
#include <filesystem>
#include <format>
#include <fstream>
#include <iostream>
#include <random>
#include <string>
#include <vector>

int main() {
    int t;
    std::cin >> t;
}
```

```cpp solution
#include <bit>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <format>
#include <fstream>
#include <iostream>
#include <iterator>
#include <random>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

using Bytes = std::vector<std::uint8_t>;

void put_u32(Bytes& out, std::uint32_t v) {
    for (int i = 0; i < 4; ++i) out.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
}
std::uint32_t fnv1a(const Bytes& data, std::size_t n) {
    std::uint32_t h = 2166136261u;
    for (std::size_t i = 0; i < n; ++i) {
        h ^= data[i];
        h *= 16777619u;
    }
    return h;
}

struct Tensor {
    std::string name;
    std::uint32_t rows = 0, cols = 0;
    std::vector<float> values;
};

struct Reader {
    const Bytes& data;
    std::size_t pos = 0;
    bool ok = true;
    std::uint32_t u32() {
        if (data.size() - pos < 4) {
            ok = false;
            pos = data.size();
            return 0;
        }
        std::uint32_t v = 0;
        for (int i = 0; i < 4; ++i) v |= std::uint32_t{data[pos + i]} << (8 * i);
        pos += 4;
        return v;
    }
};

int main() {
    int t;
    std::cin >> t;
    std::vector<Tensor> tensors(t);
    for (auto& ten : tensors) {
        std::cin >> ten.name >> ten.rows >> ten.cols;
        ten.values.resize(std::size_t{ten.rows} * ten.cols);
        for (auto& v : ten.values) std::cin >> v;
    }

    Bytes out{'S', 'K', 'W', 'T'};
    put_u32(out, 1);
    put_u32(out, static_cast<std::uint32_t>(tensors.size()));
    for (const auto& ten : tensors) {
        put_u32(out, static_cast<std::uint32_t>(ten.name.size()));
        out.insert(out.end(), ten.name.begin(), ten.name.end());
        put_u32(out, ten.rows);
        put_u32(out, ten.cols);
        for (float v : ten.values) put_u32(out, std::bit_cast<std::uint32_t>(v));
    }
    put_u32(out, fnv1a(out, out.size()));

    const std::string path = "skwt_" + std::to_string(std::random_device{}()) + ".bin";
    {
        std::ofstream f(path, std::ios::binary);
        f.write(reinterpret_cast<const char*>(out.data()), static_cast<std::streamsize>(out.size()));
    }
    Bytes in;
    {
        std::ifstream f(path, std::ios::binary);
        in.assign(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
    }
    std::cout << "file: " << in.size() << " bytes, checksum "
              << std::format("{:08x}", fnv1a(in, in.size() - 4)) << '\n';

    Reader r{in};
    r.pos = 8;
    std::uint32_t count = r.u32();
    for (std::uint32_t i = 0; i < count && r.ok; ++i) {
        std::uint32_t len = r.u32();
        std::string name(in.begin() + static_cast<std::ptrdiff_t>(r.pos), in.begin() + static_cast<std::ptrdiff_t>(r.pos + len));
        r.pos += len;
        std::uint32_t rows = r.u32(), cols = r.u32();
        std::cout << name << " [" << rows << " x " << cols << "]:";
        for (std::uint32_t k = 0; k < rows * cols; ++k) std::cout << ' ' << fmt(std::bit_cast<float>(r.u32()), 4);
        std::cout << '\n';
    }
    std::size_t body = r.pos;
    std::uint32_t stored = r.u32();
    std::cout << "checksum ok: " << (r.ok && stored == fnv1a(in, body) ? "yes" : "no") << '\n';
    std::cout << "removed: " << (std::filesystem::remove(path) ? "yes" : "no") << '\n';
}
```

```hint
Build the whole file in a `std::vector<std::uint8_t>` first, compute the checksum over it, append the
checksum, then write the vector in one `write` call.
```

```hint
Close the output stream (let it go out of scope) before opening the same file for reading, so all bytes
are flushed to disk.
```

```hint
A `float` read from `"0.1"` is not exactly 0.1; it prints as `0.1000` with 4 decimals, but its bytes are
`cd cc cc 3d`. What you get back from the file must be bit-for-bit the `float` you wrote.
```

```stdin
1
bias 1 2 1 -0.5
```

```expected
file: 40 bytes, checksum a2f14dca
bias [1 x 2]: 1.0000 -0.5000
checksum ok: yes
removed: yes
```

```stdin
2
w 2 3 0.1 0.2 0.3 -1 -2 -3
b 1 3 0 0.5 1
```

```expected
file: 78 bytes, checksum 93189ea3
w [2 x 3]: 0.1000 0.2000 0.3000 -1.0000 -2.0000 -3.0000
b [1 x 3]: 0.0000 0.5000 1.0000
checksum ok: yes
removed: yes
```

```stdin
1
empty 0 0
```

```expected hidden
file: 33 bytes, checksum 3bde9c8e
empty [0 x 0]:
checksum ok: yes
removed: yes
```

```checks
must std::ios::binary :: Open the file in binary mode.
must std::filesystem::remove :: Remove the file when you are done.
```
:::

:::exercise Validate a weight file {medium}
A model server must refuse broken files with a clear message. Validate an SKWT version 1 file given as a
hex dump.

**Input:** the file's bytes as whitespace-separated two-digit hex numbers (possibly over several lines).
**Output:** exactly one line, the **first** problem found in this order:

1. fewer than 4 bytes, or the first 4 bytes are not `SKWT`: `error: bad magic`
2. the version (bytes 4 to 7) is missing: `error: truncated`; it is not 1: `error: unsupported version V`
3. any field or value runs past the end of the data, including the 4 checksum bytes: `error: truncated`
4. bytes remain after the checksum: `error: trailing bytes`
5. the checksum doesn't match: `error: checksum mismatch`

Otherwise `ok: T tensors, P parameters` (`P` is the sum of `rows * cols`).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::uint8_t> data;
    std::string hex;
    while (std::cin >> hex) data.push_back(static_cast<std::uint8_t>(std::stoul(hex, nullptr, 16)));
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

using Bytes = std::vector<std::uint8_t>;

std::uint32_t fnv1a(const Bytes& data, std::size_t n) {
    std::uint32_t h = 2166136261u;
    for (std::size_t i = 0; i < n; ++i) {
        h ^= data[i];
        h *= 16777619u;
    }
    return h;
}

struct Reader {
    const Bytes& data;
    std::size_t pos = 0;
    bool ok = true;
    std::uint32_t u32() {
        if (!ok || data.size() - pos < 4) {
            ok = false;
            return 0;
        }
        std::uint32_t v = 0;
        for (int i = 0; i < 4; ++i) v |= std::uint32_t{data[pos + i]} << (8 * i);
        pos += 4;
        return v;
    }
    void skip(std::uint64_t n) {                     // 64-bit: n may come from a hostile header
        if (!ok || data.size() - pos < n) {
            ok = false;
            return;
        }
        pos += static_cast<std::size_t>(n);
    }
};

int main() {
    Bytes data;
    std::string hex;
    while (std::cin >> hex) data.push_back(static_cast<std::uint8_t>(std::stoul(hex, nullptr, 16)));

    if (data.size() < 4 || data[0] != 'S' || data[1] != 'K' || data[2] != 'W' || data[3] != 'T') {
        std::cout << "error: bad magic\n";
        return 0;
    }
    Reader r{data};
    r.pos = 4;
    std::uint32_t version = r.u32();
    if (!r.ok) {
        std::cout << "error: truncated\n";
        return 0;
    }
    if (version != 1) {
        std::cout << "error: unsupported version " << version << '\n';
        return 0;
    }
    std::uint32_t count = r.u32();
    std::uint64_t params = 0;
    for (std::uint32_t i = 0; i < count && r.ok; ++i) {
        r.skip(r.u32());                                    // name
        std::uint64_t rows = r.u32(), cols = r.u32();
        r.skip(rows * cols * 4);
        params += rows * cols;
    }
    std::size_t body = r.pos;
    std::uint32_t stored = r.u32();
    if (!r.ok) std::cout << "error: truncated\n";
    else if (r.pos != data.size()) std::cout << "error: trailing bytes\n";
    else if (stored != fnv1a(data, body)) std::cout << "error: checksum mismatch\n";
    else std::cout << "ok: " << count << " tensors, " << params << " parameters\n";
}
```

```hint
Make the reader "sticky": once a read fails, every later read fails too, so you can parse the whole
structure and check `ok` once at the end.
```

```hint
Compare lengths with `data.size() - pos < n` rather than `pos + n > data.size()`: with a huge `n` from a
corrupted header, `pos + n` can overflow and wrap around to a small number.
```

```stdin
53 4b 57 54 01 00 00 00 01 00 00 00 04 00 00 00
62 69 61 73 01 00 00 00 02 00 00 00 00 00 80 3f
00 00 00 bf ca 4d f1 a2
```

```expected
ok: 1 tensors, 2 parameters
```

```stdin
53 4b 57 54 01 00 00 00 01 00 00 00 04 00 00 00
62 69 61 73 01 00 00 00 02 00 00 00 00 00 80 3f
00 00 00 bf ca 4d f1 a3
```

```expected
error: checksum mismatch
```

```stdin
53 4b 57 54 02 00 00 00 00 00 00 00
```

```expected
error: unsupported version 2
```

```stdin
47 47 55 46 03 00 00 00
```

```expected hidden
error: bad magic
```

```stdin
53 4b 57 54 01 00 00 00 01 00 00 00 ff ff ff ff
62 69 61 73
```

```expected hidden
error: truncated
```

```stdin
53 4b 57 54 01 00 00 00 01 00 00 00 04 00 00 00
62 69 61 73 01 00 00 00 02 00 00 00 00 00 80 3f
00 00 00 bf ca 4d f1 a2 00
```

```expected hidden
error: trailing bytes
```

```stdin
53 4b 57
```

```expected hidden
error: bad magic
```
:::
