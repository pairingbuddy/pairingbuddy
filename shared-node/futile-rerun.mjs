// No identical futile rerun: a stage that stopped, whatever its stop code, is not run again while nothing that feeds it
// changed since its last failed try started. pb then offers no other attempt and parks the stop for the human with its
// evidence, or takes it up on its own once pb itself changes (auto-route.mjs retryOnNewBuild: a new pb build is a changed
// input). Any change counts, an agent's work included (a new commit, a tree change), so a flaky failure keeps its rerun.
// Live: 2026-12-17, a Mend's config change "changed nothing" and attempts 2 and 3 ran on the same inputs; 2026-12-19, the
// suite-shrink guard stopped a stage tests-red and tries 4 to 6 ran at the same HEAD and tree. Pure, with no imports, so
// the mod can load it; shared-node/stage-inputs.mjs reads the inputs, and the stage's start records them (gate-rules.mjs
// startStage). The stage's retry counter stays an upper bound (auto-route.mjs STALL_AFTER); this check comes first.

// What feeds a stage, each as a fingerprint string, with the words the human reads. The human's answers reach a stage as
// its guidance, so a new answer is a changed input.
// The environment (what git ignores: installed packages, builds) feeds it too, so a failure the environment caused, such
// as a test runner that was not installed, is never futile once the environment changed (live, 2026-12-21).
export const INPUT_NAMES = { task: "task text", head: "HEAD", tree: "working tree", env: "installed packages or builds", build: "pb build", config: "config", guidance: "human guidance or answers" };
export const INPUT_PARTS = Object.keys(INPUT_NAMES);

const complete = (inputs) => inputs !== null && typeof inputs === "object" && INPUT_PARTS.every((part) => typeof inputs[part] === "string" && inputs[part] !== "");

// Whether what feeds a stage changed between two reads of it: any part differs. Inputs not recorded or not read are no
// change. Every cap pb keeps across a task's runs (a series of mends, say) starts over on a change: the run a human answer
// or new guidance authorised is never blocked by a count the old inputs ran up (live: every build run after a rework pb
// accepted stopped at once on the mends' old count).
export const inputsChanged = (was, now) => complete(was ?? null) && complete(now ?? null) && INPUT_PARTS.some((part) => was[part] !== now[part]);

// stopRecord: the stop (its code, and the inputs as they stood when pb raised it, when it kept them: a stop raised after
// pb's own commit moved HEAD is judged from there); startedWith: the inputs recorded at the failed try's start; now: the
// inputs as they stand. Returns { futile: false } or { futile: true, why }. Inputs not recorded or not read are never
// judged futile.
export function futileRerun({ stopRecord, startedWith, now }) {
  const base = complete(stopRecord?.inputs ?? null) ? stopRecord.inputs : startedWith;
  if (typeof stopRecord?.code !== "string" || !complete(base) || !complete(now)) return { futile: false };
  if (INPUT_PARTS.some((part) => base[part] !== now[part])) return { futile: false };
  return { futile: true, why: `nothing changed since the last try: ${stopRecord.why ?? stopRecord.code}. Another try needs a change to one of: ${Object.values(INPUT_NAMES).join(", ")}` };
}
