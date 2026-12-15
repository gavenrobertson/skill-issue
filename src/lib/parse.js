// Content parser shared by the browser app and scripts/verify-content.mjs.
// Pure JS: no Vite- or Node-specific APIs. See CONTENT_GUIDE.md for the format.

const FENCE_OPEN = /^(`{3,})\s*([^\s`]*)\s*(.*)$/;

/** Languages that can be compiled and run. Exercise and example fences use these as their info string. */
export const CODE_LANGS = ['cpp', 'rust'];
const isCodeLang = (l) => CODE_LANGS.includes(l);
export const LANG_LABEL = { cpp: 'C++', rust: 'Rust' };
export const LANG_FILE = { cpp: 'main.cpp', rust: 'main.rs' };

export function slugify(s) {
  return String(s)
    .toLowerCase()
    .replace(/\+\+/g, 'pp')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Anchor id for a Markdown heading (shared by the renderer and the table of contents). */
export function headingId(raw) {
  return slugify(String(raw).replace(/[`*_]/g, ''));
}

/** Strip a leading "NN-" ordering prefix from a file/folder name. */
export function stripOrder(name) {
  return name.replace(/^\d+[-_]/, '').replace(/\.md$/, '');
}

export function parseFrontmatter(src) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: src };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return { meta, body: src.slice(m[0].length) };
}

/**
 * Split markdown into fenced code blocks and text, line by line.
 * Returns [{type:'text', text}, {type:'fence', lang, meta, code, raw}]
 */
export function splitFences(md) {
  const lines = md.split(/\r?\n/);
  const out = [];
  let buf = [];
  let i = 0;
  const flush = () => {
    if (buf.length) out.push({ type: 'text', text: buf.join('\n') });
    buf = [];
  };
  while (i < lines.length) {
    const m = lines[i].match(FENCE_OPEN);
    if (m) {
      const ticks = m[1];
      const body = [];
      let j = i + 1;
      const isClose = (l) => /^`+$/.test(l.trim()) && l.trim().length >= ticks.length;
      while (j < lines.length && !isClose(lines[j])) {
        body.push(lines[j]);
        j++;
      }
      flush();
      out.push({
        type: 'fence',
        lang: m[2] || '',
        meta: (m[3] || '').trim(),
        code: body.join('\n'),
        raw: lines.slice(i, Math.min(j + 1, lines.length)).join('\n'),
      });
      i = j + 1;
    } else {
      buf.push(lines[i]);
      i++;
    }
  }
  flush();
  return out;
}

/**
 * Split a lesson body into segments: prose markdown, :::exercise and :::quiz containers.
 * Container markers inside fenced code are ignored.
 */
export function splitContainers(body) {
  const lines = body.split(/\r?\n/);
  const segs = [];
  let buf = [];
  let inFence = null;
  let container = null; // {kind, title, lines}
  const flushProse = () => {
    if (buf.length) segs.push({ kind: 'prose', md: buf.join('\n') });
    buf = [];
  };
  for (const line of lines) {
    const fence = line.match(/^(`{3,})/);
    if (fence) {
      if (!inFence) inFence = fence[1];
      else if (/^`+$/.test(line.trim()) && line.trim().length >= inFence.length) inFence = null;
    }
    if (!inFence && !fence) {
      const open = line.match(/^:::(exercise|quiz|compare)\b\s*(.*)$/);
      if (open && !container) {
        flushProse();
        container = { kind: open[1], title: open[2].trim(), lines: [] };
        continue;
      }
      if (line.trim() === ':::' && container) {
        segs.push({ kind: container.kind, title: container.title, md: container.lines.join('\n') });
        container = null;
        continue;
      }
    }
    (container ? container.lines : buf).push(line);
  }
  if (container) {
    segs.push({ kind: container.kind, title: container.title, md: container.lines.join('\n'), unterminated: true });
  }
  flushProse();
  return segs;
}

function parseChecks(text) {
  const checks = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const m = t.match(/^(must|mustnot)\s+(.+?)\s+::\s+(.+)$/);
    if (!m) {
      checks.push({ error: `Bad check line: ${t}` });
      continue;
    }
    checks.push({ type: m[1], pattern: m[2], message: m[3] });
  }
  return checks;
}

export function parseExercise(seg, lessonId, errors) {
  const parts = splitFences(seg.md);
  // Optional difficulty suffix: ":::exercise Title {hard}". It is not part of the id.
  const dm = (seg.title || '').match(/^(.*?)\s*\{(easy|medium|hard)\}\s*$/);
  const title = (dm ? dm[1] : seg.title) || 'Exercise';
  const ex = {
    kind: 'exercise',
    title,
    difficulty: dm ? dm[2] : null,
    id: `${lessonId}/${slugify(title)}`,
    prompt: '',
    starter: '',
    solution: '',
    hints: [],
    tests: [],
    checks: [],
  };
  const prompt = [];
  let pendingStdin = null;
  for (const p of parts) {
    if (p.type === 'text') {
      prompt.push(p.text);
      continue;
    }
    if (isCodeLang(p.lang) && /^starter\b/.test(p.meta)) {
      ex.starter = p.code;
      ex.starterLang = p.lang;
      ex.starterBroken = /\bbroken\b/.test(p.meta);
    } else if (isCodeLang(p.lang) && p.meta === 'solution') {
      ex.solution = p.code;
      ex.lang = p.lang;
    } else if (p.lang === 'hint') ex.hints.push(p.code);
    else if (p.lang === 'stdin') pendingStdin = p.code;
    else if (p.lang === 'expected') {
      ex.tests.push({ stdin: pendingStdin ?? '', expected: p.code, hidden: /\bhidden\b/.test(p.meta) });
      pendingStdin = null;
    } else if (p.lang === 'checks') {
      for (const c of parseChecks(p.code)) {
        if (c.error) errors.push(`${ex.id}: ${c.error}`);
        else ex.checks.push(c);
      }
    } else prompt.push(p.raw);
  }
  ex.prompt = prompt.join('\n').trim();
  if (pendingStdin !== null) errors.push(`${ex.id}: stdin block without a following expected block`);
  if (!ex.solution) errors.push(`${ex.id}: missing solution (\`\`\`cpp solution or \`\`\`rust solution)`);
  if (!ex.starter) errors.push(`${ex.id}: missing starter`);
  if (ex.starterLang && ex.lang && ex.starterLang !== ex.lang) errors.push(`${ex.id}: starter is ${ex.starterLang} but solution is ${ex.lang}`);
  ex.lang = ex.lang || ex.starterLang || 'cpp';
  delete ex.starterLang;
  if (!ex.tests.length) errors.push(`${ex.id}: no tests`);
  if (seg.unterminated) errors.push(`${ex.id}: missing closing :::`);
  return ex;
}

export function parseQuiz(seg, lessonId, index, errors) {
  const lines = seg.md.split(/\r?\n/);
  const question = [];
  const options = [];
  const explanation = [];
  let inFence = false;
  let phase = 'q';
  let lastWasOption = false;
  for (const line of lines) {
    if (/^```/.test(line)) inFence = !inFence;
    const opt = !inFence && line.match(/^- \[( |x|X)\]\s+(.*)$/);
    if (opt && phase !== 'e') {
      phase = 'o';
      options.push({ text: opt[2], correct: opt[1].toLowerCase() === 'x' });
      lastWasOption = true;
      continue;
    }
    // An indented line right after an option continues that option's text (a wrapped Markdown list item).
    if (lastWasOption && /^\s+\S/.test(line)) {
      options[options.length - 1].text += ' ' + line.trim();
      continue;
    }
    lastWasOption = false;
    if (phase === 'q') question.push(line);
    else if (line.trim() || explanation.length) {
      phase = 'e';
      explanation.push(line.replace(/^>\s?/, ''));
    }
  }
  const id = `${lessonId}/quiz-${index + 1}`;
  if (options.length < 2) errors.push(`${id}: quiz needs at least 2 options`);
  if (!options.some((o) => o.correct)) errors.push(`${id}: quiz has no correct option`);
  if (seg.unterminated) errors.push(`${id}: missing closing :::`);
  return {
    kind: 'quiz',
    id,
    title: seg.title,
    question: question.join('\n').trim(),
    options,
    explanation: explanation.join('\n').trim(),
  };
}

/**
 * Parse one lesson markdown file.
 * @returns {{lesson, errors}}
 */
export function parseLesson(src, moduleSlug, fileName) {
  const errors = [];
  const { meta, body } = parseFrontmatter(src);
  const slug = stripOrder(fileName);
  const id = `${moduleSlug}/${slug}`;
  const segs = splitContainers(body);
  const blocks = [];
  let quizIndex = 0;
  const examples = [];
  const headings = [];
  const scanProse = (md) => {
    const parts = splitFences(md);
    for (const p of parts) {
      if (p.type !== 'text') continue;
      for (const m of p.text.matchAll(/^##\s+(.+?)\s*#*\s*$/gm)) headings.push({ text: m[1], id: headingId(m[1]) });
    }
    parts.forEach((p, i) => {
      if (p.type === 'fence' && isCodeLang(p.lang) && /\b(run|compile-error)\b/.test(p.meta)) {
        // An ```output fence right after a runnable example (only blank text between) is its expected output.
        let next = parts[i + 1];
        if (next?.type === 'text' && !next.text.trim()) next = parts[i + 2];
        examples.push({
          code: p.code,
          lang: p.lang,
          mode: /\bcompile-error\b/.test(p.meta) ? 'compile-error' : /\bpanics\b/.test(p.meta) ? 'panics' : 'run',
          warns: /\bwarns\b/.test(p.meta),
          output: next?.type === 'fence' && next.lang === 'output' ? next.code : null,
        });
      }
    });
  };
  for (const seg of segs) {
    if (seg.kind === 'prose') {
      blocks.push({ kind: 'prose', md: seg.md });
      scanProse(seg.md);
    } else if (seg.kind === 'compare') {
      // Side by side: everything before the first ```rust fence is the left (C++) column, the rest is the right (Rust) column.
      const lines = seg.md.split(/\r?\n/);
      const cut = lines.findIndex((l) => /^`{3,}\s*rust\b/.test(l));
      if (cut < 0) errors.push(`${id}: :::compare needs a \`\`\`rust fence for its right column`);
      if (seg.unterminated) errors.push(`${id}: :::compare is missing its closing :::`);
      blocks.push({ kind: 'compare', title: seg.title, left: lines.slice(0, cut < 0 ? lines.length : cut).join('\n'), right: cut < 0 ? '' : lines.slice(cut).join('\n') });
      scanProse(seg.md);
    } else if (seg.kind === 'exercise') blocks.push(parseExercise(seg, id, errors));
    else blocks.push(parseQuiz(seg, id, quizIndex++, errors));
  }
  if (!meta.title) errors.push(`${id}: missing title in frontmatter`);
  const ids = new Set();
  for (const b of blocks) {
    if (b.id && ids.has(b.id)) errors.push(`${b.id}: duplicate id (titles must be unique within a lesson)`);
    if (b.id) ids.add(b.id);
  }
  // Search text: the prose, plus each identifier that appears in code once (people search for `push_back`).
  const codeWords = new Set();
  const prose = body.replace(/```([^\n]*)\n([\s\S]*?)```/g, (_, info, code) => {
    // Only program code is worth indexing; test data (stdin/expected) is noise.
    if (/^(cpp|rust)\b/.test(info.trim())) for (const w of code.match(/[A-Za-z_][\w]*(?:::[A-Za-z_]\w*)*/g) || []) if (w.length > 2 && w.length < 40) codeWords.add(w);
    return ' ';
  });
  // Index each word once (search matches words, it doesn't need prose order), so the index stays small.
  const words = new Set(
    `${prose.replace(/^:::.*$/gm, ' ').replace(/[#>*`|]/g, ' ')} ${[...codeWords].join(' ')}`
      .toLowerCase()
      .split(/[^a-z0-9_:+#.-]+/)
      .map((w) => w.replace(/^[.:-]+|[.:-]+$/g, ''))
      .filter((w) => w.length > 1),
  );
  const text = [...words].join(' ');
  return {
    lesson: {
      id,
      slug,
      moduleSlug,
      title: meta.title || slug,
      summary: meta.summary || '',
      blocks,
      exercises: blocks.filter((b) => b.kind === 'exercise'),
      quizzes: blocks.filter((b) => b.kind === 'quiz'),
      examples,
      headings,
      searchText: `${meta.title || ''} ${text}`.toLowerCase(),
    },
    errors,
  };
}

/**
 * Build the course from a map of path -> raw string.
 * Layout: content/<NN-track>/track.json, content/<NN-track>/<NN-module>/module.json, content/<NN-track>/<NN-module>/<NN-lesson>.md
 * (A flat content/<NN-module>/... layout is still accepted and becomes a single "main" track.)
 * Lesson ids are "<module>/<lesson>" without number prefixes, so module slugs must be unique across tracks.
 */
export function buildCourse(files) {
  const tracks = new Map();
  const modules = new Map();
  const errors = [];
  const getTrack = (folder) => {
    const slug = folder ? stripOrder(folder) : 'main';
    if (!tracks.has(slug)) tracks.set(slug, { slug, folder: folder || '00-main', title: slug, description: '', modules: [] });
    return tracks.get(slug);
  };
  for (const path of Object.keys(files).sort()) {
    const tm = path.match(/content\/([^/]+)\/track\.json$/);
    if (tm) {
      try {
        Object.assign(getTrack(tm[1]), JSON.parse(files[path]));
      } catch (e) {
        errors.push(`${tm[1]}/track.json: ${e.message}`);
      }
      continue;
    }
    const m = path.match(/content\/(?:([^/]+)\/)?([^/]+)\/([^/]+)$/);
    if (!m) continue;
    const [, trackFolder, folder, file] = m;
    if (file !== 'module.json' && !file.endsWith('.md')) continue;
    const track = getTrack(trackFolder);
    const slug = stripOrder(folder);
    const where = trackFolder ? `${trackFolder}/${folder}` : folder;
    if (!modules.has(slug)) {
      const mod = { slug, folder, track: track.slug, title: slug, description: '', lessons: [], where };
      modules.set(slug, mod);
      track.modules.push(mod);
    } else if (modules.get(slug).track !== track.slug) {
      errors.push(`${where}: module slug "${slug}" is already used in track "${modules.get(slug).track}" (module names must be unique across tracks)`);
      continue;
    }
    const mod = modules.get(slug);
    if (file === 'module.json') {
      try {
        Object.assign(mod, JSON.parse(files[path]));
      } catch (e) {
        errors.push(`${where}/module.json: ${e.message}`);
      }
    } else {
      const { lesson, errors: errs } = parseLesson(files[path], slug, file);
      lesson.path = `${where}/${file}`;
      mod.lessons.push(lesson);
      errors.push(...errs.map((e) => `${where}/${file}: ${e}`));
    }
  }
  const trackList = [...tracks.values()].sort((a, b) => a.folder.localeCompare(b.folder));
  for (const t of trackList) {
    t.modules = t.modules.filter((m) => m.lessons.length).sort((a, b) => a.folder.localeCompare(b.folder));
    t.index = Number(t.folder.match(/^\d+/)?.[0]) || 0;
    t.modules.forEach((mod, mi) => {
      mod.index = Number(mod.folder.match(/^\d+/)?.[0]) || mi + 1;
      mod.trackTitle = t.title;
      mod.lessons.forEach((l, li) => {
        l.index = li + 1;
        l.moduleTitle = mod.title;
        l.moduleIndex = mod.index;
        l.track = t.slug;
      });
    });
  }
  const tracksWithContent = trackList.filter((t) => t.modules.length);
  const list = tracksWithContent.flatMap((t) => t.modules);
  const lessons = list.flatMap((mod) => mod.lessons);
  return { tracks: tracksWithContent, modules: list, lessons, errors };
}

/** Normalize program output for comparison: trim trailing spaces per line and trailing blank lines. */
export function normalizeOutput(s) {
  return String(s ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

/** Remove // and /* *\/ comments and string literal contents (rough) for static checks. */
export function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/gm, '')
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""');
}

export function runStaticChecks(code, checks) {
  const clean = stripComments(code);
  const failures = [];
  for (const c of checks) {
    let re;
    try {
      re = new RegExp(c.pattern, 'm');
    } catch {
      continue;
    }
    const hit = re.test(clean);
    if (c.type === 'must' && !hit) failures.push(c.message);
    if (c.type === 'mustnot' && hit) failures.push(c.message);
  }
  return failures;
}
