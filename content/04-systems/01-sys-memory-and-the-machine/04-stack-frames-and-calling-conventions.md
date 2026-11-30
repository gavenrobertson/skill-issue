---
title: Stack Frames and Calling Conventions
summary: What really happens when one function calls another on x86-64: call and ret, the frame layout, the System V calling convention for arguments and return values, caller- and callee-saved registers, and why some structs travel in registers while others go through memory.
---

## A function call, instruction by instruction

The CPU has no idea what a "function" is. It has a **stack pointer** register (`rsp`), an instruction
pointer (`rip`), and two instructions:

- `call f` pushes the address of the next instruction (the **return address**) onto the stack and jumps
  to `f`.
- `ret` pops that address off the stack and jumps back to it.

Everything else (where arguments go, who saves which registers, where locals live) is a **calling
convention**: an agreement between caller and callee, part of the platform's ABI. On x86-64 Linux and
macOS that's the **System V AMD64 ABI**; Windows uses a different one.

Here is what GCC generates for a small function at `-O0` (no optimization), shown in Intel syntax as on
Compiler Explorer:

```cpp
int add3(int a, int b, int c) { int t = a + b; return t + c; }
```

```text
add3(int, int, int):
    push  rbp                     ; save the caller's frame pointer
    mov   rbp, rsp                ; rbp = base of our frame
    mov   DWORD PTR [rbp-20], edi ; spill a, b, c (they arrived in registers) to the stack
    mov   DWORD PTR [rbp-24], esi
    mov   DWORD PTR [rbp-28], edx
    mov   edx, DWORD PTR [rbp-20]
    mov   eax, DWORD PTR [rbp-24]
    add   eax, edx
    mov   DWORD PTR [rbp-4], eax  ; t lives at rbp-4
    mov   edx, DWORD PTR [rbp-4]
    mov   eax, DWORD PTR [rbp-28]
    add   eax, edx                ; the result goes in eax
    pop   rbp                     ; restore the caller's frame pointer
    ret
```

And at `-O2`:

```text
add3(int, int, int):
    lea   eax, [rdi+rsi]
    add   eax, edx
    ret
```

At `-O0` every variable gets a stack slot so a debugger can show it; with optimization, values live in
registers and the frame disappears entirely. (This function never calls anything, so it didn't even move
`rsp`: System V gives leaf functions a 128-byte **red zone** below `rsp` they may use without adjusting it.)

## The stack frame

A function that needs stack space (locals that don't fit in registers, arrays, saved registers, space for
calls it makes) sets up a **frame**. The stack grows toward lower addresses:

```text
 higher addresses
 ┌─────────────────────────────┐
 │ caller's frame              │
 │ stack arguments 7, 8, ...   │  [rsp+8], [rsp+16], ... at the moment of entry
 ├─────────────────────────────┤
 │ return address              │  pushed by `call`  ([rsp] at entry)
 ├─────────────────────────────┤
 │ saved rbp (optional)        │  frame pointer chain, used by debuggers/profilers
 │ saved callee-saved regs     │  rbx, r12-r15 if this function uses them
 │ local variables, arrays     │
 │ stack canary (if protected) │
 │ outgoing call area          │
 └─────────────────────────────┘ ← rsp (16-byte aligned before every `call`)
 lower addresses
```

Two details matter in practice:

- **Alignment:** `rsp` must be a multiple of 16 just before each `call` instruction (so the callee sees
  `rsp % 16 == 8` on entry, because the return address was pushed). SSE instructions that spill vector
  registers rely on this.
- **The return address is right above your locals.** Writing past the end of a local array overwrites it,
  and `ret` then jumps wherever the overwritten bytes say: the classic *stack buffer overflow* exploit.
  GCC's `-fstack-protector` places a random **canary** value between the locals and the return address and
  checks it before returning; a mismatch aborts with `*** stack smashing detected ***`.

```cpp
void vulnerable(const char* input) {
    char name[16];
    std::strcpy(name, input);     // UB if input has 16+ chars: overwrites the canary, saved rbp, return address
}
```

## Passing arguments (System V AMD64)

Arguments are classified, then assigned to registers in order:

| Class | Types | Registers, in order |
| --- | --- | --- |
| INTEGER | `bool`, `char`, `short`, `int`, `long`, pointers, references, enums | `rdi`, `rsi`, `rdx`, `rcx`, `r8`, `r9` |
| SSE | `float`, `double` | `xmm0` to `xmm7` |
| MEMORY | big or non-trivial structs, arguments that didn't fit | the stack, 8 bytes per slot |

