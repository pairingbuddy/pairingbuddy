// What an approval does and why, in plain words: the one summary every approval line pb hands the human comes with, built
// from the stored record (ARCHITECTURE.md, "Four Principles": nothing approved unseen). A config
// proposal reads "file › key: old → new. Why: reason"; a plan base step reads why it is due and what pb pushes. Pure, with
// no imports but the pure plan-base words, so the mod can load it.
import { baseStepWords } from "./plan-base.mjs";

// A value in short readable form: a runner as its command, folder and pattern; a list as its items; nothing as "nothing".
function shown(value) {
  if (value === null || value === undefined) return "nothing";
  if (Array.isArray(value)) return value.length === 0 ? "none" : value.map(shown).join(", ");
  if (typeof value !== "object") return String(value);
  const { command, test_directory: folder, file_pattern: pattern } = value;
  if (typeof command === "string") return [command, folder && `in ${folder}`, pattern && `files ${pattern}`].filter(Boolean).join(", ");
  return Object.entries(value).map(([key, inner]) => `${key} ${shown(inner)}`).join(", ");
}

const BASE_WHY = {
  create: ({ branch, remote }) => `The plan builds on ${branch}, which ${remote} does not have yet`,
  update: ({ branch, trunk }) => `${trunk} has commits ${branch} lacks`,
  land: () => "Every code task of the plan is done",
};

// record: a config proposal ({ file, key, old, new, reason }) or a plan base step ({ step, branch, trunk, remote }).
export function approvalSummary(record) {
  if (BASE_WHY[record?.step]) return `${BASE_WHY[record.step](record)}: ${baseStepWords(record.step, record)}`;
  return `${record.file} › ${record.key}: ${shown(record.old)} → ${shown(record.new)}${record.reason ? `. Why: ${record.reason}` : ""}`;
}
