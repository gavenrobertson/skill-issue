import { useEffect, useMemo, useRef } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { cpp } from '@codemirror/lang-cpp';
import { rust, rustLanguage } from '@codemirror/lang-rust';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap } from '@codemirror/view';
import { Prec } from '@codemirror/state';
import { indentUnit, syntaxHighlighting, HighlightStyle, indentService, syntaxTree } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, acceptCompletion, moveCompletionSelection, closeCompletion, startCompletion } from '@codemirror/autocomplete';
import { cppLanguage } from '@codemirror/lang-cpp';
import { tags as t } from '@lezer/highlight';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { cppCompletions, rustCompletions } from '../lib/completions.js';

const rustLang = [rust(), ...rustCompletions(rustLanguage)];

// One Dark's coral (#e06c75) and violet (#c678dd) are just under WCAG AA contrast on the active line; brighten them slightly.
const darkContrastFix = [
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: [t.name, t.deleted, t.character, t.propertyName, t.macroName], color: '#ef8a92' },
      { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.definitionKeyword, t.operatorKeyword, t.modifier, t.self], color: '#d495ea' },
    ]),
  ),
  EditorView.theme({ '.cm-gutters': { color: '#9aa3b5' } }, { dark: true }),
];
// The default light theme's strings/numbers are too faint on white.
const lightContrastFix = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.string, t.special(t.string)], color: '#a11' },
    { tag: [t.number, t.bool, t.atom], color: '#164' },
    { tag: [t.processingInstruction, t.meta], color: '#555' },
  ]),
);

// `public:` / `private:` / `protected:` sit at the class's own indentation, not one level in.
const ACCESS = /^\s*(public|private|protected)\s*:/;
const LABEL = /^\s*(case\b.*|default\s*):\s*(\/\/.*)?$/;
const accessSpecifierIndent = indentService.of((cx, pos) => {
  const after = cx.textAfterPos(pos);
  if (ACCESS.test(after)) {
    for (let node = syntaxTree(cx.state).resolveInner(pos, 1); node; node = node.parent) {
      if (node.name === 'FieldDeclarationList') return cx.lineIndent(node.from);
    }
    return undefined;
  }
  // Statements under a `case x:` / `default:` label go one level deeper than the label.
  if (/^\s*(case\b|default\b|\})/.test(after)) return undefined;
  // On Enter, CodeMirror simulates a line break at `pos`; the text before it is the previous line.
  const cur = cx.lineAt(pos, 1);
  const before = cx.lineAt(pos, -1);
  if (before.from !== cur.from && before.text.trim()) return LABEL.test(before.text) ? cx.lineIndent(before.from, -1) + cx.unit : undefined;
  const doc = cx.state.doc;
  for (let n = doc.lineAt(cur.from).number - 1; n >= 1; n--) {
    const prev = doc.line(n);
    if (!prev.text.trim()) continue;
    return LABEL.test(prev.text) ? cx.lineIndent(prev.from) + cx.unit : undefined;
  }
  return undefined;
});
const reindentAccessSpecifiers = cppLanguage.data.of({ indentOnInput: /^\s*(public|private|protected)\s*:$/ });

// Completion is accepted with Tab, never Enter: typing `else` + Enter must always insert a newline.
const completionKeys = keymap.of([
  { key: 'Tab', run: acceptCompletion },
  { key: 'ArrowDown', run: moveCompletionSelection(true) },
  { key: 'ArrowUp', run: moveCompletionSelection(false) },
  { key: 'PageDown', run: moveCompletionSelection(true, 'page') },
  { key: 'PageUp', run: moveCompletionSelection(false, 'page') },
  { key: 'Escape', run: closeCompletion },
  { key: 'Ctrl-Space', run: startCompletion },
]);

