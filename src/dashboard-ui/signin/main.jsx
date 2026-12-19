import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { Signin, linkMode } from './Signin.jsx';

// Motion honours "reduce motion" for everything it animates (FR-1605); the reference's own CSS animations stop under the media query.
createRoot(document.getElementById('root')).render(<MotionConfig reducedMotion="user"><Signin link={linkMode()} /></MotionConfig>);
