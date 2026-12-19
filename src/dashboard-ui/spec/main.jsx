import { createRoot } from 'react-dom/client';
import { Desktop } from './Desktop.jsx';
import { Phone } from './Phone.jsx';
import { phoneMQ, start } from './store.js';

// The desktop page always exists (the stylesheet hides it under 760px); the phone page is built only under that width and removed above it.
createRoot(document.getElementById('root')).render(<Desktop />);

let host = null; let root = null;
const sync = () => {
  if (phoneMQ.matches) {
    if (host) return;
    host = document.createElement('div'); host.id = 'mroot'; host.setAttribute('data-role', 'phone');
    document.body.append(host);
    root = createRoot(host); root.render(<Phone />);
  } else if (host) {
    root.unmount(); host.remove(); host = null; root = null; document.body.style.overflow = '';
  }
};
phoneMQ.addEventListener('change', sync);
sync();
start();
