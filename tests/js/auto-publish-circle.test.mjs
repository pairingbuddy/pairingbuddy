// Under an auto session with no run open, a parked publish is taken up (pb unit switch) to go out as a draft. The run an
// older pb parked there has its stages done and G:publish asked and parked for the human; once taken up, the open unit's
// route must name the step that passes G:publish under auto and publishes, never the next parked unit's switch. And
// status --action never routes the same parked units in a circle: a switch offered under auto that did not move its unit
// forward is not offered again. Synthetic records, real temp repos.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { processStart } from "../../shared-node/owner-process.mjs";
import { recordSessionMode } from "../../shared-node/session-mode.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { builtOnce, env, ignorePlan, makeRepo, pbWithEnv } from "./cli-repo-fixture.mjs";

const SID = "session-auto-circle";
const LIVE = { v: 1, pid: process.pid, start: processStart(process.pid), host: hostname() };
const DEFAULT = { mode: "default", source: "permission_mode" };
const asSession = { CLAUDE_CODE_SESSION_ID: SID, PAIRINGBUDDY_GATE_POLICY: "" };

const git = (dir, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8", env: env() }).trim();
const parkedDir = (dir, id) => join(dir, ".pairingbuddy", "parked", id);
const parkedRun = (dir, id) => join(parkedDir(dir, id), ".pairingbuddy", "run");

// The publish run an older pb parked: its pr-draft stage done, G:publish asked and parked for the human.
const publishLedger = (unit, reason) => ({
  ...baseLedger({ task: unit }),
  kind: "publish",
  taskType: "publish",
  policy: DEFAULT,
  stage: { name: "pr-draft", status: "done", runId: "r1", attempt: 1 },
  stages: [{ name: "pr-draft", status: "done" }],
  needsHuman: { gate: "G:publish", reason, seq: 4 },
});

const UNITS = ["Alpha", "Beta", "Gamma"];
const idOf = (unit, n) => `00${n + 1}-${unit.toLowerCase()}`;

// No unit open; three parked publish units, each on its own branch with a commit of its own past main.
const fixture = builtOnce(({ reason = "the pull request waits for the human's approval" } = {}) => {
  const repo = makeRepo({ openTask: false });
  const main = git(repo.dir, "branch", "--show-current");
  ignorePlan(repo.dir, ".pairingbuddy/");
  mkdirSync(join(repo.dir, ".pairingbuddy", "parked"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "parked", ".gitignore"), "*\n");
  UNITS.forEach((unit, n) => {
    const id = idOf(unit, n);
    const branch = `unit/${unit.toLowerCase()}`;
    git(repo.dir, "switch", "-q", "-c", branch, main);
    writeFileSync(join(repo.dir, `${unit}.txt`), `${unit}\n`);
    git(repo.dir, "add", `${unit}.txt`);
    git(repo.dir, "commit", "-q", "-m", unit);
    const head = git(repo.dir, "rev-parse", "HEAD");
    mkdirSync(join(parkedRun(repo.dir, id), "task"), { recursive: true });
    writeLedger(join(parkedRun(repo.dir, id), "task", "ledger.json"), publishLedger(unit, reason));
    writeFileSync(join(parkedRun(repo.dir, id), "unit.json"), JSON.stringify({ unit, branch, base: main, tasks: [] }));
    writeFileSync(join(parkedDir(repo.dir, id), "parked.json"), JSON.stringify({ id, unit, kind: "publish", plan: null, branch, head, why: "its pull request waits for the human's approval", place: n + 1 }));
  });
  git(repo.dir, "switch", "-q", main);
  return { repo };
});

const record = (dir) => recordSessionMode(dir, { session_id: SID, permission_mode: "auto" }, { env: {}, process: LIVE });
const status = (repo) => {
  const said = pbWithEnv(repo, asSession, "status", "--action", "--json");
  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  return JSON.parse(said.stdout);
};
const switchTo = (repo, id) => {
  const said = pbWithEnv(repo, asSession, "unit", "switch", id);
  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  return said;
};

const switchOf = (action) => action.match(/unit switch ([\w.-]+?)(?=[^\w.-]|$)/)?.[1];

test("after the auto-publish switch the open unit's route passes G:publish under auto, not the next parked unit's switch", () => {
  const { repo } = fixture();
  record(repo.dir);
  assert.equal(switchOf(status(repo).action), "001-alpha");

  switchTo(repo, "001-alpha");
  const said = status(repo);

  assert.equal(switchOf(said.action), undefined, said.action);
  assert.match(said.action, /Gate G:publish is due\. Run .*gate eval/, said.action);
});

// Walks status --action as a session under auto does, taking each step it names that pb can take here.
function walk(repo, steps = 12) {
  const taken = [];
  for (let step = 0; step < steps; step += 1) {
    const { action } = status(repo);
    const id = switchOf(action);
    const verb = id !== undefined ? ["unit", "switch", id] : /Run \S+ gate eval/.test(action) ? ["gate", "eval"] : /Run \S+ unit park\b/.test(action) ? ["unit", "park"] : null;
    if (verb === null) return { taken, last: action };
    pbWithEnv(repo, asSession, ...verb);
    taken.push(verb.join(" "));
  }
  assert.fail(`status --action never reached an end in ${steps} steps: ${taken.join(" -> ")}`);
}

test("status --action never routes the same parked publish units in a circle: no unit is taken up twice at one head", () => {
  const { repo } = fixture();
  record(repo.dir);

  const { taken, last } = walk(repo);

  const switches = taken.filter((verb) => verb.startsWith("unit switch"));
  assert.deepEqual(switches, [...new Set(switches)], taken.join(" -> "));
  taken.forEach((verb, n) => assert.ok(!(verb.startsWith("unit switch") && taken[n + 1]?.startsWith("unit switch")), `a unit taken up was set aside before its own step: ${taken.join(" -> ")}`));
  assert.equal(switchOf(last), undefined, last);
});

// With no plan to hold a review task, the draft carries the files resolved by hand as its doubt (progress rule 4).
test("a parked publish held by files resolved by hand that no review task can reach is taken up under auto to go out as a draft", () => {
  const { repo } = fixture({ reason: "files resolved by hand in a merge of the base, which pb never reviewed: a.txt" });
  for (const [n, unit] of UNITS.entries()) {
    const path = join(parkedRun(repo.dir, idOf(unit, n)), "unit.json");
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), baseMerges: [{ sha: "f".repeat(40), resolved: ["a.txt"] }] }));
  }
  record(repo.dir);

  const said = status(repo);

  assert.equal(switchOf(said.action), "001-alpha", said.action);
  assert.doesNotMatch(said.action, /pb-questions/, said.action);
});

