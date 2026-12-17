// The steps a stage leaves out on purpose, each with the reason that stands as its evidence. One rule for every check that
// asks for a step's return or its review: stage finish (the stage's evidence), the stage report (a review of a step that
// never ran is not "uncovered") and the gates that read that report. A check that finds a step missing asks this first,
// so a skip the workflow made on purpose never reaches the human as "One review did not get done".
// Live, 2026-12-17: single tasks run one after another with no plan, each starting "Type: new_feature". Intake ran no
// classifier on the stated type, the report named the classification review uncovered, and G:type asked the human on
// every task, so the auto run stood still until they came back.
//
// A skip names its evidence entry (contracts/stages.json), whether the stage's review reads only that step's return
// (reviewed: so with the step left out the review has nothing to read), and why.

const STATED_BY = {
  human: "in the human's answer at G:type",
  pb: "on the line pb wrote into it",
  plan: "on its line in the approved plan",
  task: "on its own Type: line",
};

// stated: { type, by } from statedOf, or null. refactorSteps: how many steps the refactoring scope planned, or null when
// unknown.
const RULES = {
  intake: ({ stated }) => (stated === null || stated === undefined ? [] : [{
    step: "artifact:classify-task",
    reviewed: true,
    reason: `the task states its type, ${stated.type}, ${STATED_BY[stated.by] ?? "on its Type: line"}: no classifier ran, so there was no classification to review`,
  }]),
  "code-refactor-apply": ({ refactorSteps }) => (refactorSteps === 0 ? [{
    step: "checkpoint:refactor-step",
    reviewed: false,
    reason: "the scope planned no refactoring step, so there was no step to checkpoint",
  }] : []),
};

export function skippedSteps(stage, facts = {}) {
  return Object.hasOwn(RULES, stage) ? RULES[stage](facts) : [];
}

export const skippedStepOf = (skips, step) => skips.find((skip) => skip.step === step) ?? null;

// The skip that left the stage's review nothing to read, or null.
export const reviewSkipOf = (skips) => skips.find(({ reviewed }) => reviewed) ?? null;
