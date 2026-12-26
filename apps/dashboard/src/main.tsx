import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

// Hosted demo build only (vite.demo.config.ts): the API runs in the page. Dropped otherwise.
if (import.meta.env.VITE_NRS_DEMO) {
  const { installDemoApi } = await import('../demo/install.ts');
  installDemoApi(`${import.meta.env.BASE_URL}demo.db`);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
