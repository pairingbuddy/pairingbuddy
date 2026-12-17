// Plan checkboxes: how the gate reads them, and the one writer, which only pb task end calls. Tasks are identified by
// title (D12), and the text around a box is the human's, so only its mark changes. Node built-ins only.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";

import { isOutside } from "./checkpoint.mjs";
import { planHomeOf } from "./plan-store.mjs";
import { boxesTitled, boxesUnder, boxLabel, checkboxes, HEADING, headingName, isPrHeading, PR_LINE, unitHeadingIndex } from "./plan-text.mjs";

export { boxesTitled, boxesUnder, boxLabel, checkboxes, HEADING, headingName, isPrHeading, PR_LINE };

const TICKED_MARK = "x";

export class PlanRefused extends Error {}

// The labels of the boxes under the heading of a unit. Null when the plan has no such heading.
export const boxLabelsUnder = (text, unit) => boxesUnder(text, unit)?.map(({ label }) => label) ?? null;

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
  replaceFile(file, text);
  return true;
}

// Where the plan at path (relative to a checkout) is: the checkout that holds it (root's own copy, else the main checkout's,
// plan-store.mjs planHomeOf) and its real path there. Refuses (PlanRefused) when it is outside that checkout, unreadable,
// or a symlink that lands outside.
export function planLocation(root, path) {
  const realRoot = realpathSync(root);
  if (isOutside(relative(realRoot, resolve(realRoot, path)))) throw new PlanRefused(`the plan ${path} is outside the repo`);
  const home = realpathSync(planHomeOf(realRoot, path));
  let real;
  try {
    real = realpathSync(resolve(home, path));
  } catch (e) {
    throw new PlanRefused(`the plan ${path} cannot be read: ${e.code}`);
  }
  if (isOutside(relative(home, real))) throw new PlanRefused(`the plan ${path} is a symlink that lands outside the repo`);
  return { home, file: real };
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

export const HAND_DONE_LINE = "Done by hand: accepted";
export const SKIPPED_LINE = "Skipped by the human:";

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

// The human's record that the task is held or dropped: the box stays unticked, with the reason under it.
export const withSkipped = (text, plan, reason) => withBoxLine(text, plan, `${SKIPPED_LINE} ${reason}`, { tick: false });

// True when this call ticked the box. A box already ticked stays, so a repeat after a crash goes on to end the task.
export function tickPlanBox(root, plan) {
  const file = planFile(root, plan.path);
  const text = readFileSync(file, "utf8");
  const box = boxOf(text, plan);
  if (box.ticked) return false;
  replaceFile(file, `${text.slice(0, box.markAt)}${TICKED_MARK}${text.slice(box.markAt + 1)}`);
  return true;
}
