// The one rule for where the build routes a test next, read by the build's workflow (workflows-src/stages/code-tdd.mjs,
// which inlines this module, so it imports nothing) and by pb's gates through shared-node/cycle-route.mjs, so the route
// and the RED and GREEN gates read the same facts.
const isDoneStep = (record) => record?.done === true;

// The step the build runs next for a test, or null when it runs none: a cut test, one covered by an earlier pass, one
// whose RED and GREEN are both done. The workflow (workflows-src/stages/code-tdd.mjs) routes by this very rule.
export function nextCycleStep({ red, green, covered } = {}, { cut = false } = {}) {
  if (cut || isDoneStep(covered) || (isDoneStep(red) && isDoneStep(green))) return null;
  return isDoneStep(red) ? "green" : "red";
}
