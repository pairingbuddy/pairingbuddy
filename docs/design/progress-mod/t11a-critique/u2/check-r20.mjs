#!/usr/bin/env node
// Spike u2: check every stage report of the S2, S4, S6 and S9 runs against R20 ("stage reports give the human what they
// need to approve: what ran, what was found, what was refuted and what was not covered").
//
// A stage report is the report.json that `pb stage finish` writes with shared-node/stage-run.mjs buildReport. Each stage
// overwrites the one before, so a run keeps only its last stage's report. Where a report was kept it is checked as is.
// Where the returns were recorded but the report was not, it is rebuilt with the same buildReport over the recorded
// ledger and returns, and the rebuild is first compared with a kept report of the same run, so its fidelity is shown.
// Where neither was recorded (the S2 and S6 recordings keep only ledger snapshots), only what the ledger holds is checked,
// and the report itself is marked "not in capture".
//
//   node check-r20.mjs
// Writes ./r20-table.txt (the pass and gap table per stage), ./r20.json (the same as data) and ./rebuilt/<run>/<stage>.json.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { LENS_MAP, buildReport } from "../../../../../shared-node/stage-run.mjs";
import { wiredLensConfig } from "../../../../../shared-node/lens-merge.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "..", "..", "..");
const REC = join(REPO, "tests", "smoke", "recordings");
const S9 = join(HERE, "..", "u4", "captures");
const rel = (p) => relative(REPO, p);
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const jsonl = (p) => (existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const roleOf = (key) => key.split(".")[1];

// ---------- the R20 check of one report ----------

const TEST_STAGES = ["code-tdd", "code-safety-net"];
const refutesIn = (stage, taskType) => { const c = wiredLensConfig(LENS_MAP, stage, taskType); return c.lenses.length > 0 && c.refute !== undefined && c.refute !== "none"; };

const REASON_KEYS = ["reason", "why", "rationale", "explanation", "evidence", "argument"];

// spentKnown: for a rebuilt report, whether the ledger's stage entry had a token figure (the rebuild has no transcripts,
// so its own spend is unknown by construction and must not count against the report).
function check(report, artifactsDir, taskType, { rebuilt = false, spentKnown = true } = {}) {
  const rows = [];
  const add = (part, verdict, evidence) => rows.push({ part, verdict, evidence });
  const returns = report.ran.returns;
  const byRole = returns.reduce((m, k) => ((m[roleOf(k)] = (m[roleOf(k)] ?? 0) + 1), m), {});
  const read = (k) => {
    const p = artifactsDir ? join(artifactsDir, `${k}.json`) : null;
    return p && existsSync(p) ? json(p) : null;
  };

  // What ran.
  const ranText = Object.entries(byRole).map(([r, n]) => `${r} ${n}`).join(", ");
  if (returns.length === 0) add("ran", "gap", "no returns listed");
  else add("ran", "pass", `${returns.length} returns (${ranText}); tests ${report.ran.tests.map((t) => t.key).join("/") || "none"}; checkpoints ${report.ran.checkpoints.map((c) => c.step).join("/") || "none"}; voided ${report.ran.voided.length}`);
  add("ran", "note", "returns are pb keys (e.g. a runner key per pb call), not agent names in plain words");
  if (report.stage === "code-safety-net" && report.ran.tests.length === 0) add("ran", "gap", "the safety net lists no test run");
  if (report.stage === "code-tdd") {
    if (report.redEvidence.length === 0 && report.covered.length === 0) add("ran", "gap", "code-tdd with no RED evidence and no covered test");
    const greens = report.ran.checkpoints.filter((c) => c.step === "green");
    if (greens.length > 0 && report.ran.tests.length === 0)
      add("ran", "gap", `RED shows its exit codes and excerpt (${report.redEvidence.length}), but GREEN appears only as ${greens.length} checkpoint commit(s): the report carries no GREEN exit code or excerpt, though the ledger's tests.perTest has them`);
  }
  if (!(rebuilt ? spentKnown : report.spend.tokensKnown)) add("ran", "gap", "spend tokens unknown (no budget.spent() figure)");

  // What was found.
  const found = [...report.survivors, ...report.gaps];
  const untitled = report.survivors.filter((s) => !s.title);
  const unplaced = report.survivors.filter((s) => !s.claim || !s.where);
  add("found", unplaced.length ? "gap" : "pass", `${report.survivors.length} survivors (${report.survivors.map((s) => `${s.id} ${s.severity}${s.blocking ? " blocking" : ""}`).join(", ") || "none"}), ${report.gaps.length} coverage gaps, ${report.ambiguities.length} ambiguities${unplaced.length ? `; ${unplaced.length} lack claim or where` : ""}`);
  if (untitled.length) add("found", "gap", `${untitled.length} survivors have no title and an empty rule, so an approver reads the whole claim to know what it is`);
  const lensOf = (s) => String(s.id).replace(/-\d+$/, "");
  const sameWhere = report.survivors.filter((s, i, all) => all.findIndex((t) => t.where === s.where && lensOf(t) !== lensOf(s)) > -1 && all.findIndex((t) => t.where === s.where) !== i);
  if (sameWhere.length) add("found", "gap", `likely the same finding twice, from two lenses at the same place: ${sameWhere.map((s) => `${s.id} at ${s.where}`).join(", ")}`);
  const checkers = returns.filter((k) => roleOf(k) === "course-checker").map(read).filter(Boolean);
  const withOutcome = report.survivors.filter((s) => ["outcome", "fixed", "status", "resolution"].some((k) => k in s));
  if (report.survivors.length > 0 && report.fixes.attempts > 0 && withOutcome.length === 0)
    add("found", "gap", `${report.fixes.attempts} fix attempt(s) ran (${report.fixes.rolledBack} rolled back), but no survivor says whether it was fixed; the course-checker verdicts that say so (${checkers.map((c) => `${c.finding_id ?? "?"} ${c.verdict}`).join(", ") || "none read"}) are in the returns, not in the report`);
  if (found.length === 0 && returns.some((k) => roleOf(k) === "lens")) add("found", "pass", "a lens ran and found nothing; the empty list is the only sign of it");
  const refuterAmb = report.ambiguities.filter((a) => roleOf(a.key) === "refuter");
  if (refuterAmb.length) add("found", "gap", `${refuterAmb.length} of ${report.ambiguities.length} ambiguities are a refuter's reasoning for "survives", listed as questions for the human`);
  const fixAmb = report.ambiguities.filter((a) => roleOf(a.key) === "fix");
  if (report.ambiguities.length > 1) add("found", "note", `${report.ambiguities.length} ambiguities, one per return (${report.ambiguities.map((a) => roleOf(a.key)).join(", ")}), not merged${fixAmb.length && report.ambiguities.length > fixAmb.length ? "; the fix restates the lens's question" : ""}`);

  // What was refuted.
  const refuterKeys = returns.filter((k) => roleOf(k) === "refuter");
  const refuters = refuterKeys.map((k) => read(k) ?? { verdict: "unread" });
  const refutes = refutesIn(report.stage, taskType);
  if (!refutes) {
    const mentioned = report.notCovered.some((s) => /refut/.test(s));
    add("refuted", report.survivors.length && !mentioned ? "gap" : "pass", `${report.stage} wires no refuter${report.survivors.length ? `, so its ${report.survivors.length} survivors were never attacked${mentioned ? "" : ", and the report does not say so (refuted and unrefuted empty, no notCovered line)"}` : ""}`);
  } else {
    const said = refuters.filter((v) => v.verdict === "refuted").length;
    const ok = said === report.refuted.length;
    add("refuted", ok ? "pass" : "gap", `${refuterKeys.length} refuter returns (${refuters.map((v) => v.verdict).join(", ") || "none"}); refuted ${report.refuted.length}; unrefuted ${report.unrefuted.length}${ok ? "" : `; ${said} verdicts said refuted`}`);
    const unattacked = report.survivors.length - refuters.filter((v) => v.verdict === "survives").length - report.unrefuted.length;
    if (unattacked > 0) add("refuted", "gap", `${unattacked} survivor(s) have no refuter verdict and are not listed unrefuted`);
    const reasonless = refuters.filter((v) => v.verdict === "refuted" && !REASON_KEYS.some((k) => typeof v[k] === "string" && v[k].trim()));
    if (reasonless.length) add("refuted", "gap", `${reasonless.length} refuted finding(s) with no reason: the refuter return has only ${Object.keys(reasonless[0]).filter((k) => k !== "pb_key").join(", ")}, so the human cannot judge the refutation`);
  }

  // What was not covered.
  add("notCovered", report.notCovered.length ? "pass" : "gap", report.notCovered.length ? `${report.notCovered.length} lines: ${report.notCovered.map((s) => s.slice(0, 90)).join(" | ")}` : "empty");
  const bareNames = report.notCovered.filter((s) => report.uncovered.includes(s));
  if (bareNames.length) add("notCovered", "gap", `an uncovered lens shows as a bare name (${bareNames.map((s) => `"${s}"`).join(", ")}), not a sentence saying it never returned`);
  const anon = report.notCovered.filter((s) => s.startsWith("a reviewer could not check"));
  if (anon.length) add("notCovered", "note", `${anon.length} "a reviewer could not check" line(s): a refuter's limit, with no finding named`);
  if (report.notCovered.some((s) => /full suite did not run/.test(s)) && !TEST_STAGES.includes(report.stage)) add("notCovered", "note", "\"the full suite did not run\" in a stage that never runs it: true, but noise to an approver");
  return rows;
}

// ---------- the sources ----------

// The ledger with the given stage made the active one at that attempt, as stage finish sees it.
const activeAt = (ledger, entry, runId = null) => ({ ...ledger, stage: { name: entry.name, status: "active", attempt: entry.attempt, runId, startedAt: entry.startedAt } });

const COMPARE = ["ran", "survivors", "refuted", "gaps", "uncovered", "unrefuted", "ambiguities", "fixes", "redEvidence", "covered"];
function fidelity(rebuilt, kept) {
  const off = COMPARE.filter((k) => JSON.stringify(rebuilt[k]) !== JSON.stringify(kept[k]));
  const nc = JSON.stringify(rebuilt.notCovered.filter((s) => !/tokens are unknown/.test(s))) === JSON.stringify(kept.notCovered.filter((s) => !/tokens are unknown/.test(s)));
  const detail = [];
  const extraReturns = rebuilt.ran.returns.filter((k) => !kept.ran.returns.includes(k));
  const missingReturns = kept.ran.returns.filter((k) => !rebuilt.ran.returns.includes(k));
  if (extraReturns.length) detail.push(`rebuild adds ${extraReturns.join(", ")} (filed after stage finish)`);
  if (missingReturns.length) detail.push(`rebuild lacks ${missingReturns.join(", ")}`);
  for (const k of ["tests", "checkpoints", "voided"]) if (JSON.stringify(rebuilt.ran[k]) !== JSON.stringify(kept.ran[k])) detail.push(`ran.${k}: rebuilt ${rebuilt.ran[k].length}, kept ${kept.ran[k].length}`);
  return { same: off.length === 0 && nc, differs: [...off, ...(nc ? [] : ["notCovered"])], detail };
}

const results = [];
function record(run, stage, source, report, artifactsDir, extra = {}, taskType, entry = null) {
  const rebuilt = source.startsWith("rebuilt");
  if (rebuilt) {
    const out = join(HERE, "rebuilt", run);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, `${stage}.json`), `${JSON.stringify(report, null, 2)}\n`);
  }
  results.push({ run, stage, source, rows: check(report, artifactsDir, taskType, { rebuilt, spentKnown: entry?.spend?.tokensKnown === true }), ...extra });
}

