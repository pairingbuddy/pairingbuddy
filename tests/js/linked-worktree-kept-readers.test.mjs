import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keepRun, keptAcceptedConfigHash } from '../../shared-node/unit-files.mjs';
import { nextUnitAction } from '../../shared-node/next-unit.mjs';

const NOT_IMPLEMENTED = 'not implemented: placeholder for a linked-worktree kept-run reader';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });

// A main checkout with one commit and a linked worktree of it.
function mainWithLinkedWorktree() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'pb-linked-')));
  const main = join(base, 'main');
  mkdirSync(main);
  git(main, 'init', '-q');
  git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-q', '-m', 'init');
  const worktree = join(base, 'linked');
  git(main, 'worktree', 'add', '-q', '-b', 'unit-branch', worktree);
  return { base, main, worktree };
}

const PUBLISH_SESSION = 'publish-session';

// Writes one kept run (its ledger and kept.json) under a checkout's reports/runs folder.
function writeKeptRun(checkout, runId, ledger, kept) {
  const dir = join(checkout, '.pairingbuddy', 'reports', 'runs', runId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ledger.json'), JSON.stringify({ runId, ...ledger }));
  writeFileSync(join(dir, 'kept.json'), JSON.stringify(kept));
}

test('keptAcceptedConfigHash reads acceptance from main checkout kept runs', (t) => {
  const { base, main, worktree } = mainWithLinkedWorktree();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const unit = { branch: 'unit-branch', baseSha: 'abc123', configHash: 'hash-1' };
  const runDir = join(main, '.pairingbuddy', 'run');
  mkdirSync(join(runDir, 'task'), { recursive: true });
  writeFileSync(join(runDir, 'unit.json'), JSON.stringify(unit));
  writeFileSync(join(runDir, 'task', 'ledger.json'), JSON.stringify({ runId: 'run-1', configAcceptances: [{ seq: 1, oldHash: 'hash-1', newHash: 'hash-2' }] }));
  keepRun(runDir, {}, join(main, '.pairingbuddy', 'reports', 'runs'));

  const accepted = keptAcceptedConfigHash(worktree, unit);

  assert.equal(accepted, 'hash-2', 'the acceptance kept under the main checkout is found from the linked worktree root');
});

test('published plan lookup reads main checkout kept runs', (t) => {
  const { base, main, worktree } = mainWithLinkedWorktree();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const plan = ['## Tasks', '', '### Tracer 1: Skeleton', '', '#### PR: First', '', 'PR: https://example.com/pr/1 branch: feat/first', '', '- [x] **Task 1: One**', '', '#### PR: Second', '', '- [ ] **Task 2: Two**', ''].join('\n');
  mkdirSync(join(worktree, 'docs'));
  writeFileSync(join(worktree, 'docs', 'plan.md'), plan);
  const unit = 'feat/first abc123';
  writeKeptRun(main, 'wf_code', { kind: 'code', owner: { sessionId: null }, plan: { path: 'docs/plan.md', title: '' } }, { unit, endedAt: '2026-11-30T10:00:00Z' });
  writeKeptRun(main, 'wf_publish', { kind: 'publish', owner: { sessionId: PUBLISH_SESSION } }, { unit, endedAt: '2026-11-30T10:05:00Z', prUrl: 'https://example.com/pr/1' });

  const action = nextUnitAction(worktree, PUBLISH_SESSION);

  assert.match(action ?? '', /plan next docs\/plan\.md[^"]*, then open the run for its next task, "Task 2: Two"/, 'the publish run kept under the main checkout names the plan from the linked worktree root');
});

test('pb human reopen rebuilds spike from main checkout kept runs', () => {
  throw new Error(NOT_IMPLEMENTED);
});

test('kept run only under main checkout is still found from linked worktree', () => {
  throw new Error(NOT_IMPLEMENTED);
});

test('task end then publish from linked worktree sees accepted config', () => {
  throw new Error(NOT_IMPLEMENTED);
});

test('publish run kept from linked worktree is named by next unit', () => {
  throw new Error(NOT_IMPLEMENTED);
});

test('unregistered worktree root still resolves to main checkout for kept runs', () => {
  throw new Error(NOT_IMPLEMENTED);
});
