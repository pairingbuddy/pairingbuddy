// Every take-in of the base in cli/pb.mjs goes through rebuildAfterTakeIn, the one step that rebuilds the generated outputs
// git merged as text (live, 2026-12-18: clean take-ins on T8b, T9a and T9b left workflows/*.js stale and nothing rebuilt
// them). A take-in is a function that runs git merge or git rebase on the unit's branch; each chain of callers from it to a
// command must pass a function that calls rebuildAfterTakeIn, itself or through what it calls. Static: no repo, no git.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

const REBUILD = "rebuildAfterTakeIn";
// The plan base branch's take-in (pb human base update) is no unit's, so it rebuilds through its own step, which runs the
// same generators.
const BASE_REBUILD = "rebuildBaseMerge";
// git merge or git rebase as an argv: ["merge", ...], ("merge", ...). An abort undoes one, and a fast-forward to the base at
// unit open brings in no merge of two sides, so neither is a take-in.
const TAKE_IN = /[[(]\s*"(?:merge|rebase)"\s*,(?![^\n]*"--(?:abort|ff-only)")/;

// The source's top-level functions: { name: body }.
function functionsOf(source) {
  const found = {};
  const starts = [...source.matchAll(/^(?:async )?function (\w+)\(/gm)];
  starts.forEach((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index : source.length;
    found[start[1]] = source.slice(start.index, end);
  });
  return found;
}

// Each chain from a take-in up to a function nothing in the file calls (a command) that passes no function covered by the
// rebuild, as its names; [] when every take-in goes through it.
export function uncoveredTakeIns(source) {
  const functions = functionsOf(source);
  const names = Object.keys(functions);
  const calls = (body, name) => new RegExp(`\\b${name}\\(`).test(body);
  const callees = Object.fromEntries(names.map((name) => [name, names.filter((other) => other !== name && calls(functions[name].slice(functions[name].indexOf("{")), other))]));
  const covered = new Set(names.filter((name) => [REBUILD, BASE_REBUILD].some((step) => calls(functions[name], step) && name !== step)));
  for (let grew = true; grew; ) {
    grew = false;
    for (const name of names) if (!covered.has(name) && callees[name].some((callee) => covered.has(callee))) grew = covered.add(name) !== null;
  }
  const callersOf = (name) => names.filter((other) => callees[other].includes(name));
  const open = [];
  const climb = (chain) => {
    const name = chain.at(-1);
    if (covered.has(name)) return;
    const callers = callersOf(name).filter((caller) => !chain.includes(caller));
    if (callers.length === 0) open.push(chain);
    for (const caller of callers) climb([...chain, caller]);
  };
  for (const name of names.filter((each) => each !== REBUILD && TAKE_IN.test(functions[each]))) climb([name]);
  return open;
}

describe("the lint itself", () => {
  const rebuild = "function rebuildAfterTakeIn(root) {\n  return {};\n}\n";

  test("a take-in whose command never reaches the rebuild is named, with its chain", () => {
    const source = `${rebuild}function takeIn(root) {\n  spawnSync("git", ["merge", "--no-edit", target]);\n}\nfunction command() {\n  takeIn(root);\n}\n`;
    assert.deepEqual(uncoveredTakeIns(source), [["takeIn", "command"]]);
  });

  test("a take-in whose caller, or something its caller runs after, rebuilds is covered", () => {
    const source = `${rebuild}function takeIn(root) {\n  spawnSync("git", ["rebase", "--onto", target]);\n}\nfunction status() {\n  rebuildAfterTakeIn(root);\n}\nfunction command() {\n  takeIn(root);\n  return status();\n}\n`;
    assert.deepEqual(uncoveredTakeIns(source), []);
  });

  test("an abort and a fast-forward are no take-in", () => {
    const source = `${rebuild}function undo(root) {\n  spawnSync("git", ["merge", "--abort"]);\n  git("merge", "--ff-only", "-q", sha);\n}\n`;
    assert.deepEqual(uncoveredTakeIns(source), []);
  });
});

test("every take-in of the base in cli/pb.mjs goes through rebuildAfterTakeIn", () => {
  const source = readFileSync(new URL("../../cli/pb.mjs", import.meta.url), "utf8");
  assert.ok(/^function rebuildAfterTakeIn\(/m.test(source), "the one rebuild step exists");
  assert.deepEqual(uncoveredTakeIns(source), []);
});
