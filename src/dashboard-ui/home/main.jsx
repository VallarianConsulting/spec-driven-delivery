import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { Home } from './Home.jsx';

// "Reduce motion" is honoured everywhere Motion animates (spec 017 FR-1605, spec 019 FR-1805); the reference's own CSS animations stop under the media query.
createRoot(document.getElementById('root')).render(<MotionConfig reducedMotion="user"><Home /></MotionConfig>);
