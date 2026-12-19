// Fleet rule: headless browsers are banned. Every Playwright browser the suite
// launches goes through test/helpers/browser.mjs (headed, under xvfb-run).
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const TEST_DIR = fileURLToPath(new URL(".", import.meta.url));
const ALLOWED = new Set(["helpers/browser.mjs", "no-headless-browsers.test.mjs"]);
const BANNED = [
  /\b(chromium|firefox|webkit)\s*\.\s*launch(Persistent\w*)?\s*\(/,
  /\bheadless\s*:\s*true\b/,
];

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? (n === "node_modules" ? [] : walk(p)) : [p];
  });
}

describe("no headless browsers (T-1607)", () => {
  it("no test file launches a browser directly or passes headless: true", () => {
    const hits = [];
    for (const f of walk(TEST_DIR)) {
      const rel = relative(TEST_DIR, f).split(sep).join("/");
      if (!/\.(m?js|ts)$/.test(rel) || ALLOWED.has(rel)) continue;
      readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        if (BANNED.some((re) => re.test(line))) hits.push(`test/${rel}:${i + 1}: ${line.trim().slice(0, 100)}`);
      });
    }
    expect(hits, "use launchBrowser() from test/helpers/browser.mjs").toEqual([]);
  });

  it("the helper forces headed and refuses to run without DISPLAY", () => {
    const src = readFileSync(join(TEST_DIR, "helpers/browser.mjs"), "utf8");
    expect(src).toMatch(/headless:\s*false/);
    expect(src).toMatch(/run under xvfb-run \(headless browsers are banned\)/);
  });
});
