#!/usr/bin/env node
// CLI for the discovery agent. Two modes:
//
//   node src/discover/cli.mjs --fixture <file> [--out <dir>]
//       Process a scripted interview fixture and write spec.md +
//       open-decisions.md into <dir> (default: current directory).
//
//   node src/discover/cli.mjs --interactive
//       Run the interview one question at a time on stdin/stdout.
//
// The engine (./engine.mjs) is pure; this CLI is the only place that touches
// the filesystem or the terminal.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import {
  runFixture,
  createInterview,
  askNext,
  answer,
  checkApproval,
  renderSpec,
} from './engine.mjs';

const args = process.argv.slice(2);
const getArg = (name) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : null;
};

function runFixtureMode() {
  const file = getArg('--fixture');
  const outDir = getArg('--out') || '.';
  if (!file) {
    console.error('--fixture requires a file');
    process.exit(2);
  }
  const fixture = JSON.parse(readFileSync(file, 'utf8'));
  const result = runFixture(fixture);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(`${outDir}/spec.md`, result.spec + '\n');
  writeFileSync(`${outDir}/open-decisions.md`, result.openDecisions + '\n');
  const gate = checkApproval(result);
  console.log(`Wrote ${outDir}/spec.md and ${outDir}/open-decisions.md`);
  console.log(`Contradictions: ${result.contradictions.length}`);
  console.log(gate.approved ? 'APPROVED — handoff allowed.' : `Handoff refused: ${gate.reason}`);
  if (!gate.approved) process.exitCode = 1;
}

function interactiveMode() {
  let state = createInterview({ type: 'build' });
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = () => {
    const q = askNext(state);
    if (!q) {
      console.log('\nInterview complete.');
      console.log(renderSpec(state));
      const gate = checkApproval(state);
      console.log(gate.approved ? '\nAPPROVED — handoff allowed.' : `\nHandoff refused: ${gate.reason}`);
      rl.close();
      return;
    }
    rl.question(`\n${q.prompt}\n> `, (text) => {
      state = answer(state, q.id, text);
      ask();
    });
  };
  ask();
}

if (args.includes('--fixture')) {
  runFixtureMode();
} else if (args.includes('--interactive')) {
  interactiveMode();
} else {
  console.log('Usage:\n  cli.mjs --fixture <file> [--out <dir>]\n  cli.mjs --interactive');
  process.exit(2);
}