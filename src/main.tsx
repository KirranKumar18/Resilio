import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';
import { Dashboard } from './monitoring/Dashboard';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {['/monitor', '/monitor/database-recovery'].includes(window.location.pathname.replace(/\/$/, '')) ? <Dashboard /> : <App />}
  </StrictMode>,
);
