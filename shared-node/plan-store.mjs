// The plan store: each plan in a folder of its own, .pairingbuddy/plans/<id>/ in the main checkout, with its plan.json
// (id, title, the plan file), the planning state and the plan MD. Two plans never share a path, and a plan id is never
// reused, so making a plan never overwrites another one; writing into an existing folder is revising that same plan.
// A linked worktree reads the main checkout's store (plan-home.mjs). The old single .pairingbuddy/plan/ moves into a
// folder of its own on first read, its plan MD read where it is. Node built-ins only.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { gitDirFrom, mainCheckoutFrom, pickPlanHome } from "./plan-home.mjs";

export const PLANS_DIR = ".pairingbuddy/plans";
export const LEGACY_PLAN_DIR = ".pairingbuddy/plan";
const PLAN_RECORD = "plan.json";
const PLAN_CONFIG = "plan-config.json";
const SLUG_MAX = 40;

// The plan MD of plan id, relative to the main checkout.
export const planMdRef = (id) => `${PLANS_DIR}/${id}/plan.md`;

// A plan's id stem: its title in lower case, runs of anything but letters and digits as one dash, at most SLUG_MAX long.
export function planSlug(title) {
  const slug = String(title ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, SLUG_MAX).replace(/-+$/, "");
  return slug === "" ? "plan" : slug;
}

// The title's slug, with -2, -3... added until no plan holds it.
export function uniquePlanId(title, taken) {
  const stem = planSlug(title);
  const used = new Set(taken);
  if (!used.has(stem)) return stem;
  for (let n = 2; ; n += 1) if (!used.has(`${stem}-${n}`)) return `${stem}-${n}`;
}

const readText = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

// The main checkout of the checkout at root (root itself when it is one), or null for a worktree of a bare repo.
export function mainCheckoutOf(root) {
  const dot = join(root, ".git");
  const isFile = statSync(dot, { throwIfNoEntry: false })?.isFile() === true;
  if (!isFile) return root;
  const dotGit = readText(dot);
  const gitDir = gitDirFrom({ root, dotGit });
  return mainCheckoutFrom({ root, dotGit, commondir: gitDir === null ? null : readText(join(gitDir, "commondir")) });
}

// The checkout holding the plan at ref (a path relative to a checkout): the checkout's own copy first, else the main
// checkout's.
export function planHomeOf(root, ref) {
  const main = mainCheckoutOf(root);
  return pickPlanHome({ root, main, here: existsSync(resolve(root, ref)), there: main !== null && existsSync(resolve(main, ref)) });
}

// The plan file at ref, as planHomeOf finds it.
export const planFileOf = (root, ref) => resolve(planHomeOf(root, ref), ref);

// A persistent .pairingbuddy file by the same rule: a linked worktree with no copy of its own reads and writes the main's.
export const HOME_FILES = ["test-config.json", "git-config.json", "doc-config.json", "human-guidance.json"];
// The human's guidance goes one step further: a linked worktree with no copy of its own uses the main checkout's even before
// that one exists, so the answers kept there are on the human's record for every later unit, each in a worktree of its own,
// after this worktree is gone (unit-files.mjs humanRecordOf).
export const GUIDANCE_FILE = "human-guidance.json";
export function configFileOf(root, name) {
  const found = planFileOf(root, `.pairingbuddy/${name}`);
  return name !== GUIDANCE_FILE || existsSync(found) ? found : join(mainCheckoutOf(root) ?? root, ".pairingbuddy", name);
}

// The persistent files whose home is not the checkout's own, by name: what a stage's agents are handed (args.homes).
export const homesOf = (root) => Object.fromEntries(HOME_FILES.map((name) => [name, configFileOf(root, name)]).filter(([name, path]) => path !== resolve(root, ".pairingbuddy", name)));

// The folder the store is in: the main checkout's, else the checkout's own.
const storeOf = (root) => join(mainCheckoutOf(root) ?? root, PLANS_DIR);

// The folder of plan id in the store, where its planning state lives.
export const planDirOf = (root, id) => join(storeOf(root), id);