// S4: returns and ledger snapshots recorded; one kept report (code-scenarios).
function fromS4(run, dir) {
  const base = join(REC, dir);
  const artifactsDir = join(base, "all-artifacts");
  const snaps = jsonl(join(base, "ledger.jsonl")).map((s) => s.ledger).filter(Boolean);
  const finals = new Map();
  for (const l of snaps) if (l.stage?.status === "active" && l.stage.name) finals.set(`${l.runId}|${l.stage.name}|${l.stage.attempt}`, l);
  const keptPath = join(base, "scenarios", "report.json");
  const kept = existsSync(keptPath) ? json(keptPath) : null;
  const lastOf = new Map();
  for (const l of snaps) lastOf.set(l.runId, l);
  for (const ledger of finals.values()) {
    const report = buildReport(ledger, artifactsDir);
    const extra = {};
    if (kept && kept.stage === report.stage && kept.attempt === report.attempt) extra.fidelity = { against: rel(keptPath), ...fidelity(report, kept) };
    const entry = lastOf.get(ledger.runId).stages.find((s) => s.name === report.stage && s.attempt === report.attempt);
    record(`${run}/${ledger.kind}`, report.stage, `rebuilt from ${rel(join(base, "ledger.jsonl"))} + ${rel(artifactsDir)}/`, report, artifactsDir, extra, ledger.taskType, entry);
  }
  if (kept) record(`${run}/code`, `${kept.stage} (kept)`, `kept ${rel(keptPath)}`, kept, artifactsDir, {}, snaps.at(-1)?.taskType);
}

