import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { classifyChangedFiles, runRevertProofCheck } from '../src/index.js';

function git(cwd: string, args: string[]): void {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
}

function createTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'revert-proof-test-'));
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'Test User']);

  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'test'), { recursive: true });

  // Buggy base implementation
  writeFileSync(
    join(dir, 'src', 'math.mjs'),
    'export function safeDivide(a, b) {\n  return a / b;\n}\n',
  );
  writeFileSync(
    join(dir, 'test', 'math.test.mjs'),
    `import assert from 'node:assert/strict';
import { safeDivide } from '../src/math.mjs';
assert.equal(safeDivide(10, 2), 5);
`,
  );

  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'Initial buggy commit']);
  return dir;
}

describe('classifyChangedFiles', () => {
  it('separates source files from test files across languages', () => {
    const { sourceFiles, testFiles } = classifyChangedFiles([
      'src/app.ts',
      'src/app.test.ts',
      'tests/test_api.py',
      'pkg/handler_test.go',
      'lib/utils.py',
    ]);

    assert.deepEqual(sourceFiles, ['src/app.ts', 'lib/utils.py']);
    assert.deepEqual(testFiles, ['src/app.test.ts', 'tests/test_api.py', 'pkg/handler_test.go']);
  });
});

describe('runRevertProofCheck', () => {
  it('returns proven when tests pass with the fix and fail without it', () => {
    const repo = createTempRepo();
    try {
      writeFileSync(
        join(repo, 'src', 'math.mjs'),
        `export function safeDivide(a, b) {
  if (b === 0) throw new RangeError('division by zero');
  return a / b;
}
`,
      );
      writeFileSync(
        join(repo, 'test', 'math.test.mjs'),
        `import assert from 'node:assert/strict';
import { safeDivide } from '../src/math.mjs';
assert.equal(safeDivide(10, 2), 5);
assert.throws(() => safeDivide(10, 0), RangeError);
`,
      );
      git(repo, ['add', '.']);
      git(repo, ['commit', '-m', 'Fix division by zero with regression test']);

      const result = runRevertProofCheck({
        cwd: repo,
        baseRef: 'HEAD~1',
        testCommand: 'node test/math.test.mjs',
      });

      assert.equal(result.status, 'proven');
      assert.equal(result.passed, true);
      assert.equal(result.withFixExitCode, 0);
      assert.notEqual(result.withoutFixExitCode, 0);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('flags vacuous tests that still pass when the fix is reverted', () => {
    const repo = createTempRepo();
    try {
      writeFileSync(
        join(repo, 'src', 'math.mjs'),
        `export function safeDivide(a, b) {
  if (b === 0) throw new RangeError('division by zero');
  return a / b;
}
`,
      );
      // Vacuous test: never actually tests b === 0
      writeFileSync(
        join(repo, 'test', 'math.test.mjs'),
        `import assert from 'node:assert/strict';
import { safeDivide } from '../src/math.mjs';
assert.equal(safeDivide(10, 2), 5);
assert.equal(safeDivide(20, 4), 5);
`,
      );
      git(repo, ['add', '.']);
      git(repo, ['commit', '-m', 'Fix division by zero with vacuous test']);

      const result = runRevertProofCheck({
        cwd: repo,
        baseRef: 'HEAD~1',
        testCommand: 'node test/math.test.mjs',
      });

      assert.equal(result.status, 'vacuous');
      assert.equal(result.passed, false);
      assert.equal(result.withFixExitCode, 0);
      assert.equal(result.withoutFixExitCode, 0);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('fails fast if tests do not pass even with the fix applied', () => {
    const repo = createTempRepo();
    try {
      writeFileSync(
        join(repo, 'src', 'math.mjs'),
        'export function safeDivide(a, b) {\n  return a / b;\n}\n',
      );
      writeFileSync(
        join(repo, 'test', 'math.test.mjs'),
        `import assert from 'node:assert/strict';
import { safeDivide } from '../src/math.mjs';
assert.equal(safeDivide(10, 2), 999);
`,
      );

      const result = runRevertProofCheck({
        cwd: repo,
        baseRef: 'HEAD',
        testCommand: 'node test/math.test.mjs',
      });

      assert.equal(result.status, 'no_source_changes');
      assert.equal(result.passed, false);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
