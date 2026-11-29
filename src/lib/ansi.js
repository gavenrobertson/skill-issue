// Terminal-style rendering of program output: ANSI SGR colors/styles and carriage returns.
// Produces plain data ({ text, style }) so it can be rendered by React and unit-tested.

const BASIC = ['#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5'];
const BRIGHT = ['#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff'];

function color256(n) {
  if (n < 8) return BASIC[n];
  if (n < 16) return BRIGHT[n - 8];
  if (n < 232) {
    const v = [0, 95, 135, 175, 215, 255];
    const i = n - 16;
    return `rgb(${v[Math.floor(i / 36)]}, ${v[Math.floor(i / 6) % 6]}, ${v[i % 6]})`;
  }
  const g = 8 + (n - 232) * 10;
  return `rgb(${g}, ${g}, ${g})`;
}

function applySgr(params, s) {
  const p = params.length ? params : [0];
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === 0) s = {};
    else if (c === 1) s = { ...s, bold: true };
    else if (c === 2) s = { ...s, dim: true };
    else if (c === 3) s = { ...s, italic: true };
    else if (c === 4) s = { ...s, underline: true };
    else if (c === 7) s = { ...s, inverse: true };
    else if (c === 22) s = { ...s, bold: false, dim: false };
    else if (c === 23) s = { ...s, italic: false };
    else if (c === 24) s = { ...s, underline: false };
    else if (c === 27) s = { ...s, inverse: false };
    else if (c >= 30 && c <= 37) s = { ...s, fg: BASIC[c - 30] };
    else if (c >= 90 && c <= 97) s = { ...s, fg: BRIGHT[c - 90] };
    else if (c >= 40 && c <= 47) s = { ...s, bg: BASIC[c - 40] };
    else if (c >= 100 && c <= 107) s = { ...s, bg: BRIGHT[c - 100] };
    else if (c === 39) s = { ...s, fg: undefined };
    else if (c === 49) s = { ...s, bg: undefined };
    else if ((c === 38 || c === 48) && p[i + 1] === 5) {
      s = { ...s, [c === 38 ? 'fg' : 'bg']: color256(p[i + 2] ?? 0) };
      i += 2;
    } else if ((c === 38 || c === 48) && p[i + 1] === 2) {
      s = { ...s, [c === 38 ? 'fg' : 'bg']: `rgb(${p[i + 2] ?? 0}, ${p[i + 3] ?? 0}, ${p[i + 4] ?? 0})` };
      i += 4;
    }
  }
  return s;
}

/**
 * Apply carriage returns and backspaces per line, the way a terminal would:
 * "50%\r100%" shows "100%", "abc\b" shows "ab". Escape sequences are kept in place.
 */
export function resolveOverwrites(text) {
  return String(text)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      if (!line.includes('\r') && !line.includes('\b')) return line;
      // Work on "cells" so an escape sequence sticks to the character after it.
      const cells = [];
      let col = 0;
      let pending = '';
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '\x1b') {
          const m = line.slice(i).match(/^\x1b\[[0-9;]*[A-Za-z]/); // eslint-disable-line no-control-regex
          if (m) {
            pending += m[0];
            i += m[0].length - 1;
            continue;
          }
        }
        if (ch === '\r') col = 0;
        else if (ch === '\b') col = Math.max(0, col - 1);
        else {
          cells[col] = pending + ch;
          pending = '';
          col++;
        }
      }
      return cells.join('') + pending;
    })
    .join('\n');
}

/** Split text into styled runs: [{ text, style: { fg, bg, bold, ... } }]. Unknown escape sequences are dropped. */
export function parseAnsi(text) {
  const src = resolveOverwrites(text);
  const runs = [];
  let style = {};
  let last = 0;
  // eslint-disable-next-line no-control-regex
  const re = /\x1b\[([0-9;]*)([A-Za-z])/g;
  let m;
  const push = (t) => {
    if (!t) return;
    const prev = runs[runs.length - 1];
    if (prev && prev.style === style) prev.text += t;
    else runs.push({ text: t, style });
  };
  while ((m = re.exec(src))) {
    push(src.slice(last, m.index));
    if (m[2] === 'm') style = applySgr(m[1] ? m[1].split(';').map(Number) : [], style);
    last = re.lastIndex;
  }
  push(src.slice(last));
  return runs;
}

/** Plain text as a terminal would show it (overwrites applied, escape codes removed). */
export const plainText = (text) =>
  parseAnsi(text)
    .map((r) => r.text)
    .join('');

export const hasAnsi = (text) => /\x1b\[|\r|\b/.test(String(text || '')); // eslint-disable-line no-control-regex

/** True when the source looks like it reads standard input. */
export const readsInput = (code) => /\b(std::)?(cin|getline|scanf|getchar|fgets|fread)\b|\bstdin\b/.test(String(code || '').replace(/\/\/.*$/gm, ''));
