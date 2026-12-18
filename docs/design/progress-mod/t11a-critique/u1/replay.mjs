#!/usr/bin/env node
// Spike u1: replay the real band, pane and report from recorded smoke runs, as text captures the critique can cite.
//
// It runs the mod's own code: mod/poll.ts (the poller, with its alert), mod/view.ts (buildView, buildEndedView),
// mod/band.tsx (Band), mod/pane.tsx (Pane) and mod/report.ts (openReport, which calls shared-node/report.mjs). Only the
// engine is faked: a `$` that serves the recording's files, a clock set to the recording's wall time, and h() for JSX.
// register.tsx's viewNow is copied (it reads atoms through claude-code's read(), which has no stand-in here).
//
// The .ts/.tsx files are compiled on load with sucrase (TS + classic JSX, pragma h), found in the npx cache or given with
// --sucrase <path to sucrase/dist/index.js>. Captures land in ./captures/<recording>/.
//
//   node replay.mjs [--sucrase <path>] [--only <capture name>]
import { registerHooks, createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { homedir } from "node:os";
import { parseArgs } from "node:util";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "..", "..", "..");
const RECORDINGS = join(REPO, "tests", "smoke", "recordings");
const S9 = join(HERE, "..", "u4", "captures");
const CAPTURES = join(HERE, "captures");
const ROOT = "/replay/repo";

const { values } = parseArgs({ options: { sucrase: { type: "string" }, only: { type: "string" } } });

// ---------- loading the mod's TS/TSX ----------

function findSucrase() {
  if (values.sucrase) return values.sucrase;
  const npx = join(homedir(), ".npm", "_npx");
  for (const dir of existsSync(npx) ? readdirSync(npx) : []) {
    const entry = join(npx, dir, "node_modules", "sucrase", "dist", "index.js");
    if (existsSync(entry)) return entry;
  }
  throw new Error("no sucrase found: run `npx sucrase --version` once, or pass --sucrase <path to sucrase/dist/index.js>");
}
const sucrase = createRequire(import.meta.url)(findSucrase());

const STUB = "pb-replay:claude-code";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "claude-code") return { url: STUB, shortCircuit: true };
    const parent = context.parentURL ?? "";
    if (specifier.startsWith(".") && /\.tsx?$/.test(parent) && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      for (const ext of [".ts", ".tsx"]) {
        const url = new URL(specifier + ext, parent);
        if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === STUB) return { format: "module", source: "export const atom = (key, init) => ({ key, init }); export const read = () => null;", shortCircuit: true };
    if (/\.tsx?$/.test(url)) {
      const path = fileURLToPath(url);
      const { code } = sucrase.transform(readFileSync(path, "utf8"), { transforms: ["typescript", "jsx"], jsxPragma: "h", jsxFragmentPragma: "Fragment", production: true, filePath: path });
      return { format: "module", source: code, shortCircuit: true };
    }
    return next(url, context);
  },
});

// The mod's JSX: plain nodes, as the engine's h() would build them.
globalThis.h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== true && c !== "") });
globalThis.Fragment = "Fragment";

const mod = (path) => import(pathToFileURL(join(REPO, "mod", path)).href);
const [{ newPollerState, startPoller }, { fromPolled }, { buildView, buildEndedView }, { Band }, { Pane }, { openReport }] = await Promise.all(
  ["poll.ts", "inputs.ts", "view.ts", "band.tsx", "pane.tsx", "report.ts"].map(mod),
);

// ---------- drawing nodes as text ----------

const cells = (s) => [...s].length;
const cut = (s, width) => (width > 0 && cells(s) > width ? [...s].slice(0, width - 1).join("") + "…" : s);
const textOf = (node) => (typeof node === "string" || typeof node === "number" ? String(node) : node?.type === "Text" ? node.children.map(textOf).join("") : (node?.children ?? []).map(textOf).join(""));

// How a Text is styled, in a short tag: b bold, d dim, i inverse, c=<colour>.
function styleOf(props = {}) {
  const tags = [props.bold && "b", props.dimColor && "d", props.inverse && "i", props.color && `c=${props.color}`].filter(Boolean);
  return tags.length ? `{${tags.join(",")}}` : "";
}
const styledOf = (node) => (typeof node === "string" ? node : node?.type === "Text" ? `${styleOf(node.props)}«${node.children.map(textOf).join("")}»` : (node?.children ?? []).map(styledOf).join(""));

