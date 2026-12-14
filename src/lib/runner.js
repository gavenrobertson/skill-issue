// Compiles and runs C++ and Rust using free public compile services, straight from the browser.
// Compiler Explorer (godbolt.org) is the default; Wandbox (wandbox.org) is a fallback.
import { normalizeOutput, runStaticChecks } from './parse.js';

export const GODBOLT_COMPILERS = [
  { id: 'g142', label: 'GCC 14.2' },
  { id: 'g152', label: 'GCC 15.2' },
  { id: 'g132', label: 'GCC 13.2' },
  { id: 'clang2110', label: 'Clang 21.1' },
];
export const STANDARDS = ['c++17', 'c++20', 'c++23'];
/** Rust uses one fixed toolchain (no setting), matching the version scripts/verify-content.mjs checks content with. */
export const RUST_COMPILER = { godbolt: 'r1970', wandbox: 'rust-1.97.1', label: 'rustc 1.97' };
// Keep in sync with RUST_FLAGS in scripts/verify-content.mjs.
export const RUST_FLAGS = ['--edition', '2024', '-C', 'opt-level=1', '-C', 'overflow-checks=on'];

/** A transient failure (rate limit, server busy) worth retrying. */
class RetryableError extends Error {}

// eslint-disable-next-line no-control-regex
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
const joinLines = (arr) => stripAnsi((arr || []).map((l) => l.text).join('\n'));
// Program output keeps its escape codes: the terminal panel renders colors and carriage returns.
const joinRaw = (arr) => (arr || []).map((l) => l.text).join('\n');

function flags(settings, lang = 'cpp') {
  if (lang === 'rust') return [...RUST_FLAGS, '--color=never'];
  const f = [`-std=${settings.std}`, '-O1', '-Wall', '-Wextra', '-pthread', '-fdiagnostics-color=never'];
  if (settings.sanitizers) f.push('-g', '-fsanitize=address,undefined', '-fno-omit-frame-pointer');
  return f;
}

async function runGodbolt(source, stdin, settings, signal, lang) {
  const compiler = lang === 'rust' ? RUST_COMPILER.godbolt : settings.compiler;
  const file = lang === 'rust' ? 'main.rs' : 'main.cpp';
  const res = await fetch(`https://godbolt.org/api/compiler/${encodeURIComponent(compiler)}/compile`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      source,
      lang: lang === 'rust' ? 'rust' : 'c++',
      options: {
        userArguments: flags(settings, lang).join(' '),
        executeParameters: { args: [], stdin: stdin ?? '' },
        compilerOptions: { executorRequest: true },
        filters: { execute: true },
        tools: [],
        libraries: [],
      },
    }),
  });
  if (res.status === 429 || res.status >= 500) throw new RetryableError(`Compiler Explorer is busy (HTTP ${res.status}). Wait a few seconds and try again.`);
  if (!res.ok) throw new Error(`Compiler Explorer returned HTTP ${res.status}.`);
  const d = await res.json();
  const build = d.buildResult || {};
  const compileOutput = [joinLines(build.stdout), joinLines(build.stderr)]
    .filter(Boolean)
    .join('\n')
    .replace(/\/app\/example\.(cpp|rs)/g, file)
    .replaceAll('<source>', file);
  if ((build.code ?? 0) !== 0 || d.didExecute === false) {
    return { compiled: false, compileOutput: compileOutput || joinLines(d.stderr) || 'Compilation failed.' };
  }
  return {
    compiled: true,
    compileOutput,
    stdout: joinRaw(d.stdout),
    stderr: joinRaw(d.stderr).replace(/\/app\/example\.(cpp|rs)/g, file),
    exitCode: d.code,
    timedOut: Boolean(d.timedOut),
    truncated: Boolean(d.truncated),
    execTime: Number(d.execTime) || null,
  };
}

