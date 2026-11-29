import { describe, it, expect } from 'vitest';
import { parseAnsi, resolveOverwrites, plainText, readsInput } from '../ansi.js';

describe('terminal rendering', () => {
  it('applies colors and resets', () => {
    const runs = parseAnsi('\x1b[31mred\x1b[0m plain \x1b[1;32mbold green\x1b[m');
    expect(runs.map((r) => r.text)).toEqual(['red', ' plain ', 'bold green']);
    expect(runs[0].style.fg).toBe('#cd3131');
    expect(runs[1].style).toEqual({});
    expect(runs[2].style).toMatchObject({ bold: true, fg: '#0dbc79' });
  });
  it('supports 256-color and truecolor', () => {
    expect(parseAnsi('\x1b[38;5;196mx')[0].style.fg).toBe('rgb(255, 0, 0)');
    expect(parseAnsi('\x1b[48;2;1;2;3mx')[0].style.bg).toBe('rgb(1, 2, 3)');
  });
  it('overwrites with carriage return and backspace like a terminal', () => {
    expect(resolveOverwrites('Loading 10%\rLoading 100%')).toBe('Loading 100%');
    expect(resolveOverwrites('abc\rX')).toBe('Xbc');
    expect(resolveOverwrites('abc\b\bZ')).toBe('aZc');
    expect(resolveOverwrites('one\r\ntwo')).toBe('one\ntwo');
    expect(plainText('\x1b[32m50%\r100%\x1b[0m')).toBe('100%');
  });
  it('detects programs that read input', () => {
    expect(readsInput('int x; std::cin >> x;')).toBe(true);
    expect(readsInput('std::getline(std::cin, s)')).toBe(true);
    expect(readsInput('// std::cin is not used\nstd::cout << 1;')).toBe(false);
  });
});
