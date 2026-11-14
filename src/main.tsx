import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import '@fontsource-variable/geist';
import './styles.css';

const root = createRoot(document.getElementById('root')!);
if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('view') === 'relay-demo') {
  void import('./product-demo/boot').then(({ mountDemo }) => mountDemo(root));
} else if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('view') === 'design-system') {
  void import('./design-system/DesignSystem').then(({ default: DesignSystem }) => root.render(<StrictMode><DesignSystem /></StrictMode>));
} else {
  root.render(<StrictMode><App /></StrictMode>);
}
