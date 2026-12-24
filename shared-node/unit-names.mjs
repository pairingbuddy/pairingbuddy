// The one rule for what a name names a unit by. A unit answers to its plan title, its parked id (and one it kept from
// before it was taken up or published: pb gives a parked unit the id <place>-<slug of its name>), its branch, its pull
// request URL and that pull request's number (with or without a #). Every verb that takes a unit (pb unit switch, pb unit
// rebase --onto, pb unit rework, pb human parked) reads names through it, so a parked, a published and a planned unit each
// answer to every one of their names the same. It does no I/O: the CLI gathers what is known of each unit (unitCandidates).

// The slug of a unit's name in its parked id.
export const slug = (text) => String(text ?? "unit").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "unit";

const PARKED_ID = /^\d+-(.+)$/;
const prNumber = (url) => (typeof url === "string" ? (url.match(/\/pull\/(\d+)$/)?.[1] ?? null) : null);

function answersTo(name, candidate) {
  if ([candidate.unit, candidate.id, candidate.branch, candidate.pr].some((known) => typeof known === "string" && known === name)) return true;
  const number = prNumber(candidate.pr);
  if (number !== null && name.replace(/^#/, "") === number) return true;
  const kept = name.match(PARKED_ID)?.[1];
  return kept !== undefined && typeof candidate.unit === "string" && slug(candidate.unit) === kept;
}

// { match } (the one candidate name answers to, or null), with ambiguous (the units' names) when more than one does: pb
// never guesses between two units.
export function unitNamed(name, candidates) {
  if (typeof name !== "string" || name === "") return { match: null };
  const exact = candidates.filter((candidate) => [candidate.unit, candidate.id, candidate.branch, candidate.pr].includes(name));
  const found = exact.length > 0 ? exact : candidates.filter((candidate) => answersTo(name, candidate));
  if (found.length > 1) return { match: null, ambiguous: found.map(({ unit }) => unit) };
  return { match: found[0] ?? null };
}

// What is known of each unit, one candidate per unit: the plan's units (title, PR line), the parked units (id, branch), the
// drafts pb opened (branch, PR URL) and the open unit (branch, PR), joined by the unit's name. A parked or open unit no plan
// names is a candidate under its own name, or its branch when it has none.
export function unitCandidates({ planUnits = [], parked = [], drafts = [], open = null }) {
  const byName = new Map();
  const add = (name, known) => {
    if (typeof name !== "string" || name === "") return;
    const kept = byName.get(name) ?? { unit: name };
    for (const [key, value] of Object.entries(known)) if (value !== null && value !== undefined && kept[key] === undefined) kept[key] = value;
    byName.set(name, kept);
  };
  for (const { unit, pr } of planUnits) add(unit, { pr: typeof pr === "string" && pr !== "" ? pr : null });
  for (const { id, unit, branch, pr } of parked) add(unit ?? branch, { id, branch, pr: pr?.url ?? null });
  for (const { unit, url, branch } of drafts) add(unit, { pr: url, branch });
  if (open !== null) add(open.unit ?? open.branch, { branch: open.branch, pr: open.pr?.url ?? null, open: true });
  return [...byName.values()];
}
