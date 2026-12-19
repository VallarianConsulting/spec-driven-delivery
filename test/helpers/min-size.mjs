import { expect } from "vitest";

// A control must be at least 44 px (WCAG target size / spec 017 FR). Layout rounds to the device pixel, so a 44 px control can read
// 43.99997 in getBoundingClientRect(). Compare with a 0.5 px tolerance: a real 43 px control still fails, a 43.99997 one does not.
export const MIN_TAP = 44;
export const SUBPIXEL = 0.5;
export const meetsMin = (px, min = MIN_TAP) => px >= min - SUBPIXEL;
export const expectMinSize = (px, min = MIN_TAP) => { expect(meetsMin(px, min), `${px}px is under the ${min}px minimum (tolerance ${SUBPIXEL}px)`).toBe(true); };
