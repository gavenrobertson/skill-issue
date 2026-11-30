import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';

// After a deploy, an open tab may ask for a lazy chunk whose hashed name no longer exists.
// Reload once to pick up the new index.html; the flag stops a reload loop if the chunk is truly missing.
window.addEventListener('vite:preloadError', (event) => {
  let reloaded = false;
  try {
    reloaded = sessionStorage.getItem('skill-issue:chunk-reload') === '1';
    sessionStorage.setItem('skill-issue:chunk-reload', '1');
  } catch {
    // Storage unavailable: still try a single reload.
  }
  if (reloaded) return;
  event.preventDefault();
  window.location.reload();
});
window.addEventListener('load', () => {
  setTimeout(() => {
    try {
      sessionStorage.removeItem('skill-issue:chunk-reload');
    } catch {
      // ignore
    }
  }, 10000);
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
