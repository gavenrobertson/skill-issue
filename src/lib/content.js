// The course index is small and loaded up front; each lesson's full content is
// parsed at build time (vite-plugin-course.js) and fetched when it is opened.
import { tracks as rawTracks, modules, loaders } from 'virtual:course';

const lessons = modules.flatMap((m) => m.lessons);
export const moduleBySlug = new Map(modules.map((m) => [m.slug, m]));
/** Learning paths (C++ Foundations, Systems, ...), each with its modules and lessons resolved. */
export const tracks = rawTracks.map((t) => {
  const mods = t.modules.map((slug) => moduleBySlug.get(slug));
  const ls = mods.flatMap((m) => m.lessons);
  return {
    ...t,
    modules: mods,
    lessons: ls,
    exercises: ls.reduce((n, l) => n + l.exercises.length, 0),
    quizzes: ls.reduce((n, l) => n + l.quizzes.length, 0),
  };
});
export const trackBySlug = new Map(tracks.map((t) => [t.slug, t]));
export const course = { tracks, modules, lessons };
export const lessonById = new Map(lessons.map((l) => [l.id, l]));

export const allExercises = lessons.flatMap((l) => l.exercises.map((e, i) => ({ ...e, n: i + 1, lesson: l })));

/** Previous/next lesson within the same track. */
export function neighbors(lessonId) {
  const lesson = lessonById.get(lessonId);
  const list = trackBySlug.get(lesson?.track)?.lessons || lessons;
  const i = list.findIndex((l) => l.id === lessonId);
  return { prev: list[i - 1] || null, next: list[i + 1] || null };
}

export const totals = {
  lessons: lessons.length,
  exercises: allExercises.length,
  quizzes: lessons.reduce((n, l) => n + l.quizzes.length, 0),
};

const cache = new Map();
/** Full lesson (blocks, exercises with tests, quizzes). Cached; safe to call repeatedly. */
export function loadLesson(id) {
  if (!loaders[id]) return Promise.reject(new Error(`Unknown lesson ${id}`));
  if (!cache.has(id)) {
    const p = loaders[id]().then((m) => {
      const lesson = { ...m.default, ...lessonById.get(id), exercises: m.default.exercises, quizzes: m.default.quizzes };
      // Exercises whose big tests were split out get a loader for the full test list.
      let all = null;
      for (const ex of lesson.exercises) {
        if (!ex.tests.some((t) => t.stub)) continue;
        ex.loadTests = () => (all ??= m.loadTests()).then((t) => t[ex.id]);
      }
      return lesson;
    });
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return cache.get(id);
}

let searchIndex = null;
export function loadSearchIndex() {
  searchIndex ??= import('virtual:course-search').then((m) => m.default);
  return searchIndex;
}
