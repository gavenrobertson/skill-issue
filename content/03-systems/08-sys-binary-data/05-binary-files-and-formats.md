---
title: Binary Files and a Versioned Format
summary: Reading and writing binary files with fstream (binary mode, read/write, gcount, sizes, error handling), unique temporary files that clean up after themselves, and designing a small file format with a magic number, a version, a header length and a checksum.
---

## Binary I/O with `fstream`

Open files in **binary mode** with `std::ios::binary`. In text mode, some platforms (Windows) translate
`"\n"` to `"\r\n"` on output and back on input, and may treat byte `0x1A` as end-of-file, which corrupts
binary data. On Linux the two modes behave the same, but write portable code anyway.

The binary operations work on raw bytes, through `char*`:

| Operation | Meaning |
| --- | --- |
| `out.write(ptr, n)` | write `n` bytes from `ptr` (a `const char*`) |
| `in.read(ptr, n)` | read up to `n` bytes into `ptr`; fewer at end of file, which sets `eof` and `fail` |
| `in.gcount()` | how many bytes the last `read` actually got |
| `in.seekg(off, dir)`, `in.tellg()` | move / query the read position (`out.seekp`/`tellp` for writing) |
| `std::filesystem::file_size(path)` | the size, without opening the file |

Streams **don't throw** by default: they set state flags, and every later operation silently does
nothing. Check the stream after opening and after reading (`if (!in)`), or turn on exceptions with
`in.exceptions(std::ios::failbit | std::ios::badbit)`.

A helper that reads a whole file into memory is the usual first step:

```cpp
std::vector<std::uint8_t> read_file(const std::filesystem::path& p) {
    std::ifstream in(p, std::ios::binary);
    if (!in) throw std::runtime_error("cannot open " + p.string());
    const auto size = std::filesystem::file_size(p);
    std::vector<std::uint8_t> data(size);
    in.read(reinterpret_cast<char*>(data.data()), static_cast<std::streamsize>(size));
    if (in.gcount() != static_cast<std::streamsize>(size)) throw std::runtime_error("short read");
    return data;
}
```

The `reinterpret_cast<char*>` here is fine: viewing any object as bytes through `char*` is allowed.
Prefer building the content in a byte buffer (with the writer from the serialization lesson) and writing
it in one call, over many tiny writes.

## Temporary files that clean up

Programs that write scratch files should use a **unique** name (two copies of the program running at once
must not clobber each other) in the system's temporary directory, and remove the file when done, even if
an exception is thrown. RAII makes that automatic:

```cpp run
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <random>
#include <string>
#include <system_error>
#include <vector>

class TempFile {
public:
    TempFile() {
        std::random_device rd;   // non-deterministic seed for a unique name
        const std::uint64_t id = (std::uint64_t{rd()} << 32) ^ rd();
        path_ = std::filesystem::temp_directory_path() / ("skill-issue-" + std::to_string(id) + ".bin");
    }
    ~TempFile() {
        std::error_code ec;                     // never throw from a destructor
        std::filesystem::remove(path_, ec);
    }
    TempFile(const TempFile&) = delete;
    TempFile& operator=(const TempFile&) = delete;
    const std::filesystem::path& path() const { return path_; }
private:
    std::filesystem::path path_;
};

int main() {
    std::filesystem::path where;
    {
        TempFile tmp;
        where = tmp.path();
        {
            std::ofstream out(tmp.path(), std::ios::binary);
            const std::vector<std::uint8_t> bytes{0xDE, 0xAD, 0xBE, 0xEF, 0x00, 0x0A};
            out.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
        }   // closing flushes the data to the file
        std::cout << "size on disk: " << std::filesystem::file_size(tmp.path()) << '\n';

        std::ifstream in(tmp.path(), std::ios::binary);
        char buf[16];
        in.read(buf, sizeof buf);               // asks for 16, the file has 6
        std::cout << "read " << in.gcount() << " bytes, eof " << in.eof() << ", last byte "
                  << static_cast<int>(static_cast<unsigned char>(buf[in.gcount() - 1])) << '\n';
    }
    std::cout << "still exists: " << std::filesystem::exists(where) << '\n';
}
```

