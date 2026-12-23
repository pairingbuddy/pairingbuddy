// pb watch: the supervisor the human starts for the night. A turn that ends on an API error (a usage limit, an outage) never
// reaches the Stop hook, so no hook can carry the session on: something outside Claude Code has to start it again. pb watch
// runs the session headless (claude -p --resume <session> "go on") and, each time it ends, decides from what ended it:
// pb says nothing can go on (done), a usage limit (wait for its reset), an outage (back off), an error only the human fixes
// (stop and say so), or a plain end with work left (resume at once). The rules are pure, here; the loop is in the CLI.
// The session runs with shared-node/headless-env.mjs over the human's env, so a stage running in the background is waited
// for however long it takes, not stopped 10 minutes after the turn ends.

// What only the human fixes: the account, the login, the model name, a request Claude Code itself refuses.
const HUMAN_ERRORS = new Set(["authentication_failed", "oauth_org_not_allowed", "account_on_hold", "billing_error", "model_not_found", "invalid_request", "cloud_credential_error"]);
// With no reset time given, a usage limit is tried again after this long.
export const DEFAULT_LIMIT_WAIT_MS = 15 * 60_000;
// An outage backs off 2, 4, 8 ... minutes, at most this long.
export const MAX_OUTAGE_WAIT_MS = 30 * 60_000;
// Runs in a row that ended with work left and nothing moved (no commit, no ledger write): past this, pb watch stops.
export const MAX_STALLED_RUNS = 5;

// The time a usage-limit message says the limit resets ("resets 3am", "will reset at 2:30 pm"), as an ISO string, the next
// such time after now in local time; null when it names none.
export function resetTimeIn(text, now) {
  const found = /reset(?:s)?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(String(text ?? ""));
  if (found === null) return null;
  let hour = Number(found[1]);
  const minute = found[2] === undefined ? 0 : Number(found[2]);
  const half = found[3]?.toLowerCase();
  if (half === "pm" && hour < 12) hour += 12;
  if (half === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.toISOString();
}

// failure: what run/stop-failure.json kept for this run (null when the run ended without an API error); outages: how many
// outages came in a row before this one; stalledRuns: runs in a row that ended with work left and nothing moved.
// Returns { do: "resume" }, { do: "sleep", ms, why } or { do: "stop", why }.
export function watchDecision({ failure, now, outages = 0, stalledRuns = 0 }) {
  if (failure !== null && failure !== undefined) {
    if (HUMAN_ERRORS.has(failure.error)) return { do: "stop", why: `the session ended on ${failure.error}, which only the human can fix` };
    if (failure.error === "rate_limit") {
      const reset = Date.parse(failure.resetAt ?? "");
      const ms = Number.isFinite(reset) && reset > now ? reset - now + 60_000 : DEFAULT_LIMIT_WAIT_MS;
      return { do: "sleep", ms, why: "the usage limit resets" };
    }
    return { do: "sleep", ms: Math.min(MAX_OUTAGE_WAIT_MS, 2 ** (outages + 1) * 60_000), why: `the API failed (${failure.error})` };
  }
  if (stalledRuns >= MAX_STALLED_RUNS) return { do: "stop", why: `the session ended ${stalledRuns} times in a row with work left and nothing moved` };
  return { do: "resume" };
}

// Before each run, from pb status --action under auto: "paused" when the human paused the run (pb human pause), "done" when
// nothing can go on without them, else "run".
export function watchGate(status) {
  if (status?.paused === true) return "paused";
  if (status?.nothingCanGoOn === true) return "done";
  return "run";
}

const MAX_SUMMARY_ITEMS = 20;
const MAX_SUMMARY_LINE = 200;

// The morning summary: what got done, what is parked and the open questions, an empty section saying so. Each list and
// line is capped.
export function watchSummary({ done, parked, questions, timedOut = false, stopped = null }) {
  const clip = (line) => (line.length <= MAX_SUMMARY_LINE ? line : `${line.slice(0, MAX_SUMMARY_LINE - 1)}…`);
  const bullets = (lines) => [
    ...lines.slice(0, MAX_SUMMARY_ITEMS).map((line) => `- ${clip(line)}`),
    ...(lines.length > MAX_SUMMARY_ITEMS ? [`- … and ${lines.length - MAX_SUMMARY_ITEMS} more`] : []),
  ];
  const section = (heading, lines) => [`## ${heading}`, "", ...(lines.length === 0 ? ["None."] : bullets(lines)), ""];
  return ["# Watch summary", "", ...(timedOut ? ["Time ran out: the hours limit ended the watch.", ""] : []), ...(stopped === null ? [] : [clip(stopped), ""]), ...section("Done", done), ...section("Parked", parked), ...section("Open questions", questions)].join("\n");
}
