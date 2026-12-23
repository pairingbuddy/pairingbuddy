// Scenario: a short plain report is written whenever the watcher ends, and its location is printed.
// Placeholders: each one fails until its case is built.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { env, ROOT } from "./cli-repo-fixture.mjs";
import { watchSummary } from "../../shared-node/watch.mjs";

const CLI = join(ROOT, "cli", "pb.mjs");

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// Runs the watcher over a plan of these tasks in a checkout of its own. The fake claude's one run does the first task and
// then runs the script given, so a case leaves the run as it needs it. Returns the report whose path the watcher printed.
function watchAndReadSummary({ tasks, then = "", hours = "1", heard = () => {} }) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "watch-summary-")));
  tempDirs.push(parent);
  const dir = join(parent, "repo");
  mkdirSync(dir);
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: env(), encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "plan.md"), `# Plan\n\n## Tasks\n\n### Tracer 1: Greeting\n\n${tasks.map((title, i) => `- [ ] Task ${i + 1}: ${title}\n`).join("")}`);
  git("add", ".");
  git("commit", "-q", "-m", "seed");

  const claude = join(parent, "fake-claude.mjs");
  writeFileSync(claude, `import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
writeFileSync("plan.md", readFileSync("plan.md", "utf8").replace("- [ ]", "- [x]"));
execFileSync("git", ["commit", "-q", "-am", "first task"]);
${then}
`);

  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--plan", "plan.md", "--hours", hours], { cwd: dir, env: env({ PB_CLAUDE_BIN: `${process.execPath} ${claude}`, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8", timeout: 30_000 });

  const said = `${out.stderr}${out.stdout}`;
  heard(said, out.status);
  const path = said.match(/\/[^\s"']+\.md\b/)?.[0];
  assert.ok(path !== undefined, `the watcher prints where its report is: ${said}`);
  assert.ok(existsSync(path), `the printed report exists: ${path}`);
  return readFileSync(path, "utf8");
}

// The text under the report's heading that matches, up to the next heading.
function section(report, heading) {
  const found = report.split(/^(?=#{1,6} )/m).find((part) => heading.test(part.split("\n")[0]));
  assert.ok(found !== undefined, `the report has a heading matching ${heading}: ${report}`);
  return found.slice(found.indexOf("\n") + 1);
}

test("summary states what got done, what is parked and the open questions, with empty sections said", () => {
  const runDir = ".pairingbuddy/run";
  const parkedDir = ".pairingbuddy/parked/001-farewell";
  const entry = { id: "001-farewell", place: 1, unit: "T2 Farewell", plan: "plan.md", branch: null, kind: "human-task", why: "the sign-off wording needs you" };
  const questions = [{ gate: "plan", question: "Should the farewell be formal?" }, { gate: "plan", question: "Is English enough?", answer: "yes" }];
  const leaveWaiting = `mkdirSync(${JSON.stringify(parkedDir)}, { recursive: true });
writeFileSync(${JSON.stringify(`${parkedDir}/parked.json`)}, ${JSON.stringify(JSON.stringify(entry))});
mkdirSync(${JSON.stringify(runDir)}, { recursive: true });
writeFileSync(${JSON.stringify(`${runDir}/plan-questions.json`)}, ${JSON.stringify(JSON.stringify({ questions }))});
execFileSync(process.execPath, [${JSON.stringify(CLI)}, "human", "pause"]);`;

  const waiting = watchAndReadSummary({ tasks: ["Say hello", "Say goodbye"], then: leaveWaiting });
  const finished = watchAndReadSummary({ tasks: ["Say hello"] });

  assert.match(section(waiting, /done/i), /Say hello/, "the ticked task is what got done");
  assert.doesNotMatch(section(waiting, /done/i), /Say goodbye/, "an unticked task is not done");
  assert.match(section(waiting, /parked/i), /T2 Farewell/, "the parked unit is named");
  assert.match(section(waiting, /parked/i), /the sign-off wording needs you/, "with why it is parked");
  assert.match(section(waiting, /question/i), /Should the farewell be formal\?/, "the open question is stated");
  assert.doesNotMatch(section(waiting, /question/i), /Is English enough/, "an answered question is not open");
  assert.match(section(finished, /done/i), /Say hello/, "the finished run says what got done");
  assert.match(section(finished, /parked/i), /nothing|none/i, "an empty parked section says so");
  assert.match(section(finished, /question/i), /nothing|none|no open/i, "an empty questions section says so");
});

test("summary caps each list and line and says how many more there are", () => {
  const total = 500;
  const many = (kind) => [`${kind}-0 ${"long ".repeat(1000)}`, ...Array.from({ length: total - 1 }, (_, i) => `${kind}-${i + 1}`)];

  const report = watchSummary({ done: many("done"), parked: many("parked"), questions: many("question") });

  for (const [heading, kind] of [[/done/i, "done"], [/parked/i, "parked"], [/question/i, "question"]]) {
    const lines = section(report, heading).split("\n").filter((line) => line !== "");
    const shown = lines.filter((line) => line.includes(`${kind}-`));
    assert.ok(shown.length >= 1 && shown.length <= 50, `the ${kind} list is capped: ${shown.length} of ${total} shown`);
    assert.match(shown[0], new RegExp(`${kind}-0 long`), `the long ${kind} item is still listed`);
    assert.ok(shown[0].length <= 500, `the long ${kind} line is capped: ${shown[0].length} characters`);
    assert.match(lines.join("\n"), new RegExp(`\\b${total - shown.length} more\\b`), `the ${kind} list says how many more there are`);
  }
});

test("summary is written and its path printed when the watcher ends because nothing can go on", () => {
  // A file pb did not make is left uncommitted with a task still to do: only the human can move it, so nothing can go on.
  let said = "";
  const report = watchAndReadSummary({ tasks: ["Say hello", "Say goodbye"], then: 'writeFileSync("notes.txt", "mine\\n");', heard: (output) => (said = output) });

  assert.match(said, /nothing can go on/i, "the watcher ended because nothing can go on");
  assert.match(section(report, /done/i), /Say hello/, "the printed report is this night's summary");
});

test("summary says time ran out and its path is printed when the hours limit ends the watcher", () => {
  // A few milliseconds of hours: the limit is up with the plan's second task still to do.
  let said = "";
  const timedOut = watchAndReadSummary({ tasks: ["Say hello", "Say goodbye"], hours: "0.000001", heard: (output) => (said = output) });
  const finished = watchAndReadSummary({ tasks: ["Say hello"] });

  const ranOut = /time ran out|ran out of time|time is up|hours limit/i;
  assert.match(said, /"result":"time-up"/, "the hours limit ended the watcher");
  assert.match(timedOut, ranOut, "the report says time ran out");
  assert.doesNotMatch(finished, ranOut, "a run that finished in time does not say so");
});

test("summary gives the reason and a non-zero exit when the watcher stops itself", () => {
  // The session ends on an API error that only the human fixes, as the StopFailure hook keeps it: the watcher stops itself.
  const failureFile = ".pairingbuddy/run/stop-failure.json";
  const loseLogin = `mkdirSync(".pairingbuddy/run", { recursive: true });
writeFileSync(${JSON.stringify(failureFile)}, JSON.stringify({ error: "authentication_failed", at: new Date().toISOString() }));`;
  let exit = null;

  const report = watchAndReadSummary({ tasks: ["Say hello", "Say goodbye"], then: loseLogin, heard: (said, status) => (exit = status) });

  assert.notEqual(exit, 0, "a watcher that stopped itself does not exit as done");
  assert.match(report, /authentication_failed/, "the report gives why the watcher stopped");
});

test("summary is written and its path printed when the human pauses the run", () => {
  // The session pauses the run with the plan's second task still to do.
  const pause = `execFileSync(process.execPath, [${JSON.stringify(CLI)}, "human", "pause"]);`;
  let said = "";

  const report = watchAndReadSummary({ tasks: ["Say hello", "Say goodbye"], then: pause, heard: (output) => (said = output) });

  assert.match(said, /"result":"paused"/, "the human's pause ended the watcher");
  assert.match(section(report, /done/i), /Say hello/, "the printed report is this night's summary");
});

test("summary is still written and non-zero exit when Ctrl-C or SIGTERM stops the watcher", () => {
  assert.fail("not implemented: summary-on-interrupt");
});