```output
size on disk: 6
read 6 bytes, eof 1, last byte 10
still exists: 0
```

Note the byte `0x0A` (a newline) survives untouched in binary mode. (`std::tmpfile()` from `<cstdio>`
is another option when you don't need a path: it returns an anonymous `FILE*` that is deleted
automatically when closed.)

## Designing a small file format

A file format is an API that outlives your program: files written today will be read by the next version,
by other languages, on other machines. The common ingredients:

**A magic number.** The first bytes identify the format, so a reader can reject the wrong file instantly
(and tools like `file` can recognize it). PNG's 8-byte magic `89 50 4E 47 0D 0A 1A 0A` is a masterpiece:
the non-ASCII first byte catches 7-bit transfers, `PNG` is readable in a hex dump, `0D 0A` vs `0A`
catches line-ending conversions, and `1A` stops `type` on DOS.

**A version.** Usually *major* (incompatible change: old readers must refuse) and *minor* (compatible
additions: old readers can still read the parts they know).

**A header length.** If the header records its own size, a newer writer can append fields to the header
and older readers simply skip the bytes they don't understand. The same idea for records gives
**length-prefixed** or **tag-length-value** (TLV) records: unknown tags can be skipped.

**A fixed byte order and fixed widths** for every field (little-endian, `u16`, `u32`, ...), documented.

**A checksum** (CRC-32 of the payload, or of each record) to detect corruption, and **counts and lengths
that are validated** before they're trusted: a corrupt "record count = 4 billion" must not make the
reader allocate 4 billion records.

Here's a concrete example, the format used in this lesson's exercises and the challenges:

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 4 | magic `"TREC"` (`54 52 45 43`) |
| 4 | 2 | major version (`u16`, little-endian); this reader supports 1 |
| 6 | 2 | minor version (`u16`); newer minors are readable |
| 8 | 4 | header size in bytes (`u32`), at least 16 |
| 12 | 4 | record count (`u32`) |
| 16 | ... | (future header fields, skipped by this reader) |
| header size | ... | the records |

```cpp
// Reading the header defensively: every check happens BEFORE the value is used.
if (data.size() < 16) return error("file too short");
if (!std::equal(data.begin(), data.begin() + 4, "TREC")) return error("bad magic");
const auto major = load_le16(&data[4]);
if (major != 1) return error("unsupported major version");
const auto header_size = load_le32(&data[8]);
if (header_size < 16 || header_size > data.size()) return error("bad header size");
std::size_t pos = header_size;    // skip any header fields we don't know about
```

:::quiz
A reader for version 1.0 of a format opens a file written by version 1.3, whose header has two new fields.
What makes it possible for the old reader to still read the records?

- [ ] The magic number.
- [x] The header-size field: the reader jumps to `header_size` and skips the fields it doesn't know.
- [ ] The CRC.
- [ ] Nothing: any change to the header breaks old readers.

The minor version tells the reader that the file is newer but compatible; the stored header size tells
it where the records start. Without it, the old reader would interpret the new fields as record data.
:::

:::quiz
`in.read(buf, 100)` on a file with 40 bytes left. Which is true afterwards?

- [x] `in.gcount()` is 40.
- [x] `in.fail()` is true, so the next `read` does nothing until you call `in.clear()`.
- [ ] `read` throws an exception.
- [ ] The remaining 60 bytes of `buf` are set to zero.

A short read sets both `eofbit` and `failbit`. The bytes after the 40 that were read are left unchanged.
Streams only throw if you enable exceptions.
:::

:::exercise Write, read back, clean up {medium}
Write the input numbers to a **unique temporary file** in a simple binary layout, read the file back, and
remove it:

- a `u32` count, little-endian, followed by each number as an `i64`, little-endian.

Build the bytes in a `std::vector<std::uint8_t>` with shifts (portable byte order), write them with one
`write` call on a `std::ofstream` opened with `std::ios::binary`, then read the file into a new buffer
with a `std::ifstream` and decode it. Remove the file before the program ends (an RAII class is best).

