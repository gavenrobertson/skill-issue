import { useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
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
      <header className="track-head">
        <p className="kicker">
          {track.tagline}
          {track.level && <> · {track.level}</>}
        </p>
        <h1>{track.title}</h1>
        <p className="lead">{track.description}</p>
        <p className="track-facts">
          {plural(track.modules.length, 'module')} · {plural(track.lessons.length, 'lesson')} · {plural(track.exercises, 'exercise')} · {track.quizzes} quiz
          {track.quizzes === 1 ? '' : 'zes'}
        </p>
        <div className="track-progress" role="progressbar" aria-label={`${track.title} progress`} aria-valuenow={p.pct} aria-valuemin={0} aria-valuemax={100}>
          <span className="meter" aria-hidden="true">
            <i style={{ width: `${p.pct}%` }} />
          </span>
          <span className="tr-pct">{p.pct}% complete</span>
        </div>
        <div className="hero-actions">
          <a className="btn primary lg" href={lessonHref(resume)}>
            {p.started ? 'Continue' : 'Start this track'} <ArrowRight size={17} aria-hidden="true" />
          </a>
          <a className="btn lg" href={`#/practice/all/${track.slug}`}>
            Practice this track
          </a>
        </div>
        {p.started && (
          <p className="resume-note">
            Up next: <a href={lessonHref(resume)}>{resume.title}</a> <span className="muted">in {resume.moduleTitle}</span>
          </p>
        )}
      </header>

      <ol className="track-list module-list">
        {track.modules.map((mod) => {
          const mp = moduleProgress(mod, state);
          const pc = mp.total ? Math.round((mp.done / mp.total) * 100) : 0;
          const complete = mp.lessons && mp.lessonsDone === mp.lessons;
          return (
            <li key={mod.slug}>
              <a className={`track-row${mp.done ? ' started' : ''}${complete ? ' complete' : ''}`} href={lessonHref(mod.lessons[0])}>
                <span className="tr-index">{String(mod.index).padStart(2, '0')}</span>
                <span className="tr-main">
                  <span className="tr-title">{mod.title}</span>
                  <span className="tr-desc">{mod.description}</span>
                </span>
                <span className="tr-meta">
                  <span>{complete ? 'Complete' : `${mp.lessonsDone}/${mp.lessons} lessons`}</span>
                </span>
                <span className="tr-progress" aria-label={`${pc}% complete`}>
                  <span className="meter" aria-hidden="true">
                    <i style={{ width: `${pc}%` }} />
                  </span>
                  <span className="tr-pct">{pc}%</span>
                </span>
                <ArrowRight className="tr-arrow" size={18} aria-hidden="true" />
              </a>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
