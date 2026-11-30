// skill::issue brand: the compiler's caret and squiggle (^~~) pointing at "skill".

/** The square mark (also used as the favicon). */
export function LogoMark({ size = 26 }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="6" fill="#FFD23F" />
      <path d="M4.5 21.5 9.75 11 15 21.5" fill="none" stroke="#121212" strokeWidth="3.6" strokeLinejoin="miter" strokeLinecap="square" />
      <path d="M15.8 17.2c1.35-2.6 2.7-2.6 4.05 0s2.7 2.6 4.05 0 2.7-2.6 4.05 0" fill="none" stroke="#C42B2B" strokeWidth="2.9" strokeLinecap="round" />
    </svg>
  );
}

/** Mark + wordmark; "skill" carries a compiler-error squiggle. */
export default function Logo() {
  return (
    <span className="logo">
      <LogoMark />
      <span className="wordmark" aria-hidden="true">
        <span className="flagged">skill</span>
        <span className="sep">::</span>
        <span>issue</span>
      </span>
    </span>
  );
}
