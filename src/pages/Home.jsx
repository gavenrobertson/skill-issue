import { useEffect, useMemo } from 'react';
import { ArrowRight, Terminal, Trophy, ListChecks, BookOpen, Flame, Dumbbell } from 'lucide-react';
import { course, lessonById, totals, allExercises, tracks } from '../lib/content.js';
import { useStore, activityByDay, streak, dayKey, trackProgress, resumeLesson } from '../lib/store.js';
import { lessonHref, exerciseHref, trackHref } from '../lib/router.js';

const WEEKS = 18;

export default function Home() {
  const state = useStore();
  useEffect(() => {
    document.title = 'skill::issue · Learn C++';
  }, []);
  const doneEx = allExercises.filter((e) => state.done[e.id]).length;
  const doneQuiz = course.lessons.reduce((n, l) => n + l.quizzes.filter((q) => state.quiz[q.id]?.correct).length, 0);
  const started = Object.keys(state.visited).length > 0;
  const pct = totals.exercises + totals.quizzes ? Math.round(((doneEx + doneQuiz) / (totals.exercises + totals.quizzes)) * 100) : 0;

  // Resume in the track you were last working in.
  const resume = useMemo(() => {
    const last = state.last && lessonById.get(state.last);
    const track = tracks.find((t) => t.slug === last?.track) || tracks[0];
    return resumeLesson(track, state);
  }, [state]);
  const nextEx = resume?.exercises.find((e) => !state.done[e.id]);

  const days = useMemo(() => activityByDay(state), [state]);
  const currentStreak = streak(days);
  const byDiff = ['easy', 'medium', 'hard'].map((d) => {
    const list = allExercises.filter((e) => e.difficulty === d);
    return { d, total: list.length, done: list.filter((e) => state.done[e.id]).length };
  });

  return (
    <div className="home">
      <section className="hero">
        <div className="hero-text">
          <p className="eyebrow">Interactive C++ · zero to hero</p>
          <h1>
            Learn C++ by <span className="accent">writing</span> C++.
          </h1>
          <p className="lead">
            {tracks.length} learning track{tracks.length === 1 ? '' : 's'}, {totals.lessons} lessons, {totals.exercises} auto-graded exercises and {totals.quizzes} quizzes: from{' '}
            <code>int main()</code> to systems programming and beyond. Every exercise is compiled with a real GCC and checked against tests.
          </p>
          <div className="hero-actions">
            {resume && (
              <a className="btn primary lg" href={nextEx && started ? exerciseHref(resume, nextEx) : lessonHref(resume)}>
                {started ? 'Continue' : 'Start learning'} <ArrowRight size={17} aria-hidden="true" />
              </a>
            )}
            <a className="btn lg" href="#/practice">
              <Dumbbell size={17} aria-hidden="true" /> Practice
            </a>
            <a className="btn lg ghost" href="#/playground">
              <Terminal size={17} aria-hidden="true" /> Playground
            </a>
          </div>
          {started && resume && (
            <p className="muted resume-note">
              Up next:{' '}
              <a href={lessonHref(resume)}>
                {resume.moduleTitle} → {resume.title}
              </a>
              {nextEx && <> · Exercise: {nextEx.title}</>}
            </p>
          )}
        </div>
        <div className="hero-stats">
          <div className="stats-row">
            <Stat icon={<Trophy size={18} />} value={`${pct}%`} label="complete" />
            <Stat icon={<ListChecks size={18} />} value={`${doneEx}/${totals.exercises}`} label="exercises" />
            <Stat icon={<BookOpen size={18} />} value={`${doneQuiz}/${totals.quizzes}`} label="quizzes" />
            <Stat icon={<Flame size={18} />} value={currentStreak} label={`day streak`} />
          </div>
          <div className="progress big" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Course progress">
            <div style={{ width: `${pct}%` }} />
          </div>
          <div className="diff-progress">
            {byDiff.map(({ d, total, done }) => (
              <a key={d} href={`#/practice/${d}`} className={`diff-stat ${d}`}>
                <span className={`diff-badge ${d}`}>{d}</span>
                <span className="tabular">
                  {done}/{total}
                </span>
              </a>
            ))}
          </div>
          <Heatmap days={days} />
        </div>
      </section>

      <h2 className="section-title">Choose your path</h2>
      <section className="tracks-grid">
        {tracks.map((t) => {
          const p = trackProgress(t, state);
          return (
            <a key={t.slug} className={`track-card${p.started ? ' started' : ''}`} href={trackHref(t)}>
              <div className="track-card-top">
                <span className="track-tagline">{t.tagline}</span>
                {t.level && <span className="level-badge">{t.level}</span>}
              </div>
              <h3>{t.title}</h3>
              <p>{t.description}</p>
              <div className="track-meta muted">
                {t.modules.length} modules · {t.lessons.length} lessons · {t.exercises} exercises
              </div>
              <div className="progress" aria-hidden="true">
                <div style={{ width: `${p.pct}%` }} />
              </div>
              <span className="track-cta">
                {p.done ? `${p.pct}% complete · Continue` : t.prerequisites?.length ? 'Start (after Foundations)' : 'Start here'} <ArrowRight size={15} aria-hidden="true" />
              </span>
            </a>
          );
        })}
      </section>
    </div>
  );
}

function Stat({ icon, value, label }) {
  return (
    <div className="stat">
      <span className="stat-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

/** GitHub-style activity grid for the last WEEKS weeks. */
function Heatmap({ days }) {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const start = new Date(today);
  // Start on the Sunday WEEKS-1 weeks before this week's Sunday, so columns are whole weeks.
  start.setDate(start.getDate() - (WEEKS - 1) * 7 - start.getDay());
  const cells = [];
  for (let i = 0; i < WEEKS * 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    if (d > today) break;
    const n = days[dayKey(d.getTime())] || 0;
    cells.push({ key: dayKey(d.getTime()), n, level: n === 0 ? 0 : n < 3 ? 1 : n < 6 ? 2 : n < 10 ? 3 : 4 });
  }
  const active = cells.filter((c) => c.n).length;
  return (
    <div className="heatmap-wrap">
      <div className="heatmap" role="img" aria-label={`Activity: practiced on ${active} of the last ${cells.length} days`}>
        {cells.map((c) => (
          <span key={c.key} className={`cell l${c.level}`} title={`${c.key}: ${c.n} completed`} />
        ))}
      </div>
      <span className="muted small">{active ? `Practiced on ${active} day${active === 1 ? '' : 's'} in the last ${WEEKS} weeks` : 'Your practice days will show up here'}</span>
    </div>
  );
}
