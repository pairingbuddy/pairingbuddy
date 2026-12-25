#!/usr/bin/env node
// SessionStart hook — injects the using-pairingbuddy skill into session context, says when no human answers, and reports an open run.
// After compaction guardian.mjs reports the run, so the report is not injected twice.

import { readFileSync } from "fs";
import { isAbsolute, join, dirname } from "path";
import { fileURLToPath } from "url";
import { isAutoMode, isClaudeP } from "../shared-node/auto-mode.mjs";

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const skillPath = join(pluginRoot, "skills", "using-pairingbuddy", "SKILL.md");

let skillContent;
try {
  skillContent = readFileSync(skillPath, "utf8");
} catch (e) {
  skillContent = `Error reading using-pairingbuddy skill: ${e.message}`;
}

const isSoloMode = process.env.PAIRINGBUDDY_SOLO === "true";

const parts = [
  "<EXTREMELY_IMPORTANT>",
  "You have pairingbuddy.",
  "",
  "**The content below is from skills/using-pairingbuddy/SKILL.md - your introduction to using skills:**",
  "",
  skillContent,
  "",
  "</EXTREMELY_IMPORTANT>",
];

if (isSoloMode) {
  parts.push(
    "",
    "<EXTREMELY_IMPORTANT>",
    "SOLO MODE ACTIVE: You are running as Solo Buddy in autonomous execution mode.",
    "You MUST use /pairingbuddy:code to execute the plan. Do not respond conversationally.",
    "Follow all skills, contracts, and workflows exactly. No exceptions.",
    "The human operator WILL review all code when this session ends.",
    "</EXTREMELY_IMPORTANT>"
  );
}

function readPayload() {
  try {
    return JSON.parse(readFileSync(0, "utf8")) ?? {};
  } catch {
    return {};
  }
}

// A failure here must not cost the session the skill above.
// Under auto (or claude -p) the next action is the hold's automatic route, as pb status --action and the Stop hook say it.

// A new Claude Code process loads this build's workflows, mod and hooks: pb keeps which build that is for the session, so
// a pb call on another build later (the plugin checkout moved under the session) holds the run until a restart
// (shared-node/build-drift.mjs). A restart on the CLI's build lifts the hold here. Recorded with or without a run open.
async function recordLoadedBuild({ cwd, session_id: sessionId, source }) {
  if (source !== "startup" && source !== "resume") return;
  try {
    const { pbBuild } = await import("../shared-node/pb-build.mjs");
    const { noteBuildDrift, recordSessionBuild } = await import("../shared-node/session-build.mjs");
    const build = pbBuild();
    recordSessionBuild(sessionId, build);
    const { findSessionHome, findSessionRoot } = await import("../shared-node/run-root.mjs");
    const at = typeof cwd === "string" && isAbsolute(cwd) ? cwd : process.cwd();
    const root = findSessionRoot(at, sessionId) ?? findSessionHome(at, sessionId);
    if (root !== null) noteBuildDrift(root, sessionId, () => build);
  } catch {
    // A build pb cannot record is a session pb does not judge.
  }
}

async function openRunReport({ cwd, session_id: sessionId, source, permission_mode: mode }) {
  if (source === "compact") return null;
  try {
    const { findSessionRoot } = await import("../shared-node/run-root.mjs");
    const root = findSessionRoot(typeof cwd === "string" && isAbsolute(cwd) ? cwd : process.cwd(), sessionId);
    if (root === null) return null;
    // A new Claude Code process (startup, or a resume after the earlier one ended): a stage still marked running was the
    // earlier process's, and died with it (shared-node/stage-liveness.mjs stageGhost). /clear keeps the process.
    if (source === "startup" || source === "resume") {
      const { recordSessionStart } = await import("../shared-node/pause.mjs");
      recordSessionStart(root, sessionId);
    }
    const { readRun, runReport } = await import("../shared-node/next-action.mjs");
    return runReport(readRun(pluginRoot, root, { auto: isAutoMode(mode) }), sessionId);
  } catch {
    return null;
  }
}

const payload = readPayload();

