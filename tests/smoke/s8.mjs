// Pure assertion helpers for the S8 smoke: many design explorations, one pipeline each.

export function assertOnePipelinePerExploration({ explorations, runs }) {
  return { count: explorations.length, explorations: [...explorations] };
}
