// Where the JSON object starting at text[start] ends (the index of its closing brace), or -1. Braces inside strings do not count.
function jsonObjectEnd(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// Every JSON object a relay holds, in order, as parsed: also those the runner changed. The runner relays what each command it
// ran printed, so a step of two pb commands holds two documents (live Task 115d2: test --full, then snapshot), and text may
// surround them (a command line, a note with a stray brace). A missing output (undefined) holds none.
function parsedJsons(text) {
  const source = typeof text === 'string' ? text : '';
  const docs = [];
  let from = source.indexOf('{');
  while (from !== -1) {
    const end = jsonObjectEnd(source, from);
    let doc;
    try {
      doc = end === -1 ? undefined : JSON.parse(source.slice(from, end + 1));
    } catch {
      doc = undefined;
    }
    if (doc !== undefined) docs.push(doc);
    from = source.indexOf('{', doc === undefined ? from + 1 : end + 1);
  }
  return docs;
}

// The documents of a relay a stage may act on: every one but those whose relay sum shows the runner changed them (live
// safety net, 2026-12-04: a snapshot relayed without its suiteRed field read as a green suite). A document with no sum is
// not pb's own printing, a stand-in's, and is read as it is.
const relayedJsons = (text) => parsedJsons(text).filter((doc) => relayIntact(doc) !== false);

// Whether a relay holds a document of pb's the runner changed: the step's answer cannot be trusted, so it runs again.
const hasChangedDocument = (text) => parsedJsons(text).some((doc) => relayIntact(doc) === false);

// The JSON object the last command of a relay printed, or null when there is none or the runner changed it: what a step of
// one command, or the last of several, answered. An earlier command's document never stands in for a changed last one.
function relayedJson(text) {
  const last = parsedJsons(text).at(-1);
  return last === undefined || relayIntact(last) === false ? null : last;
}

// The stop for a step whose reply never came through usable, given the last relay: pb's own refusal is a step that
// failed, and its words say why (step-failed: a "pb: " line, or its JSON with ok false); anything else, a relay with no pb word in it or none at all, is a reply
// the stage could not read (relay-unread), which says so instead of pointing at a refusal there is none of.
const PB_REFUSED_LINE = /^pb: /m;
function unusableReplyStop(relay) {
  const output = relay?.cli_output ?? '';
  const saidNo = PB_REFUSED_LINE.test(output) || relayedJsons(output).some((doc) => doc?.ok === false);
  return Number.isInteger(relay?.cli_exit_code) && relay.cli_exit_code !== 0 && saidNo ? 'step-failed' : 'relay-unread';
}

// The verdict of a relayed 'pr lint' run as { ok, failures }, or null when the step is broken: the JSON is unreadable, ok is
// not a boolean, ok is false without a failures array, or a pass comes with an exit code other than 0. failures is [] when ok
// is true. pb prints the lint's JSON only when the lint ran, so a failing verdict stands whatever exit the runner claims (T10a
// pr-draft: the runner relayed exit 1 with the failing verdict, and the stage stopped instead of redrafting).
function lintReportOf(relay) {
  const report = relayedJson(relay.cli_output ?? '');
  if (typeof report?.ok !== 'boolean') return null;
  if (report.ok) return relay.cli_exit_code === 0 ? { ok: true, failures: [] } : null;
  return Array.isArray(report.failures) ? { ok: false, failures: report.failures } : null;
}

// A relay that shows pb never answered: no line pb wrote (its "pb: " refusal or its JSON). The runner ran something else
// or nothing (T4d run: the relayed user words said "pb stage fail", the runner ran that, the guard blocked it, and it
// returned exit 1 "not run"). That says nothing about the step, so the step's runner runs again rather than the step failing.
function isBrokenRelay(relay) {
  if (!Number.isInteger(relay?.cli_exit_code)) return false;
  const output = relay.cli_output ?? '';
  return !/^pb: /m.test(output) && relayedJson(output) === null;
}

// The refusal a retry is shown. A runner can relay a refused checkpoint as exit 1 with no output (live S4 run), which
// tells the retry nothing; pb kept the refusal itself, so the retry is pointed at that record instead.
const LAST_REFUSAL_PATH = '.pairingbuddy/run/task/last-refusal.json';
function refusalText(output) {
  const text = output ?? '';
  return text.trim() === '' ? `The runner lost pb's words. pb kept the refusal: read ${LAST_REFUSAL_PATH}, whose text and summary say what to fix.` : text;
}
