import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keepRunAt, keptAcceptedConfigHash } from '../../shared-node/unit-files.mjs';
import { NO_COMMITS_REASON } from '../../shared-node/publish.mjs';
import { nextUnitAction } from '../../shared-node/next-unit.mjs';
import { readLedger, writeLedger } from '../../shared-node/ledger.mjs';
import { env, makeRepo, pb, writePlan } from './cli-repo-fixture.mjs';
import { withIntake } from './ledger-fixture.mjs';
import { installPrePushHook, publishRun, publishUnit } from './publishable-unit-fixture.mjs';
import { SESSION } from './tap-fixture.mjs';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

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
  keepRunAt(runDir, {}, join(main, '.pairingbuddy', 'reports', 'runs'));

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
  const SPIKE = 'Task 113: Critique the code path';
  const plan = ['## Tasks', '', '### T1: Critique', '', '#### PR: Critique and fixes', '', `- [x] **${SPIKE}**`, '', '- [ ] **Task 114: Apply the findings**', ''].join('\n');
  const repo = makeRepo({ remote: true, ledger: { taskType: 'spike', plan: { path: 'docs/plan.md', title: SPIKE }, stages: [{ name: 'code-spike-unit', status: 'done' }, { name: 'code-spike-document', status: 'done' }], gates: { 'G:task-end': { source: 'auto' } } } });
  const sh = (cwd, ...args) => execFileSync('git', args, { cwd, env: env(), encoding: 'utf8' }).trim();
  appendFileSync(join(repo.dir, '.gitignore'), 'docs/\n');
  sh(repo.dir, 'add', '.gitignore');
  sh(repo.dir, 'commit', '-q', '-m', 'ignore docs');
  sh(repo.dir, 'push', '-q', 'origin', 'main');
  writePlan(repo, plan.replace('[x]', '[ ]'));
  const opened = pb(repo, 'unit', 'open', '--type', 'chore', '--slug', 'critique', '--plan', 'docs/plan.md');
  assert.equal(opened.code, 0, `setup: unit open, stderr ${opened.stderr}`);
  const { branch, baseSha } = JSON.parse(opened.stdout);
  writeFileSync(join(repo.dir, 'critique.md'), 'findings\n');
  sh(repo.dir, 'add', 'critique.md');
  sh(repo.dir, 'commit', '-q', '-m', 'docs: record the critique');
  const commit = sh(repo.dir, 'rev-parse', 'HEAD');
  const runDir = join(repo.dir, '.pairingbuddy', 'run');
  const runId = '1c117df7-f388-4d61-a988-19a2a1392763';
  const ledgerPath = join(runDir, 'task', 'ledger.json');
  writeLedger(ledgerPath, { ...readLedger(ledgerPath), runId, commits: [commit] });
  const kept = join(repo.rootDir, '.pairingbuddy', 'reports', 'runs', runId);
  mkdirSync(kept, { recursive: true });
  cpSync(join(runDir, 'task'), kept, { recursive: true });
  writeFileSync(join(kept, 'kept.json'), JSON.stringify({ unit: `${branch} ${baseSha}`, endedAt: '2026-11-26T14:26:12.459Z' }));
  rmSync(join(runDir, 'task'), { recursive: true });
  rmSync(join(runDir, 'unit.json'));
  writePlan(repo, plan);
  assert.notEqual(repo.dir, repo.rootDir, 'setup: the run root is a linked worktree of the main checkout');
  assert.equal(existsSync(join(repo.dir, '.pairingbuddy', 'reports', 'runs', runId)), false, 'setup: the kept run is only in the main checkout');

  const r = pb(repo, 'human', 'reopen', '--plan', 'docs/plan.md');

  assert.equal(r.code, 0, `reopen from the linked worktree succeeds, stdout ${r.stdout}, stderr ${r.stderr}`);
  const unit = JSON.parse(readFileSync(join(repo.dir, '.pairingbuddy', 'run', 'unit.json'), 'utf8'));
  assert.deepEqual(unit.tasks.map(({ title }) => title), [SPIKE], 'the spike kept under the main checkout is rebuilt into the unit');
  assert.deepEqual(unit.commits, [commit], "its commits are the unit's");
});

test('kept run only under main checkout is still found from linked worktree', (t) => {
  const { base, main, worktree } = mainWithLinkedWorktree();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const unit = { branch: 'unit-branch', baseSha: 'abc123', configHash: 'hash-1' };
  const key = 'unit-branch abc123';
  writeKeptRun(main, 'run-main', { configAcceptances: [{ seq: 1, oldHash: 'hash-1', newHash: 'hash-2' }] }, { unit: key, endedAt: '2026-11-30T10:00:00Z' });
  writeKeptRun(worktree, 'run-stray', { configAcceptances: [{ seq: 1, oldHash: 'hash-2', newHash: 'hash-3' }] }, { unit: key, endedAt: '2026-11-30T10:05:00Z' });
  assert.equal(existsSync(join(worktree, '.pairingbuddy', 'reports', 'runs', 'run-main')), false, 'setup: the kept run is not in the worktree own folder');

  const accepted = keptAcceptedConfigHash(worktree, unit);

  assert.equal(accepted, 'hash-2', 'the run under the main checkout is found and the stray run under the worktree own folder is not read');
});