// A column Box stacks its children; any other Box is one row, cut at the width (every Text is wrap="truncate-end").
function lines(node, width, styled = false) {
  if (node === null || node === undefined) return [];
  if (typeof node === "string") return [cut(node, width)];
  if (node.type === "Box" && node.props.flexDirection === "column") return node.children.flatMap((child) => lines(child, width, styled));
  return [styled ? styledOf(node) : cut(textOf(node), width)];
}

// ---------- a fake engine over a file map ----------

function makeEngine(files) {
  const state = new Map();
  const store = new Map();
  const effects = [];
  const written = new Map();
  const clock = { ms: 0, every: null };
  const rel = (path) => (path.startsWith(`${ROOT}/`) ? path.slice(ROOT.length + 1) : path);
  const notFound = (path) => Object.assign(new Error(`ENOENT ${path}`), { code: "ENOENT" });
  const known = {
    session: { root: async () => ROOT },
    clock: { now: async () => clock.ms, every: (ms, fn) => { clock.every = fn; } },
    state: { get: async (key) => ({ value: state.get(key.key) ?? null, version: 1 }), set: async (key, value) => (state.set(key.key, value), { isSet: true, version: 1 }) },
    store: { get: async (key) => store.get(key), set: async (key, value) => void store.set(key, value) },
    fs: {
      read: async (path) => {
        const file = files.get(rel(path));
        if (file === undefined) throw notFound(path);
        return file.text;
      },
      exists: async (path) => files.has(rel(path)),
      stat: async (path) => {
        const file = files.get(rel(path));
        if (file === undefined) throw notFound(path);
        return { kind: "file", size: file.text.length, mtimeMs: file.mtimeMs ?? clock.ms, isLink: false };
      },
      list: async (path) => {
        const dir = rel(path);
        const names = new Map();
        for (const name of files.keys()) {
          if (!name.startsWith(`${dir}/`)) continue;
          const rest = name.slice(dir.length + 1);
          names.set(rest.split("/")[0], rest.includes("/") ? "dir" : "file");
        }
        return [...names].map(([name, kind]) => ({ name, kind, size: 0 }));
      },
      write: async (path, text) => void written.set(path, text),
    },
    process: { run: async (argv) => (effects.push({ at: clock.ms, call: "process.run", args: [argv.join(" ")] }), files.gitLog ? gitLog(files.gitLog, argv) : { exitCode: 1, stdout: "" }) },
  };
  // Every other call ($.ui.*, $.audio.*) is an effect the critique reads (alerts, toasts, status line, pane opens).
  const recorder = (path) => new Proxy(() => {}, {
    get: (_, prop) => (prop === "then" ? undefined : recorder([...path, prop])),
    apply: (_, __, args) => (effects.push({ at: clock.ms, call: path.join("."), args: args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))) }), Promise.resolve(path.at(-1) === "open" ? { isPlaced: true } : undefined)),
  });
  const $ = new Proxy(known, { get: (target, prop) => (prop in target ? target[prop] : recorder([prop])) });
  return { $, state, effects, written, clock };
}

// `git log --no-walk` answered from a captured `git log --format=%h %s`, by short sha.
function gitLog(text, argv) {
  if (argv[0] !== "git") return { exitCode: 1, stdout: "" };
  const subjects = new Map(text.split("\n").map((line) => line.replace(/^[*|\\/ ]+/, "")).filter(Boolean).map((line) => [line.split(" ")[0], line.slice(line.indexOf(" ") + 1)]));
  const shas = argv.filter((a) => /^[0-9a-f]{40}$/.test(a));
  return { exitCode: 0, stdout: shas.map((sha) => `${sha}\t${subjects.get(sha.slice(0, 7)) ?? subjects.get(sha.slice(0, 8)) ?? ""}`).join("\n") };
}

// ---------- one replay ----------

const LEDGER = ".pairingbuddy/run/task/ledger.json";
const BAND_WIDTHS = [60, 100, 140];
const PANE_VIEWS = [{ columns: 80 }, { columns: 60, room: 18 }];

