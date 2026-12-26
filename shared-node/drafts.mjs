// The draft pull requests pb opened under auto (ARCHITECTURE.md, "Plan to PRs unattended"): run/drafts.json, { drafts:
// [{ unit, url, branch, rework? }] } in the order they opened, so parents come first. Like the config proposals it is the
// project's: kept in the project's store (project-store.mjs), the main checkout's, so each unit's worktree adds to one list
// that outlives it, and no run's or unit's end removes it. The human's one approval at the end (pb human ready all) marks them
// ready; a draft with a rework the human asked for waits until its fix goes out.
import { existsSync, readFileSync } from "node:fs";
import { replaceFile } from "./plan-boxes.mjs";
import { DRAFTS_FILE, projectFileOf } from "./project-store.mjs";

export { DRAFTS_FILE };

// An older pb's drafts under a unit's own root join the store's in their order, none twice.
const draftsOf = (record) => (Array.isArray(record?.drafts) ? record.drafts : []);
function mergeDrafts(store, own) {
  const kept = draftsOf(store);
  return { drafts: [...kept, ...draftsOf(own).filter((draft) => !kept.some((one) => one.url === draft.url))] };
}
const pathOf = (root) => projectFileOf(root, DRAFTS_FILE, mergeDrafts);

export function readDrafts(root) {
  try {
    const drafts = JSON.parse(readFileSync(pathOf(root), "utf8")).drafts;
    return Array.isArray(drafts) ? drafts : [];
  } catch {
    return [];
  }
}

const write = (root, drafts) => replaceFile(pathOf(root), `${JSON.stringify({ drafts }, null, 2)}\n`);

// A draft that went out, or went out again with a fix: kept in its place, any rework it waited for done.
export function recordDraft(root, { unit, url, branch }) {
  const drafts = readDrafts(root);
  const at = drafts.findIndex((draft) => draft.url === url);
  const entry = { unit: drafts[at]?.unit ?? unit, url, branch };
  write(root, at === -1 ? [...drafts, entry] : drafts.with(at, entry));
}

export function holdDraft(root, unit, rework) {
  write(root, readDrafts(root).map((draft) => (draft.unit === unit ? { ...draft, rework } : draft)));
}

export function dropDrafts(root, urls) {
  if (existsSync(pathOf(root))) write(root, readDrafts(root).filter((draft) => !urls.includes(draft.url)));
}
