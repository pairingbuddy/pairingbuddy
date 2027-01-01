// Plan checkboxes: how the gate reads them, and the one writer, which only pb task end calls. Tasks are identified by
// title (D12), and the text around a box is the human's, so only its mark changes. Node built-ins only.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

import { parkInputs } from "./auto-loop.mjs";
import { isOutside } from "./checkpoint.mjs";
import { mainCheckoutOf, planHomeOf, planMdRef, planSlug } from "./plan-store.mjs";
import { parsePlan } from "./plan.mjs";
import { boxesTitled, boxesUnder, boxLabel, checkboxes, HEADING, headingName, isPrHeading, PR_LINE, unitHeadingIndex } from "./plan-text.mjs";

export { boxesTitled, boxesUnder, boxLabel, checkboxes, HEADING, headingName, isPrHeading, PR_LINE };

const TICKED_MARK = "x";

export class PlanRefused extends Error {}

// The text with "line" directly under the unit's heading, replacing a PR: line already there. Null with no such heading.
export function withPrLine(text, unit, line) {
  const lines = text.split("\n");
  const start = unitHeadingIndex(lines, unit);
  if (start === -1) return null;
  const replaces = PR_LINE.test(lines[start + 1] ?? "");
  lines.splice(start + 1, replaces ? 1 : 0, line);
  return lines.join("\n");
}

// Writes the PR: line under the unit's heading in the plan, atomically. False when the plan has no such heading.
export function writePrLine(root, plan, unit, line) {
  const file = planFile(root, plan);
  const text = withPrLine(readFileSync(file, "utf8"), unit, line);
  if (text === null) return false;
  writePlanText(file, text);
  return true;
}

const realOrNull = (path) => (path === null ? null : existsSync(path) ? realpathSync(path) : null);
const checkoutTopOf = (dir) => (existsSync(join(dir, ".git")) ? dir : dir === dirname(dir) ? null : checkoutTopOf(dirname(dir)));

// The plan path as a path relative to a checkout. An absolute one inside any checkout of this repo (one main checkout, so
// one git common dir) is taken from that checkout's top, so the main checkout's path and a linked worktree's are one.
function planRef(realRoot, path) {
  if (!isAbsolute(path)) return path;
  const top = checkoutTopOf(dirname(path));
  const main = top === null ? null : realOrNull(mainCheckoutOf(top));
  return main !== null && main === realOrNull(mainCheckoutOf(realRoot)) ? relative(top, path) : path;
}

// Where the plan at path (absolute, or relative to a checkout) is: the checkout that holds it (root's own copy, else the
// main checkout's, plan-store.mjs planHomeOf) and its real path there. Refuses (PlanRefused) when it is outside this repo's
// checkouts, unreadable, or a symlink that lands outside.
export function planLocation(root, path) {
  const realRoot = realpathSync(root);
  const ref = planRef(realRoot, path);
  if (isOutside(relative(realRoot, resolve(realRoot, ref)))) throw new PlanRefused(`the plan ${path} is outside the repo`);
  const home = realpathSync(planHomeOf(realRoot, ref));
  let real;
  try {
    real = realpathSync(resolve(home, ref));
  } catch (e) {
    throw new PlanRefused(`the plan ${path} cannot be read: ${e.code}`);
  }
  if (isOutside(relative(home, real))) throw new PlanRefused(`the plan ${path} is a symlink that lands outside the repo`);
  return { home, file: untrackedCopy(home, real, path) };
}

// pb writes into the plan as the work goes (a task's tick, a unit's PR: line), and a write into a file git tracks could
// never be carried by the pull request. So a plan git tracks is copied once into the git-ignored plan store
// (.pairingbuddy/plans/<its path>/plan.md), pb says so, and every reader and writer uses the copy.
function untrackedCopy(home, file, path) {
  try {
    execFileSync("git", ["ls-files", "--error-unmatch", "--", relative(home, file)], { cwd: home, stdio: "ignore" });
  } catch {
    return file;
  }
  const copy = join(home, planMdRef(planSlug(relative(home, file).replace(/\.md$/, ""))));
  if (!existsSync(copy)) {
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(copy, readFileSync(file, "utf8"));
    process.stderr.write(`pb: the plan ${path} is tracked by git, so pb copied it to ${relative(home, copy)}, which git ignores, and writes its ticks and PR lines there\n`);
  }
  return copy;
}

// The real path of the plan, as planLocation finds it.
export const planFile = (root, path) => planLocation(root, path).file;