**Input:** integers until end of input (`std::int64_t` range).
**Output:** `file size B bytes`, then `count N`, then `sum S` and `max M` of the decoded numbers (`max -`
if there are none), then `removed yes` if the file no longer exists.

```cpp starter
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <vector>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <random>
#include <stdexcept>
#include <string>
#include <system_error>
#include <vector>

class TempFile {
public:
    TempFile() {
        std::random_device rd;
        const std::uint64_t id = (std::uint64_t{rd()} << 32) ^ rd();
        path_ = std::filesystem::temp_directory_path() / ("skill-issue-" + std::to_string(id) + ".bin");
    }
    ~TempFile() {
        std::error_code ec;
        std::filesystem::remove(path_, ec);
    }
    TempFile(const TempFile&) = delete;
    TempFile& operator=(const TempFile&) = delete;
    const std::filesystem::path& path() const { return path_; }
private:
    std::filesystem::path path_;
};

void put(std::vector<std::uint8_t>& out, std::uint64_t v, int n) {
    for (int i = 0; i < n; ++i) out.push_back(static_cast<std::uint8_t>(v >> (8 * i)));
}

std::uint64_t get(const std::vector<std::uint8_t>& in, std::size_t pos, int n) {
    std::uint64_t v = 0;
    for (int i = 0; i < n; ++i) v |= std::uint64_t{in[pos + static_cast<std::size_t>(i)]} << (8 * i);
    return v;
}

int main() {
    std::vector<std::int64_t> values;
    std::int64_t x;
    while (std::cin >> x) values.push_back(x);

    std::vector<std::uint8_t> bytes;
    put(bytes, values.size(), 4);
    for (std::int64_t v : values) put(bytes, static_cast<std::uint64_t>(v), 8);

    std::filesystem::path where;
    {
        TempFile tmp;
        where = tmp.path();
        {
            std::ofstream out(tmp.path(), std::ios::binary);
            if (!out) throw std::runtime_error("cannot create temp file");
            out.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
        }
        const auto size = std::filesystem::file_size(tmp.path());
        std::vector<std::uint8_t> data(size);
        std::ifstream in(tmp.path(), std::ios::binary);
        in.read(reinterpret_cast<char*>(data.data()), static_cast<std::streamsize>(size));

        const auto count = static_cast<std::size_t>(get(data, 0, 4));
        long long sum = 0;
        std::int64_t mx = 0;
        for (std::size_t i = 0; i < count; ++i) {
            const auto v = static_cast<std::int64_t>(get(data, 4 + 8 * i, 8));
            sum += v;
            mx = i == 0 ? v : std::max(mx, v);
        }
        std::cout << "file size " << size << " bytes\ncount " << count << "\nsum " << sum << "\nmax ";
        if (count) std::cout << mx << '\n';
        else std::cout << "-\n";
    }
    std::cout << "removed " << (std::filesystem::exists(where) ? "no" : "yes") << '\n';
}
```

```hint
Make the name unique with `std::random_device` and put it in `std::filesystem::temp_directory_path()`.
A class whose destructor calls `std::filesystem::remove(path, ec)` cleans up on every path out of the
scope.
```

```hint
Close (or let go out of scope) the `std::ofstream` **before** reading the file or asking for its size;
until then the data may still sit in the stream's buffer.
```

```stdin
1 2 3
```

```expected
file size 28 bytes
count 3
sum 6
max 3
removed yes
```

```stdin
100 -5 -9223372036854775807
```

```expected
file size 28 bytes
count 3
sum -9223372036854775712
max 100
removed yes
```

```stdin
```

```expected hidden
file size 4 bytes
count 0
sum 0
max -
removed yes
```

```stdin
-1
```

```expected hidden
file size 12 bytes
count 1
sum -1
max -1
removed yes
```

```checks
must std::ios::binary :: Open the files in binary mode.
must std::ofstream :: Write with std::ofstream.
must std::ifstream :: Read back with std::ifstream.
must remove :: Remove the temporary file.
```
:::

