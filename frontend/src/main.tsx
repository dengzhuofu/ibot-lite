import React from 'react';
import ReactDOM from 'react-dom/client';
import { initBackendBridge } from './lib/backendBridge';
import App from './App';
import './styles/ibot.css';

initBackendBridge();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
