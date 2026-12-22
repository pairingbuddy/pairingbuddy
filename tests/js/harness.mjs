import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import v8 from "node:v8";
import vm from "node:vm";
import { parseKey } from "../../shared-node/keys.mjs";

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

const CONFIG_PATH = fileURLToPath(new URL("../../contracts/agent-config.yaml", import.meta.url));

function readAgentNames() {
  const names = new Set();
  let inAgents = false;
  for (const line of readFileSync(CONFIG_PATH, "utf8").split("\n")) {
    if (/^\S/.test(line)) inAgents = /^agents:\s*(#.*)?$/.test(line);
    else if (inAgents) {
      const m = line.match(/^ {2}([^\s:#][^:]*):/);
      if (m) names.add(m[1].trim());
    }
  }
  return names;
}

function assertKnownAgent(agentType) {
  if (agentType === undefined) return;
  const name = /^pairingbuddy:(.+)$/.exec(agentType)?.[1];
  if (name === undefined || !readAgentNames().has(name)) {
    throw new Error(`Unknown agentType "${agentType}": expected pairingbuddy:<name> for an agent in contracts/agent-config.yaml`);
  }
}

const KEY_SHAPE = /^[a-z0-9][a-z0-9_-]*\.[a-z0-9][a-z0-9_-]*\.[^.]+\.r\d+\.a\d+$/;

const ROLE_AGENT_TYPES = {
  lens: "pairingbuddy:lens",
  refuter: "pairingbuddy:refuter",
  synthesizer: "pairingbuddy:synthesizer",
  "course-checker": "pairingbuddy:course-checker",
};

function isRoleKey(text, role) {
  return typeof text === "string" && KEY_SHAPE.test(text) && parseKey(text).role === role;
}

// The key a call must return, as its prompt names it.
export const keyInPrompt = (prompt) => /^Return pb_key exactly as: (\S+)$/m.exec(prompt)?.[1];

function assertRoleAgentType(prompt, opts) {
  const key = keyInPrompt(prompt);
  for (const [role, agentType] of Object.entries(ROLE_AGENT_TYPES)) {
    if (isRoleKey(key, role) && opts.agentType !== agentType) {
      throw new Error(`A ${role} call must name agentType "${agentType}"`);
    }
  }
}

// The schema becomes the agent's StructuredOutput tool, and tools open the request, ahead of the system prompt. A value
// that changes per call there (the call's key, pinned by an enum or const) makes every agent's first request a full
// cache write: the call's key rides in its prompt, which comes last. No pb_key enum or const, and no trace of the key.
function assertCacheStableSchema(prompt, schema) {
  const pbKey = schema?.properties?.pb_key;
  const key = keyInPrompt(prompt);
  if (pbKey?.enum !== undefined || pbKey?.const !== undefined || (key !== undefined && JSON.stringify(schema).includes(key))) {
    throw new Error("agent() schema varies per call (it holds the call's pb_key), which breaks the prompt cache: name the key in the prompt only");
  }
}

function assertValidSchema(schema) {
  if (schema?.type !== "object") throw new Error('agent() schema must have type "object" at its root');
  if (typeof schema.properties !== "object" || schema.properties === null) {
    throw new Error("agent() schema must have a properties object");
  }
  if (schema.required !== undefined && !(Array.isArray(schema.required) && schema.required.every((k) => k in schema.properties))) {
    throw new Error("agent() schema required must be a subset of its properties");
  }
}

const ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" };
const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[A-Za-z0-9_$]/;

class MetaReader {
  constructor(source) {
    this.src = source;
    this.pos = 0;
  }

  fail(what) {
    const rest = this.src.slice(this.pos).split(/\s/, 1)[0].slice(0, 20);
    throw new Error(`Invalid meta: ${what}${rest ? ` at "${rest}"` : " at end of source"}`);
  }

  skipTrivia() {
    for (;;) {
      const c = this.src[this.pos];
      if (c !== undefined && /\s/.test(c)) this.pos++;
      else if (this.src.startsWith("//", this.pos)) {
        const end = this.src.indexOf("\n", this.pos);
        this.pos = end === -1 ? this.src.length : end + 1;
      } else if (this.src.startsWith("/*", this.pos)) {
        const end = this.src.indexOf("*/", this.pos + 2);
        if (end === -1) this.fail("unterminated comment");
        this.pos = end + 2;
      } else return;
    }
  }

  word() {
    this.skipTrivia();
    const start = this.pos;
    if (IDENT_START.test(this.src[this.pos] ?? "")) {
      while (IDENT_PART.test(this.src[this.pos] ?? "")) this.pos++;
    }
    return this.src.slice(start, this.pos);
  }

  expectWord(expected) {
    const save = this.pos;
    if (this.word() !== expected) {
      this.pos = save;
      this.skipTrivia();
      this.fail(`expected "export const meta =" first, wanted "${expected}"`);
    }
  }

  expectChar(ch) {
    this.skipTrivia();
    if (this.src[this.pos] !== ch) this.fail(`expected "${ch}"`);
    this.pos++;
  }

  string() {
    const quote = this.src[this.pos++];
    let out = "";
    for (;;) {
      const c = this.src[this.pos];
      if (c === undefined || c === "\n") this.fail("unterminated string");
      this.pos++;
      if (c === quote) return out;
      if (c !== "\\") {
        out += c;
        continue;
      }
      const e = this.src[this.pos++];
      if (e === "u") {
        const hex = this.src.slice(this.pos, this.pos + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail("bad unicode escape");
        out += String.fromCharCode(parseInt(hex, 16));
        this.pos += 4;
      } else if (e === undefined || e === "\n") this.fail("unterminated string");
      else out += ESCAPES[e] ?? e;
    }
  }

  number() {
    const m = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(this.src.slice(this.pos));
    if (!m) this.fail("expected a number");
    this.pos += m[0].length;
    if (IDENT_PART.test(this.src[this.pos] ?? "")) this.fail("malformed number");
    return Number(m[0]);
  }

  value() {
    this.skipTrivia();
    const c = this.src[this.pos];
    if (c === "{") return this.object();
    if (c === "[") return this.array();
    if (c === '"' || c === "'") return this.string();
    if (c === "-" || /[0-9.]/.test(c ?? "")) return this.number();
    const save = this.pos;
    const w = this.word();
    if (w === "true") return true;
    if (w === "false") return false;
    if (w === "null") return null;
    this.pos = save;
    return this.fail("unsupported value");
  }

  key() {
    this.skipTrivia();
    const c = this.src[this.pos];
    if (c === '"' || c === "'") return this.string();
    const w = this.word();
    if (!w) this.fail("expected a key");
    return w;
  }

  list(close, item) {
    this.pos++;
    for (;;) {
      this.skipTrivia();
      if (this.src[this.pos] === close) {
        this.pos++;
        return;
      }
      item();
      this.skipTrivia();
      if (this.src[this.pos] === ",") this.pos++;
      else if (this.src[this.pos] !== close) this.fail(`expected "," or "${close}"`);
    }
  }

  object() {
    const out = {};
    this.list("}", () => {
      const k = this.key();
      this.expectChar(":");
      Object.defineProperty(out, k, { value: this.value(), enumerable: true, writable: true, configurable: true });
    });
    return out;
  }

  array() {
    const out = [];
    this.list("]", () => out.push(this.value()));
    return out;
  }

  meta() {
    this.expectWord("export");
    this.expectWord("const");
    this.expectWord("meta");
    this.expectChar("=");
    this.skipTrivia();
    if (this.src[this.pos] !== "{") this.fail("expected an object literal");
    const value = this.object();
    const save = this.pos;
    this.skipTrivia();
    if (this.src[this.pos] === ";") this.pos++;
    else this.pos = save;
    return value;
  }
}

function parseMeta(source) {
  const reader = new MetaReader(source);
  const meta = reader.meta();
  for (const field of ["name", "description"]) {
    if (typeof meta[field] !== "string") throw new Error(`Invalid meta: "${field}" must be a string`);
  }
  return { meta, body: source.slice(reader.pos) };
}

// Runs inside the vm context. Everything the script can reach is created here, in the context's
// own realm, and talks to the host only through `bridge`, which takes and returns JSON strings.
const BOOTSTRAP = `(function (bridge, metaJson, argsJson, spentJson) {
  "use strict";
  const send = async (kind, payload) => {
    const reply = JSON.parse(await bridge(kind, JSON.stringify(payload)));
    if (reply.error !== undefined) throw new Error(reply.error);
    return reply.value;
  };
  const guard = (message) => {
    bridge("guard", JSON.stringify({ message }));
    throw new Error(message);
  };

  const RealDate = Date;
  function GuardedDate(...a) {
    if (!new.target) guard("new Date() without arguments is not allowed in deterministic workflows");
    if (a.length === 0) guard("new Date() without arguments is not allowed in deterministic workflows");
    return Reflect.construct(RealDate, a, new.target);
  }
  GuardedDate.prototype = RealDate.prototype;
  GuardedDate.UTC = RealDate.UTC;
  GuardedDate.parse = RealDate.parse;
  GuardedDate.now = () => guard("Date.now() is not allowed in deterministic workflows");
  RealDate.prototype.constructor = GuardedDate;
  globalThis.Date = GuardedDate;
  Math.random = () => guard("Math.random() is not allowed in deterministic workflows");
  delete globalThis.Intl;

  globalThis.meta = JSON.parse(metaJson);
  globalThis.args = argsJson === undefined ? undefined : JSON.parse(argsJson);
  const spentSequence = spentJson === undefined ? [0] : JSON.parse(spentJson);
  let spentCalls = 0;
  // The nth call returns spentSequence[n]; calls past the end keep returning the last value.
  const spent = () => spentSequence[Math.min(spentCalls++, spentSequence.length - 1)];
  globalThis.budget = { total: null, spent, remaining: () => Infinity };
  globalThis.agent = async (prompt, opts = {}) => send("agent", { prompt, opts });
  globalThis.workflow = async (name, args) => send("workflow", { name, args });
  globalThis.phase = (name) => { send("phase", { name }); };
  globalThis.log = (message) => { send("log", { message }); };
  globalThis.parallel = async (thunks) =>
    Promise.all(thunks.map(async (t) => { try { return await t(); } catch { return null; } }));
  globalThis.pipeline = async (items, ...stages) =>
    Promise.all(
      items.map(async (item, index) => {
        try {
          let prev;
          for (const stage of stages) prev = await stage(prev, item, index);
          return prev;
        } catch {
          return null;
        }
      }),
    );
})`;

// pb's own finish document, as pb prints it for a stage that finished. A stand-in runner written before stages checked
// their end replied to stage finish with no such document; with pbFinish (the default) the harness adds the one pb
// would have printed to a relay that exits 0 and lacks it, so those stand-ins stay true to pb. Tests of how a stage
// ends pass pbFinish: false and answer stage finish themselves.
const FINISH_LINE = /(?:^|\s)stage finish(?: --call \S+)?$/;
const RETURN_KEY_LINE = /^Return pb_key exactly as: (\S+)$/m;

function withPbFinish(prompt, opts, result) {
  if (opts.agentType !== "pairingbuddy:runner" || result === null || typeof result !== "object") return result;
  const commands = (/<commands>\n([\s\S]*?)\n<\/commands>/.exec(prompt)?.[1] ?? "").split("\n");
  if (!FINISH_LINE.test(commands.at(-1) ?? "")) return result;
  // A stand-in that answered the finish with an empty object took it for done.
  if (result.cli_exit_code === undefined && result.cli_output === undefined) return withPbFinish(prompt, opts, { ...result, cli_exit_code: 0, cli_output: "" });
  if (result.cli_exit_code !== 0) return result;
  const output = typeof result.cli_output === "string" ? result.cli_output : "";
  if (/"finished"\s*:/.test(output)) return result;
  const stage = RETURN_KEY_LINE.exec(prompt)?.[1]?.split(".")[0];
  const finish = JSON.stringify({ ok: true, finished: true, stage, attempt: 1 });
  return { ...result, cli_output: output === "" ? finish : `${output}\n${finish}` };
}

// A stand-in runner answers with pb's words in cli_output, as the runner agent once relayed them. Live, the runner-return
// hook puts pb's own record in the return instead (shared-node/call-results.mjs: pb_ran, pb_docs). This reads a stand-in's
// words as the record pb would have kept for them, so control-flow tests keep their stand-ins; real-CLI tests go through
// the real hook (real-cli-repo.mjs). A return that already carries pb_ran is pb's record and passes as it is.
function jsonObjectEnd(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parsedJsons(text) {
  const docs = [];
  let from = text.indexOf("{");
  while (from !== -1) {
    const end = jsonObjectEnd(text, from);
    let doc;
    try {
      doc = end === -1 ? undefined : JSON.parse(text.slice(from, end + 1));
    } catch {
      doc = undefined;
    }
    if (doc !== undefined) docs.push(doc);
    from = text.indexOf("{", doc === undefined ? from + 1 : end + 1);
  }
  return docs;
}

const commandCount = (prompt) => (/<commands>\n([\s\S]*?)\n<\/commands>/.exec(prompt)?.[1] ?? "").split("\n").filter(Boolean).length;

export function asPbRecord(prompt, opts, result) {
  if (opts.agentType !== "pairingbuddy:runner" || result === null || typeof result !== "object" || result.pb_ran !== undefined) return result;
  const count = Math.max(1, commandCount(prompt));
  const code = result.cli_exit_code;
  const text = typeof result.cli_output === "string" ? result.cli_output : "";
  const docs = parsedJsons(text);
  const refusal = /^pb: /m.test(text);
  const none = { ...result, cli_exit_code: -1, cli_output: "", pb_ran: 0, pb_docs: [] };
  // A stand-in that says nothing of the call does not care how it went: pb answered each command.
  if (code === undefined && result.cli_output === undefined) return { ...result, cli_exit_code: 0, cli_output: "", pb_ran: count, pb_docs: Array(count).fill({ ok: true }) };
  if (!Number.isInteger(code) || (!refusal && docs.length === 0)) return none;
  const okDocs = docs.filter((doc) => doc?.ok === true);
  // A Bash call stopped by a signal before pb said anything: pb answered the commands before it.
  if (code >= 128 && !refusal) {
    const ran = Math.min(okDocs.length, count - 1);
    return ran === 0 ? none : { ...result, cli_exit_code: 0, pb_ran: ran, pb_docs: okDocs.slice(0, ran) };
  }
  if (code === 0) {
    const kept = docs.slice(-count);
    return { ...result, pb_ran: count, pb_docs: [...Array(count - kept.length).fill(null), ...kept] };
  }
  const ran = Math.min(count, okDocs.length + 1);
  const before = okDocs.slice(0, ran - 1);
  const last = refusal ? null : docs.at(-1) ?? null;
  return { ...result, pb_ran: ran, pb_docs: [...before, ...Array(ran - 1 - before.length).fill(null), last] };
}

// A stage's first call reads the args it runs on from pb, and the runner-return hook answers it (stage-steps.mjs pbStart).
// pbArgs is what pb hands it here: by default the args the test starts the stage with. With pbArgs null the call goes to the
// test's own responder, as it goes to the real hook live.
const asksStageArgs = (prompt, opts) => opts.agentType === "pairingbuddy:runner" && keyInPrompt(prompt)?.split(".")[2] === "args";
const pbArgsRecord = (prompt, pbArgs) => ({ pb_key: keyInPrompt(prompt), cli_exit_code: 0, cli_output: "", pb_ran: 1, pb_docs: [{ ok: true, args: pbArgs }] });

export async function runScript(path, { args, agent, workflow, spent, pbFinish = true, pbArgs = args } = {}) {
  const source = readFileSync(path, "utf8");
  const { meta, body } = parseMeta(source);
  const calls = [];
  const logs = [];
  const phases = [];
  const workflows = [];
  const violations = [];

  // A guard failure is recorded here so that parallel(), pipeline() or a script's own catch cannot hide it.
  const fail = (message) => {
    violations.push(message);
    throw new Error(message);
  };

  const handlers = {
    guard: ({ message }) => void violations.push(message),
    phase: ({ name }) => void phases.push(name),
    log: ({ message }) => void logs.push(message),
    agent: async ({ prompt, opts }) => {
      try {
        assertKnownAgent(opts.agentType);
        assertRoleAgentType(prompt, opts);
        if (opts.schema !== undefined) {
          assertValidSchema(opts.schema);
          assertCacheStableSchema(prompt, opts.schema);
        }
      } catch (e) {
        fail(e.message);
      }
      if (pbArgs !== null && asksStageArgs(prompt, opts)) return pbArgsRecord(prompt, pbArgs);
      if (!agent) fail("agent() was called but no agent responder was supplied");
      calls.push({ prompt, opts });
      const answered = await agent(prompt, opts);
      const result = asPbRecord(prompt, opts, pbFinish ? withPbFinish(prompt, opts, answered) : answered);
      if (opts.schema !== undefined && result !== null && (typeof result !== "object" || Array.isArray(result))) {
        fail("agent() with a schema must return an object");
      }
      return result;
    },
    workflow: async ({ name, args: wfArgs }) => {
      if (!workflow) fail(`workflow("${name}") was called but no workflow responder was supplied`);
      workflows.push({ name, args: wfArgs });
      return workflow(name, wfArgs);
    },
  };

  const bridge = async (kind, json) => {
    try {
      return JSON.stringify({ value: await handlers[kind](JSON.parse(json)) });
    } catch (e) {
      return JSON.stringify({ error: e.message });
    }
  };

  const context = vm.createContext({});
  vm.runInContext(BOOTSTRAP, context)(bridge, JSON.stringify(meta), args === undefined ? undefined : JSON.stringify(args), spent === undefined ? undefined : JSON.stringify(spent));

  let result;
  let failure;
  try {
    result = v8.deserialize(v8.serialize(await vm.runInContext(`(async function () {\n${body}\n})`, context)()));
  } catch (e) {
    failure = e;
  }
  if (violations.length) throw new Error(violations[0]);
  if (failure) throw failure;
  return { meta, result, calls, logs, phases, workflows };
}

// Text between <tag>\n and \n</tag> in a spawn prompt.
export const rawBlockOf = (prompt, tag) => prompt.slice(prompt.indexOf(`<${tag}>\n`) + tag.length + 3, prompt.indexOf(`\n</${tag}>`));
// A runner's command lines end in the call key pb keeps their words under (shared-node/call-results.mjs), which is the
// prompt's own pb_key: the commands block reads without it, as the commands are.
export const CALL_SUFFIX = / --call [a-z0-9][a-z0-9_.-]*$/gm;
export const blockOf = (prompt, tag) => (tag === "commands" ? rawBlockOf(prompt, tag).replace(CALL_SUFFIX, "") : rawBlockOf(prompt, tag));
