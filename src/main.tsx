import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';
import { Dashboard } from './monitoring/Dashboard';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {['/monitor', '/monitor/database-recovery', '/monitor/fault-lab', '/monitor/cloudtrail'].includes(window.location.pathname.replace(/\/$/, '')) ? <Dashboard /> :
      <App design={new URLSearchParams(location.search).get('design') === 'v2' ? 'v2' : 'v1'} />}
  </StrictMode>,
);