const plansIn = (store) => (existsSync(store) ? readdirSync(store, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort() : []);

// Each plan in the store, by id: { id, title, plan }. The old single plan folder is moved in first.
export function listPlans(root) {
  migrateLegacyPlan(root);
  const store = storeOf(root);
  return plansIn(store).map((id) => {
    const record = readJson(join(store, id, PLAN_RECORD)) ?? {};
    return { id, title: typeof record.title === "string" ? record.title : id, plan: typeof record.plan === "string" && record.plan !== "" ? record.plan : planMdRef(id) };
  });
}

// Claims a new folder for the plan, never one another plan holds: mkdir without recursive fails on a folder that exists,
// so two plans made at once still get two ids.
function claimFolder(store, title) {
  mkdirSync(store, { recursive: true });
  const taken = plansIn(store);
  for (;;) {
    const id = uniquePlanId(title, taken);
    try {
      mkdirSync(join(store, id));
      return id;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      taken.push(id);
    }
  }
}

// A new plan titled title, in a folder of its own: its plan.json and the plan-config.json the planning agents read,
// pointing at its own plan MD. Returns { id, title, plan, dir }.
export function createPlan(root, title) {
  migrateLegacyPlan(root);
  const store = storeOf(root);
  const id = claimFolder(store, title);
  const plan = planMdRef(id);
  const dir = join(store, id);
  writeFileSync(join(dir, PLAN_RECORD), `${JSON.stringify({ id, title, plan, createdAt: new Date().toISOString() }, null, 2)}\n`);
  writeFileSync(join(dir, PLAN_CONFIG), `${JSON.stringify({ plan_name: title, output_path: plan, existing_docs: [] }, null, 2)}\n`);
  return { id, title, plan, dir };
}

// Moves the old single .pairingbuddy/plan/ of the main checkout into a folder of its own, named from its plan_name, in one
// rename, so two readers at once move it once. Its plan MD stays where its output_path put it: units, runs and kept runs
// name that path. Returns the new id, or null when there is nothing to move.
export function migrateLegacyPlan(root) {
  const home = mainCheckoutOf(root) ?? root;
  const legacy = join(home, LEGACY_PLAN_DIR);
  if (!existsSync(legacy)) return null;
  if (readdirSync(legacy).length === 0) {
    rmdirSync(legacy);
    return null;
  }
  const config = readJson(join(legacy, PLAN_CONFIG)) ?? {};
  const title = typeof config.plan_name === "string" && config.plan_name.trim() !== "" ? config.plan_name : "plan";
  const store = join(home, PLANS_DIR);
  mkdirSync(store, { recursive: true });
  const taken = plansIn(store);
  for (;;) {
    const id = uniquePlanId(title, taken);
    try {
      renameSync(legacy, join(store, id));
    } catch (e) {
      if (e.code === "ENOENT") return null;
      if (e.code !== "EEXIST" && e.code !== "ENOTEMPTY") throw e;
      taken.push(id);
      continue;
    }
    const plan = typeof config.output_path === "string" && config.output_path !== "" ? config.output_path : planMdRef(id);
    writeFileSync(join(store, id, PLAN_RECORD), `${JSON.stringify({ id, title, plan, migratedFrom: LEGACY_PLAN_DIR }, null, 2)}\n`);
    return id;
  }
}

const sameRef = (a, b) => typeof a === "string" && typeof b === "string" && a.replace(/^\.\//, "") === b.replace(/^\.\//, "");

// The plan a verb runs, never a guess: the one named (a plan id, else a plan file), else the open unit's, else the only
// plan there is. With several and nothing naming one, a refusal lists them with the verb that picks each.
// Returns { plan, id } (plan: the plan file relative to the checkout that holds it; id: null for a file outside the store)
// or { refusal }.
export function choosePlan({ arg = null, unitPlan = null, plans = [], verb }) {
  const idOf = (ref) => plans.find((p) => sameRef(p.plan, ref))?.id ?? null;
  if (typeof arg === "string" && arg !== "") {
    const named = plans.find((p) => p.id === arg);
    return named ? { plan: named.plan, id: named.id } : { plan: arg, id: idOf(arg) };
  }
  if (typeof unitPlan === "string" && unitPlan !== "") return { plan: unitPlan, id: idOf(unitPlan) };
  if (plans.length === 1) return { plan: plans[0].plan, id: plans[0].id };
  if (plans.length === 0) return { refusal: `there is no plan yet: make one with /pairingbuddy:plan, or name a plan file: pb ${verb} <plan.md>` };
  const listed = plans.map((p) => `${p.id} (${p.title})`).join(", ");
  const picks = plans.map((p) => `pb ${verb} ${p.id}`).join(" or ");
  return { refusal: `${plans.length} plans exist and nothing says which one to run: ${listed}. Name it: ${picks}` };
}
