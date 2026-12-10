// What pb answered a runner call. The runner-return hook puts pb's own record of each command in the runner's return
// (shared-node/call-results.mjs): pb_ran, how many of the call's commands pb answered, and pb_docs, the document each one
// printed (null for a refusal). The runner's own words never reach a stage, so nothing here reads them.

// How many commands of the call pb answered: 0 when the return carries no record of pb's.
const pbRan = (relay) => (Number.isInteger(relay?.pb_ran) && relay.pb_ran > 0 && Array.isArray(relay.pb_docs) ? relay.pb_ran : 0);

const pbAnswered = (relay) => pbRan(relay) > 0;

// The document the last command pb answered printed, or null: a refusal, or no answer.
const pbDoc = (relay) => (pbAnswered(relay) ? relay.pb_docs[pbRan(relay) - 1] ?? null : null);

// Every document the call printed, in order.
const pbDocs = (relay) => (pbAnswered(relay) ? relay.pb_docs.slice(0, pbRan(relay)).filter((doc) => doc !== null && typeof doc === 'object') : []);

// pb refused the call's last command it answered: it exited non-zero, and its words (cli_output) say why.
const pbRefused = (relay) => pbAnswered(relay) && relay.cli_exit_code !== 0;

// The stop for a step whose answer is not one it can go on with: pb's own refusal is a step that failed; no answer from
// pb at all, after the reruns runCommands makes, is relay-unread.
const unusableReplyStop = (relay) => (pbRefused(relay) ? 'step-failed' : 'relay-unread');

// The verdict of a 'pr lint' run as { ok, failures }, or null when pb printed none. pb prints the lint's JSON only when
// the lint ran, so a failing verdict stands with the exit it came with.
function lintReportOf(relay) {
  const report = pbDoc(relay);
  if (typeof report?.ok !== 'boolean') return null;
  if (report.ok) return relay.cli_exit_code === 0 ? { ok: true, failures: [] } : null;
  return Array.isArray(report.failures) ? { ok: false, failures: report.failures } : null;
}

// The refusal a retry is shown: pb's own words. pb also keeps its last refusal, which a retry is pointed at when the
// refusal printed nothing.
const LAST_REFUSAL_PATH = '.pairingbuddy/run/task/last-refusal.json';
function refusalText(output) {
  const text = output ?? '';
  return text.trim() === '' ? `pb printed no words for this refusal. pb kept it: read ${LAST_REFUSAL_PATH}, whose text and summary say what to fix.` : text;
}