async function runWandbox(source, stdin, settings, signal, lang) {
  const rust = lang === 'rust';
  const res = await fetch('https://wandbox.org/api/compile.json', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: source,
      compiler: rust ? RUST_COMPILER.wandbox : 'gcc-13.2.0',
      options: '',
      'compiler-option-raw': flags({ ...settings, std: settings.std === 'c++23' ? 'c++2b' : settings.std }, lang).join('\n'),
      stdin: stdin ?? '',
      save: false,
    }),
  });
  if (res.status === 429 || res.status >= 500) throw new RetryableError(`Wandbox is busy (HTTP ${res.status}). Wait a few seconds and try again.`);
  if (!res.ok) throw new Error(`Wandbox returned HTTP ${res.status}.`);
  const d = await res.json();
  const compileOutput = stripAnsi([d.compiler_output, d.compiler_error].filter(Boolean).join('\n')).replace(/prog\.(cc|rs)/g, rust ? 'main.rs' : 'main.cpp');
  const ran = d.program_output !== undefined || d.program_error !== undefined || /^0$/.test(d.status ?? '');
  if (!ran) return { compiled: false, compileOutput: compileOutput || 'Compilation failed.' };
  return {
    compiled: true,
    compileOutput,
    stdout: d.program_output ?? '',
    stderr: d.program_error ?? '',
    exitCode: d.signal ? null : Number(d.status),
    signal: d.signal || null,
    timedOut: /Killed|SIGKILL/.test(d.signal || ''),
  };
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });

/** Compile and run once. Returns a result object; network problems become { error }. Rate limits are retried with backoff. */
export async function runCode(source, stdin, settings, signal, lang = 'cpp') {
  const started = performance.now();
  const fn = settings.backend === 'wandbox' ? runWandbox : runGodbolt;
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fn(source, stdin, settings, signal, lang);
      return { ...r, source, wallTime: Math.round(performance.now() - started) };
    } catch (e) {
      if (e.name === 'AbortError') return { aborted: true };
      if (e instanceof RetryableError && attempt < 4) {
        try {
          await sleep(1200 * 2 ** attempt, signal);
        } catch {
          return { aborted: true };
        }
        continue;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return { error: 'You are offline. Running code needs an internet connection.' };
      return { error: e.message === 'Failed to fetch' ? 'Could not reach the compile service. Check your connection, or switch services in Settings.' : e.message };
    }
  }
}

/** Hex SHA-256 of a string (UTF-8), for tests that ship only a hash of their expected output. */
export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Run every test for an exercise. Calls onProgress(partialResults) as tests finish.
 * Returns { compileError?, error?, checkFailures, tests: [{pass, stdout, stderr, expected, stdin, exitCode}] , passed }
 */
export async function checkExercise(exercise, source, settings, onProgress, signal) {
  const checkFailures = runStaticChecks(source, exercise.checks);
  const results = exercise.tests.map(() => null);
  const runOne = async (i) => {
    const t = exercise.tests[i];
    const r = await runCode(source, t.stdin, settings, signal, exercise.lang || 'cpp');
    if (r.error || r.aborted || !r.compiled) return r;
    const got = normalizeOutput(r.stdout);
    // Large hidden tests carry only expectedHash (see vite-plugin-course.js).
    const matches = t.expectedHash ? (await sha256Hex(got)) === t.expectedHash : got === normalizeOutput(t.expected);
    results[i] = {
      ...r,
      stdin: t.stdin,
      expected: t.expectedHash ? (matches ? r.stdout : '') : t.expected,
      hidden: t.hidden,
      pass: matches && !r.timedOut && (r.exitCode === 0 || r.exitCode == null),
      outputMatches: matches,
    };
    onProgress?.({ checkFailures, tests: [...results] });
    return r;
  };

  // First test alone: if it doesn't compile there is no point in running the rest.
  const first = await runOne(0);
  if (first.aborted) return { aborted: true };
  if (first.error) return { error: first.error, checkFailures, tests: results };
  if (!first.compiled) return { compileError: first.compileOutput, checkFailures, tests: results };

  let next = 1;
  const worker = async () => {
    while (next < exercise.tests.length) {
      const i = next++;
      const r = await runOne(i);
      if (r.error) results[i] = { error: r.error, pass: false, stdin: exercise.tests[i].stdin, expected: exercise.tests[i].expected ?? '', hidden: exercise.tests[i].hidden };
    }
  };
  await Promise.all([worker(), worker()]);
  if (signal?.aborted) return { aborted: true };
  const passed = results.every((r) => r?.pass) && checkFailures.length === 0;
  return { checkFailures, tests: results, passed, compileOutput: first.compileOutput };
}
