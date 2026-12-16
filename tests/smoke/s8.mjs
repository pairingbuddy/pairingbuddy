// Pure assertion helpers for the S8 smoke: many design explorations, one pipeline each.

const PIPELINE_STAGES = ["design-domain", "design-build", "design-gallery"];

export function assertOnePipelinePerExploration({ explorations, runs }) {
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
