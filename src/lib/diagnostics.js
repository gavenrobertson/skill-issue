// Turns GCC/Clang/rustc output into editor diagnostics, and explains the common
// messages in plain language for beginners.

const LOCATION = /^(?:main\.cpp|<source>|example\.cpp|prog\.cc):(\d+):(\d+):\s+(fatal error|error|warning|note):\s+(.*)$/;
// rustc: a header line ("error[E0382]: borrow of moved value: `v`"), then " --> main.rs:5:20".
const RUST_HEADER = /^(error|warning)(?:\[(E\d{4})\])?:\s+(.*)$/;
const RUST_ARROW = /^\s*-->\s+(?:main\.rs|<source>|example\.rs|prog\.rs):(\d+):(\d+)/;
const RUST_NOTE = /^\s*=\s+(note|help):\s+(.*)$|^(help):\s+(.*)$/;

/** rustc diagnostics: [{ line, col, severity, message, code, notes }]. Summary lines with no location are skipped. */
function parseRust(lines) {
  const out = [];
  let header = null;
  for (const raw of lines) {
    const h = raw.match(RUST_HEADER);
    if (h) {
      header = { severity: h[1], code: h[2] || null, message: h[2] ? `${h[3]} [${h[2]}]` : h[3] };
      continue;
    }
    const a = raw.match(RUST_ARROW);
    if (a && header) {
      out.push({ line: Number(a[1]), col: Number(a[2]), severity: header.severity, message: header.message, code: header.code, notes: [] });
      header = null;
      continue;
    }
    const n = raw.match(RUST_NOTE);
    if (n && out.length) out[out.length - 1].notes.push(`${n[1] || n[3]}: ${n[2] || n[4]}`.replace(/^note: /, ''));
  }
  return out;
}

/** Parse compiler output into [{ line, col, severity, message }] (notes are attached to the previous entry). */
export function parseDiagnostics(text) {
  const lines = String(text || '').split('\n');
  if (lines.some((l) => RUST_ARROW.test(l))) return parseRust(lines);
  const out = [];
  for (const raw of lines) {
    const m = raw.match(LOCATION);
    if (!m) continue;
    const [, line, col, kind, message] = m;
    if (kind === 'note') {
      if (out.length) out[out.length - 1].notes.push(message);
      continue;
    }
    out.push({ line: Number(line), col: Number(col), severity: kind === 'warning' ? 'warning' : 'error', message, notes: [] });
  }
  return out;
}