// register.tsx's viewNow, over the fake engine's state.
async function viewNow(engine, spawns, calls) {
  const get = (key) => engine.state.get(key) ?? null;
  const live = fromPolled(get("inputs"), spawns, calls, get("published"));
  const snapshot = fromPolled(get("last-run"), spawns, calls, get("published"));
  const endedAt = get("ended-at");
  const endedMs = typeof endedAt === "string" ? Date.parse(endedAt) : NaN;
  const ended = { ...snapshot, unitOpen: live.unit !== null, task: live.task, plan: live.plan, planPath: live.planPath, planUnit: live.unit, ...(Number.isNaN(endedMs) ? {} : { now: endedMs }) };
  const view = live.ledger || !snapshot.ledger ? buildView(live) : buildEndedView(ended);
  return { view, note: get("pane-note") };
}

function draw(view, note) {
  const out = [];
  for (const columns of BAND_WIDTHS) {
    const band = Band({ Box: "Box", Text: "Text", band: view.band, goal: view.goal, running: view.running, waiting: view.waiting, ended: view.ended, done: view.done, between: view.between, next: view.planNext, columns });
    out.push(`--- band @${columns}`, ...lines(band, columns));
  }
  const styledBand = Band({ Box: "Box", Text: "Text", band: view.band, goal: view.goal, running: view.running, waiting: view.waiting, ended: view.ended, done: view.done, between: view.between, next: view.planNext, columns: 100 });
  out.push("--- band @100 styled", ...lines(styledBand, 100, true));
  for (const { columns, room } of PANE_VIEWS) {
    const pane = Pane({ Box: "Box", Text: "Text", view, columns, room, unknownLabels: view.unknownLabels, note });
    out.push(`--- pane @${columns}${room ? ` room ${room}` : ""}`, ...lines(pane, columns));
  }
  return out;
}

// What a frame shows with its clocks masked, so frames that differ only by elapsed time count as one.
const masked = (text) => text.replace(/\d+m ?\d*s?|\d+s\b|\d+:\d\d(:\d\d)?/g, "#");

async function waitPoll(poller) {
  for (let i = 0; i < 10000 && poller.polling; i++) await new Promise((resolve) => setImmediate(resolve));
}