:::exercise Validate a TREC header {medium}
Validate the header of a file in the `TREC` format from the lesson. The file's bytes are given in hex
(no actual file this time). Check, **in this order**, and print the first problem found:

1. at least 16 bytes, else `error: file too short`
2. bytes 0-3 are `TREC`, else `error: bad magic`
3. major version is 1, else `error: unsupported version M.m`
4. `16 <= header size <= file size`, else `error: bad header size H`

If everything is fine, print `ok: version M.m, header H bytes, R records, P payload bytes` where `P` is the
number of bytes after the header. If the minor version is greater than 2, first print
`note: newer minor version m` (the file is still readable).

**Input:** `n`, then `n` bytes as two-digit hex.
**Output:** as described.

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
}
```

```cpp solution
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <vector>

std::uint32_t le(const std::vector<std::uint8_t>& b, std::size_t pos, int n) {
    std::uint32_t v = 0;
    for (int i = 0; i < n; ++i) v |= std::uint32_t{b[pos + static_cast<std::size_t>(i)]} << (8 * i);
    return v;
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::uint8_t> b(n);
    for (auto& x : b) {
        unsigned v;
        std::cin >> std::hex >> v;
        x = static_cast<std::uint8_t>(v);
    }
    std::cout << std::dec;
    if (b.size() < 16) {
        std::cout << "error: file too short\n";
        return 0;
    }
    if (b[0] != 'T' || b[1] != 'R' || b[2] != 'E' || b[3] != 'C') {
        std::cout << "error: bad magic\n";
        return 0;
    }
    const std::uint32_t major = le(b, 4, 2), minor = le(b, 6, 2), header = le(b, 8, 4), records = le(b, 12, 4);
    if (major != 1) {
        std::cout << "error: unsupported version " << major << '.' << minor << '\n';
        return 0;
    }
    if (header < 16 || header > b.size()) {
        std::cout << "error: bad header size " << header << '\n';
        return 0;
    }
    if (minor > 2) std::cout << "note: newer minor version " << minor << '\n';
    std::cout << "ok: version " << major << '.' << minor << ", header " << header << " bytes, " << records
              << " records, " << b.size() - header << " payload bytes\n";
}
```

```hint
All multi-byte fields are little-endian: `le(b, 8, 4)` is
`b[8] | b[9] << 8 | b[10] << 16 | b[11] << 24` (after converting each byte to `std::uint32_t`).
```

```hint
Compare the header size with the file size as unsigned 32-bit or wider values; a corrupt header size like
`ff ff ff ff` must be rejected, not wrapped around.
```

```stdin
20
54 52 45 43 01 00 00 00 10 00 00 00 02 00 00 00 aa bb cc dd
```

```expected
ok: version 1.0, header 16 bytes, 2 records, 4 payload bytes
```

```stdin
16
54 52 45 44 01 00 00 00 10 00 00 00 00 00 00 00
```

```expected
error: bad magic
```

```stdin
24
54 52 45 43 01 00 05 00 14 00 00 00 07 00 00 00 99 99 99 99 01 02 03 04
```

```expected
note: newer minor version 5
ok: version 1.5, header 20 bytes, 7 records, 4 payload bytes
```

```stdin
10
54 52 45 43 01 00 00 00 10 00
```

```expected hidden
error: file too short
```

```stdin
16
54 52 45 43 02 00 01 00 10 00 00 00 00 00 00 00
```

```expected hidden
error: unsupported version 2.1
```

```stdin
16
54 52 45 43 01 00 00 00 ff ff ff ff 00 00 00 00
```

```expected hidden
error: bad header size 4294967295
```

```stdin
16
54 52 45 43 01 00 02 00 0c 00 00 00 00 00 00 00
```

```expected hidden
error: bad header size 12
```

```stdin
16
54 52 45 43 01 00 02 00 10 00 00 00 ff ff ff ff
```

```expected hidden
ok: version 1.2, header 16 bytes, 4294967295 records, 0 payload bytes
```
:::
