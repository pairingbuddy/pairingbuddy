// A test its runner skips for a missing environment (an opt-in variable, a service that is not running), or that fails
// because it starts a program the machine lacks, can never go RED or GREEN by another try: only the environment can change
// it. Live (2026-12-25): a build pass sent such a skipped test to RED 40 times; live again, every case of a task ran RED and
// two GREENs on a missing program, and its code was rolled back. pb names what the test lacks on its first run, and the
// step's tries end at once. Pure: text and config in, words out.

const ENV_REF = [
  /process\.env\.([A-Za-z_]\w*)/g,
  /process\.env\[\s*["'`]([A-Za-z_]\w*)["'`]\s*\]/g,
  /import\.meta\.env\.([A-Za-z_]\w*)/g,
  /os\.environ\.get\(\s*["']([A-Za-z_]\w*)["']/g,
  /os\.getenv\(\s*["']([A-Za-z_]\w*)["']/g,
  /os\.environ\[\s*["']([A-Za-z_]\w*)["']\s*\]/g,
  /["']([A-Za-z_]\w*)["']\s+(?:not\s+)?in\s+os\.environ/g,
];

const refsIn = (text) => ENV_REF.flatMap((pattern) => [...String(text).matchAll(pattern)]).sort((a, b) => a.index - b.index).map((match) => match[1]);

// The text inside the parentheses that open at index at (the "(" itself), or the rest of the text when they never close.
function inParens(text, at) {
  let depth = 0;
  for (let i = at; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")" && (depth -= 1) === 0) return text.slice(at + 1, i);
  }
  return text.slice(at + 1);
}

// The variables a name in a guard stands for, one hop: const live = process.env.LIVE === "1"; describe.skipIf(!live).
function viaNames(text, condition) {
  const names = [...condition.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)(?![\w$])/g)].map((match) => match[1]);
  return names.flatMap((name) => {
    const declared = new RegExp(`(?:const|let|var)\\s+${name.replace(/\$/g, "\\$")}\\s*=\\s*([^;\\n]+)`).exec(text);
    return declared === null ? [] : refsIn(declared[1]);
  });
}

const JS_GUARD = /\b(?:describe|it|test|suite|context)\.(?:skipIf|runIf)\s*\(/g;
const PY_GUARD = /(?:skipif|skipIf|skipUnless)\s*\(/;
const PY_SKIP = /\b(?:pytest\.skip|self\.skipTest)\s*\(/;

// The environment variables the file's skip guards read, each once, in the order the file names them.
export function skipGuardVars(text) {
  const source = String(text ?? "");
  const found = [];
  for (const match of source.matchAll(JS_GUARD)) {
    const condition = inParens(source, match.index + match[0].length - 1);
    found.push(...refsIn(condition), ...viaNames(source, condition));
  }
  const lines = source.split("\n");
  for (const [i, line] of lines.entries()) {
    if (PY_GUARD.test(line)) found.push(...refsIn(line));
    else if (PY_SKIP.test(line)) found.push(...refsIn(line), ...refsIn(lines.slice(Math.max(0, i - 2), i).join("\n")));
  }
  return [...new Set(found)];
}

const listed = (names) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// What keeps a skipped test from running here, or null when pb cannot tell (no guard variable it can read, no setup that
// failed): then the step's tries go on as before. vars: skipGuardVars of its file; fullEnv: its runner's full_env;
// setupError: why its runner's full_setup_commands failed, when they did. reran: pb ran it again under its runner's full
// environment (the full setup, then full_env) and it was still skipped, so no try can change it whatever its file says:
// never a loop. Returns { vars, missing, why, how }.
export function envBlocker({ vars, fullEnv, runner, setupError = null, reran = false }) {
  const given = fullEnv ?? {};
  const missing = vars.filter((name) => !Object.hasOwn(given, name));
  if (vars.length === 0 && setupError === null && !reran) return null;
  const how = `to have pb run it, set runners.${runner}.full_env in .pairingbuddy/test-config.json to give ${vars.length === 0 ? "what it reads" : listed(vars)}, and runners.${runner}.full_setup_commands to start any service it needs (docker compose up -d --wait, say, the compose file's whole stack): pb runs those first, then the test under full_env`;
  if (missing.length > 0) {
    return { vars, missing, why: `its file skips it unless ${listed(missing)} ${missing.length === 1 ? "is" : "are"} set, and no full_env of runner ${runner} in test-config.json sets ${missing.length === 1 ? "it" : "them"}`, how };
  }
  const setup = setupError === null ? "" : `: the full setup failed: ${setupError}`;
  return { vars, missing, why: `it is still skipped under its runner's full_env${vars.length === 0 ? "" : ` (${listed(vars)})`}, so what it needs is not running${setup}`, how };
}

// What a failed run lacked of the machine, as the run printed it: a program it could not start, by the OS's not-found error
// (Node's "spawn <name> ENOENT", Python's FileNotFoundError on a bare name, a shell's "<name>: command not found") that
// found says the machine lacks, or a local port that refused it (ECONNREFUSED: no service listens there).
const NOT_FOUND = [/\bspawn(?:Sync)? (\S+) ENOENT\b/g, /FileNotFoundError: \[Errno 2\] No such file or directory: '([^'./\s]+)'/g, /(\S+): command not found\b/g, /\bECONNREFUSED ((?:127\.\d+\.\d+\.\d+|::1|\[::1\]|localhost):\d+)/g];
export const machineLacks = (text, found) => [...new Set(NOT_FOUND.flatMap((pattern) => [...String(text ?? "").matchAll(pattern)].map((match) => match[1])))].filter((name) => !found(name));
// A test blocked on what the machine lacks, as envBlocker's record (no guard variable, what it lacks missing), or null.
export const programBlocker = (missing) => (missing.length === 0 ? null : { vars: [], missing, why: `it needs ${listed(missing)}, which this machine does not have (no program on PATH, no service on a local port)`, how: `install the program or start the service where pb runs (a runner's full_setup_commands), and pb builds it again` });
// Whether a blocker still stands, read from the machine: one on programs lifts once every one is found.
export const lacksStill = (blocked, found) => !(blocked.vars?.length === 0 && blocked.missing?.length > 0 && blocked.missing.every(found));