// S9: each kept run (reports/runs/<id>/) and the live run (run/task/) keeps its last stage's report and all its returns.
function fromS9(phase) {
  const pb = join(S9, phase, "pairingbuddy");
  const dirs = [...readdirSync(join(pb, "reports", "runs")).map((d) => join(pb, "reports", "runs", d)), join(pb, "run", "task")];
  for (const d of dirs) {
    const ledger = json(join(d, "ledger.json"));
    const artifactsDir = join(d, "artifacts");
    const keptPath = join(d, "report.json");
    const kept = json(keptPath);
    const run = `s9-${phase}/${ledger.kind}${d.endsWith(join("run", "task")) ? " (live)" : ""}`;
    for (const entry of ledger.stages) {
      const isKept = entry.name === kept.stage && entry.attempt === kept.attempt;
      const report = buildReport(activeAt(ledger, entry, isKept ? kept.runId : null), artifactsDir);
      const extra = isKept ? { fidelity: { against: rel(keptPath), ...fidelity(report, kept) } } : {};
      if (isKept) record(run, entry.name, `kept ${rel(keptPath)}`, kept, artifactsDir, extra, ledger.taskType);
      else record(run, entry.name, `rebuilt from ${rel(join(d, "ledger.json"))} + ${rel(artifactsDir)}/`, report, artifactsDir, {}, ledger.taskType, entry);
    }
  }
}

