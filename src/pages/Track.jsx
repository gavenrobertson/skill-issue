import { useEffect } from 'react';
import { ArrowRight, Dumbbell, ListChecks, BookOpen, Layers } from 'lucide-react';
import { trackBySlug } from '../lib/content.js';
import { useStore, moduleProgress, trackProgress, resumeLesson } from '../lib/store.js';
import { lessonHref } from '../lib/router.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One learning path: overview, progress and its modules. */
export default function Track({ slug }) {
  const state = useStore();
  const track = trackBySlug.get(slug);
  useEffect(() => {
    if (track) document.title = `${track.title} · skill::issue`;
  }, [track]);
  if (!track)
    return (
      <div className="notfound">
        <h1>Track not found</h1>
        <p>
          <a href="#/">See all tracks</a>
        </p>
      </div>
    );
  const p = trackProgress(track, state);
  const resume = resumeLesson(track, state);
  return (
    <div className="track-page">
      <a href="#/" className="back-link">
        ← All tracks
      </a>
      <header className="track-hero">
        <div>
          <p className="eyebrow">
            {track.tagline}
            {track.level && <> · {track.level}</>}
          </p>
          <h1>{track.title}</h1>
          <p className="lead">{track.description}</p>
          <div className="hero-actions">
            <a className="btn primary lg" href={lessonHref(resume)}>
              {p.started ? 'Continue' : 'Start this track'} <ArrowRight size={17} aria-hidden="true" />
            </a>
            <a className="btn lg" href={`#/practice/all/${track.slug}`}>
              <Dumbbell size={17} aria-hidden="true" /> Practice this track
            </a>
          </div>
          {p.started && (
            <p className="muted resume-note">
              Up next: {resume.moduleTitle} → {resume.title}
            </p>
          )}
        </div>
        <div className="track-stats">
          <div className="stat-line">
            <Layers size={16} aria-hidden="true" /> {plural(track.modules.length, 'module')}
          </div>
          <div className="stat-line">
            <BookOpen size={16} aria-hidden="true" /> {plural(track.lessons.length, 'lesson')}
          </div>
          <div className="stat-line">
            <ListChecks size={16} aria-hidden="true" /> {plural(track.exercises, 'exercise')} · {track.quizzes} quiz{track.quizzes === 1 ? '' : 'zes'}
          </div>
          <div className="progress big" role="progressbar" aria-label={`${track.title} progress`} aria-valuenow={p.pct} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${p.pct}%` }} />
          </div>
          <span className="muted small">{p.pct}% complete</span>
        </div>
      </header>

      <section className="modules-grid">
        {track.modules.map((mod) => {
          const mp = moduleProgress(mod, state);
          const pc = mp.total ? Math.round((mp.done / mp.total) * 100) : 0;
          const complete = mp.lessons && mp.lessonsDone === mp.lessons;
          return (
            <a key={mod.slug} className={`module-card${complete ? ' complete' : ''}`} href={lessonHref(mod.lessons[0])}>
              <div className="module-card-top">
                <span className="mod-num">{String(mod.index).padStart(2, '0')}</span>
                <span className="muted">{complete ? 'Complete ✓' : `${mp.lessonsDone}/${mp.lessons} lessons`}</span>
              </div>
              <h3>{mod.title}</h3>
              <p>{mod.description}</p>
              <div className="progress" aria-hidden="true">
                <div style={{ width: `${pc}%` }} />
              </div>
            </a>
          );
        })}
      </section>
    </div>
  );
}
