import { describe, it, expect } from 'vitest';
import { parseLesson } from '../parse.js';
import { parseDiagnostics, explainOutput, explainExit } from '../diagnostics.js';

const F = '```';
const lessonSrc = `---
title: Moves
---

:::compare Moving a string
${F}cpp run
int main() {}
${F}

${F}output
${F}

${F}rust run
fn main() {}
${F}
:::

${F}rust run panics
fn main() { panic!("x"); }
${F}

:::exercise Square {easy}
Square it.

${F}rust starter
fn main() {}
${F}

${F}rust solution
fn main() { println!("4"); }
${F}

${F}stdin
2
${F}

${F}expected
4
${F}
:::
`;

describe('Rust content', () => {
  const { lesson, errors } = parseLesson(lessonSrc, 'rs-m', '01-moves.md');

  it('parses compare blocks into a C++ and a Rust column', () => {
    expect(errors).toEqual([]);
    const cmp = lesson.blocks.find((b) => b.kind === 'compare');
    expect(cmp.title).toBe('Moving a string');
    expect(cmp.left).toMatch(/```cpp run/);
    expect(cmp.left).not.toMatch(/```rust/);
    expect(cmp.right).toMatch(/^```rust run/);
  });

  it('collects examples with their language and mode', () => {
    expect(lesson.examples.map((e) => `${e.lang}:${e.mode}`)).toEqual(['cpp:run', 'rust:run', 'rust:panics']);
  });

  it('takes the exercise language from its solution', () => {
    expect(lesson.exercises[0].lang).toBe('rust');
  });

  it('rejects a starter and solution in different languages', () => {
    const bad = parseLesson(lessonSrc.replace('rust starter', 'cpp starter'), 'rs-m', '01-moves.md');
    expect(bad.errors.join('\n')).toMatch(/starter is cpp but solution is rust/);
  });

  it('defaults exercises without a language to C++', () => {
    const cpp = parseLesson(lessonSrc.replace('rust starter', 'cpp starter').replace('rust solution', 'cpp solution'), 'rs-m', '01-moves.md');
    expect(cpp.lesson.exercises[0].lang).toBe('cpp');
  });
});

describe('rustc diagnostics', () => {
  const out = [
    'error[E0382]: borrow of moved value: `v`',
    ' --> main.rs:4:20',
    '  |',
    '  = note: move occurs because `v` has type `Vec<i32>`',
    'help: consider cloning the value',
    '',
    'warning: unused variable: `w`',
    ' --> main.rs:3:9',
    '',
    'error: aborting due to 1 previous error; 1 warning emitted',
  ].join('\n');

  it('reads the location from the --> line', () => {
    const d = parseDiagnostics(out);
    expect(d).toHaveLength(2);
    expect(d[0]).toMatchObject({ line: 4, col: 20, severity: 'error', code: 'E0382' });
    expect(d[0].notes).toHaveLength(2);
    expect(d[1]).toMatchObject({ line: 3, col: 9, severity: 'warning' });
  });

  it('explains error codes in C++ terms, errors first', () => {
    const e = explainOutput(out);
    expect(e[0].severity).toBe('error');
    expect(e[0].text).toMatch(/Use after move/);
  });

  it('explains panics', () => {
    expect(explainExit(101, "thread 'main' panicked at main.rs:2:5:\nindex out of bounds: the len is 3 but the index is 7")).toMatch(/out of bounds/);
    expect(explainExit(101, "thread 'main' panicked at main.rs:2:5:\nattempt to add with overflow")).toMatch(/overflow/);
  });
});