// S2 and S6: only ledger snapshots. The report is not in the capture; what the ledger says about each stage is checked.
function fromLedgerOnly(run, dir) {
  const base = join(REC, dir);
  const snaps = jsonl(join(base, "ledger.jsonl")).map((s) => s.ledger).filter(Boolean);
  const lastByRun = new Map();
  for (const l of snaps) lastByRun.set(l.runId, l);
  for (const l of lastByRun.values()) for (const entry of l.stages) {
    const lens = l.lenses?.["safety-net"]?.stage === entry.name ? l.lenses["safety-net"] : null;
    const nh = snaps.filter((s) => s.runId === l.runId && s.needsHuman && s.stage?.name === entry.name).map((s) => s.needsHuman.gate);
    const rows = [
      { part: "report", verdict: "gap", evidence: `no report.json and no returns in ${rel(base)}/ (files: ${readdirSync(base).join(", ")})` },
      { part: "ran", verdict: "partial", evidence: `ledger: ${entry.status} at attempt ${entry.attempt}, ${entry.spend?.agents ?? "?"} agents, ${entry.spend?.tokensKnown ? `${entry.spend.tokens} output tokens` : "tokens unknown"}; which agents ran is not recorded` },
      { part: "found", verdict: lens ? "partial" : "not in capture", evidence: lens ? `lens record: ${lens.survivors} survivors from ${lens.lenses.map((x) => x.name).join(", ")} (counts only, no content)` : "nothing in the ledger" },
      { part: "refuted", verdict: lens ? "partial" : "not in capture", evidence: lens ? `lens record: refuted ${lens.refuted}, unrefuted ${lens.unrefuted}` : "nothing in the ledger" },
      { part: "notCovered", verdict: lens ? "partial" : "not in capture", evidence: lens ? `lens record: uncovered [${lens.uncovered.join(", ")}]; the rest of notCovered is not in the ledger` : "nothing in the ledger" },
    ];
    if (nh.length) rows.push({ part: "gate", verdict: "note", evidence: `needsHuman ${[...new Set(nh)].join(", ")} asked during this stage` });
    results.push({ run: `${run}/${l.kind}${[...lastByRun.values()].filter((x) => x.kind === l.kind).length > 1 ? `:${l.plan?.title ? l.plan.title.split(":")[0] : l.runId.slice(0, 8)}` : ""}`, stage: entry.name, source: `ledger only ${rel(join(base, "ledger.jsonl"))}`, rows });
  }
}

