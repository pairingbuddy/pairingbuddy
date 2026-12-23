// Scenario: a short plain report is written whenever the watcher ends, and its location is printed.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { spawn as spawnProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { env, ROOT } from "./cli-repo-fixture.mjs";
import { watchSummary } from "../../shared-node/watch.mjs";

const CLI = join(ROOT, "cli", "pb.mjs");

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// A checkout of its own with a plan of these tasks, and a fake claude whose one run does the first task and then runs the
// script given, so a case leaves the run as it needs it.
function watchedRepo({ tasks, then = "" }) {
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

  return { parent, dir, watchEnv: env({ PB_CLAUDE_BIN: `${process.execPath} ${claude}`, PB_WATCH_SLEEP_SCALE: "0" }) };
}

const watchCommand = (hours) => [CLI, "human", "watch", "--plan", "plan.md", "--hours", hours];

// The report whose path the watcher printed.
function printedReport(said) {
  const path = said.match(/\/[^\s"']+\.md\b/)?.[0];
  assert.ok(path !== undefined, `the watcher prints where its report is: ${said}`);
  assert.ok(existsSync(path), `the printed report exists: ${path}`);
  return readFileSync(path, "utf8");
}

// Runs the watcher to its end over such a checkout and returns the report.
function watchAndReadSummary({ tasks, then = "", hours = "1", heard = () => {} }) {
  const { dir, watchEnv } = watchedRepo({ tasks, then });

  const out = spawnSync(process.execPath, watchCommand(hours), { cwd: dir, env: watchEnv, encoding: "utf8", timeout: 30_000 });

  const said = `${out.stderr}${out.stdout}`;
  heard(said, out.status);
  return printedReport(said);
}

// Stops a real watcher process while its session is still running, and returns how it ended. The watcher leads a process
// group of its own, so a signal can reach the whole group, as a terminal's Ctrl-C does, or the watcher alone, as kill does.
async function interruptWatcher({ signal, wholeGroup }) {
  const inSession = 'writeFileSync("../in-session", "");\nawait new Promise((done) => setTimeout(done, 20_000));';
  const { parent, dir, watchEnv } = watchedRepo({ tasks: ["Say hello", "Say goodbye"], then: inSession });
  const watcher = spawnProcess(process.execPath, watchCommand("1"), { cwd: dir, env: watchEnv, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const stream of [watcher.stdout, watcher.stderr]) stream.on("data", (chunk) => (said += chunk));
  let ended = null;
  watcher.on("exit", (status, by) => (ended = { status, by }));
  const closed = new Promise((done) => watcher.on("close", done));
  const killGroup = (name) => {
    try {
      process.kill(-watcher.pid, name);
    } catch {
      // Nothing of the group is left.
    }
  };
  const waitFor = async (ready) => {
    const until = Date.now() + 4_000;
    while (!ready() && Date.now() < until) await sleep(20);
    return ready();
  };

  try {
    // The fake claude writes beside the worktree it runs in, so the marker lands in the checkout's parent.
    assert.ok(await waitFor(() => existsSync(join(parent, "in-session")) || ended !== null), `the session started: ${said}`);
    assert.equal(ended, null, `the watcher is still running its session: ${said}`);
    if (wholeGroup) killGroup(signal);
    else watcher.kill(signal);
    assert.ok(await waitFor(() => ended !== null), `${signal} ends the watcher without waiting for the session: ${said}`);
  } finally {
    killGroup("SIGKILL");
    await closed;
  }
  return { said, ...ended };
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
  const questions = [{ gate: "plan", ambiguity: "Should the farewell be formal?" }, { gate: "plan", ambiguity: "Is English enough?", answer: "yes" }];
  const openUnit = { questions: [{ gate: "session", ambiguity: "Should the greeting name the user?" }] };
  const parkedUnit = { questions: [{ gate: "G:publish", ambiguity: "Is the sign-off too long?" }] };
  const leaveWaiting = `mkdirSync(${JSON.stringify(`${parkedDir}/${runDir}`)}, { recursive: true });
writeFileSync(${JSON.stringify(`${parkedDir}/${runDir}/unit.json`)}, ${JSON.stringify(JSON.stringify(parkedUnit))});
mkdirSync(${JSON.stringify(runDir)}, { recursive: true });
writeFileSync(${JSON.stringify(`${runDir}/unit.json`)}, ${JSON.stringify(JSON.stringify(openUnit))});
mkdirSync(${JSON.stringify(parkedDir)}, { recursive: true });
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
  assert.match(section(waiting, /question/i), /Should the greeting name the user\?/, "the open unit's question is stated");
  assert.match(section(waiting, /question/i), /Is the sign-off too long\?/, "a parked unit's question is stated");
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

test("summary is still written and non-zero exit when Ctrl-C or SIGTERM stops the watcher", async () => {
  const stops = [{ signal: "SIGINT", wholeGroup: true }, { signal: "SIGTERM", wholeGroup: false }];

  const ends = await Promise.all(stops.map(interruptWatcher));

  ends.forEach(({ said, status }, i) => {
    assert.notEqual(status, 0, `a watcher stopped by ${stops[i].signal} does not exit as done`);
    assert.match(section(printedReport(said), /done/i), /Say hello/, `${stops[i].signal} still leaves this night's summary`);
  });
});