The two classes are counted **separately**: in `f(int a, double b, long c)`, `a` goes in `rdi`, `b` in
`xmm0` and `c` in `rsi`. When the registers of a class run out, further arguments of that class go on
the stack: at the moment the callee starts, the 7th integer argument is at `[rsp+8]`, the next at
`[rsp+16]`, and so on.

```text
long many(long a, long b, long c, long d, long e, long f, long g, long h);

many(long, long, long, long, long, long, long, long):     ; -O2
    add   rdi, rsi                 ; a + b
    add   rdi, rdx                 ; + c
    add   rdi, rcx                 ; + d
    add   rdi, r8                  ; + e
    lea   rax, [rdi+r9]            ; + f
    add   rax, QWORD PTR [rsp+8]   ; + g   (first stack argument)
    add   rax, QWORD PTR [rsp+16]  ; + h
    ret
```

**Return values** come back in `rax` (integers and pointers, with `rdx` for a second eightbyte) or
`xmm0` (floating point, with `xmm1`). A **member function** gets `this` as a hidden first argument in
`rdi`, so its explicit arguments start at `rsi`.

> **Note:** Windows x64 uses only four argument registers (`rcx`, `rdx`, `r8`, `r9`, or `xmm0` to `xmm3`
> by position, not by class) and requires the caller to reserve 32 bytes of "shadow space". Code that
> crosses that boundary needs the right convention, which is exactly what ABI annotations are for.

### Who saves what

A function call may clobber registers, so the ABI splits them:

| | Registers | Rule |
| --- | --- | --- |
| **caller-saved** (volatile) | `rax`, `rcx`, `rdx`, `rsi`, `rdi`, `r8` to `r11`, all `xmm` | the callee may overwrite them; the caller must save anything it still needs |
| **callee-saved** | `rbx`, `rbp`, `r12` to `r15`, `rsp` | the callee must restore them before returning |

That's why a loop that calls a function keeps its counter in `rbx` or `r12`: the value survives the call
without being spilled to memory.

## Structs: registers or memory?

Small structs are passed and returned **in registers**, split into 8-byte chunks ("eightbytes"), each
classified on its own: an eightbyte containing any integer field is INTEGER, one containing only
`float`/`double` is SSE. Larger structs, and any type that is **not trivially copyable** (a user-defined
copy constructor, move constructor or destructor), go through memory: the caller reserves space and
passes its address as a hidden first argument in `rdi`, and the callee returns that address in `rax`.

```text
struct A { double d; long l; };          A fa();   // movsd xmm0, ...   mov eax, 7     -> xmm0 + rax
struct B { float x, y, z; };             B fb();   // x, y packed in xmm0; z in xmm1  -> xmm0 + xmm1
struct C { char c; float f; };           C fc();   // one eightbyte with a char      -> rax
struct D { int i; float f; double d; };  D fd();   // eightbyte 0 INTEGER, 1 SSE      -> rax + xmm0
struct E { char c[17]; };                E fe();   // 17 bytes > 16                   -> memory via rdi
```

You can predict the "register or memory" half from type traits:

```cpp run
#include <iostream>
#include <memory>
#include <string>
#include <type_traits>

struct Point { double x, y; };            // 16 bytes, trivially copyable: two SSE registers
struct Big { long a, b, c; };             // 24 bytes: memory
struct Logged {                           // 8 bytes, but a user-provided destructor: memory
    long id;
    ~Logged() {}
};

template <typename T>
void report(const char* name) {
    bool in_registers = sizeof(T) <= 16 && std::is_trivially_copyable_v<T>;
    std::cout << name << ": " << sizeof(T) << " bytes, "
              << (in_registers ? "registers" : "memory (hidden pointer)") << '\n';
}

int main() {
    report<Point>("Point");
    report<Big>("Big");
    report<Logged>("Logged");
    report<int*>("int*");
    report<std::unique_ptr<int>>("unique_ptr<int>");
    report<std::string>("std::string");
}
```

```output
Point: 16 bytes, registers
Big: 24 bytes, memory (hidden pointer)
Logged: 8 bytes, memory (hidden pointer)
int*: 8 bytes, registers
unique_ptr<int>: 8 bytes, memory (hidden pointer)
std::string: 32 bytes, memory (hidden pointer)
```

That last-but-one line is a famous performance footnote: a `std::unique_ptr<int>` is the same 8 bytes as
a raw pointer, but because it has a non-trivial destructor, passing it by value means passing a pointer to
a temporary in memory, not the pointer itself in a register. (This is a simplified rule; the full
classification also handles unions, unaligned fields and `long double`.)

