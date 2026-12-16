// Pure assertion helpers for the S8 smoke: many design explorations, one pipeline each.

const PIPELINE_STAGES = ["design-domain", "design-build", "design-gallery"];

export function assertOnePipelinePerExploration({ explorations, runs }) {
  const pipelines = new Set(runs.map((run) => run.exploration)).size;
  if (pipelines < explorations.length) {
    const noun = pipelines === 1 ? "pipeline" : "pipelines";
    throw new Error(`${explorations.length} explorations shared ${pipelines} ${noun}`);
  }
  for (const exploration of explorations) {
    for (const stage of PIPELINE_STAGES) {
      const times = runs.filter((run) => run.exploration === exploration && run.stage === stage).length;
      if (times !== 1) {
        throw new Error(`exploration ${exploration} ran ${stage} ${times} times, expected once`);
      }
    }
  }
  return { count: explorations.length, explorations: [...explorations] };
}

export function assertNoPublishStage({ stages, runKinds, calls = [] }) {
  if (stages.includes("publish")) {
    throw new Error("the run has a publish stage");
  }
  if (runKinds.includes("publish")) {
    throw new Error("the run has a publish run");
  }
  if (calls.some((call) => call.startsWith("gh pr create"))) {
    throw new Error("the run called gh pr create");
  }
  return { stages, runKinds };
}

export function assertIterateAsksInAuto(ledger) {
  if (ledger.gates?.["G:iterate"]?.source === "auto") {
    throw new Error("G:iterate passed without a human answer under auto");
  }
  return { gate: ledger.needsHuman.gate, mode: ledger.policy.mode };
}