function boxOf(text, { path, title }) {
  const boxes = boxesTitled(text, title);
  if (boxes.length === 0) throw new PlanRefused(`the plan ${path} has no box titled ${JSON.stringify(title)}`);
  if (boxes.length > 1) throw new PlanRefused(`the plan ${path} has ${boxes.length} boxes titled ${JSON.stringify(title)}`);
  return boxes[0];
}

// Writes text to a temp file and renames it over file, which keeps its mode when it exists.
export function replaceFile(file, text) {
  const temp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temp, text, { mode: existsSync(file) ? statSync(file).mode : 0o644 });
  renameSync(temp, file);
}

// Every write of plan text by pb: the plan is checked first (plan.mjs parsePlan), and a write that would leave a problem the
// plan did not have (a repeated task title, a repeated unit name) refuses (PlanRefused) and writes nothing. A problem the
// plan already had is the plan's own, which pb plan next names, so it never stops a write that adds none.
export function writePlanText(file, text) {
  const had = new Set(existsSync(file) ? parsePlan(readFileSync(file, "utf8")).problems : []);
  const added = parsePlan(text).problems.filter((problem) => !had.has(problem));
  if (added.length > 0) throw new PlanRefused(`the plan has format problems, so nothing was written: ${added.join("; ")}`);
  replaceFile(file, text);
}

export const HAND_DONE_LINE = "Done by hand: accepted";
// pb's record that it ran a merge task itself (pb unit merge): the box ticked, with what came in under it.
export const MERGED_BY_PB_LINE = "Merged by pb:";

// The text with line indented directly under the task's box, and the box ticked when tick is set. Pure; refuses
// (PlanRefused) when no box or more than one has the title.
function withBoxLine(text, plan, line, { tick }) {
  const box = boxOf(text, plan);
  const lineStart = text.lastIndexOf("\n", box.markAt) + 1;
  const newline = text.indexOf("\n", box.markAt);
  const lineEnd = newline === -1 ? text.length : newline;
  const indent = /^\s*/.exec(text.slice(lineStart, lineEnd))[0];
  const boxLine = tick ? `${text.slice(0, box.markAt)}${TICKED_MARK}${text.slice(box.markAt + 1, lineEnd)}` : text.slice(0, lineEnd);
  return `${boxLine}\n${indent}  ${line}${text.slice(lineEnd)}`;
}

// The human's record that they finished the task themselves: its box ticked and HAND_DONE_LINE under it.
export const withHandDone = (text, plan) => withBoxLine(text, plan, HAND_DONE_LINE, { tick: true });

// pb's record that it brought a ref into the branch for the task (pb unit merge): its box ticked and the line under it.
export const withMergedByPb = (text, plan, detail) => withBoxLine(text, plan, `${MERGED_BY_PB_LINE} ${detail}`, { tick: true });

// The record that the task is held or dropped, the box unticked with the reason under it: the human's is final, pb's a park.
export const withSkipped = (text, plan, reason, { park } = {}) => withBoxLine(text, plan, park ? `Skipped by pb: ${reason} [inputs ${park.inputs} of ${park.refs.join(" ")}]` : `Skipped by the human: ${reason}`, { tick: false });

// The text with every park whose inputs (auto-loop.mjs parkInputs) moved since lifted, inputsOf(refs) giving them now, so its
// task is owed again (Progress rules 3 and 4); an older pb's park records none, so it has moved. While none moved, none lifts.
export const liftedParks = (text, inputsOf) => text.replace(/^[ \t]*Skipped by pb:.*?(?: \[inputs (\w+) of ([^\]]*)\])?$\n?/gm, (line, inputs, refs = "") => (inputs !== undefined && inputs === inputsOf(refs.split(" ").filter(Boolean)) ? line : ""));
// The plan file's text with its parks as they read now: what every reader of a plan reads (Progress rule 3).
export const planTextNow = (root, file) => liftedParks(readFileSync(file, "utf8"), (refs) => parkInputs(root, refs));

// The text with the task's box ticked, and nothing else changed. Pure; refuses (PlanRefused) as withBoxLine does.
export function withTicked(text, plan) {
  const { markAt } = boxOf(text, plan);
  return `${text.slice(0, markAt)}${TICKED_MARK}${text.slice(markAt + 1)}`;
}

// True when this call ticked the box. A box already ticked stays, so a repeat after a crash goes on to end the task.
export function tickPlanBox(root, plan) {
  const file = planFile(root, plan.path);
  const text = readFileSync(file, "utf8");
  if (boxOf(text, plan).ticked) return false;
  writePlanText(file, withTicked(text, plan));
  return true;
}
