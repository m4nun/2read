import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/global.css';

// Register lightweight offline-first Service Worker on Web / iPad PWA
if (
  'serviceWorker' in navigator &&
  import.meta.env.PROD &&
  !window.location.protocol.startsWith('capacitor')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