// The session starts: it announces itself to the control session as working.
try {
  const { announce, writeRecord, takeInbox, sessionGoal } = await import("../shared-node/control-session.mjs");
  const { homedir } = await import("node:os");
  const controlDir = join(homedir(), ".pairingbuddy", "control");
  const record = announce({ session_id: String(payload.session_id), goal: sessionGoal({ cwd: payload.cwd }), state: "working", now: new Date().toISOString(), cwd: payload.cwd });
  writeRecord({ dir: join(controlDir, "records"), record });
  // What the control session delivered to this session reaches it as context.
  const inbox = { inboxDir: join(controlDir, "inbox"), session_id: String(payload.session_id) };
  // The `claude --resume -p` wake process is not the human's session: it leaves the entries for the human's session.
  // The wake process pb starts for a routed entry is the one exception: it exists to take that entry.
  // Compaction and /clear keep the process: on a drifted build a routed entry stays in the inbox for the restarted session.
  let drifted = false;
  if (payload.source === "compact" || payload.source === "clear") {
    const { buildDrift } = await import("../shared-node/build-drift.mjs");
    const { pbBuild } = await import("../shared-node/pb-build.mjs");
    const { sessionBuildOf } = await import("../shared-node/session-build.mjs");
    drifted = buildDrift({ loaded: sessionBuildOf(payload.session_id), running: pbBuild() }) !== null;
  }
  const delivered = drifted || (isClaudeP() && process.env.PAIRINGBUDDY_CONTROL_WAKE !== "1") ? [] : takeInbox(inbox);
  if (delivered.length > 0) {
    parts.push("", "<pairingbuddy-control-inbox>", ...delivered.map((entry) => JSON.stringify(entry)), "</pairingbuddy-control-inbox>");
  }
} catch {
  // announcing is best effort: the session's own pane still works
}

// Only a hook sees the environment and the permission mode, so it tells the session when nobody can answer a question:
// under the auto policy, the auto permission mode, or `claude -p`. A skill reads this instead of running Bash.
if (isAutoMode(payload.permission_mode)) {
  parts.push(
    "",
    "<pairingbuddy-no-human>",
    "No human answers in this session (auto mode, the auto policy or claude -p). Ask nothing: where a Pairing Buddy skill checks for a human, this is the answer.",
    "A turn you end waits for good, since nobody answers it. When you doubt the next step pb names (a fix it made, a deletion, a publish), do not hold the run on it: set the doubt aside with pb question add --text and the question in single quotes (one with a single quote: write it under .pairingbuddy/run/input/ and pass --text-file <path>), then do the step. pb's gates decide what needs the human, and the human reads the question in the report and at the next gate that asks them. A stop pb names is not a doubt: at a [HUMAN] task or a line only the human types, do not file a question about it. If pb's step is wrong (it names a unit the plan no longer has, state the human changed, or a step that cannot work in pb as it stands), do not stop and do not work around pb by hand: run pb status --action --skip '<why the named step is wrong>'; pb sets that step aside without touching a commit or a branch, records it for the human, and names the next step. A gap in pb itself (a step that cannot work, a check or route pb lacks), not in the project, is reported with pb question add --pb-gap --text '<what is wrong in pb>' while you go on: it goes to pb's gaps record, never into the task as a decision. Under auto the run ends only when pb status --action says nothing can go on (the plan done, or every remaining unit waiting on something only the human can do): then tell the human to type /pb-questions and end the turn. Never end the turn while anything can go on.",
    "</pairingbuddy-no-human>"
  );
}

// The session's verdict, kept where it survives with no run open (shared-node/session-mode.mjs). A session start always
// writes, so no record older than this session's start stands for it.
try {
  const { recordSessionModeFromHook } = await import("../shared-node/session-mode.mjs");
  recordSessionModeFromHook(payload, { force: true });
} catch {
  // A verdict pb cannot record leaves the parked units waiting, as before.
}

await recordLoadedBuild(payload);
const runReportText = await openRunReport(payload);
if (runReportText !== null) parts.push("", "<pairingbuddy-run>", runReportText, "</pairingbuddy-run>");

const context = parts.join("\n");

console.log(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: context,
    },
  })
);
