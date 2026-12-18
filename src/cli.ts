#!/usr/bin/env node
import { runRevertProofCheck } from './index.js';

function printHelp(): void {
  console.log(`revert-proof - verify that your tests fail when the production fix is reverted

Usage:
  revert-proof --test "<command>" [options]

Options:
  --test, -t <cmd>         Test command to run (required)
  --base, -b <ref>         Base git ref representing unfixed code (default: HEAD~1)
  --cwd <dir>              Repository directory (default: current directory)
  --test-pattern <regex>   Additional regex to classify test files (repeatable)
  --json                   Emit machine-readable JSON output
  --keep-worktree          Keep the temporary worktree for debugging
  --help, -h               Show this help message
  --version, -v            Show version
`);
}

function parseArgs(argv: string[]) {
  let testCommand = '';
  let baseRef = 'HEAD~1';
  let cwd = process.cwd();
  let json = false;
  let keepWorktree = false;
  const testPatterns: RegExp[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else if (arg === '--version' || arg === '-v') {
      console.log('1.0.0');
      process.exit(0);
    } else if (arg === '--test' || arg === '-t') {
      testCommand = argv[++i] ?? '';
    } else if (arg === '--base' || arg === '-b') {
      baseRef = argv[++i] ?? 'HEAD~1';
    } else if (arg === '--cwd') {
      cwd = argv[++i] ?? process.cwd();
    } else if (arg === '--test-pattern') {
      const raw = argv[++i];
      if (raw) testPatterns.push(new RegExp(raw));
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--keep-worktree') {
      keepWorktree = true;
    }
  }

  return { testCommand, baseRef, cwd, json, keepWorktree, testPatterns };
}

const args = parseArgs(process.argv.slice(2));
if (!args.testCommand) {
  console.error('Error: --test "<command>" is required. Run revert-proof --help for usage.');
  process.exit(2);
}

try {
  const result = runRevertProofCheck({
    cwd: args.cwd,
    baseRef: args.baseRef,
    testCommand: args.testCommand,
    testPatterns: args.testPatterns.length ? args.testPatterns : undefined,
    keepWorktree: args.keepWorktree,
  });

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result.message);
    console.log(`Source files (${result.sourceFiles.length}): ${result.sourceFiles.join(', ') || 'none'}`);
    console.log(`Test files (${result.testFiles.length}): ${result.testFiles.join(', ') || 'none'}`);
  }

  process.exit(result.passed ? 0 : 1);
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  if (args.json) {
    console.log(JSON.stringify({ status: 'error', passed: false, message }, null, 2));
  } else {
    console.error(`Error: ${message}`);
  }
  process.exit(2);
}
