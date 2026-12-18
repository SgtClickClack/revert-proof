import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export interface RevertProofOptions {
  cwd: string;
  baseRef: string;
  testCommand: string;
  testPatterns?: RegExp[];
  keepWorktree?: boolean;
}

export type RevertProofStatus =
  | 'proven'
  | 'vacuous'
  | 'tests_failed_with_fix'
  | 'no_source_changes'
  | 'no_test_changes';

export interface RevertProofResult {
  status: RevertProofStatus;
  passed: boolean;
  baseRef: string;
  sourceFiles: string[];
  testFiles: string[];
  withFixExitCode: number | null;
  withoutFixExitCode: number | null;
  message: string;
}

const DEFAULT_TEST_PATTERNS: RegExp[] = [
  /(^|\/)(__tests__|tests?)\//i,
  /\.(test|spec)\.[cm]?[jt]sx?$/i,
  /(^|\/)test_[^/]+\.py$/i,
  /_test\.(py|go|rs)$/i,
  /Test\.(java|kt|cs)$/i,
];

export function isTestFile(filePath: string, patterns: RegExp[] = DEFAULT_TEST_PATTERNS): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  return patterns.some((pattern) => pattern.test(normalized));
}

export function classifyChangedFiles(
  files: string[],
  patterns: RegExp[] = DEFAULT_TEST_PATTERNS,
): { sourceFiles: string[]; testFiles: string[] } {
  const sourceFiles: string[] = [];
  const testFiles: string[] = [];

  for (const file of files) {
    const trimmed = file.trim();
    if (!trimmed) continue;
    if (isTestFile(trimmed, patterns)) {
      testFiles.push(trimmed);
    } else {
      sourceFiles.push(trimmed);
    }
  }

  return { sourceFiles, testFiles };
}

function runGit(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function getChangedFiles(cwd: string, baseRef: string): string[] {
  const committed = runGit(cwd, ['diff', '--name-only', `${baseRef}...HEAD`]);
  const staged = runGit(cwd, ['diff', '--name-only', '--cached']);
  const unstaged = runGit(cwd, ['diff', '--name-only']);
  const untracked = runGit(cwd, ['ls-files', '--others', '--exclude-standard']);

  const unique = new Set<string>();
  for (const block of [committed, staged, unstaged, untracked]) {
    for (const line of block.split(/\r?\n/)) {
      const normalized = line.trim().replace(/\\/g, '/');
      if (normalized) unique.add(normalized);
    }
  }
  return Array.from(unique).sort();
}

function runShellCommand(cwd: string, command: string): { exitCode: number; output: string } {
  const res = spawnSync(command, {
    cwd,
    shell: true,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exitCode = typeof res.status === 'number' ? res.status : 1;
  const output = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim();
  return { exitCode, output };
}

export function runRevertProofCheck(options: RevertProofOptions): RevertProofResult {
  const cwd = resolve(options.cwd);
  const patterns = options.testPatterns?.length ? options.testPatterns : DEFAULT_TEST_PATTERNS;

  const changedFiles = getChangedFiles(cwd, options.baseRef);
  const { sourceFiles, testFiles } = classifyChangedFiles(changedFiles, patterns);

  if (sourceFiles.length === 0) {
    return {
      status: 'no_source_changes',
      passed: false,
      baseRef: options.baseRef,
      sourceFiles,
      testFiles,
      withFixExitCode: null,
      withoutFixExitCode: null,
      message: `No non-test source files changed relative to ${options.baseRef}.`,
    };
  }

  if (testFiles.length === 0) {
    return {
      status: 'no_test_changes',
      passed: false,
      baseRef: options.baseRef,
      sourceFiles,
      testFiles,
      withFixExitCode: null,
      withoutFixExitCode: null,
      message: `No test files changed relative to ${options.baseRef}. Add or update a regression test.`,
    };
  }

  // Step 1: Verify the test suite passes WITH the fix in place.
  const withFix = runShellCommand(cwd, options.testCommand);
  if (withFix.exitCode !== 0) {
    return {
      status: 'tests_failed_with_fix',
      passed: false,
      baseRef: options.baseRef,
      sourceFiles,
      testFiles,
      withFixExitCode: withFix.exitCode,
      withoutFixExitCode: null,
      message: `Test command failed with the fix applied (exit code ${withFix.exitCode}). Fix failing tests first.`,
    };
  }

  // Step 2: Create an isolated temporary worktree at baseRef (unfixed source),
  // overlay the current test files onto it, and run the test command.
  const worktreeDir = mkdtempSync(join(tmpdir(), 'revert-proof-'));
  let worktreeCreated = false;

  try {
    runGit(cwd, ['worktree', 'add', '--detach', worktreeDir, options.baseRef]);
    worktreeCreated = true;

    for (const relPath of testFiles) {
      const srcPath = join(cwd, relPath);
      const dstPath = join(worktreeDir, relPath);
      if (existsSync(srcPath)) {
        mkdirSync(dirname(dstPath), { recursive: true });
        copyFileSync(srcPath, dstPath);
      } else if (existsSync(dstPath)) {
        rmSync(dstPath, { force: true });
      }
    }

    const withoutFix = runShellCommand(worktreeDir, options.testCommand);

    if (withoutFix.exitCode !== 0) {
      return {
        status: 'proven',
        passed: true,
        baseRef: options.baseRef,
        sourceFiles,
        testFiles,
        withFixExitCode: withFix.exitCode,
        withoutFixExitCode: withoutFix.exitCode,
        message: `PROVEN: tests passed with the fix (exit 0) and failed when the fix was reverted to ${options.baseRef} (exit ${withoutFix.exitCode}).`,
      };
    }

    return {
      status: 'vacuous',
      passed: false,
      baseRef: options.baseRef,
      sourceFiles,
      testFiles,
      withFixExitCode: withFix.exitCode,
      withoutFixExitCode: withoutFix.exitCode,
      message: `VACUOUS: tests still passed (exit 0) even after reverting source changes to ${options.baseRef}. Your tests do not prove the fix.`,
    };
  } finally {
    if (!options.keepWorktree) {
      if (worktreeCreated) {
        try {
          runGit(cwd, ['worktree', 'remove', '--force', worktreeDir]);
        } catch {
          // Fall back to direct removal if git worktree remove fails.
        }
      }
      rmSync(worktreeDir, { recursive: true, force: true });
    }
  }
}