// A plan whose units are the parked ones, each with its one task done.
const PLAN_PATH = ".pairingbuddy/plan.md";
const PLAN = ["# Plan", "", "## Tasks", "", ...UNITS.flatMap((unit, n) => [`### Tracer ${n + 1}: ${unit}`, "", `#### PR: ${unit}`, "", `- [x] **Task ${unit}**`, "", `  Add ${unit}.`, ""])].join("\n");

test("a parked publish held only by files resolved by hand, in a plan, is taken up under auto to review them, and the review is named next", () => {
  const { repo } = fixture({ reason: "files resolved by hand in a merge of the base, which pb never reviewed: a.txt" });
  writeFileSync(join(repo.dir, PLAN_PATH), PLAN);
  for (const [n, unit] of UNITS.entries()) {
    const id = idOf(unit, n);
    const path = join(parkedRun(repo.dir, id), "unit.json");
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), plan: PLAN_PATH, baseMerges: [{ sha: "f".repeat(40), resolved: ["a.txt"] }] }));
    const entryPath = join(parkedDir(repo.dir, id), "parked.json");
    writeFileSync(entryPath, JSON.stringify({ ...JSON.parse(readFileSync(entryPath, "utf8")), plan: PLAN_PATH }));
  }
  record(repo.dir);

  const first = status(repo);
  assert.equal(switchOf(first.action), "001-alpha", first.action);
  switchTo(repo, "001-alpha");
  const said = status(repo);

  assert.equal(switchOf(said.action), undefined, said.action);
  assert.match(said.action, /resolved by hand in a\.txt[\s\S]*plan next/, said.action);
  assert.doesNotMatch(said.action, /pb-questions/, said.action);
});

test("with a human, a parked publish held by files resolved by hand offers their review, and picking it takes the unit up for it", () => {
  const { repo } = fixture({ reason: "files resolved by hand in a merge of the base, which pb never reviewed: a.txt" });
  writeFileSync(join(repo.dir, PLAN_PATH), PLAN);
  const id = idOf(UNITS[0], 0);
  const path = join(parkedRun(repo.dir, id), "unit.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), plan: PLAN_PATH, baseMerges: [{ sha: "f".repeat(40), resolved: ["a.txt"] }] }));

  const picked = pbWithEnv(repo, asSession, "human", "parked", id, "review");

  assert.equal(picked.code, 0, `${picked.stderr}${picked.stdout}`);
  const ledger = JSON.parse(readFileSync(join(parkedRun(repo.dir, id), "task", "ledger.json"), "utf8"));
  assert.equal(ledger.mergeReview?.asked, "human");
  assert.equal(ledger.needsHuman, null);
  assert.equal(switchOf(status(repo).action), id);
});
