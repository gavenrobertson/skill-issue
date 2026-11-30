import { useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import { lessonById, totals, allExercises, tracks } from '../lib/content.js';
import { useStore, activityByDay, streak, dayKey, trackProgress, resumeLesson } from '../lib/store.js';
import { lessonHref, exerciseHref, trackHref } from '../lib/router.js';

const WEEKS = 18;
const fmt = (n) => n.toLocaleString('en-US');

export default function Home() {
  const state = useStore();
  useEffect(() => {
    document.title = 'skill::issue · Learn C++';
  }, []);

  const doneEx = allExercises.filter((e) => state.done[e.id]).length;
  const doneQuiz = tracks.reduce((n, t) => n + t.lessons.reduce((m, l) => m + l.quizzes.filter((q) => state.quiz[q.id]?.correct).length, 0), 0);
  const started = Object.keys(state.visited).length > 0;

  // Resume in the track you were last working in.
  const lastLesson = state.last && lessonById.get(state.last);
  const resume = resumeLesson(tracks.find((t) => t.slug === lastLesson?.track) || tracks[0], state);
  const nextEx = resume?.exercises.find((e) => !state.done[e.id]);

  const days = activityByDay(state);
  const currentStreak = streak(days);
  const byDiff = ['easy', 'medium', 'hard'].map((d) => {
    const list = allExercises.filter((e) => e.difficulty === d);
    return { d, total: list.length, done: list.filter((e) => state.done[e.id]).length };
  });

  return (
    <div className="home">
      <section className="hero">
        <div className="hero-copy">
          <p className="kicker">C++ · from int main() to systems, ML &amp; agents</p>
          <h1>
            It&rsquo;s not the compiler.
            <br />
            It&rsquo;s a <span className="flagged">skill issue</span>.
          </h1>
          <p className="lead">
            {tracks.length} tracks, {fmt(totals.lessons)} lessons and {fmt(totals.exercises)} exercises. Every exercise is compiled by a real GCC and checked against hidden tests,
            so you fix it one error at a time.
          </p>
          <div className="hero-actions">
            {resume && (
              <a className="btn primary lg" href={nextEx && started ? exerciseHref(resume, nextEx) : lessonHref(resume)}>
                {started ? 'Continue' : 'Start with Foundations'} <ArrowRight size={17} aria-hidden="true" />
              </a>
            )}
            <a className="btn lg" href="#/practice">
              Practice
            </a>
            <a className="text-link" href="#/playground">
              or open the playground
            </a>
          </div>
          {started && resume && (
            <p className="resume-note">
              Up next: <a href={lessonHref(resume)}>{resume.title}</a> <span className="muted">in {resume.moduleTitle}</span>
            </p>
          )}
        </div>

        <figure className="term" aria-label="Example: the compiler reports a skill issue">
          <div className="term-bar" aria-hidden="true">
            <span className="term-dots">
              <i />
              <i />
              <i />
            </span>
            <span>~/you</span>
          </div>
          <pre>
            <span className="t-dim">$</span> g++ -std=c++20 -Wall you.cpp{'\n'}
            <span className="t-b">you.cpp:3:12:</span> <span className="t-err">error:</span> <span className="t-b">&lsquo;skill&rsquo; was not declared in this scope</span>
            {'\n'}
            <span className="t-dim">{'    3 |'}</span>
            {'     return skill;\n'}
            <span className="t-dim">{'      |'}</span>
            {'            '}
            <span className="t-err">^~~~~</span>
            {'\n'}
            <span className="t-b">you.cpp:3:12:</span> <span className="t-note">note:</span> did you mean &lsquo;<span className="t-fix">practice</span>&rsquo;?{'\n'}
            {started ? (
              <>
                <span className="t-dim">$</span> ./skill-issue --status{'\n'}
                <span className="t-ok">
                  {fmt(doneEx)}/{fmt(totals.exercises)}
                </span>{' '}
                tests passing · {currentStreak}-day streak{'\n'}
              </>
            ) : null}
            <span className="t-dim">$</span> <span className="cursor" aria-hidden="true" />
          </pre>
        </figure>
      </section>

      {started && (
        <section className="progress-strip" aria-label="Your progress">
          <div className="ps-numbers">
            <div>
              <span className="ps-value">
                {fmt(doneEx)}
                <small>/{fmt(totals.exercises)}</small>
              </span>
              <span className="ps-label">exercises</span>
            </div>
            <div>
              <span className="ps-value">
                {fmt(doneQuiz)}
                <small>/{fmt(totals.quizzes)}</small>
              </span>
              <span className="ps-label">quizzes</span>
            </div>
            <div>
              <span className="ps-value">{currentStreak}</span>
              <span className="ps-label">day streak</span>
            </div>
            {byDiff.map(({ d, total, done }) => (
              <a key={d} href={`#/practice/${d}`} className="ps-diff">
                <span className="ps-value">
                  {fmt(done)}
                  <small>/{fmt(total)}</small>
                </span>
                <span className={`ps-label diff-${d}`}>{d}</span>
              </a>
            ))}
          </div>
          <Heatmap days={days} />
        </section>
      )}

      <section className="tracks-section" aria-labelledby="tracks-title">
        <div className="section-head">
          <h2 id="tracks-title">Tracks</h2>
          <p className="muted">Start with Foundations. Everything else assumes it.</p>
        </div>
        <ol className="track-list">
          {tracks.map((t, i) => {
            const p = trackProgress(t, state);
            return (
              <li key={t.slug}>
                <a className={`track-row${p.started ? ' started' : ''}`} href={trackHref(t)}>
                  <span className="tr-index">{String(i + 1).padStart(2, '0')}</span>
                  <span className="tr-main">
                    <span className="tr-title">{t.title}</span>
                    <span className="tr-desc">{t.description}</span>
                  </span>
                  <span className="tr-meta">
                    <span>{t.level}</span>
                    <span>
                      {t.modules.length} modules · {t.lessons.length} lessons
                    </span>
                    <span>{fmt(t.exercises)} exercises</span>
                  </span>
                  <span className="tr-progress" aria-label={`${p.pct}% complete`}>
                    <span className="meter" aria-hidden="true">
                      <i style={{ width: `${p.pct}%` }} />
                    </span>
                    <span className="tr-pct">{p.pct}%</span>
                  </span>
                  <ArrowRight className="tr-arrow" size={18} aria-hidden="true" />
                </a>
              </li>
            );
          })}
        </ol>
      </section>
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