fromLedgerOnly("s2-t97-3", "t97-s2-3");
fromLedgerOnly("s2-human-answers-4", "s2-human-answers-4");
fromS4("s4-t86-run1", "s4-t86-run1");
fromLedgerOnly("s6-t103-run4", "s6-t103-run4");
fromS9("finish");
fromS9("forced");

// ---------- the table ----------

const PARTS = ["report", "ran", "found", "refuted", "notCovered", "gate"];
const cellOf = (rows, part) => {
  const mine = rows.filter((r) => r.part === part && r.verdict !== "note");
  if (!mine.length) return "-";
  return mine.some((r) => r.verdict === "gap") ? "GAP" : mine.every((r) => r.verdict === "pass") ? "pass" : mine[0].verdict;
};
const lines = ["# R20 check of every stage report in the S2, S4, S6 and S9 captures (generated by check-r20.mjs)", "# Columns: ran / found / refuted / notCovered. GAP = R20 not met; partial = ledger counts only; - = not applicable.", ""];
lines.push(`${"run".padEnd(30)} ${"stage".padEnd(24)} ${"ran".padEnd(8)} ${"found".padEnd(15)} ${"refuted".padEnd(15)} ${"notCovered".padEnd(15)} source`);
for (const r of results) lines.push(`${r.run.padEnd(30)} ${r.stage.padEnd(24)} ${cellOf(r.rows, "ran").padEnd(8)} ${cellOf(r.rows, "found").padEnd(15)} ${cellOf(r.rows, "refuted").padEnd(15)} ${cellOf(r.rows, "notCovered").padEnd(15)} ${r.source.split(" ")[0]}`);
lines.push("", "# Detail per stage", "");
for (const r of results) {
  lines.push(`## ${r.run} · ${r.stage}`, `   source: ${r.source}`);
  if (r.fidelity) lines.push(`   rebuild vs kept ${r.fidelity.against}: ${r.fidelity.same ? "same (spend aside)" : `differs in ${r.fidelity.differs.join(", ")}: ${r.fidelity.detail.join("; ")}`}`);
  for (const part of PARTS) for (const row of r.rows.filter((x) => x.part === part)) lines.push(`   ${row.verdict.toUpperCase().padEnd(14)} ${part.padEnd(10)} ${row.evidence}`);
  lines.push("");
}
const gaps = results.flatMap((r) => r.rows.filter((x) => x.verdict === "gap").map((x) => `${x.part}: ${x.evidence.replace(/\d+/g, "N").slice(0, 120)}`));
const tally = Object.entries(gaps.reduce((m, g) => ((m[g] = (m[g] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
lines.push("# Gaps by kind (numbers masked)", ...tally.map(([g, n]) => `   ${String(n).padStart(3)} × ${g}`), "");
writeFileSync(join(HERE, "r20-table.txt"), `${lines.join("\n")}\n`);
writeFileSync(join(HERE, "r20.json"), `${JSON.stringify(results, null, 2)}\n`);
console.log(lines.slice(0, results.length + 4).join("\n"));
console.log(`\n${results.length} stage reports checked; ${gaps.length} gaps. Detail in r20-table.txt`);
for (const r of results.filter((x) => x.fidelity)) console.log(`fidelity ${r.run} ${r.stage}: ${r.fidelity.same ? "same" : `differs ${r.fidelity.differs.join(",")}`}`);