## The cost of a call, and how it disappears

A call costs a few cycles: the `call`/`ret` pair, moving arguments into the right registers, saving
callee-saved registers, and sometimes spilling live values. More importantly, it's an **optimization
barrier**: the compiler can't see what the callee does to memory. **Inlining** removes the call entirely
and lets the optimizer work across the boundary, which is why small functions in headers are so cheap.
With optimization, GCC also turns a call in tail position (`return f(x);`) into a plain `jmp`: a **tail
call** reuses the current frame, so tail-recursive code runs in constant stack space (but don't rely on it,
because it isn't guaranteed).

## Stack depth

Every active call holds a frame until it returns. With an 8 MiB stack and, say, 100-byte frames, you get
about 80,000 nested calls before the guard page is hit:

```cpp
long depth(long n) {
    volatile char pad[100];            // make each frame bigger
    pad[0] = 0;
    return n == 0 ? 0 : 1 + depth(n - 1);
}
// depth(10'000'000) -> Segmentation fault (stack overflow), not an exception you can catch
```

Recursion over input-sized data (a linked list, a degenerate tree, a deeply nested JSON document) can
crash on adversarial input. Use an explicit `std::vector` as a stack instead, or bound the depth.

## Common mistakes

- **Returning a pointer or reference to a local.** Its frame is reused by the next call.
- **Huge locals** (`char buf[1 << 24];`) overflow the stack; threads often have smaller stacks than `main`.
- **Unbounded recursion on input data**: a crash, not an exception.
- **Assuming arguments live in memory** (for example taking an argument's address to "pass by reference"
  into assembly). With optimization most arguments never touch the stack.
- **Mixing calling conventions** (calling a Windows-ABI function pointer as System V) corrupts registers.

:::quiz
`double f(int a, double b, int* c, float d);` on x86-64 Linux. Where does `c` arrive?

- [ ] `rdx`
- [x] `rsi`
- [ ] `xmm2`
- [ ] on the stack

Integer and SSE arguments are counted separately: `a` is the first INTEGER argument (`rdi`), `b` the
first SSE (`xmm0`), `c` the second INTEGER (`rsi`), and `d` the second SSE (`xmm1`).
:::

:::quiz
Which registers is a function allowed to overwrite **without** restoring them? (select all that apply)

- [x] `rax`
- [ ] `rbx`
- [x] `rdi`
- [x] `xmm3`
- [ ] `r12`

`rax`, `rdi` and all `xmm` registers are caller-saved: if the caller needs their values after the call, it
must save them itself. `rbx`, `rbp`, `r12` to `r15` are callee-saved.
:::

:::exercise Peak stack usage {easy}
Simulate the stack of one thread. Each call pushes a frame of `FRAME + 8` bytes (the locals plus the
return address), rounded up to a multiple of 16 for alignment. `ret` pops the most recent frame. The stack
has a size limit.

**Input:** the limit in bytes, then commands until the input ends: `call NAME FRAME` or `ret`. Every `ret`
has a matching call.
**Output:**
- If a call would make the total usage exceed the limit, print `stack overflow in NAME at depth D`
  (`D` = number of frames already on the stack) and stop processing commands.
- At the end (also after an overflow), print `peak=P depth=D`: the largest total usage reached and the
  largest number of frames on the stack at once.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    long limit;
    std::cin >> limit;
    std::string cmd;
    while (std::cin >> cmd) {
    }
    std::cout << "peak=0 depth=0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    long limit;
    std::cin >> limit;
    std::vector<long> frames;
    long used = 0, peak = 0;
    std::size_t max_depth = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "call") {
            std::string name;
            long frame;
            std::cin >> name >> frame;
            long bytes = (frame + 8 + 15) / 16 * 16;
            if (used + bytes > limit) {
                std::cout << "stack overflow in " << name << " at depth " << frames.size() << '\n';
                break;
            }
            frames.push_back(bytes);
            used += bytes;
            peak = std::max(peak, used);
            max_depth = std::max(max_depth, frames.size());
        } else if (cmd == "ret") {
            used -= frames.back();
            frames.pop_back();
        }
    }
    std::cout << "peak=" << peak << " depth=" << max_depth << '\n';
}
```

```hint
Round up to a multiple of 16 with `(n + 15) / 16 * 16`, where `n = FRAME + 8`.
```

```hint
Remember each frame's size (a `std::vector<long>` used as a stack) so that `ret` subtracts the right amount.
```

```stdin
1000
call main 40
call parse 100
ret
call eval 8
call eval 8
ret
ret
ret
```

```expected
peak=160 depth=3
```

```stdin
100
call main 0
call f 24
call g 50
call h 0
```

```expected hidden
stack overflow in g at depth 2
peak=48 depth=2
```

```stdin
64
call main 56
```

```expected hidden
peak=64 depth=1
```

```stdin
16
```

```expected hidden
peak=0 depth=0
```
:::

:::exercise Where do the arguments go? {medium}
Apply the System V AMD64 calling convention to function signatures.

**Input:** one function per line until the input ends: `RET NAME T1 T2 ...` (zero or more parameter
types). Types are `bool`, `char`, `short`, `int`, `long`, `pointer` (INTEGER class) and `float`, `double`
(SSE class); `RET` is one of those or `void`. If `NAME` contains `::`, the function is a non-static member
function and has a hidden `this` pointer as its first argument.

**Output:** one line per function: `NAME:` followed by ` T=LOC` for each argument in order (with
` this=rdi` first for member functions), then ` ret=LOC`. Argument locations are register names
(`rdi`, `rsi`, `rdx`, `rcx`, `r8`, `r9` for INTEGER, `xmm0` to `xmm7` for SSE) or, once a class's
registers are used up, the stack slot `[rsp+8]`, `[rsp+16]`, ... in argument order (stack slots are
shared by both classes). The return location is `rax`, `xmm0` or `none` for `void`.

```text
double scale double int pointer float
  -> scale: double=xmm0 int=rdi pointer=rsi float=xmm1 ret=xmm0