// steps: [{ t, kind, label, files?: Map updates, ledger?: object|null }]. spawns/calls: the mod's in-memory lists, by t.
async function replay({ name, source, epoch, steps, spawns: recordedSpawns = [], calls: recordedCalls = [], baseFiles = new Map(), timedFiles = [] }) {
  const out = join(CAPTURES, name);
  mkdirSync(out, { recursive: true });
  const files = new Map(baseFiles);
  if (baseFiles.gitLog) files.gitLog = baseFiles.gitLog;
  const engine = makeEngine(files);
  const spawns = [];
  const calls = [];
  const poller = newPollerState(spawns);
  engine.clock.ms = epoch;
  await startPoller(engine.$, poller, {});
  await waitPoll(poller);

  const frames = [];
  const effectsSeen = { n: 0 };
  let last = "";
  let n = 0;
  for (const step of steps) {
    const ms = epoch + step.t * 1000;
    engine.clock.ms = ms;
    // The mod's own spawn list: started by now, finished once its turn ended.
    for (const r of recordedSpawns) {
      if (r.t > step.t) continue;
      let spawn = spawns.find((s) => s.recorded === r);
      if (!spawn) {
        spawn = r.kind === "workflow_agent" ? { kind: "workflow_agent", name: r.name, subagentType: r.agentType } : { kind: "Agent", name: r.name, subagentType: r.name };
        Object.assign(spawn, { startedAt: new Date(epoch + r.t * 1000).toISOString(), agentId: r.id ?? `agent-${spawns.length + 1}` });
        Object.defineProperty(spawn, "recorded", { value: r, enumerable: false });
        spawns.push(spawn);
      }
      if (typeof r.seconds === "number" && r.t + r.seconds <= step.t) Object.assign(spawn, { finished: true, seconds: r.seconds });
    }
    for (const r of recordedCalls) if (r.t <= step.t && !calls.some((c) => c.recorded === r)) {
      const call = { agentId: r.agentId, input: r.input, at: new Date(epoch + r.t * 1000).toISOString() };
      Object.defineProperty(call, "recorded", { value: r, enumerable: false });
      calls.push(call);
    }
    for (const f of timedFiles) if (f.t <= step.t && !f.added) (f.added = true), files.set(f.path, { text: f.text, mtimeMs: epoch + f.t * 1000 });
    for (const [path, file] of step.files ?? []) (file === null ? files.delete(path) : files.set(path, { mtimeMs: ms, ...file }));
    if (step.ledger !== undefined) (step.ledger === null ? files.delete(LEDGER) : files.set(LEDGER, { text: JSON.stringify(step.ledger), mtimeMs: ms }));

    engine.clock.every?.();
    await waitPoll(poller);
    const { view, note } = await viewNow(engine, spawns, calls);
    const drawn = draw(view, note).join("\n");
    const fresh = engine.effects.slice(effectsSeen.n);
    effectsSeen.n = engine.effects.length;
    if (masked(drawn) === masked(last) && fresh.length === 0 && !step.keep) continue;
    last = drawn;
    n += 1;
    const id = `F${String(n).padStart(2, "0")}`;
    const head = `===== ${name} ${id} · t=${step.t.toFixed(1)}s · ${new Date(ms).toISOString()} · ${step.kind}: ${step.label}`;
    const effectLines = fresh.map((e) => `  effect ${e.call}(${e.args.join(", ")})`);
    frames.push([head, `  stage ${view.ledger?.stage?.name || "-"}/${view.ledger?.stage?.status || "-"} · needsHuman ${view.ledger?.needsHuman?.gate ?? "-"} · stop ${view.ledger?.stop?.code ?? "-"} · spawns ${spawns.length} · calls ${calls.length}`, ...effectLines, drawn].join("\n"));
  }

  // The report as /pb-report writes it, live at the last snapshot, then once the run has ended.
  const reports = [];
  for (const phase of ["live", "ended"]) {
    if (phase === "ended") {
      files.delete(LEDGER);
      engine.clock.ms += 2000;
      engine.clock.every?.();
      await waitPoll(poller);
      const { view, note } = await viewNow(engine, spawns, calls);
      n += 1;
      frames.push([`===== ${name} F${String(n).padStart(2, "0")} · ledger gone (run ended) · ${new Date(engine.clock.ms).toISOString()}`, ...engine.effects.slice(effectsSeen.n).map((e) => `  effect ${e.call}(${e.args.join(", ")})`), draw(view, note).join("\n")].join("\n"));
      effectsSeen.n = engine.effects.length;
    } else if (!files.has(LEDGER)) continue;
    engine.written.clear();
    const outcome = await openReport(engine.$, spawns, calls);
    const html = [...engine.written.values()][0];
    if (html) {
      writeFileSync(join(out, `report-${phase}.html`), html);
      writeFileSync(join(out, `report-${phase}.txt`), htmlText(html));
    }
    reports.push({ phase, outcome: JSON.stringify(outcome), bytes: html?.length ?? 0 });
  }

  writeFileSync(join(out, "frames.txt"), `# ${name}: band, pane and alerts replayed from ${source}\n# Each frame is drawn after the mod's poll; frames that differ only by a clock are left out.\n# Styled lines: {b} bold, {d} dim, {i} inverse, {c=x} colour, «…» one Text.\n\n${frames.join("\n\n")}\n`);
  // One line per frame, for scanning: its id and time, the band at 100 columns (after its rule) and the pane's STATUS and REVIEW.
  const moments = frames.map((frame) => {
    const rows = frame.split("\n");
    const head = rows[0].replace(/^===== \S+ /, "");
    const at = rows.indexOf("--- band @100");
    const band = rows.slice(at + 2, rows.indexOf("--- band @140")).join(" ⏎ ");
    const pane = rows.slice(rows.indexOf("--- pane @80"));
    const status = pane.find((r) => r.startsWith("STATUS")) ?? "";
    const review = pane.find((r) => r.startsWith("REVIEW")) ?? "";
    const effects = rows.filter((r) => r.startsWith("  effect ")).map((r) => r.trim().replace(/^effect /, "").slice(0, 60));
    return `${head}\n    band  ${band}\n    pane  ${status.replace(/\s+/, " ")} | ${review.replace(/\s+/, " ")}${effects.length ? `\n    fx    ${effects.join(" ; ")}` : ""}`;
  });
  writeFileSync(join(out, "moments.txt"), `# ${name}: one entry per frame in frames.txt (same F ids)\n\n${moments.join("\n")}\n`);
  writeFileSync(join(out, "effects.jsonl"), engine.effects.map((e) => JSON.stringify({ ...e, at: new Date(e.at).toISOString() })).join("\n") + "\n");
  return { name, frames: frames.length, effects: engine.effects.length, reports };
}