// [pattern, explanation]. The first match wins, so order from specific to general.
const EXPLAIN = [
  [/expected (?:',' or )?';' (?:before|at end)/, 'A semicolon `;` is missing at the end of a statement, usually the line *above* the one reported.'],
  [/expected '\}' at end of input/, 'A `{` was never closed. Count your braces: every `{` needs a matching `}`.'],
  [/expected '\)' before|expected '\(' before/, "Parentheses don't match up. Check that every `(` has a `)`."],
  [/missing terminating " character/, 'A string literal is not closed: it needs a closing `"` on the same line.'],
  [
    /stray '\\?\d+' in program|stray '.' in program/,
    "There is a character C++ doesn't understand, often “smart quotes” or a non-breaking space pasted from a document. Retype the quotes and spaces.",
  ],
  [/'(\w+)' is not a member of 'std'/, '`std::$1` lives in a header you haven\'t included (look for a "note: ... defined in header" line), or the name is misspelled.'],
  [
    /'(\w+)' was not declared in this scope/,
    "The compiler doesn't know `$1`. Check the spelling (C++ is case-sensitive), declare it before you use it, include the right header, or add `std::`.",
  ],
  [
    /'(\w+)' does not name a type/,
    "`$1` is used as a type but the compiler doesn't know it: missing `#include`, missing `std::`, a typo, or the type is declared later in the file.",
  ],
  [/no match for 'operator(<<|>>)'/, "The stream doesn't know how to print or read this type. For your own types, write an `operator$1` overload."],
  [/no match for 'operator/, "This operator isn't defined for these types. Check the types of both operands, or overload the operator for your class."],
  [/invalid operands of types/, "This operator can't combine these two types (for example adding two string literals: use `std::string` instead)."],
  [/no matching function for call to/, 'No overload accepts these arguments. Compare the number and types of your arguments with the "candidate" notes listed below the error.'],
  [/too many arguments to function|too few arguments to function/, 'The call has a different number of arguments than the function declares.'],
  [
    /cannot convert|invalid conversion from/,
    'The value has the wrong type for where it is used (for example a `string` where an `int` is expected). Convert it explicitly or fix the type.',
  ],
  [/narrowing conversion/, 'Brace initialization `{}` refuses conversions that can lose data (like `double` → `int`). Use a matching type or `static_cast`.'],
  [/lvalue required as left operand of assignment/, 'You can only assign to something with a memory location. Did you write `=` where you meant `==`?'],
  [/assignment of read-only|assignment of member .* in read-only object/, 'You are modifying something declared `const`.'],
  [
    /passing 'const .*' as 'this' argument discards qualifiers/,
    "You are calling a non-`const` member function on a `const` object. Mark that member function `const` if it doesn't modify the object.",
  ],
  [/use of deleted function/, "This operation was deleted, most often copying a type that can't be copied (like `std::unique_ptr`). Use `std::move` or pass by reference."],
  [
    /cannot declare variable .* to be of abstract type|invalid new-expression of abstract class/,
    "This class still has pure virtual functions (`= 0`) that aren't overridden, so you can't create objects of it.",
  ],
  [/redefinition of|redeclaration of|conflicting declaration/, 'The same name is defined twice in the same scope. Rename one or remove the duplicate.'],
  [
    /is private within this context|is protected within this context/,
    'You are accessing a private or protected member from outside the class. Use a public member function, or make it public.',
  ],
  [
    /expected unqualified-id|expected primary-expression before/,
    'A syntax error: something is missing or extra here (an operator, comma, parenthesis or brace), or code is outside a function.',
  ],
  [/jump to case label|crosses initialization/, "A variable declared inside a `case` is visible in later cases. Wrap that case's code in braces `{ }`."],
  [
    /control reaches end of non-void function/,
    'Some path through this function reaches the end without a `return` statement, which is undefined behavior for a non-`void` function.',
  ],
  [/may be used uninitialized|is used uninitialized/, 'This variable might be read before it gets a value, which is undefined behavior. Initialize it when you declare it.'],
  [/unused variable|unused parameter/, 'Declared but never used. Remove it, or use it if you forgot to.'],
  [
    /comparison of integer expressions of different signedness/,
    'Comparing a signed and an unsigned number (often `int i < v.size()`). Use `std::size_t` for the index or `std::ssize(v)`.',
  ],
  [/suggest parentheses around assignment used as truth value/, 'You wrote `=` (assignment) inside a condition. You almost certainly meant `==` (comparison).'],
  [/statement has no effect|value computed is not used/, 'This statement does nothing, for example `x == 5;` where you meant `x = 5;`.'],
  [/division by zero/, 'Dividing by zero is undefined behavior for integers.'],
  [/array subscript .* is (above|outside) array bounds/, 'This index is outside the array. Valid indexes run from 0 to size − 1.'],
  [
    /returning reference to temporary|reference to local variable .* returned|address of local variable .* returned/,
    'You return a reference or pointer to a local variable, which is destroyed when the function returns. Return by value instead.',
  ],
  [/undefined reference to `main'/, "The linker can't find `main`. Check that it is spelled `int main()` exactly."],
  [/undefined reference to/, 'Linker error: something is declared but never defined (a function prototype without a body, or a static member that is never defined).'],
];

// rustc error codes, explained for someone coming from C++.
const RUST_CODES = {
  E0382:
    'Use after move. The value was moved (assigned, passed by value, or captured by a `move` closure), so the old name is no longer valid. In C++ this would compile and read a moved-from object. Borrow it with `&` instead, or `.clone()` it if you really need two copies.',
  E0499:
    'Two mutable borrows at once. Rust allows one `&mut` to a value at a time, which is what makes data races and iterator invalidation impossible. End the first borrow before taking the second, or split the data (`split_at_mut`, separate fields).',
  E0502:
    'A shared borrow (`&`) and a mutable borrow (`&mut`) overlap. This is the bug C++ calls iterator invalidation: mutating a container while something still points into it. Finish using the shared reference first, or copy out what you need.',
  E0505: 'You moved a value while it was still borrowed. In C++ the reference would dangle. Move it after the borrow ends, or clone it.',
  E0506: 'You assigned to a value while it is borrowed. Let the borrow end first.',
  E0597:
    'The value does not live long enough: a reference would outlive the thing it points to (a dangling reference in C++). Make the value live longer, or return an owned value instead of a reference.',
  E0716: 'A temporary is dropped while still borrowed. Bind it to a `let` variable first so it lives to the end of the scope.',
  E0507: "You can't move out of a borrowed value. Clone it, take a reference, or use `std::mem::take`/`Option::take` to swap something in its place.",
  E0384: 'Assigning twice to an immutable variable. Rust variables are immutable by default (like `const` in C++). Declare it with `let mut`.',
  E0596: "Borrowing as mutable something that isn't declared mutable. Add `mut` to the variable (`let mut x`) or take `&mut self`.",
  E0308:
    'Mismatched types. Rust never converts between numeric types implicitly: use `as`, `into()` or `try_into()`. Also check for a stray `;` on the last line of a function, which turns the return value into `()`.',
  E0425: 'Unknown name: not declared in this scope, misspelled, or it needs a `use`. Rust is case-sensitive like C++.',
  E0412: 'Unknown type: misspelled, not imported with `use`, or not defined.',
  E0433: 'Failed to resolve a path: a missing `use` (e.g. `use std::collections::HashMap;`) or a misspelled module.',
  E0599: 'No such method on this type. Check the spelling, the type you actually have (maybe a reference or an `Option`), or import the trait that provides it.',
  E0277:
    'A trait bound is not satisfied: the type does not implement a trait the code needs (like `Display` for `{}`, `Debug` for `{:?}`, or `Copy`). Implement or derive it, or use a different type.',
  E0369: "This operator isn't implemented for these types. Implement the matching `std::ops` trait, or convert the operands.",
  E0282: 'The compiler cannot infer a type here. Add an annotation, e.g. `let v: Vec<i32> = ...` or `parse::<i64>()` or `collect::<Vec<_>>()`.',
  E0106:
    "Missing lifetime specifier: a returned reference must say which input it borrows from, e.g. `fn longest<'a>(a: &'a str, b: &'a str) -> &'a str`. Or return an owned `String`.",
  E0373: 'A closure (often in `thread::spawn`) may outlive a variable it borrows. Add `move` so the closure owns what it captures, or use `thread::scope`.',
  E0004: 'Non-exhaustive match: some possible values have no arm. Add the missing patterns or a `_ =>` arm. (C++ `switch` would silently fall through.)',
  E0061: 'Wrong number of arguments for this function.',
  E0063: 'A struct literal is missing fields. Every field needs a value (or use `..Default::default()`).',
  E0133: 'This operation requires an `unsafe` block: dereferencing a raw pointer, calling an `unsafe fn`, or accessing a `static mut`.',
  E0603: 'This item is private. Mark it `pub` in its module, or use a public function.',
};

export function explain(message) {
  const code = message.match(/\[(E\d{4})\]/)?.[1];
  if (code && RUST_CODES[code]) return RUST_CODES[code];
  if (/variable does not need to be mutable/.test(message)) return 'Declared `mut` but never changed. Remove `mut`: Rust likes to see what actually changes.';
  if (/is never (used|read|constructed)/.test(message)) return 'Defined but never used (dead code). Remove it, use it, or prefix the name with `_`.';
  if (/unused (variable|import)/.test(message) && /`/.test(message)) return 'Declared but never used. Remove it, or prefix the name with `_` to say it is intentional.';
  for (const [re, text] of EXPLAIN) {
    const m = message.match(re);
    if (m) return text.replace(/\$(\d)/g, (_, i) => m[Number(i)] ?? '');
  }
  return null;
}

/** Explanations for the first few distinct problems in compiler output. */
export function explainOutput(text, limit = 3) {
  const seen = new Set();
  const out = [];
  const lines = String(text || '').split('\n');
  if (lines.some((l) => RUST_ARROW.test(l))) {
    for (const d of parseRust(lines)) {
      const e = explain(d.message);
      if (e && !seen.has(e)) {
        seen.add(e);
        out.push({ line: d.line, text: e, severity: d.severity });
      }
    }
    return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1)).slice(0, limit);
  }
  for (const l of lines) {
    if (!/(error|warning)/.test(l)) continue;
    const e = explain(l);
    if (e && !seen.has(e)) {
      seen.add(e);
      const loc = l.match(LOCATION);
      out.push({ line: loc ? Number(loc[1]) : null, text: e, severity: /warning:/.test(l) ? 'warning' : 'error' });
    }
  }
  // Errors first: they stop the build; warnings are advice.
  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1)).slice(0, limit);
}

