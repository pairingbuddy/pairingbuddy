// The check on the decomposer's slices (plan-tracer-bullets.json). A tracer bullet is a thin slice through every layer
// the finished feature needs, ending in something the human can run, see or use: never a code change, a layer or a spike.
// Each slice says what the human can do at its end (demo) and how it is run (entry_point), in the human's terms, so its
// name and demo name no code work, and its entry point is the real path, not the tests. Pure, Node built-ins only.

// Code work, layers and scaffolding: what a slice's tasks do, never what the human gets.
const CODE_WORK = /\b(refactor\w*|migrat\w*|schemas?|log(?:ging)? fix\w*|logging|renam\w*|clean[- ]?ups?|scaffold\w*|boilerplate|plumbing|tech(?:nical)? debt|layers?|models?|controllers?|stubs?|mocks?|helpers?)\b/i;
const SPIKE = /\bspikes?\b/i;
const TESTS_ONLY = /^\s*(?:(?:run(?:ning)?|the)\s+)*(?:(?:full|unit|integration|e2e)\s+)?(?:test suite|tests?|specs?)\b|^\s*(?:pytest|npm (?:run )?test|node --test|go test|cargo test|jest|vitest)\b/i;

const blank = (value) => typeof value !== "string" || value.trim() === "";

// The problems with one slice, each naming it.
function problemsOf(slice) {
  const label = `${slice?.id ?? "?"}: ${slice?.name ?? "(no name)"}`;
  const problems = [];
  if (blank(slice?.demo)) problems.push(`${label} has no demo: say what the human can run, see or use at its end that they could not before`);
  if (blank(slice?.entry_point)) problems.push(`${label} has no entry point: say how the human runs it (a command, a page, a job, an API call)`);
  const words = [slice?.name, slice?.demo].filter((text) => typeof text === "string");
  const spike = words.some((text) => SPIKE.test(text));
  const code = words.map((text) => text.match(CODE_WORK)?.[1]).find(Boolean);
  if (spike) problems.push(`${label} is a spike on its own: a spike is a task inside the slice whose path needs its answer`);
  else if (code) problems.push(`${label} names code work (${code.toLowerCase()}), not what the human can do: fold it into the slice whose path needs it, or say in the human's terms what they can run at its end`);
  if (!blank(slice?.entry_point) && TESTS_ONLY.test(slice.entry_point)) problems.push(`${label} has an entry point that only runs the tests: name the real command, page, job or API call the human runs`);
  return problems;
}

// Every problem with the decomposer's output, or none.
export function sliceProblems(doc) {
  if (!Array.isArray(doc?.tracer_bullets)) return ["plan-tracer-bullets.json has no tracer_bullets list"];
  if (doc.tracer_bullets.length === 0) return ["plan-tracer-bullets.json has no slices"];
  return doc.tracer_bullets.flatMap(problemsOf);
}
