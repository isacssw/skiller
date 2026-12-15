import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { applyMotionTokens } from './ui/motion.ts';
import { applyTheme, savedTheme } from './ui/theme.ts';
import './styles.css';

// The look and the motion before the first paint, so nothing flashes in the wrong colours.
applyTheme(savedTheme());
applyMotionTokens();

const root = document.getElementById('root');
if (root) createRoot(root).render(<StrictMode><App /></StrictMode>);