/** Explain an abnormal exit (signals show up as 128 + signal number). */
export function explainExit(code, stderr = '') {
  if (/AddressSanitizer|UndefinedBehaviorSanitizer|runtime error:/.test(stderr))
    return 'A sanitizer caught a memory or undefined-behavior bug. Read the first "ERROR" or "runtime error" line in stderr: it names the problem and the line.';
  if (/panicked at/.test(stderr)) {
    if (/index out of bounds/.test(stderr))
      return 'The program panicked: an index was out of bounds. Rust checks every `[]` index; in C++ this would be undefined behavior. Use `.get(i)` to handle a missing element.';
    if (/attempt to (add|subtract|multiply|negate|shift).* with overflow/.test(stderr))
      return 'The program panicked on integer overflow (checked in this build). Use a wider type, or `checked_`, `wrapping_` or `saturating_` arithmetic.';
    if (/called `(Option|Result)::unwrap\(\)`/.test(stderr))
      return '`unwrap()` hit a `None` or `Err` and panicked. Handle the missing value with `match`, `if let`, `?` or `unwrap_or`.';
    if (/already (mutably )?borrowed/.test(stderr))
      return 'A `RefCell` was borrowed twice in a conflicting way, which Rust checks at run time. Drop the first borrow before taking the second.';
    return 'The program panicked (read the message after "panicked at": it names the file, line and reason). A panic unwinds and exits with code 101.';
  }
  if (/terminate called after throwing/.test(stderr))
    return 'An exception was thrown and never caught, so the program was terminated. Catch it with try/catch, or fix what throws.';
  switch (code) {
    case 139:
      return "Segmentation fault: the program accessed memory it doesn't own (null or dangling pointer, or an index out of bounds). Turn on Sanitizers in Settings to find the exact line.";
    case 134:
      return 'The program aborted: a failed `assert`, an uncaught exception, or a detected memory error (like a double free).';
    case 136:
      return 'Arithmetic error (SIGFPE), most often an integer division or modulo by zero.';
    case 137:
      return 'The program was killed, usually for using too much memory or running too long.';
    default:
      return null;
  }
}
