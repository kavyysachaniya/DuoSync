import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './services/pwaInstall';
import {startBrowserPwaResume} from './services/pwaResume';
import {isBackgroundWorkBusy} from './utils/bgTaskNotification';

if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
  window.history.scrollRestoration = 'manual';
}

startBrowserPwaResume();

// Register Progressive Web App Service Worker for Chrome/Brave/Edge installation
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloadedForSw = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloadedForSw) return;
    reloadedForSw = true;
    if (!isBackgroundWorkBusy()) {
      window.location.reload();
    } else {
      window.addEventListener('duosync:bg-work-idle', () => window.location.reload(), { once: true });
    }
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
