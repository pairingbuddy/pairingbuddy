// Question 73 (live, 2026-12-24): under auto, status --action took a parked publish up to go out as a draft, and once
// switched in the unit sat at pr-draft done with next null and no publish step, so the session skipped it and the route
// cycled. Walked end to end as an auto session does: the switched-in unit names G:publish, then pb publish, and goes out;
// when its draft pull request already exists, pb publish records that one as published and moves on, opening none.
// A real publishable unit with a bare origin and a recording gh.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { readDrafts } from "../../shared-node/drafts.mjs";
import { processStart } from "../../shared-node/owner-process.mjs";
import { recordSessionMode } from "../../shared-node/session-mode.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { env, pbWithEnv } from "./cli-repo-fixture.mjs";
import { FAKE_PR_URL, installGhShim, viewEnv } from "./gh-shim-fixture.mjs";
import { publishableUnit } from "./publishable-unit-fixture.mjs";
import { evalGate } from "./publish-fixture.mjs";

const SID = "session-auto-q73";
const LIVE = { v: 1, pid: process.pid, start: processStart(process.pid), host: hostname() };
const asSession = { CLAUDE_CODE_SESSION_ID: SID, PAIRINGBUDDY_GATE_POLICY: "" };
const LENSED = [{ lenses: { "safety-net": { lenses: ["correctness"], status: "done" } } }];

// A finished unit whose G:publish was asked for the human, parked on it, and an auto session with no run open.
function parkedPublish() {
  const unit = publishableUnit({ approval: "none", tasks: LENSED });
  assert.equal(evalGate(unit.repo).result, "needs-human");
  const parked = pbWithEnv(unit.repo, asSession, "unit", "park");
  assert.equal(parked.code, 0, parked.stderr + parked.stdout);
  assert.equal(JSON.parse(parked.stdout).kind, "publish");
  const id = JSON.parse(parked.stdout).parked;
  anotherParkedPublish(unit.repo);
  recordSessionMode(unit.repo.dir, { session_id: SID, permission_mode: "auto" }, { env: {}, process: LIVE });
  return { ...unit, id };
}

// A second parked publish waiting only on its approval, on a branch of its own, as T12a and T12c1 were beside T11w: the
// unit taken up first must go out before the route offers this one (live: each switch named the next parked unit).
function anotherParkedPublish(repo) {
  const git = (...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
  const here = git("branch", "--show-current");
  git("switch", "-q", "-c", "unit/beta", "main");
  writeFileSync(join(repo.dir, "beta.txt"), "beta\n");
  git("add", "beta.txt");
  git("commit", "-q", "-m", "beta");
  const head = git("rev-parse", "HEAD");
  git("switch", "-q", here);
  const dir = join(repo.dir, ".pairingbuddy", "parked", "009-beta");
  mkdirSync(join(dir, ".pairingbuddy", "run", "task"), { recursive: true });
  writeLedger(join(dir, ".pairingbuddy", "run", "task", "ledger.json"), { ...baseLedger({ task: "Beta" }), kind: "publish", taskType: "publish", stage: { name: "pr-draft", status: "done", runId: "r1", attempt: 1 }, stages: [{ name: "pr-draft", status: "done" }], needsHuman: { gate: "G:publish", reason: "its pull request waits for the human's approval", seq: 4 } });
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "Beta", branch: "unit/beta", base: "main", tasks: [] }));
  writeFileSync(join(dir, "parked.json"), JSON.stringify({ id: "009-beta", unit: "Beta", kind: "publish", plan: null, branch: "unit/beta", head, why: "its pull request waits for the human's approval", place: 9 }));
}

// Takes each step status --action names that pb takes here, as a session under auto does; the steps taken and the last.
function walk(repo, extra) {
  const taken = [];
  for (let step = 0; step < 8; step += 1) {
    const said = pbWithEnv(repo, extra, "status", "--action");
    assert.equal(said.code, 0, said.stderr + said.stdout);
    const { action } = JSON.parse(said.stdout);
    const id = action?.match(/unit switch ([\w.-]+?)(?=[^\w.-]|$)/)?.[1];
    const verb = id ? ["unit", "switch", id] : /pb\.mjs gate eval/.test(action) ? ["gate", "eval"] : /pb\.mjs publish\b/.test(action) ? ["publish"] : null;
    if (verb === null) return { taken, last: action };
    const done = pbWithEnv(repo, extra, ...verb);
    assert.equal(done.code, 0, `${verb.join(" ")}: ${done.stderr}${done.stdout}`);
    taken.push(verb.join(" "));
    if (verb[0] === "publish") return { taken };
  }
  return assert.fail(`status --action never reached an end: ${taken.join(" -> ")}`);
}

const unitClosed = (repo) => !existsSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"));

test("a parked publish switched in under auto names G:publish, then pb publish, and goes out as a draft", () => {
  const { repo, id } = parkedPublish();
  const gh = installGhShim();

  const { taken } = walk(repo, gh.env(asSession));

  assert.deepEqual(taken, [`unit switch ${id}`, "gate eval", "publish"]);
  assert.equal(gh.prCreates().length, 1);
  assert.ok(gh.prCreates()[0].argv.includes("--draft"), "under auto the pull request is a draft");
  assert.ok(unitClosed(repo), "published, the unit closes and the session goes on");
});

test("when its draft pull request already exists, pb publish records that one as published and moves on", () => {
  const { repo, branch, id } = parkedPublish();
  const gh = installGhShim();
  const existing = { ...viewEnv({ head: branch, isDraft: true, state: "OPEN" }), GH_SHIM_FAIL: "pr create", GH_SHIM_FAIL_MESSAGE: `a pull request for branch "${branch}" into branch "main" already exists` };

  const { taken } = walk(repo, gh.env({ ...asSession, ...existing }));

  assert.deepEqual(taken, [`unit switch ${id}`, "gate eval", "publish"]);
  assert.ok(unitClosed(repo), "recorded as published: the unit closes");
  assert.deepEqual(readDrafts(repo.dir).map(({ url }) => url), [FAKE_PR_URL], "the existing draft is the one recorded");
});
