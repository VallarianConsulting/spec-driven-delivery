import { mountClosed } from './Closed.jsx';

// This script is injected into the spec page before app.js (spec 017 phase 1 script order); it registers window.__closed, which the spec
// app calls for every closed view. There is no #root: the screen is drawn into #croot over the page.
mountClosed();