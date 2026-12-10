import { lazy, Suspense, useEffect, useState } from 'react';
import { IdeFallback } from '../components/LessonPage.jsx';

const Ide = lazy(() => import('../components/Ide.jsx'));

const PLAYGROUND_TEMPLATE = `#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> langs{"C", "C++", "Rust"};
    for (const auto& lang : langs) {
        std::cout << "Hello, " << lang << "!\\n";
    }
}
`;

const RUST_PLAYGROUND_TEMPLATE = `fn main() {
    let langs = ["C", "C++", "Rust"];
    for lang in langs {
        println!("Hello, {lang}!");
    }
}
`;

const TABS = [
  { key: 'playground', label: 'C++', title: 'C++ playground', template: PLAYGROUND_TEMPLATE, lang: 'cpp' },
  { key: 'playground-rust', label: 'Rust', title: 'Rust playground', template: RUST_PLAYGROUND_TEMPLATE, lang: 'rust' },
];

export default function Playground() {
  const [active, setActive] = useState('playground');
  useEffect(() => {
    document.title = 'Playground · skill::issue';
  }, []);
  return (
    <div className="playground">
      <div className="playground-head">
        <h1>Playground</h1>
        <p className="muted">A free-form scratchpad for C++ and Rust. Your code is saved automatically in this browser. Put program input in the Input (stdin) tab.</p>
      </div>
      <div className="playground-ide">
        <Suspense fallback={<IdeFallback />}>
          <Ide tabs={TABS} activeKey={active} onSelect={setActive} />
        </Suspense>
      </div>
    </div>
  );
}
