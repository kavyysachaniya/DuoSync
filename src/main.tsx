import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './services/pwaInstall';
import {startBrowserPwaResume} from './services/pwaResume';

if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
  window.history.scrollRestoration = 'manual';
}

startBrowserPwaResume();

// Register Progressive Web App Service Worker for Chrome/Brave/Edge installation
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let notifiedUpdate = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Surface an optional refresh prompt instead of interrupting the user with an automatic reload on app switch.
    if (!hadController || notifiedUpdate) return;
    notifiedUpdate = true;
    window.dispatchEvent(new CustomEvent('duosync:update-available', { detail: { sw: true } }));
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        reg.update();
      })
      .catch((err) => {
        console.warn('ServiceWorker registration error:', err);
      });
  });
}

createRoot(document.getElementById('root')!).render(<App />);