```

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string ret, name;
        in >> ret >> name;
        std::cout << name << ": ret=rax\n";
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    const std::vector<std::string> int_regs{"rdi", "rsi", "rdx", "rcx", "r8", "r9"};
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string ret, name;
        if (!(in >> ret >> name)) continue;
        std::size_t next_int = 0, next_sse = 0, stack_offset = 8;
        std::cout << name << ':';
        if (name.find("::") != std::string::npos) {
            std::cout << " this=" << int_regs[next_int++];
        }
        std::string type;
        while (in >> type) {
            const bool sse = type == "float" || type == "double";
            std::cout << ' ' << type << '=';
            if (sse && next_sse < 8) {
                std::cout << "xmm" << next_sse++;
            } else if (!sse && next_int < int_regs.size()) {
                std::cout << int_regs[next_int++];
            } else {
                std::cout << "[rsp+" << stack_offset << ']';
                stack_offset += 8;
            }
        }
        std::cout << " ret=";
        if (ret == "void") std::cout << "none";
        else if (ret == "float" || ret == "double") std::cout << "xmm0";
        else std::cout << "rax";
        std::cout << '\n';
    }
}
```

```hint
Keep two separate counters, one for INTEGER registers and one for SSE registers, plus one shared stack
offset that starts at 8 (`[rsp]` holds the return address).
```

```hint
`this` uses up `rdi`, so a member function's first integer parameter arrives in `rsi`.
```

```stdin
int add int int
double scale double int pointer float
void Widget::resize int int
```

```expected
add: int=rdi int=rsi ret=rax
scale: double=xmm0 int=rdi pointer=rsi float=xmm1 ret=xmm0
Widget::resize: this=rdi int=rsi int=rdx ret=none
```

```stdin
long many long long long long long long long long
void none
```

```expected hidden
many: long=rdi long=rsi long=rdx long=rcx long=r8 long=r9 long=[rsp+8] long=[rsp+16] ret=rax
none: ret=none
```

```stdin
float mix float float float float float float float float float int double long
bool Obj::check pointer pointer pointer pointer pointer pointer
```

```expected hidden
mix: float=xmm0 float=xmm1 float=xmm2 float=xmm3 float=xmm4 float=xmm5 float=xmm6 float=xmm7 float=[rsp+8] int=rdi double=[rsp+16] long=rsi ret=xmm0
Obj::check: this=rdi pointer=rsi pointer=rdx pointer=rcx pointer=r8 pointer=r9 pointer=[rsp+8] ret=rax
```
:::

:::exercise Returned in registers or memory? {hard}
Implement the System V rule for **returning** a struct.

