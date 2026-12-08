// Entry of the dashboard page (core only serves it when logged in).
import { createRoot } from 'react-dom/client';
import '@fontsource/space-grotesk/latin-500.css';
import '@fontsource/space-grotesk/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import '@xterm/xterm/css/xterm.css';
import 'uplot/dist/uPlot.min.css';
import './style.css';
import { AppProvider } from './state.tsx';
import { App } from './App.tsx';
import { Dialogs } from './dialog.tsx';

// Service worker for alert notifications (Web Push). Browsers only allow it on https:// or localhost.
if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('[sw] register failed', e));
}

createRoot(document.getElementById('root')!).render(
  <AppProvider>
    <App />
    <Dialogs />
  </AppProvider>,
);
