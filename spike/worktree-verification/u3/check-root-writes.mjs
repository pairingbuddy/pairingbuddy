// Spike u3: from the u1 (S2) and u2 (S6) recordings, find every tool call that aimed a write at the
// sample repo's root checkout instead of the unit's worktree, and the gate's decision for each.
// Usage: node check-root-writes.mjs <recordings-dir> [<recordings-dir> ...]
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

import { writtenPaths } from "../../../shared-node/shell-writes.mjs";

const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

// macOS: /tmp is /private/tmp, so compare both spellings as one.
const canon = (p) => (typeof p === "string" ? p.replace(/^\/tmp\//, "/private/tmp/") : p);
const within = (p, dir) => p === dir || p.startsWith(`${dir}/`);
const readJsonl = (path) =>
  existsSync(path)
    ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      }).filter(Boolean)
    : [];

function contentText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => c.text ?? "").join("\n");
  return "";
}

// Every tool call in the recording: main-context calls from stream.jsonl (with their results) and
// workflow-agent calls from recorder/calls.jsonl (no results are recorded there).
function toolCalls(dir) {
  const calls = [];
  const results = new Map();
  let cwd = null;
  for (const line of readJsonl(join(dir, "stream.jsonl"))) {
    const ev = line.event ?? line;
    if (ev.type === "system" && ev.subtype === "init" && ev.cwd) cwd = canon(ev.cwd);
    const content = ev.message?.content;
    if (!Array.isArray(content)) continue;
    for (const c of content) {
      if (c.type === "tool_use") calls.push({ source: "main", t: line.t, id: c.id, tool: c.name, input: c.input ?? {}, cwd });
      if (c.type === "tool_result") results.set(c.tool_use_id, { isError: c.is_error === true, text: contentText(c.content) });
    }
  }
  for (const ev of readJsonl(join(dir, "recorder", "calls.jsonl"))) {
    if (ev.kind === "tool_call") calls.push({ source: `agent ${ev.agentId}`, t: ev.t, id: null, tool: ev.tool, input: ev.input ?? {}, cwd: null });
  }
  return calls.map((c) => ({ ...c, result: c.id ? results.get(c.id) ?? null : null }));
}

function targetsOf(call) {
  const base = call.cwd ?? "/";
  if (WRITE_TOOLS.has(call.tool)) {
    const p = call.input.file_path ?? call.input.notebook_path;
    return p ? [canon(isAbsolute(p) ? p : resolve(base, p))] : [];
  }
  if (call.tool === "Bash" && typeof call.input.command === "string") {
    try {
      return writtenPaths(call.input.command, base).map(({ path }) => canon(path));
    } catch {
      return [];
    }
  }
  return [];
}

function decision(call) {
  if (call.result === null) return call.source === "main" ? "no result recorded" : "agent call: no result in recording";
  const { isError, text } = call.result;
  if (/denied during a run|is in the root checkout/.test(text)) return `DENIED by root-write rule: ${text.slice(0, 200)}`;
  if (isError) return `error (not the root-write rule): ${text.slice(0, 160)}`;
  return "allowed (ran)";
}

function analyse(dir) {
  const result = JSON.parse(readFileSync(join(dir, "result.json"), "utf8"));
  const unit = existsSync(join(dir, "root-unit.json")) ? JSON.parse(readFileSync(join(dir, "root-unit.json"), "utf8")) : {};
  const root = canon(result.s6?.repo ?? join(result.record, "repo"));
  const worktree = canon(unit.worktree ?? null);
  const plan = unit.plan ? join(root, unit.plan) : null;
  const calls = toolCalls(dir);
  const writeCalls = calls.filter((c) => WRITE_TOOLS.has(c.tool) || (c.tool === "Bash" && targetsOf(c).length > 0));
  const rootAimed = [];
  for (const c of writeCalls) {
    const aimed = targetsOf(c).filter(
      (t) => within(t, root) && !within(t, join(root, ".pairingbuddy")) && !(worktree && within(t, worktree)) && t !== plan,
    );
    if (aimed.length > 0) rootAimed.push({ source: c.source, t: c.t, tool: c.tool, aimed, decision: decision(c) });
  }
  const denials = calls.filter((c) => c.result && /denied during a run|is in the root checkout/.test(c.result.text));
  const toolCounts = {};
  for (const c of calls) toolCounts[c.tool] = (toolCounts[c.tool] ?? 0) + 1;
  const { before, after } = result;
  return {
    dir,
    smoke: result.s2 ? "S2" : "S6",
    smokeCause: (result.s2 ?? result.s6).cause,
    root,
    worktree,
    toolCalls: calls.length,
    toolCounts,
    writeCalls: writeCalls.map((c) => ({ source: c.source, tool: c.tool, targets: targetsOf(c), decision: decision(c) })),
    rootAimedWrites: rootAimed,
    rootWriteDenialsSeen: denials.length,
    // pb lifecycle commands and their outcome, to place each write before or after unit open / run open.
    pbTimeline: calls
      .filter((c) => c.tool === "Bash" && /pb\.mjs (unit|run|status|stage)/.test(c.input.command ?? ""))
      .map((c) => ({
        t: c.t,
        command: (c.input.command.match(/pb\.mjs ([^\n]*)/) ?? [])[1]?.slice(0, 60),
        outcome: c.result ? `${c.result.isError ? "ERROR " : ""}${c.result.text.slice(0, 220)}` : null,
      })),
    rootCheckout: {
      branchSame: before.branch === after.branch,
      headSame: before.head === after.head,
      treeSame: before.tree === after.tree,
      statusBefore: before.status,
      statusAfter: after.status,
      gitignoreBefore: before.gitignore,
      gitignoreAfter: after.gitignore,
    },
  };
}

const dirs = process.argv.slice(2);
if (dirs.length === 0) {
  console.error("usage: node check-root-writes.mjs <recordings-dir> ...");
  process.exit(2);
}
for (const d of dirs) console.log(JSON.stringify(analyse(resolve(d)), null, 2));