// The report's text: one line per block, tags dropped, entities read, for citing.
function htmlText(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, "")
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr|\/summary|\/section|\/dt|\/dd|\/pre)[^>]*>/gi, "\n")
    .replace(/<(td|th)[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&middot;/g, "·")
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n") + "\n";
}

// ---------- the recordings ----------

const jsonl = (path) => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

function fromRecording(name, dir) {
  const base = join(RECORDINGS, dir);
  const ledger = jsonl(join(base, "ledger.jsonl"));
  const spawns = jsonl(join(base, "spawns.jsonl")).filter((s) => s.kind === "workflow_agent" || s.kind === "Agent");
  const calls = jsonl(join(base, "calls.jsonl")).filter((c) => c.tool === "StructuredOutput");
  const active = ledger.find((s) => s.ledger?.stage?.startedAt);
  const epoch = Date.parse(active.ledger.stage.startedAt) - active.t * 1000;
  // A return the run wrote shows up in the artifacts folder once its StructuredOutput call has landed.
  const artifacts = join(base, "all-artifacts");
  const timedFiles = existsSync(artifacts)
    ? readdirSync(artifacts).flatMap((file) => {
        const call = calls.find((c) => c.input?.pb_key === file.replace(/\.json$/, ""));
        return call ? [{ t: call.t, path: `.pairingbuddy/run/task/artifacts/${file}`, text: readFileSync(join(artifacts, file), "utf8") }] : [];
      })
    : [];
  const steps = [
    ...ledger.map((s) => ({ t: s.t, kind: "ledger", label: `seq ${s.ledger?.seq} ${s.ledger?.kind ?? ""} ${s.ledger?.stage?.name || "-"}/${s.ledger?.stage?.status || "-"}${s.ledger?.needsHuman?.gate ? ` needsHuman ${s.ledger.needsHuman.gate}` : ""}${s.ledger?.stop ? ` stop ${s.ledger.stop.code}` : ""}`, ledger: s.ledger, keep: Boolean(s.ledger?.needsHuman || s.ledger?.stop) })),
    ...spawns.map((s) => ({ t: s.t, kind: "spawn", label: s.name })),
    ...reconstructed(ledger, calls, epoch),
  ].sort((a, b) => a.t - b.t);
  // A spawn step serves the ledger in force at its time, which is the last snapshot before it (already served).
  return { name, source: `tests/smoke/recordings/${dir}/`, epoch, steps, spawns, calls, timedFiles };
}

// What pb wrote beside the ledger that the recorder did not keep, rebuilt from the ledger series, so the mod reads what it
// would have read live: run/unit.json (opened with the unit's first run, a task added as each code run ends, removed when the
// publish run closes the unit) and reports/runs/<runId>/ (keepRun: the run's last ledger, its returns, kept.json) at each
// run's end. A unit ends with its publish run. Every such step is labelled "rebuilt" in the frames.
function reconstructed(ledger, calls, epoch) {
  const runs = [];
  for (const snap of ledger) {
    const id = snap.ledger?.runId;
    if (!id) continue;
    if (runs.at(-1)?.id !== id) runs.push({ id, first: snap.t, snaps: [] });
    runs.at(-1).snaps.push(snap);
  }
  const steps = [];
  let unit = 1;
  let unitTasks = [];
  let unitOpenedAt = null;
  for (const [i, run] of runs.entries()) {
    const last = run.snaps.at(-1).ledger;
    const end = runs[i + 1]?.first ?? run.snaps.at(-1).t + 1;
    const key = { branch: `replay/unit-${unit}`, baseSha: String(unit).padStart(40, "0") };
    const unitFile = (tasks) => ({ text: JSON.stringify({ unit: `unit ${unit}`, plan: last.plan?.path, ...key, tasks, commits: last.commits ?? [] }) });
    if (unitOpenedAt === null) {
      unitOpenedAt = run.first;
      steps.push({ t: run.first - 0.001, kind: "rebuilt", label: `unit.json opened for unit ${unit}`, files: [[".pairingbuddy/run/unit.json", unitFile(unitTasks)]] });
    }
    const stages = (last.stages ?? []).map((s) => s.name);
    const returns = calls.filter((c) => c.t >= run.first && c.t < end && stages.includes(String(c.input?.pb_key ?? "").split(".")[0]));
    const keptDir = `.pairingbuddy/reports/runs/${run.id}`;
    const files = [
      [`${keptDir}/ledger.json`, { text: JSON.stringify(last) }],
      [`${keptDir}/kept.json`, { text: JSON.stringify({ unit: `${key.branch} ${key.baseSha}`, endedAt: new Date(epoch + (end - 0.002) * 1000).toISOString() }) }],
      ...returns.map((c) => [`${keptDir}/artifacts/${c.input.pb_key}.json`, { text: JSON.stringify(c.input) }]),
      // The next run starts with an empty run/task, so this run's returns leave the live artifacts folder.
      ...returns.map((c) => [`.pairingbuddy/run/task/artifacts/${c.input.pb_key}.json`, null]),
    ];
    if (last.kind === "code") {
      unitTasks = [...unitTasks, { title: last.plan?.title ?? last.task?.split("\n")[0], stages }];
      files.push([".pairingbuddy/run/unit.json", unitFile(unitTasks)]);
    } else if (last.kind === "publish") {
      files.push([".pairingbuddy/run/unit.json", null]);
    }
    steps.push({ t: end - 0.002, kind: "rebuilt", label: `run ${run.id} (${last.kind}) kept, ${returns.length} returns`, files, keptEnd: true });
    if (last.kind === "publish") {
      unit += 1;
      unitTasks = [];
      unitOpenedAt = null;
    }
  }
  return steps;
}

