// Trims a PR body that is still too long after a redraft: it only removes text, never adds or rewrites any. Bullets and
// sentences go from the end of the least needed section first; headings, code fences and tables stay, and so does the
// list of likely defects pb writes for review (draft-defects.mjs). Pure.
import { isDefectsHeading } from "./draft-defects.mjs";

// Cut order by heading: the diff already shows the changes; the summary goes last.
const CUT_ORDER = [/change/i, /impact/i, /finding/i, null, /verif/i, /summary/i];

const rankOf = (heading) => {
  const at = CUT_ORDER.findIndex((pattern) => pattern !== null && pattern.test(heading));
  return at === -1 ? CUT_ORDER.indexOf(null) : at;
};

// One entry per line; a prose line splits into its sentences, so a paragraph can lose its last one.
function sectionsOf(body) {
  const sections = [{ heading: "", lines: [] }];
  let inFence = false;
  for (const text of body.split("\n")) {
    const fence = /^\s*(```|~~~)/.test(text);
    if (!inFence && !fence && /^#{1,6}\s/.test(text)) {
      sections.push({ heading: text, lines: [] });
      continue;
    }
    const fixed = inFence || fence || text.trim() === "" || text.trim().startsWith("|") || isDefectsHeading(sections.at(-1).heading);
    const bullet = /^\s*([-*]|\d+\.)\s/.test(text);
    sections.at(-1).lines.push({ fixed, units: fixed || bullet ? [text] : text.split(/(?<=[.!?])\s+/) });
    if (fence) inFence = !inFence;
  }
  return sections;
}

const unitsIn = (section) => section.lines.reduce((n, line) => n + (line.fixed ? 0 : line.units.length), 0);

const join = (sections) => sections
  .flatMap(({ heading, lines }) => [...(heading ? [heading] : []), ...lines.filter(({ units }) => units.length > 0).map(({ units }) => units.join(" "))])
  .join("\n")
  .replace(/\n{3,}/g, "\n\n");

function dropLastUnit(section) {
  const line = section.lines.findLast((candidate) => !candidate.fixed && candidate.units.length > 0);
  line.units.pop();
}

// The body trimmed until fits(body) holds, keeping one sentence or bullet in every section. A body that still does not
// fit comes back as short as it got, and the lint reports it.
export function fitBody(body, fits) {
  const sections = sectionsOf(body);
  const order = [...sections].sort((a, b) => rankOf(a.heading) - rankOf(b.heading));
  let text = body;
  while (!fits(text)) {
    const target = order.find((section) => unitsIn(section) > 1);
    if (!target) break;
    dropLastUnit(target);
    text = join(sections);
  }
  return text;
}
