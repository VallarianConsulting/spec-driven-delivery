import { createRoot } from 'react-dom/client';
import { Page } from './Page.jsx';
import { start } from './store.js';

createRoot(document.getElementById('root')).render(<Page />);
start();
