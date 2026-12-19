// The one rule for words the human types in place of a listed choice, at any question pb asks: the in-session answer (the
// tap), pb human approve <gate> <words>, and pb human parked <id> <answer> <words> from /pb-questions. Typed words never
// approve anything. Where a step can be sent back they send it back with the words as its guidance; where none can, they
// take the question's "no" and the words are kept as guidance. At G:type, a task type the words name is the type.
// Pure, with no node: imports, so the mod can load it.
import { APPROVAL_GATE, CONFIG_GATE, NOT_NOW, STOP_AT_CONFIG } from "./config-wait.mjs";

const TYPE_GATE = "G:type";
const PUBLISH_GATE = "G:publish";
const GO_ON_WAIT = "go-on";
const PLAN_DONE_GATE = "G:plan-done";
const PLAN_GO_ANSWER = "go plan and then execute";

// Each task type as a human may spell it: any case, with a space, a dash, an underscore or nothing between its words.
const SPELLINGS = {
  new_feature: /\bnew[\s_-]*feature\b/i,
  bug_fix: /\bbug[\s_-]*fix\b/i,
  refactoring: /\brefactor(?:ing)?\b/i,
  config_change: /\bconfig(?:uration)?[\s_-]*change\b/i,
  spike: /\bspike\b/i,
};

// The one task type among types that text names, or null when it names none or more than one.
export function namedType(text, types) {
  const named = types.filter((type) => SPELLINGS[type]?.test(String(text ?? "")));
  return named.length === 1 ? named[0] : null;
}

const AGAIN = "pb does that step again with your words as its guidance.";

// What typed words do at the question needsHuman holds (null: a unit pb holds with no question of its own):
// { answer, taskType, does }. answer is the question's own answer, as the ledger records it; taskType the type the words
// bind at G:type, else null; does the help line's account of it.
export function typedRule(needsHuman, text, types = []) {
  const gate = needsHuman?.gate;
  if (needsHuman == null) return { answer: GO_ON_WAIT, taskType: null, does: "pb takes the unit up again, with your words as guidance." };
  if (needsHuman.wait === GO_ON_WAIT) return { answer: "redo", taskType: null, does: `pb lifts your stop and ${AGAIN.slice(3)}` };
  if (gate === CONFIG_GATE) return { answer: STOP_AT_CONFIG, taskType: null, does: "pb stops the run here, so you can fix the test settings, and keeps your words as guidance." };
  if (gate === APPROVAL_GATE) return { answer: NOT_NOW, taskType: null, does: "the change stays unconfirmed and the task stays open; pb keeps your words as guidance." };
  if (gate === PUBLISH_GATE) return { answer: "redo", taskType: null, does: "pb rewrites the pull request with your words as guidance, then asks again." };
  if (gate === PLAN_DONE_GATE && String(text ?? "").trim() === PLAN_GO_ANSWER) return { answer: PLAN_GO_ANSWER, taskType: null, does: "pb takes your go and skips this question when the plan is next done." };
  if (gate === TYPE_GATE) return { answer: "redo", taskType: namedType(text, types), does: `pb classifies the task again with your words as guidance; a task type they name (${Object.keys(SPELLINGS).join(", ")}) is the type.` };
  return { answer: "redo", taskType: null, does: AGAIN };
}
