import '@fontsource-variable/schibsted-grotesk';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

const raiz = document.getElementById('root');
if (!raiz) throw new Error('Elemento #root em falta no index.html.');

createRoot(raiz).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
