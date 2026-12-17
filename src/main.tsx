import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

if (!import.meta.env.DEV && 'serviceWorker' in navigator) {
  const reportActiveBuildToSw = (worker: ServiceWorker | null | undefined) => {
    if (!worker) return;
    try {
      worker.postMessage({ type: 'CLIENT_BUILD_ACTIVE', buildId: __APP_BUILD_ID__ });
    } catch {
      // Ignore transient messaging errors
    }
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    reportActiveBuildToSw(navigator.serviceWorker.controller);
  });

  window.addEventListener('load', () => {
    const swUrl = `${import.meta.env.BASE_URL}sw.js`;
    navigator.serviceWorker
      .register(swUrl, {
        scope: import.meta.env.BASE_URL,
        updateViaCache: 'none',
      })
      .then((reg) => {
        reportActiveBuildToSw(navigator.serviceWorker.controller ?? reg.active);
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              installing.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
      })
      .catch(() => {
        // Ignore registration errors in unsupported/private contexts
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
