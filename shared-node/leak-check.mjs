// The leak check pb publish and pb pr refresh run before anything leaves the machine: what goes out (the diff, the commit messages, the pull
// request's title, body and coordination comment) is scanned (shared-node/leak-scan.mjs), each hit is numbered and kept in
// run/leak-findings.json, and only the human's pb human leak allow lets them through, kept in run/leak-allowed.json.
// run/ is closed to every write tool during a run, so no agent can allow a hit.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { redacted, scanDiff, scanText } from "./leak-scan.mjs";
import { HUMAN_WAIT_FILE, humanWaitOf, unallowedLeaks } from "./human-wait.mjs";

export { leakRefusalText } from "./human-wait.mjs";

export const FINDINGS_FILE = "leak-findings.json";
export const ALLOWED_FILE = "leak-allowed.json";

const fingerprintOf = ({ kind, excerpt, where }) => createHash("sha256").update(`${kind}\0${excerpt}\0${where}`).digest("hex");

// Every hit in what goes out, as {kind, where, shown, fingerprint}. texts: {title, body, comment, messages: [{sha, text}], diff}.
// diff: one diff, or one from each thing the remote already holds (the base, the pull request's head): what this publish
// adds is what every one of them adds, so a hit the remote holds already is none, and a hit in added lines always is.
export function outgoingFindings({ title = "", body = "", comment = "", messages = [], diff = "" }, options) {
  const inText = (text, where) => scanText(text, options).map((finding) => ({ ...finding, where }));
  const [first = [], ...held] =[diff].flat().map((each) => scanDiff(each, options).map((finding) => ({ ...finding, where: finding.file ?? "the diff" })));
  const found = [
    ...inText(title, "the pull request title"),
    ...inText(body, "the pull request body"),
    ...inText(comment, "the coordination comment"),
    ...messages.flatMap(({ sha, text }) => inText(text, `the message of commit ${sha.slice(0, 7)}`)),
    ...first.filter((finding) => held.every((other) => other.some((hit) => fingerprintOf(hit) === fingerprintOf(finding)))),
  ];
  return found.map((finding) => ({ kind: finding.kind, where: finding.where, shown: redacted(finding), fingerprint: fingerprintOf(finding) }));
}

const readJson = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback);

// The hits the human has not allowed, numbered from 1 and kept for pb human leak allow.
export function pendingLeaks(runDir, findings) {
  const pending = unallowedLeaks(findings, readJson(join(runDir, ALLOWED_FILE), [])).map((finding, i) => ({ n: i + 1, ...finding }));
  writeFileSync(join(runDir, FINDINGS_FILE), `${JSON.stringify(pending, null, 2)}\n`);
  return pending;
}

// pb human leak allow all: every hit of the last check goes through from now on, kept by its fingerprint, so an allow given
// before the next check is applied by it.
export function allowLeak(runDir) {
  const at = new Date().toISOString();
  const allowed = [...readJson(join(runDir, ALLOWED_FILE), []), ...readJson(join(runDir, FINDINGS_FILE), []).map(({ n: _n, ...kept }) => ({ ...kept, at }))];
  writeFileSync(join(runDir, ALLOWED_FILE), `${JSON.stringify(allowed, null, 2)}\n`);
}

// pb human leak refuse: the human's answer to the hits of the last check, so they no longer wait on the human; the next
// check finds what is still there.
export const refuseLeak = (runDir) => writeFileSync(join(runDir, FINDINGS_FILE), "[]\n");

// The wait on the human's line the run in runDir stands on (human-wait.mjs humanWaitOf), or undefined. Never throws.
export function humanWaitIn(runDir) {
  const read = (name) => {
    try {
      return readJson(join(runDir, name), undefined);
    } catch {
      return undefined;
    }
  };
  return humanWaitOf({ refusal: read(HUMAN_WAIT_FILE), findings: read(FINDINGS_FILE), allowed: read(ALLOWED_FILE) });
}