test('task end then publish from linked worktree sees accepted config', () => {
  const repo = makeRepo({ openTask: false, remote: true });
  const opened = pb(repo, 'unit', 'open', '--type', 'chore', '--slug', 'x');
  assert.equal(opened.code, 0, `setup: unit open, stderr ${opened.stderr}`);
  const run = pb(repo, 'run', 'open', '--kind', 'code');
  assert.equal(run.code, 0, `setup: run open, stderr ${run.stderr}`);
  assert.notEqual(repo.dir, repo.rootDir, 'setup: the run root is a linked worktree of the main checkout');
  const sh = (...args) => execFileSync('git', args, { cwd: repo.dir, env: env(), encoding: 'utf8' }).trim();
  const head = sh('rev-parse', 'HEAD');
  const configPath = join(repo.dir, '.pairingbuddy', 'test-config.json');
  const oldHash = sha256(readFileSync(configPath, 'utf8'));
  appendFileSync(configPath, '\n');
  const newHash = sha256(readFileSync(configPath, 'utf8'));
  const ledgerPath = join(repo.dir, '.pairingbuddy', 'run', 'task', 'ledger.json');
  const NET = 'code-safety-net';
  writeLedger(ledgerPath, withIntake({
    ...readLedger(ledgerPath),
    task: 'Task A',
    configHash: newHash,
    configAcceptances: [{ seq: 1, oldHash, newHash }],
    stage: { name: NET, status: 'done', runId: 'wf_2', attempt: 1, startedAt: null },
    stages: [{ name: 'code-config', status: 'done', attempt: 1 }, { name: NET, status: 'done', attempt: 1 }],
    gates: { 'G:task-end': { source: 'auto' } },
    tests: { full: { stage: NET, attempt: 1, passed: true, red: false, runs: [], head } },
  }));
  const ended = pb(repo, 'task', 'end');
  assert.equal(ended.code, 0, `setup: task end, stderr ${ended.stderr}`);
  assert.equal(readdirSync(join(repo.rootDir, '.pairingbuddy', 'reports', 'runs')).length, 1, 'setup: the code run is kept under the main checkout');
  const unitPath = join(repo.dir, '.pairingbuddy', 'run', 'unit.json');
  assert.equal(JSON.parse(readFileSync(unitPath, 'utf8')).configHash, oldHash, 'setup: the unit still has the hash it opened with');
  const publishRun = pb(repo, 'run', 'open', '--kind', 'publish');
  assert.equal(publishRun.code, 0, `setup: publish run open, stderr ${publishRun.stderr}`);

  const published = pb(repo, 'publish');

  assert.equal(published.code, 0, `the config check passes, so publish is not refused for the changed config, stdout ${published.stdout}, stderr ${published.stderr}`);
  assert.deepEqual(JSON.parse(published.stdout), { ok: true, result: 'skip', reason: NO_COMMITS_REASON }, 'the acceptance kept from the code run is seen by the publish run, so publish reaches its end: nothing to publish');
});

test('publish run kept from linked worktree is named by next unit', (t) => {
  const unit = publishRun();
  const { repo } = unit;
  const worktree = repo.dir;
  assert.notEqual(worktree, repo.rootDir, 'setup: the run root is a linked worktree of the main checkout');
  installPrePushHook(repo, `echo "left behind" > "${join(worktree, 'left-behind.txt')}"`);
  const { result } = publishUnit(unit);
  assert.equal(result.code, 0, `setup: pb publish, stderr ${result.stderr}`);
  assert.ok(existsSync(worktree), 'setup: the dirty worktree is kept, so it is still the run root');
  const reports = join(repo.rootDir, '.pairingbuddy', 'reports', 'runs');
  const [publishRunId] = readdirSync(reports);
  const publishKept = JSON.parse(readFileSync(join(reports, publishRunId, 'kept.json'), 'utf8'));
  assert.equal(typeof publishKept.prUrl, 'string', 'setup: the publish run is kept with the PR it opened');
  assert.equal(JSON.parse(readFileSync(join(reports, publishRunId, 'ledger.json'), 'utf8')).owner.sessionId, SESSION, 'setup: this session ran the publish');
  const plan = ['## Tasks', '', '### Tracer 1: Skeleton', '', '#### PR: First', '', 'PR: https://example.com/pr/1 branch: feat/first', '', '- [x] **Task 1: One**', '', '#### PR: Second', '', '- [ ] **Task 2: Two**', ''].join('\n');
  mkdirSync(join(worktree, 'docs'), { recursive: true });
  writeFileSync(join(worktree, 'docs', 'plan.md'), plan);
  writeKeptRun(repo.rootDir, 'wf_code', { kind: 'code', owner: { sessionId: null }, plan: { path: 'docs/plan.md', title: '' } }, { unit: publishKept.unit, endedAt: '2000-01-01T00:00:00Z' });
  assert.equal(existsSync(join(worktree, '.pairingbuddy', 'reports', 'runs')), false, 'setup: nothing is kept under the worktree own folder');

  const action = nextUnitAction(worktree, SESSION);

  assert.match(action ?? '', /plan next docs\/plan\.md[^"]*, then open the run for its next task, "Task 2: Two"/, 'the publish run kept by pb publish is read from the linked worktree root and names the plan');
});

test('unregistered worktree root still resolves to main checkout for kept runs', (t) => {
  const { base, main, worktree } = mainWithLinkedWorktree();
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const unit = { branch: 'unit-branch', baseSha: 'abc123', configHash: 'hash-1' };
  writeKeptRun(main, 'run-main', { configAcceptances: [{ seq: 1, oldHash: 'hash-1', newHash: 'hash-2' }] }, { unit: 'unit-branch abc123', endedAt: '2026-11-30T10:00:00Z' });
  rmSync(join(main, '.git', 'worktrees'), { recursive: true });
  assert.throws(() => execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: worktree, stdio: 'ignore' }), 'setup: git no longer knows the worktree');

  const accepted = keptAcceptedConfigHash(worktree, unit);

  assert.equal(accepted, 'hash-2', 'the kept run under the main checkout is found from the worktree git already unregistered');
});