1. Lay the struct out normally (x86-64 sizes; each scalar's alignment equals its size).
2. If it is larger than 16 bytes, or marked `nontrivial` (it has a user-provided copy/move constructor or
   destructor), it is returned in **memory**: the caller passes a hidden pointer in `rdi`.
3. Otherwise split it into eightbytes (bytes 0 to 7, and 8 to 15 if the size is over 8). An eightbyte that
   contains any INTEGER field (`char`, `short`, `int`, `long`, `pointer`) is INTEGER; one that contains only
   SSE fields (`float`, `double`) is SSE. Array elements count as separate fields.
4. INTEGER eightbytes are returned in `rax` and then `rdx`; SSE eightbytes in `xmm0` and then `xmm1`, in
   eightbyte order.

**Input:** struct definitions until the input ends. Each is a line `struct NAME` or
`struct NAME nontrivial`, then lines `TYPE FIELD` (types as above, optionally an array like `float[3]`),
then `end`. Every struct has at least one field.

**Output:** one line per struct: `NAME: sizeof=S in REG1` or `NAME: sizeof=S in REG1 REG2` (registers in
eightbyte order), or `NAME: sizeof=S in memory`.

```text
struct D          ->   D: sizeof=16 in rax xmm0
int i
float f
double d
end
```

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    while (std::cin >> word) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    const std::map<std::string, std::size_t> sizes{
        {"char", 1}, {"short", 2}, {"int", 4}, {"long", 8},
        {"pointer", 8}, {"float", 4}, {"double", 8}};

    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream header(line);
        std::string kw, name, flag;
        if (!(header >> kw >> name) || kw != "struct") continue;
        header >> flag;
        const bool nontrivial = flag == "nontrivial";

        std::size_t offset = 0, align = 1;
        bool has_int[2] = {false, false};
        bool has_sse[2] = {false, false};
        while (std::getline(std::cin, line) && line != "end") {
            std::istringstream in(line);
            std::string type, field;
            in >> type >> field;
            std::size_t count = 1;
            if (auto b = type.find('['); b != std::string::npos) {
                count = std::stoul(type.substr(b + 1));
                type = type.substr(0, b);
            }
            const std::size_t sz = sizes.at(type);
            const bool sse = type == "float" || type == "double";
            offset = (offset + sz - 1) / sz * sz;
            if (sz > align) align = sz;
            for (std::size_t i = 0; i < count; ++i, offset += sz) {
                std::size_t eightbyte = offset / 8;          // aligned scalars never straddle
                if (eightbyte < 2) (sse ? has_sse : has_int)[eightbyte] = true;
            }
        }
        const std::size_t size = (offset + align - 1) / align * align;

        std::cout << name << ": sizeof=" << size << " in";
        if (size > 16 || nontrivial) {
            std::cout << " memory\n";
            continue;
        }
        int next_int = 0, next_sse = 0;
        const char* int_regs[] = {"rax", "rdx"};
        const char* sse_regs[] = {"xmm0", "xmm1"};
        for (std::size_t e = 0; e < (size + 7) / 8; ++e) {
            if (has_int[e]) std::cout << ' ' << int_regs[next_int++];
            else std::cout << ' ' << sse_regs[next_sse++];
        }
        std::cout << '\n';
    }
}
```

```hint
First compute each field's offset (and each array element's offset). The eightbyte a field belongs to is
`offset / 8`. Record, per eightbyte, whether you saw an integer field and whether you saw an SSE field.
```

```hint
INTEGER wins: `struct { float f; int i; }` is one eightbyte with an `int` in it, so it comes back in `rax`.
```

```hint
Registers are handed out per class in eightbyte order: `{ double d; long l; }` is `xmm0 rax`, while
`{ long l; double d; }` is `rax xmm0`, and `{ int a, b, c, d; }` is `rax rdx`.
```

```stdin
struct A
double d
long l
end
struct B
float x
float y
float z
end
struct D
int i
float f
double d
end
struct E
char[17] text
end
```

```expected
A: sizeof=16 in xmm0 rax
B: sizeof=12 in xmm0 xmm1
D: sizeof=16 in rax xmm0
E: sizeof=17 in memory
```

```stdin
struct Pair
int a
int b
end
struct Quad
int[4] v
end
struct Mixed
float f
char c
end
struct Wrapper nontrivial
pointer p
end
```

```expected hidden
Pair: sizeof=8 in rax
Quad: sizeof=16 in rax rdx
Mixed: sizeof=8 in rax
Wrapper: sizeof=8 in memory
```

```stdin
struct F
float[2] xy
int tag
end
struct G
char c
end
struct H
short s
double d
end
struct V
double[2] v
end
struct W
long[2] a
char c
end
```

```expected hidden
F: sizeof=12 in xmm0 rax
G: sizeof=1 in rax
H: sizeof=16 in rax xmm0
V: sizeof=16 in xmm0 xmm1
W: sizeof=24 in memory
```
:::
