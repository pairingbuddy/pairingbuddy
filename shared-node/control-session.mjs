// Control session (Task 141): what a session announces to the control session.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function writeRecord({ dir, record }) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${encodeURIComponent(record.session_id)}.json`);
  // Written beside the record and renamed over it, so a reader never sees a half-written file.
  const temp = `${file}.${process.pid}.tmp`;
  // The folder first recorded stays: it is where the session started, the one a wake can resume it in.
  const cwd = readRecord(file)?.cwd;
  writeFileSync(temp, JSON.stringify(cwd === undefined ? record : { ...record, cwd }));
  renameSync(temp, file);
}

function readRecord(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

// An unreadable record is skipped, so one bad file does not hide every other session.
export function readRecords({ dir }) {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => readRecord(join(dir, name)))
    .filter((record) => record !== null && typeof record === "object");
}

export function listSessions({ dir, now, sent }) {
  return view({ records: readRecords({ dir }), sent, now });
}

export function announce({ session_id, goal, state, question, question_id, now, cwd, prompted_tool }) {
  const record = { session_id, goal, state, written_at: now, ...(cwd === undefined ? {} : { cwd }), ...(prompted_tool === undefined ? {} : { prompted_tool }) };
  if (state === "asking") {
    return { ...record, question, question_id, needs_you: true };
  }
  if (state === "done") {
    return { ...record, needs_you: true };
  }
  return { ...record, needs_you: false };
}

const GOAL_LIMIT = 120;

function boundGoal(goal) {
  const text = goal ?? "";
  return text.length > GOAL_LIMIT ? `${text.slice(0, GOAL_LIMIT - 1)}…` : text;
}

function deliveryOf(sent, record, state) {
  if (state === "dead") return undefined;
  const { session_id, question_id, written_at } = record;
  // An entry with no time is from before entries carried one: it counts as it always did.
  const sentBefore = (s) => s.at === undefined || s.at <= written_at;
  // An answer shows as received only while the session is resuming from it (working): a done row is a later state, and
  // the sent list is never pruned of answers, so it must not report the old answer as received.
  const answered = (sent ?? []).some(
    (s) =>
      s.session_id === session_id &&
      s.kind === "answer" &&
      (state === "asking" ? s.question_id === question_id : state === "working" && sentBefore(s)),
  );
  const tasked = state === "done" && (sent ?? []).some((s) => s.session_id === session_id && s.kind === "task");
  if (tasked) return "sent";
  if (!answered) return undefined;
  return state === "asking" ? "sent" : "received";
}

const STALE_MS = 5 * 60 * 1000;
// A session that asks or is done writes nothing more until it is answered, so it waits longer.
const WAITING_STALE_MS = 30 * 60 * 1000;

function stateAt(record, now) {
  const age = Date.parse(now) - Date.parse(record.written_at);
  const limit = record.state === "asking" || record.state === "done" ? WAITING_STALE_MS : STALE_MS;
  return Number.isNaN(age) || age > limit ? "dead" : record.state;
}

export function view({ records, sent, now }) {
  const rows = records.map((record) => {
    const { session_id, goal, needs_you } = record;
    const state = stateAt(record, now);
    const base = { session_id, goal: boundGoal(goal), state, needs_you };
    const row = state === "dead" && record.question_id ? { ...base, question_lost: true } : base;
    const delivery = deliveryOf(sent, record, state);
    return delivery ? { ...row, delivery } : row;
  });
  const sorted = rows.sort((a, b) => Number(b.needs_you) - Number(a.needs_you));
  return rows.length === 0 ? { rows: sorted, message: "No session is running." } : { rows: sorted };
}

const DEAD_REFUSAL = "That session is dead.";

export function route({ records, now, answer, task }) {
  if (task) {
    const target = records.find((r) => r.session_id === task.session_id);
    if (target && stateAt(target, now) === "dead") {
      return { deliveries: [], refused: DEAD_REFUSAL };
    }
    if (!target) {
      return { deliveries: [], refused: "That session is unknown." };
    }
    if (target.state === "asking") {
      return { deliveries: [], refused: "That session is still asking." };
    }
    if (target.state !== "done") {
      return { deliveries: [], refused: "That session is still working." };
    }
    return {
      deliveries: [{ session_id: task.session_id, task: task.text }],
      sent: [{ session_id: task.session_id, kind: "task", at: now }],
    };
  }
  if (!answer) {
    return { deliveries: [], refused: "Nothing to route." };
  }
  const asking = answer.question_id
    ? records.find((r) => r.question_id === answer.question_id && r.state === "asking")
    : undefined;
  if (!asking) {
    return { deliveries: [], refused: "No session is waiting on that question." };
  }
  if (stateAt(asking, now) === "dead") {
    return { deliveries: [], refused: DEAD_REFUSAL };
  }
  return {
    deliveries: [{ session_id: asking.session_id, question_id: answer.question_id, text: answer.text }],
    sent: [{ session_id: asking.session_id, kind: "answer", question_id: answer.question_id, at: now }],
  };
}

function inboxFile(inboxDir, session_id) {
  return join(inboxDir, `${encodeURIComponent(session_id)}.jsonl`);
}

export function deliver({ inboxDir, deliveries }) {
  mkdirSync(inboxDir, { recursive: true });
  for (const { session_id, ...message } of deliveries) {
    appendFileSync(inboxFile(inboxDir, session_id), `${JSON.stringify(message)}\n`);
  }
}

// An unreadable line is skipped, so it never hides the entries beside it.
function inboxEntries(file) {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

export function readInbox({ inboxDir, session_id }) {
  const file = inboxFile(inboxDir, session_id);
  if (!existsSync(file)) return [];
  return inboxEntries(file);
}

export function clearInbox({ inboxDir, session_id }) {
  rmSync(inboxFile(inboxDir, session_id), { force: true });
}

// Reads the session's entries and clears them, so each routed entry reaches the session once.
// The inbox is renamed away before it is read, so a late delivery starts a fresh inbox.
export function takeInbox({ inboxDir, session_id }) {
  const file = inboxFile(inboxDir, session_id);
  if (!existsSync(file)) return [];
  const claimed = `${file}.${process.pid}.claimed`;
  renameSync(file, claimed);
  const entries = inboxEntries(claimed);
  rmSync(claimed, { force: true });
  return entries;
}

// The goal a session shows the control session: its task's description, or the working directory when it has no task.
export function sessionGoal({ cwd }) {
  try {
    const task = JSON.parse(readFileSync(join(String(cwd ?? ""), ".pairingbuddy", "task.json"), "utf8"));
    if (typeof task.description === "string" && task.description !== "") return task.description;
  } catch {
    // no task recorded: fall back to the directory
  }
  return String(cwd ?? "");
}