// Every file under dir, keyed by its path under prefix.
function tree(dir, prefix, into = new Map()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) tree(path, `${prefix}/${entry.name}`, into);
    else into.set(`${prefix}/${entry.name}`, { text: readFileSync(path, "utf8"), mtimeMs: statSync(path).mtimeMs });
  }
  return into;
}

// The S9 capture keeps each phase's .pairingbuddy at its end, no time series: replay each kept run as the live ledger at its
// end (with only the runs kept before it), then the live run left at the end, then the end with no ledger.
function fromS9(phase) {
  const dir = join(S9, phase);
  const all = tree(join(dir, "pairingbuddy"), ".pairingbuddy");
  // Solo's own files are not the mod's inputs; the hooks folder and the stream stay too (the mod never reads them).
  const plan = readFileSync(join(dir, "plan-after.md"), "utf8");
  const base = new Map([...all].filter(([path]) => !path.startsWith(".pairingbuddy/reports/runs/") && path !== LEDGER));
  base.set("<plans-dir>/discounts.md", { text: plan });
  base.gitLog = readFileSync(join(dir, "git-log.txt"), "utf8");
  const keptDirs = [...new Set([...all.keys()].filter((p) => p.startsWith(".pairingbuddy/reports/runs/")).map((p) => p.split("/").slice(0, 4).join("/")))];
  const kept = keptDirs
    .map((d) => ({ dir: d, ledger: JSON.parse(all.get(`${d}/ledger.json`).text), endedAt: JSON.parse(all.get(`${d}/kept.json`).text).endedAt }))
    .sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt));
  const liveLedger = all.get(LEDGER) && JSON.parse(all.get(LEDGER).text);
  const firstStart = Date.parse(kept[0]?.ledger.stages?.[0]?.startedAt ?? liveLedger?.stages?.[0]?.startedAt);
  const epoch = firstStart;
  const steps = [];
  // The capture holds only the end state, so the plan and unit.json an earlier moment had are rebuilt from it: the unit a
  // kept run belongs to (its kept.json unit key, "<branch> <baseSha>") is the open unit while it runs; its task box is ticked
  // once its code run has ended, and its PR: line is written once its publish run has ended.
  const finalUnit = all.get(".pairingbuddy/run/unit.json");
  const units = [...plan.matchAll(/^#### PR: (.+)$/gm)].map((m) => m[1].trim());
  const unitKeys = [...new Set(kept.map((run) => JSON.parse(all.get(`${run.dir}/kept.json`).text).unit))];
  const planAt = ({ untick = [], noPr = [] }) => {
    let text = plan;
    for (const name of noPr) text = text.replace(new RegExp(`(#### PR: ${name}\\n)PR: [^\\n]*\\n`), "$1");
    for (const title of untick) text = text.replace(`- [x] **${title}**`, `- [ ] **${title}**`);
    return { text };
  };
  const done = { ticked: new Set(), published: new Set() };
  const codeTitles = kept.filter((run) => run.ledger.kind === "code").map((run) => run.ledger.plan?.title).filter(Boolean);
  const planNow = () => planAt({ untick: codeTitles.filter((title) => !done.ticked.has(title)), noPr: units.filter((name) => !done.published.has(name)) });
  const unitFor = (run, tasks) => {
    const key = JSON.parse(all.get(`${run.dir}/kept.json`).text).unit;
    const [branch, baseSha] = key.split(" ");
    return { text: JSON.stringify({ unit: units[unitKeys.indexOf(key)], plan: "<plans-dir>/discounts.md", tracer: run.ledger.plan ? undefined : undefined, branch, base: "develop", baseSha, tasks, commits: run.ledger.commits ?? [] }) };
  };
  let tasks = [];
  // A kept run's files land when it ends; before that its ledger was the live one.
  for (const run of kept) {
    const t = (Date.parse(run.endedAt) - epoch) / 1000;
    const unitName = units[unitKeys.indexOf(JSON.parse(all.get(`${run.dir}/kept.json`).text).unit)];
    steps.push({ t: t - 1, kind: "kept run, live at its end (plan and unit.json rebuilt)", label: `${run.ledger.kind} run ${run.ledger.runId} (${run.dir})`, ledger: run.ledger, keep: true, files: [["<plans-dir>/discounts.md", planNow()], [".pairingbuddy/run/unit.json", unitFor(run, tasks)]] });
    if (run.ledger.kind === "code") {
      done.ticked.add(run.ledger.plan?.title);
      tasks = [...tasks, { title: run.ledger.plan?.title, stages: (run.ledger.stages ?? []).map((s) => s.name) }];
    }
    let unitFile = unitFor(run, tasks);
    if (run.ledger.kind === "publish") {
      done.published.add(unitName);
      tasks = [];
      unitFile = finalUnit;
    }
    steps.push({ t, kind: "kept run ended (plan and unit.json rebuilt)", label: run.dir, ledger: null, files: [...[...all].filter(([p]) => p.startsWith(`${run.dir}/`)), ["<plans-dir>/discounts.md", planNow()], [".pairingbuddy/run/unit.json", unitFile ?? null]], keep: true });
  }
  if (liveLedger) {
    const asked = Date.parse(liveLedger.needsHuman?.askedAt ?? liveLedger.owner?.lastSeen ?? "") || Date.parse(liveLedger.stage?.startedAt);
    steps.push({ t: (asked - epoch) / 1000, kind: "live ledger left at the end", label: `${liveLedger.kind} ${liveLedger.stage?.name}/${liveLedger.stage?.status}${liveLedger.needsHuman?.gate ? ` needsHuman ${liveLedger.needsHuman.gate}` : ""}`, ledger: liveLedger, keep: true, files: [["<plans-dir>/discounts.md", { text: plan }], [".pairingbuddy/run/unit.json", finalUnit ?? null]] });
    // Solo has exited by now (exit-summary.txt) and the ledger stays as it was: what a person who opens a session in the
    // repo 30 minutes later is shown.
    steps.push({ t: (asked - epoch) / 1000 + 1800, kind: "same ledger, 30 min later (Solo has exited)", label: "a person opens a session in the repo", keep: true });
  }
  return { name: `s9-${phase}`, source: `docs/design/progress-mod/t11a-critique/u4/captures/${phase}/`, epoch, steps: steps.sort((a, b) => a.t - b.t), baseFiles: base };
}

const RUNS = [
  () => fromRecording("s2-t97-3", "t97-s2-3"),
  () => fromRecording("s2-human-answers-4", "s2-human-answers-4"),
  () => fromRecording("s4-t86-run1", "s4-t86-run1"),
  () => fromRecording("s6-t103-run4", "s6-t103-run4"),
  () => fromS9("finish"),
  () => fromS9("forced"),
];

mkdirSync(CAPTURES, { recursive: true });
const summary = [];
for (const make of RUNS) {
  const input = make();
  if (values.only && values.only !== input.name) continue;
  try {
    summary.push(await replay(input));
  } catch (e) {
    summary.push({ name: input.name, error: e.stack });
  }
}
writeFileSync(join(CAPTURES, "index.json"), JSON.stringify({ replayedAt: new Date().toISOString(), sucrase: relative(REPO, findSucrase()).startsWith("..") ? "npx cache" : findSucrase(), runs: summary }, null, 2) + "\n");
for (const s of summary) console.log(s.error ? `${s.name}: FAILED ${s.error}` : `${s.name}: ${s.frames} frames, ${s.effects} effects, reports ${s.reports.map((r) => `${r.phase} ${r.bytes}B`).join(", ")}`);
