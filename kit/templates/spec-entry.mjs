#!/usr/bin/env node
// The `spec` CLI entry for this repo. Usage: node scripts/spec.mjs start "<idea>"
import { main } from '@vallarian/spec-driven-delivery/cli';

main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
