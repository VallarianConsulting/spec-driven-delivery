// The ONLY place a Playwright browser is launched. Headless browsers are banned
// fleet-wide: every browser here is HEADED and must run under Xvfb
// (`xvfb-run -a`, which `npm test` does for you when DISPLAY is unset).
import { chromium } from "playwright";

export function launchBrowser(opts = {}) {
  if (!process.env.DISPLAY) {
    throw new Error("run under xvfb-run (headless browsers are banned): xvfb-run -a npx vitest run ...");
  }
  const { args = [], headless: _ignored, ...rest } = opts;
  return chromium.launch({ ...rest, headless: false, args });
}
