import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './proposal-workflow.css';
import './responsive-modals.css';

const isDedicatedDisplay = window.location.hostname === 'tv.myjobview.com';
const Entry = isDedicatedDisplay
  ? lazy(() => import('./components/TV/DedicatedDisplay'))
  : lazy(() => import('./EmployeeApp'));

if (!isDedicatedDisplay && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(() => {
        // SW is registered for push notifications and offline caching.
        // We intentionally do NOT poll for updates or auto-reload on
        // controllerchange. Auto-reloading destroys in-memory form state
        // when a backgrounded tab picks up a new SW, causing users to
        // lose unsaved work. The next full page load (user-initiated)
        // will pick up any pending SW update naturally.
      })
      .catch(() => {
        // Service workers are unavailable in some hosted development browsers.
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <Suspense fallback={null}><Entry /></Suspense>,
);