test("summary lists the unanswered questions of the open unit and of parked units", () => {
  // The session leaves an open unit and two parked units, each with a question, the open unit and one parked unit also
  // with an answered one, and pauses the run.
  const ask = (ambiguity, answer) => ({ gate: "session", ambiguity, ...(answer !== undefined && { answer }) });
  const records = {
    ".pairingbuddy/run/unit.json": { questions: [ask("Open unit asks?"), ask("Open unit settled?", "yes")] },
  };
  for (const [place, name, questions] of [[1, "farewell", [ask("First parked asks?"), ask("First parked settled?", "no")]], [2, "thanks", [ask("Second parked asks?")]]]) {
    const dir = `.pairingbuddy/parked/00${place}-${name}`;
    records[`${dir}/parked.json`] = { id: `00${place}-${name}`, place, unit: `T${place + 1} ${name}`, plan: "plan.md", branch: null, kind: "human-task", why: "needs you" };
    records[`${dir}/.pairingbuddy/run/unit.json`] = { questions };
  }
  const leaveWaiting = `for (const [path, record] of Object.entries(${JSON.stringify(records)})) {
  mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  writeFileSync(path, JSON.stringify(record));
}
execFileSync(process.execPath, [${JSON.stringify(CLI)}, "human", "pause"]);`;

  const report = watchAndReadSummary({ tasks: ["Say hello", "Say goodbye"], then: leaveWaiting });

  const listed = section(report, /question/i);
  for (const asked of ["Open unit asks?", "First parked asks?", "Second parked asks?"]) {
    assert.ok(listed.includes(asked), `"${asked}" is listed as open: ${listed}`);
  }
  assert.doesNotMatch(listed, /settled/, "an answered unit question is not open");
});

test("session watch without a plan lists the done work from the unit or run records", () => {
  // A unit is open with no task ended yet; the session ends one, as pb task end records it, and pauses the run.
  const { dir, watchEnv } = watchedRepo({
    tasks: ["Say hello"],
    then: `const unit = JSON.parse(readFileSync(".pairingbuddy/run/unit.json", "utf8"));
unit.tasks.push({ title: "Add the greeting", headSha: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() });
writeFileSync(".pairingbuddy/run/unit.json", JSON.stringify(unit));
execFileSync(process.execPath, [${JSON.stringify(CLI)}, "human", "pause"]);`,
  });
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: env(), encoding: "utf8" }).trim();
  git("checkout", "-q", "-b", "feat/night");
  mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ branch: "feat/night", baseSha: git("rev-parse", "HEAD"), commits: [], tasks: [] }));

  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--session", "night-session", "--hours", "1"], { cwd: dir, env: watchEnv, encoding: "utf8", timeout: 30_000 });

  const said = `${out.stderr}${out.stdout}`;
  assert.match(said, /"result":"paused"/, `the session ran and paused the run: ${said}`);
  assert.match(section(printedReport(said), /done/i), /Add the greeting/, "the task the unit records as ended is what got done");
});

test("session watch without a plan lists the finished tasks instead of saying none are done", () => {
  // The session finishes a task in the unit and closes the unit, as keep-local and publish do, then finishes one more with
  // no unit open, and pauses the run. Each ended run is kept as pb task end keeps it, so no unit.json records either task.
  const unitFiles = JSON.stringify(pathToFileURL(join(ROOT, "shared-node", "unit-files.mjs")).href);
  const { dir, watchEnv } = watchedRepo({
    tasks: ["Say hello"],
    then: `const { rmSync } = await import("node:fs");
const { closeUnit, keepRun } = await import(${unitFiles});
const finish = (runId, task, { kind, ...kept } = {}) => {
  mkdirSync(".pairingbuddy/run/task", { recursive: true });
  writeFileSync(".pairingbuddy/run/task/ledger.json", JSON.stringify({ runId, task, kind }));
  keepRun(".pairingbuddy/run", kept);
  rmSync(".pairingbuddy/run/task", { recursive: true });
};
finish("run-greeting", "Add the greeting");
closeUnit(".pairingbuddy/run");
finish("run-farewell", "Add the farewell");
finish("run-earlier", "Task of an earlier night", { endedAt: "2000-01-01T00:00:00.000Z" });
finish("run-publish", "Publish the unit", { kind: "publish" });
finish("run-cut-short", "Task cut short", { endedBecause: "pb run end" });
execFileSync(process.execPath, [${JSON.stringify(CLI)}, "human", "pause"]);`,
  });
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: env(), encoding: "utf8" }).trim();
  git("checkout", "-q", "-b", "feat/night");
  mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ branch: "feat/night", baseSha: git("rev-parse", "HEAD"), commits: [], tasks: [] }));

  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--session", "night-session", "--hours", "1"], { cwd: dir, env: watchEnv, encoding: "utf8", timeout: 30_000 });

  const said = `${out.stderr}${out.stdout}`;
  assert.match(said, /"result":"paused"/, `the session ran and paused the run: ${said}`);
  const done = section(printedReport(said), /done/i);
  assert.match(done, /Add the greeting/, `the task of the unit that closed is listed: ${done}`);
  assert.match(done, /Add the farewell/, `the task finished with no unit open is listed: ${done}`);
  assert.doesNotMatch(done, /earlier night/, `a run that ended before this watch is not listed: ${done}`);
  assert.doesNotMatch(done, /Publish the unit/, `a publish run is not listed: ${done}`);
  assert.doesNotMatch(done, /cut short/, `a run ended early is not listed: ${done}`);
});
