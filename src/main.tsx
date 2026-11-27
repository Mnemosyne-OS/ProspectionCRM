import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { onHostConfig } from './sdk/mnemo-sdk';
import { setHostLanguage } from './i18n';
import './styles.css';

// Inside a Mnemosyne OS window, before the first paint: the window paints the
// theme's ground and the page stays transparent (`html.in-host` in styles.css).
if (window.parent !== window) document.documentElement.classList.add('in-host');

// Wear the host's theme: its computed variables land on <html> at load and on
// every change (theme, accent, window colours), and follow its language.
onHostConfig((config) => setHostLanguage(config.lang));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
