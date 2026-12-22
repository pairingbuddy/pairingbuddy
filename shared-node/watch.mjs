// pb watch: the supervisor the human starts for the night. A turn that ends on an API error (a usage limit, an outage) never
// reaches the Stop hook, so no hook can carry the session on: something outside Claude Code has to start it again. pb watch
// runs the session headless (claude -p --resume <session> "go on") and, each time it ends, decides from what ended it:
// pb says nothing can go on (done), a usage limit (wait for its reset), an outage (back off), an error only the human fixes
// (stop and say so), or a plain end with work left (resume at once). The rules are pure, here; the loop is in the CLI.
// The session runs with shared-node/headless-env.mjs over the human's env, so a stage running in the background is waited
// for however long it takes, not stopped 10 minutes after the turn ends.

import { stalled } from "./limits.mjs";

// What only the human fixes: the account, the login, the model name, a request Claude Code itself refuses.
const HUMAN_ERRORS = new Set(["authentication_failed", "oauth_org_not_allowed", "account_on_hold", "billing_error", "model_not_found", "invalid_request", "cloud_credential_error"]);
// With no reset time given, a usage limit is tried again after this long.
export const DEFAULT_LIMIT_WAIT_MS = 15 * 60_000;
// An outage backs off 2, 4, 8 ... minutes, at most this long.
export const MAX_OUTAGE_WAIT_MS = 30 * 60_000;

// The stalled count after a run: a run that moved the work (moved) starts it again, a plain end with nothing moved adds
// one, and a run that ended on an API failure keeps it, so outages between stalled runs never reset the cap.
export const nextStalledRuns = ({ stalledRuns = 0, failure = null, moved = false }) => (moved ? 0 : failure !== null && failure !== undefined ? stalledRuns : stalledRuns + 1);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// The time a usage-limit message says the limit resets ("resets 3am", "will reset at 2:30 pm", "resets Dec 21 at 8am"), as
// an ISO string in local time: a bare time is the next such time after now, a date the one nearest now. Null when it names none.
export function resetTimeIn(text, now) {
  const found = /reset(?:s)?\s+(?:at\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})\b,?\s*(?:at\s+)?)?(?:(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?/i.exec(String(text ?? ""));
  const month = MONTHS.indexOf(found?.[1]?.toLowerCase());
  if (found === null || (month === -1 && found[3] === undefined)) return null;
  let hour = Number(found[3] ?? 0);
  const minute = found[4] === undefined ? 0 : Number(found[4]);
  const half = found[5]?.toLowerCase();
  if (half === "pm" && hour < 12) hour += 12;
  if (half === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  const at = new Date(now);
  if (month !== -1) at.setMonth(month, Number(found[2]));
  at.setHours(hour, minute, 0, 0);
  if (month === -1 && at.getTime() <= now) at.setDate(at.getDate() + 1);
  if (month !== -1 && at.getTime() < now - 180 * 86_400_000) at.setFullYear(at.getFullYear() + 1);
  return at.toISOString();
}

// A usage or rate limit in what an agent call or a turn ended on, in Claude Code's plain words ("usage limit; resets Dec 21
// at 8am", "You've hit your weekly limit · resets 3am"), as { resetAt } (ISO, or null when it names no time); else null.
// The one detector: pb stage fail holds the run on it instead of spending a try, and no futile rerun is judged on it.
export const limitIn = (text, now) => (/(usage|rate) limit|\blimit\b.{0,40}\breset/i.test(String(text ?? "")) ? { resetAt: resetTimeIn(text, now) } : null);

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
  if (stalled(stalledRuns)) return { do: "stop", why: `the session ended ${stalledRuns} times in a row with work left and nothing moved` };
  return { do: "resume" };
}

// Before each run, from pb status --action under auto: "paused" when the human paused the run (pb human pause), "done" when
// nothing can go on without them, else "run". A session that runs an older pb than the CLI (pbChanged) is run again: the
// headless resume is the restart that mends it, as SessionStart records the new build.
export function watchGate(status) {
  if (status?.paused === true) return "paused";
  if (status?.pbChanged === true) return "run";
  if (status?.nothingCanGoOn === true) return "done";
  return "run";
}
