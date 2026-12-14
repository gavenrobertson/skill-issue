// Vite plugin: parses the Markdown course at build time.
//   virtual:course         small index (modules, lesson titles, exercise/quiz ids) loaded up front
//   /content/x.md?lesson   one parsed lesson, loaded lazily when it is opened
//   virtual:course-search  full-text search index, loaded when search is first used
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildCourse, parseLesson, stripOrder, normalizeOutput } from './src/lib/parse.js';

const INDEX = 'virtual:course';
const isLarge = (t) => t.stdin.length + t.expected.length > 2000;
// Large hidden tests ship a SHA-256 of their normalized expected output instead of the text: the browser
// hashes the program's output the same way (src/lib/runner.js). Learners never see a hidden test's
// expected text before it passes, and after it passes it equals their output.
const compact = (t) =>
  isLarge(t) && t.hidden ? { stdin: t.stdin, hidden: true, expectedHash: createHash('sha256').update(normalizeOutput(t.expected), 'utf8').digest('hex') } : t;
const SEARCH = 'virtual:course-search';

function readContent(root) {
  const base = path.join(root, 'content');
  const files = {};
  const abs = [];
  // content/<track>/track.json, content/<track>/<module>/{module.json,*.md}
  const walk = (dir, depth) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) {
        if (depth < 2) walk(p, depth + 1);
      } else if (name.endsWith('.md') || name === 'module.json' || name === 'track.json') {
        files[`content/${path.relative(base, p).split(path.sep).join('/')}`] = fs.readFileSync(p, 'utf8');
        abs.push(p);
      }
    }
  };
  walk(base, 0);
  return { files, abs };
}

export default function coursePlugin() {
  let root = process.cwd();
  let warned = '';
  const build = (ctx) => {
    const { files, abs } = readContent(root);
    abs.forEach((p) => ctx.addWatchFile(p));
    const course = buildCourse(files);
    const msg = course.errors.join('\n');
    if (msg && msg !== warned) ctx.warn(`Content problems (run npm run verify):\n${msg}`);
    warned = msg;
    return course;
  };

  return {
    name: 'skill-issue-course',
    configResolved(config) {
      root = config.root;
    },
    resolveId(id) {
      if (id === INDEX || id === SEARCH) return '\0' + id;
    },
    load(id) {
      if (id === '\0' + INDEX) {
        const course = build(this);
        const tracks = course.tracks.map((t) => ({
          slug: t.slug,
          title: t.title,
          tagline: t.tagline || '',
          description: t.description,
          level: t.level || '',
          language: t.language || 'cpp',
          index: t.index,
          prerequisites: t.prerequisites || [],
          modules: t.modules.map((m) => m.slug),
        }));
        const modules = course.modules.map((m) => ({
          slug: m.slug,
          track: m.track,
          trackTitle: m.trackTitle,
          title: m.title,
          description: m.description,
          index: m.index,
          lessons: m.lessons.map((l) => ({
            id: l.id,
            slug: l.slug,
            moduleSlug: l.moduleSlug,
            title: l.title,
            summary: l.summary,
            index: l.index,
            moduleTitle: l.moduleTitle,
            moduleIndex: l.moduleIndex,
            track: l.track,
            headings: l.headings,
            exercises: l.exercises.map((e) => ({ id: e.id, title: e.title, difficulty: e.difficulty })),
            quizzes: l.quizzes.map((q) => ({ id: q.id })),
          })),
        }));
        const loaders = course.lessons.map((l) => `${JSON.stringify(l.id)}: () => import(${JSON.stringify(`/content/${l.path}?lesson`)})`);
        return `export const tracks = ${JSON.stringify(tracks)};\nexport const modules = ${JSON.stringify(modules)};\nexport const loaders = {\n${loaders.join(',\n')}\n};\n`;
      }
      if (id === '\0' + SEARCH) {
        const course = build(this);
        const index = Object.fromEntries(course.lessons.map((l) => [l.id, l.searchText]));
        return `export default ${JSON.stringify(index)};`;
      }
      if (id.endsWith('.md?lesson') || id.endsWith('.md?tests')) {
        const isTests = id.endsWith('?tests');
        const file = id.replace(/\?(lesson|tests)$/, '');
        this.addWatchFile(file);
        const src = fs.readFileSync(file, 'utf8');
        const moduleSlug = stripOrder(path.basename(path.dirname(file)));
        const { lesson } = parseLesson(src, moduleSlug, path.basename(file));
        // Large test inputs (algorithm max-size tests) live in their own chunk, fetched on first Check.
        if (isTests) {
          const all = Object.fromEntries(lesson.exercises.filter((e) => e.tests.some(isLarge)).map((e) => [e.id, e.tests.map(compact)]));
          return `export default ${JSON.stringify(all)};`;
        }
        delete lesson.searchText;
        let stubbed = false;
        for (const b of lesson.blocks) {
          if (b.kind !== 'exercise') continue;
          b.tests = b.tests.map((t) => (isLarge(t) ? ((stubbed = true), { hidden: t.hidden, stub: true }) : t));
        }
        const rel = '/' + path.relative(root, file).split(path.sep).join('/');
        return `export default ${JSON.stringify(lesson)};\nexport const loadTests = ${stubbed ? `() => import(${JSON.stringify(rel + '?tests')}).then((m) => m.default)` : 'null'};`;
      }
    },
    handleHotUpdate({ file, server }) {
      if (!file.includes(`${path.sep}content${path.sep}`)) return;
      for (const id of ['\0' + INDEX, '\0' + SEARCH]) {
        const mod = server.moduleGraph.getModuleById(id);
        if (mod) server.moduleGraph.invalidateModule(mod);
      }
      server.ws.send({ type: 'full-reload' });
      return [];
    },
  };
}