/** Convert parsed compiler diagnostics into CodeMirror diagnostics for the given document. */
function toCm(doc, diags) {
  const out = [];
  for (const d of diags) {
    if (d.line < 1 || d.line > doc.lines) continue;
    const line = doc.line(d.line);
    const from = Math.min(line.from + Math.max(0, d.col - 1), line.to);
    // Underline the token at the column (or the whole line if the column is at its end).
    const rest = doc.sliceString(from, line.to);
    const word = rest.match(/^[\w:.]+|^./)?.[0] || '';
    const to = from === line.to ? line.to : from + Math.max(1, word.length);
    out.push({
      from: from === line.to && line.from < line.to ? line.from : from,
      to,
      severity: d.severity,
      message: d.notes.length
        ? `${d.message}\n${d.notes
            .slice(0, 3)
            .map((n) => `note: ${n}`)
            .join('\n')}`
        : d.message,
      source: 'compiler',
    });
  }
  return out;
}

export default function CodeEditor({
  value,
  onChange,
  onRun,
  onCheck,
  onView,
  diagnostics,
  fontSize = 14,
  theme = 'dark',
  autoClose = false,
  wrap = true,
  completeWhileTyping = true,
  readOnly = false,
  lang = 'cpp',
  label = lang === 'rust' ? 'Rust code editor' : 'C++ code editor',
}) {
  // Keep the latest callbacks in a ref so the keymap extension never has to be rebuilt.
  const handlers = useRef({ onRun, onCheck });
  const viewRef = useRef(null);
  useEffect(() => {
    handlers.current = { onRun, onCheck };
  });

  // Show compiler errors and warnings inline (squiggles + gutter markers).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch(setDiagnostics(view.state, diagnostics?.length ? toCm(view.state.doc, diagnostics) : []));
  }, [diagnostics, value]);

  const extensions = useMemo(
    () => [
      ...(lang === 'rust' ? rustLang : [cpp(), ...cppCompletions, accessSpecifierIndent, reindentAccessSpecifiers]),
      Prec.high(theme === 'dark' ? darkContrastFix : lightContrastFix),
      autocompletion({ defaultKeymap: false, activateOnTyping: completeWhileTyping, icons: false }),
      Prec.high(completionKeys),
      // Auto-closing is off by default: people type code from lessons, and auto-inserted `}`/quotes
      // turn into duplicates once a closing brace is on another line.
      ...(autoClose ? [closeBrackets(), keymap.of(closeBracketsKeymap)] : []),
      lintGutter(),
      indentUnit.of('    '),
      ...(wrap ? [EditorView.lineWrapping] : []),
      EditorView.contentAttributes.of({ 'aria-label': label }),
      Prec.highest(
        // The ref is read only when a key is pressed, never during render.
        // eslint-disable-next-line react-hooks/refs
        keymap.of([
          { key: 'Mod-Enter', run: () => (handlers.current.onRun?.(), true) },
          { key: 'Mod-Shift-Enter', run: () => (handlers.current.onCheck?.(), true) },
          { key: 'Mod-s', run: () => true }, // code autosaves; don't open the browser's save dialog
        ]),
      ),
      EditorView.theme({
        '&': { fontSize: `${fontSize}px`, height: '100%' },
        '.cm-scroller': { fontFamily: "'JetBrains Mono', ui-monospace, monospace", lineHeight: '1.55' },
        '.cm-content': { paddingBottom: '40px' },
        '.cm-tooltip-lint': { maxWidth: '520px', whiteSpace: 'pre-wrap' },
      }),
    ],
    [fontSize, label, theme, autoClose, wrap, completeWhileTyping, lang],
  );

  return (
    <CodeMirror
      className="code-editor"
      value={value}
      onChange={onChange}
      extensions={extensions}
      theme={theme === 'dark' ? oneDark : 'light'}
      readOnly={readOnly}
      height="100%"
      onCreateEditor={(view) => {
        viewRef.current = view;
        onView?.(view);
      }}
      basicSetup={{
        tabSize: 4,
        foldGutter: false,
        highlightActiveLine: true,
        autocompletion: false,
        completionKeymap: false,
        closeBrackets: false,
        closeBracketsKeymap: false,
      }}
    />
  );
}
