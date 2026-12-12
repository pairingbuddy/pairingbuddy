// Pure planning for pb publish: which evidence refuses, which steps run in which order, and the argv of the commands.
// No I/O here; the CLI gathers the facts and executes what this plans.
import { postableComment } from "./pr-comment.mjs";
import { isHumanTitle } from "./plan.mjs";
import { answeredQuestions } from "./questions.mjs";

const GATE_SOURCES = ["auto", "human", "human-cli"];
const short = (sha) => String(sha).slice(0, 7);
const list = (items) => items.join(", ");

// Agent (non-human) plan boxes under the unit's heading with no task record. With no agent boxes to go by, the unit must
// have a record at all. A box the human recorded with pb human task done (planHandDone) needs no record.
export const recordedTasks = ({ unit, planBoxes, planHandDone, planProblem }) => {
  if (planProblem) return planProblem;
  const handDone = new Set(planHandDone ?? []);
  const agentBoxes = (planBoxes ?? []).filter((label) => !isHumanTitle(label) && !handDone.has(label));
  if (agentBoxes.length === 0) return unit.tasks.length > 0 ? null : "the unit has no task records";
  const titles = new Set(unit.tasks.map((task) => task.title));
  const missing = agentBoxes.filter((label) => !titles.has(label));
  return missing.length === 0 ? null : `the plan has tasks with no task record: ${list(missing)}`;
};

// Plan boxes under the unit's heading still unticked. A [HUMAN] task is ticked by the human once done, so the unit is not done.
export const untickedTasks = ({ planUnticked }) => {
  if (!planUnticked || planUnticked.length === 0) return null;
  return `the plan has unticked tasks: ${list(planUnticked)}; a [HUMAN] task is ticked by the human once done, so the unit is not done`;
};

// A spike's graph has no safety-net stage: it explores and documents, so the review that guards code does not apply. A
// record from before taskType was kept is told by its spike stages.
export const isSpikeTask = (task) => task.taskType === "spike" || (task.taskType == null && task.stages.some((name) => name.startsWith("code-spike-")));
const codeTasks = (unit) => unit.tasks.filter((task) => !isSpikeTask(task));

const withoutSafetyNet = ({ unit, safetyNets }) => {
  const unfinished = codeTasks(unit).filter((task) => !task.stages.some((name) => safetyNets.includes(name)));
  return unfinished.length === 0 ? null : `${list(safetyNets)} did not finish for ${list(unfinished.map((task) => task.title))}`;
};

// The lens-record rule the auto policy and the publish evidence share: a task has a safety-net lens record when it is not empty.
export const taskHasLensRecord = ({ lenses }) => Object.keys(lenses?.["safety-net"] ?? {}).length > 0;

// The auto policy's rule for the whole unit: every code task has its lens record, and a unit with no tasks has none.
export const unitHasLensRecords = (unit) => unit.tasks.length > 0 && codeTasks(unit).every(taskHasLensRecord);

// Defence in depth: an auto approval stands only if every task has its safety-net lens record.
const autoWithoutLensRecord = ({ unit, approval }) => {
  if (approval !== "auto") return null;
  const lacking = codeTasks(unit).filter((task) => !taskHasLensRecord(task));
  return lacking.length === 0 ? null : `G:publish was passed by the auto policy, but these tasks have no safety-net lens record: ${list(lacking.map((task) => task.title))}`;
};

// pb never reviewed a task the human recorded with pb human task done, so the auto policy cannot publish it.
const autoWithHandDone = ({ approval, planHandDone }) => {
  if (approval !== "auto" || !planHandDone || planHandDone.length === 0) return null;
  return `G:publish was passed by the auto policy, but these tasks were done by hand and pb never reviewed them: ${list(planHandDone)}. The human approves with pb human approve G:publish`;
};

const LISTED_FILES = 8;

// Why the unit's base merges need a human: the files written by hand in them, which no review has seen. Null when every
// merge was git's own.
export function handResolved(unit) {
  const files = [...new Set((unit.baseMerges ?? []).flatMap((merge) => merge.resolved))];
  if (files.length === 0) return null;
  const more = files.length > LISTED_FILES ? ` and ${files.length - LISTED_FILES} more` : "";
  return `files resolved by hand in a merge of the base, which pb never reviewed: ${list(files.slice(0, LISTED_FILES))}${more}`;
}

// Why a fix unit's publish needs a human: its published branch was rebased, so publishing force-pushes it. Null otherwise.
export function rewrittenBranch(unit) {
  if (typeof unit?.fixOf !== "string" || typeof unit?.rebased?.headBefore !== "string") return null;
  const short = (sha) => String(sha).slice(0, 7);
  const { onto, parentFrom, parentTo, headBefore } = unit.rebased;
  return `${unit.branch} was rebased onto ${onto} (its base moved from ${short(parentFrom)} to ${short(parentTo)}), so publishing force-pushes it over the PR head ${short(headBefore)}`;
}

const autoWithHandResolved = ({ unit, approval }) => {
  const reason = approval === "auto" ? handResolved(unit) : null;
  return reason === null ? null : `G:publish was passed by the auto policy, but there are ${reason}. The human approves with pb human approve G:publish`;
};

// Defence in depth: an auto approval stands only if the PR lint passes at the body as it is now.
const autoWithFailingLint = ({ approval, lint }) => {
  if (approval !== "auto" || lint?.ok === true) return null;
  const detail = lint?.status === "failed" && lint.failures.length > 0 ? lint.failures.map(({ rule }) => rule).join(", ") : (lint?.status ?? "missing");
  return `G:publish was passed by the auto policy, but the PR lint does not pass at the current body: ${detail}`;
};

const invalidGateSources = ({ unit }) => {
  const bad = unit.tasks.flatMap((task) => Object.entries(task.gateSources).filter(([, source]) => !GATE_SOURCES.includes(source)).map(([gate, source]) => `${gate} from ${task.title} has source ${JSON.stringify(source)}`));
  return bad.length === 0 ? null : `invalid gate sources: ${list(bad)}`;
};

const RUN_FULL = "the human runs pb test --full in this publish run, then pb publish again";
// The stage the publish run sends back to when no suite ran on HEAD: it runs the full suite itself (pr-draft).
export const SUITE_STAGE = "pr-draft";
const SENT_BACK_FOR_SUITE = `the run was sent back to the "write the pull request" step, which runs the full suite on HEAD: run pb status --action and start the stage it names, then pb publish again`;

// The full-suite results pb recorded for the unit, oldest first: each task's at its end, the suite after a rebase, then
// one run in the publish run itself (a human's pb test --full included).
export const recordedSuites = ({ unit, runSuite }) => [
  ...unit.tasks.map((task) => task.fullSuite), unit.rebaseSuite && { ...unit.rebaseSuite, after: " after the rebase" }, runSuite,
].filter((suite) => suite?.head);

// A suite ran on HEAD's content when it ran at HEAD, or at a commit with HEAD's tree: a rewrite of the unit's commit
// messages moves HEAD and changes no file. suiteTrees maps a recorded head to its tree, null when git no longer has it.
const ranOnHead = ({ head, headTree, suiteTrees }) => (suite) => suite.head === head || (headTree != null && suiteTrees?.[suite.head] === headTree);

// True when the unit has tasks and no full suite ran on HEAD's content: a run of the suite, not a code change, is what
// is missing, so the draft stage can run it (facts.suiteSendBack says pb sent the run back for that).
export const suiteMissingOnHead = (facts) => facts.unit.tasks.length > 0 && !recordedSuites(facts).some(ranOnHead(facts));

// The newest result recorded on HEAD's content decides; with none there, the newest result says which head it was at.
const staleFullSuite = (facts) => {
  const { unit, head } = facts;
  if (unit.tasks.length === 0) return null;
  const suites = recordedSuites(facts);
  const atHead = suites.filter(ranOnHead(facts)).at(-1);
  if (atHead) return atHead.passed === true ? null : `the full suite failed at HEAD ${short(head)}${atHead.after ?? ""}; a new task of the unit fixes the code, or for a failure that was not the code, ${RUN_FULL}`;
  const remedy = facts.suiteSendBack === true ? SENT_BACK_FOR_SUITE : RUN_FULL;
  const newest = suites.at(-1);
  if (!newest) return `no full-suite result at HEAD is recorded for the unit; ${remedy}`;
  return `the full suite ${newest.passed === true ? "passed" : "failed"} at ${short(newest.head)} but HEAD is ${short(head)}; ${remedy}`;
};

const dirtyTree = ({ dirty }) => (dirty.length === 0 ? null : `the tree has uncommitted files: ${list(dirty)}. Commit them in a task, or remove them, then run pb publish again`);

const openBlocking = ({ unit }) => {
  const open = unit.tasks.flatMap((task) => task.blocking);
  return open.length === 0 ? null : `blocking findings are open: ${list(open)}`;
};

const changedConfig = ({ changedConfigs }) => (changedConfigs.length === 0 ? null : `these files changed since the unit opened: ${list(changedConfigs)}. A wanted change is recorded by pb config propose <file> <key> '<value>', then the human's pb human config apply <n> (a pending proposal only needs the apply); an unwanted one is put back`);

// An answer the human gave that the session has not settled may ask for a change to the work: pb never publishes past it.
const unsettledAnswers = ({ unit }) => {
  const count = answeredQuestions(unit).length;
  if (count === 0) return null;
  const where = typeof unit.plan === "string" && unit.plan !== "" ? `pb plan next ${unit.plan} lists them to settle` : "pb question settle <n> settles each";
  return `the human answered ${count === 1 ? "a question" : `${count} questions`} the session has not settled yet, and an answer may ask for a change; ${where}`;
};

const stopped = ({ runStop }) => (runStop === null ? null : `the run stopped: ${runStop.reason}`);

// A stale approval is reported by its own reason; the checks after it cover only what is not an approval at all.
const staleApproval = ({ voidReason }) => voidReason ?? null;

const UNAPPROVED = {
  none: "G:publish has no approval; run pb gate eval, and the human approves it with pb human approve G:publish",
  "keep-local": "the human answered keep local at G:publish, so the unit is kept local and is not published",
};

const unapproved = ({ voidReason, approval }) => (voidReason !== null || approval === "human" || approval === "auto" ? null : UNAPPROVED[approval]);

// The unit's commits no task recorded: a session's fix-up between stages, say. They are not refused: the full suite on
// HEAD covers them, the leak scan reads the whole diff and the human saw them at G:publish. Publish lists them instead.
export const commitsOutsideTasks = ({ unit, commits }) => commits.filter((sha) => !unit.commits.includes(sha));

const branchUnusable = ({ branchProblem }) => branchProblem ?? null;
const branchProtected = ({ branchIsProtected, unit }) => (branchIsProtected ? `the unit branch ${unit.branch} is protected` : null);
const notOnUnitBranch = ({ unit, currentBranch }) => (currentBranch === unit.branch ? null : `the checked-out branch is ${currentBranch ?? "none (detached HEAD)"}, not the unit branch ${unit.branch}`);
const tipNotHead = ({ unit, branchTip, head }) => (branchTip === head ? null : `the unit branch ${unit.branch} is at ${branchTip === null ? "nothing" : short(branchTip)} but HEAD is ${short(head)}`);

// The checks that let the branch be pushed, in the order they are reported. Each takes the gathered facts and returns a
// refusal reason or null.
export const BRANCH_CHECKS = [branchUnusable, branchProtected, notOnUnitBranch, tipNotHead];

// The evidence checks, in the order they are reported.
export const EVIDENCE_CHECKS = [
  recordedTasks, untickedTasks, unsettledAnswers, withoutSafetyNet, invalidGateSources, staleFullSuite, dirtyTree, openBlocking, changedConfig,
  staleApproval, unapproved, autoWithoutLensRecord, autoWithHandDone, autoWithHandResolved, autoWithFailingLint,
];

// What closing in place of a push needs: the same fresh approval and unchanged config files as a publish.
const LOCAL_CHECKS = [unsettledAnswers, changedConfig, staleApproval, unapproved];

const reasonsOf = (checks, facts) => checks.map((check) => check(facts)).filter((reason) => reason !== null);

// Every reason that the evidence refuses the publish; empty when it stands.
export const evidenceRefusals = (facts) => reasonsOf(EVIDENCE_CHECKS, facts);

// The target branch: a stacked unit targets its own base (the branch it is stacked on), since pr.base_branch
// would skip the PR below it; otherwise the configured pr.base_branch, else where the unit started.
export const targetBranch = (gitConfig, unit) => (unit.stackedOn || unit.fixOf ? unit.base : (gitConfig.pr?.base_branch ?? unit.base));

// A unit branch the argv can carry: not a flag, and neither a forced (+) nor a split (:) refspec. git's own
// check-ref-format is the CLI's second half of this.
export function branchShapeProblem(branch) {
  if (typeof branch !== "string" || branch === "") return "the unit branch is empty";
  if (branch.startsWith("-")) return `the unit branch ${JSON.stringify(branch)} starts with '-', so it would be read as an option`;
  if (/[+:]/.test(branch)) return `the unit branch ${JSON.stringify(branch)} has a '+' or ':', which would make it a forced or split refspec`;
  return null;
}

// The refs the unit keeps for itself live under this prefix, so publishing one unit cannot touch another's.
export const unitRefPrefix = (branch) => `refs/pairingbuddy/${branch}/`;

export const NO_COMMITS_REASON = "the unit has no commits past its base, so there is nothing to publish";
export const KEPT_LOCAL_REASON = "the human answered keep local at G:publish, so the unit is closed and nothing was published";
export const LOCAL_REASON = "pr.publish is none, so the commits, branch and refs stay local";

// Never --force, never a merge: exactly the approved SHA goes to the unit branch on the remote, as a plain push. After a
// rebase, the unit's own earlier copy on the remote is replaced with a lease on the tip pb read, so nothing else is lost.
export const pushArgv = (remote, sha, branch, leaseFrom) => [
  "push", ...(leaseFrom ? [`--force-with-lease=refs/heads/${branch}:${leaseFrom}`] : []), "--", remote, `${sha}:refs/heads/${branch}`,
];
export const upstreamArgv = (remote, branch) => ["branch", `--set-upstream-to=${remote}/${branch}`, branch];

// What `gh pr view` has to say about the unit branch's PR, and the shape of a PR URL.
export const prViewArgv = (branch) => ["pr", "view", "--json", "url,headRefName,baseRefName", "--", branch];
export const prRefreshViewArgv = (branch) => ["pr", "view", "--json", "url,number,title,body,headRefName,baseRefName,headRefOid,state", "--", branch];
export const prMergeCheckViewArgv = (branch) => ["pr", "view", "--json", "state,headRefOid", "--", branch];
export const PR_URL = /^https:\/\/[^\s/]+\/[^\s]+\/pull\/\d+$/;
export const prMergedOnHost = (view) => view?.state === "MERGED";

// What pb does about the unit's remote branch after merge: no action when the host already deletes head branches, otherwise
// delete it only when the recorded practice (cleanup.remote_branch) is delete.
export const REMOTE_BRANCH_NO_ACTION = "none";
export const REMOTE_BRANCH_DELETE = "delete";
export const REMOTE_BRANCH_PRACTICE_DELETE = "delete";
export const REMOTE_BRANCH_ASK = "ask";
export const remoteBranchAction = ({ hostDeletesHeadBranches, practice } = {}) => {
  if (hostDeletesHeadBranches) return REMOTE_BRANCH_NO_ACTION;
  if (practice === REMOTE_BRANCH_PRACTICE_DELETE) return REMOTE_BRANCH_DELETE;
  return practice == null ? REMOTE_BRANCH_ASK : REMOTE_BRANCH_NO_ACTION;
};

// The outcome of the remote branch delete: a remote ref the host already removed is not a clean-up failure.
const REMOTE_REF_GONE = /remote ref does not exist/;
export const remoteBranchDeleteOutcome = ({ status, stderr } = {}) => {
  if (status === 0) return { ok: true, alreadyGone: false };
  if (REMOTE_REF_GONE.test(String(stderr ?? ""))) return { ok: true, alreadyGone: true };
  return { ok: false, alreadyGone: false };
};

// The ordered remote clean-up steps: every open child PR stacked on the branch is retargeted to the base first, then the
// branch itself is deleted when the action says delete.
export const remoteCleanupSteps = ({ action, branch, base, childPrs = [] } = {}) => {
  if (action !== REMOTE_BRANCH_DELETE) return [];
  const retargets = childPrs
    .filter((pr) => pr.baseRefName === branch)
    .map((pr) => ({ step: "retarget", number: pr.number, base }));
  return [...retargets, { step: "delete", branch }];
};

// Runs the steps in order through runStep; stops at the first one that fails and reports it.
export const runRemoteCleanupSteps = (steps, runStep) => {
  for (const step of steps) {
    const outcome = runStep(step);
    if (!outcome.ok) return { ok: false, failed: step, message: outcome.message };
  }
  return { ok: true };
};

// git-config with the remote branch practice written to cleanup.remote_branch; the config passed in is not changed.
export const recordRemoteBranchPractice = (gitConfig, practice) => ({
  ...gitConfig,
  cleanup: { ...gitConfig?.cleanup, remote_branch: practice },
});

// A recorded tracker convention (cleanup.tracker_convention) is surfaced for the session to follow; pb runs no tracker command.
export const trackerCleanup = (gitConfig) => {
  const convention = gitConfig?.cleanup?.tracker_convention;
  return convention ? { action: "follow", convention } : { action: "ask" };
};

// The answer to the one ask is written to cleanup.tracker_convention, on a copy: the config passed in is not changed.
export const recordTrackerConvention = (gitConfig, convention) => ({
  ...gitConfig,
  cleanup: { ...gitConfig?.cleanup, tracker_convention: convention },
});

// Why a PR found by `gh pr view` is not this unit's, or null when it is.
export function foreignPrReason(view, { branch, target }) {
  if (typeof view?.url !== "string" || !PR_URL.test(view.url)) return `gh gave ${JSON.stringify(view?.url)}, which is not a pull request URL`;
  if (view.headRefName !== branch) return `the pull request ${view.url} is from ${view.headRefName}, not the unit branch ${branch}`;
  if (view.baseRefName !== target) return `the pull request ${view.url} is into ${view.baseRefName}, not the target ${target}`;
  return null;
}

// A refresh only rewrites the pull request the current branch opened.
export function refreshPrReason(view, { branch, head }) {
  if (view.headRefName !== branch) return `the pull request ${view.url} is from ${view.headRefName}, not the current branch ${branch}`;
  if (view.state !== "OPEN") return `the pull request ${view.url} is ${view.state}, not OPEN`;
  if (view.headRefOid !== head) return `the pull request ${view.url} is at ${String(view.headRefOid).slice(0, 7)}, which differs from HEAD (${String(head).slice(0, 7)}): push the review fixes first, since pb pr refresh pushes nothing; pb unit fix opens a unit for them, and pb publish pushes them to this pull request`;
  return null;
}

// --draft iff the policy the gate hook recorded in the ledger is auto.
export function prCreateArgv({ title, bodyFile, base, branch, labels = [], policyMode }) {
  return [
    "pr", "create", "--title", title, "--body-file", bodyFile, "--base", base, "--head", branch,
    ...(policyMode === "auto" ? ["--draft"] : []),
    ...labels.flatMap((label) => ["--label", label]),
  ];
}

export const prEditArgv = ({ url, title, bodyFile }) => ["pr", "edit", url, "--title", title, "--body-file", bodyFile];

const refused = (refusals) => ({ refusals, steps: [] });

// The remote branch may be replaced, leased on its tip: it is the unit's own pre-rebase copy, or the PR head a fix unit
// was rebased from (pb unit status recorded it), and nothing else.
const leaseOf = ({ remoteRebased, remoteSha, unit }) => remoteRebased === true || (typeof unit?.rebased?.headBefore === "string" && remoteSha === unit.rebased.headBefore);

// A fix unit that was only rebased onto its moved base: its branch is rewritten, with no task commits of its own.
export const isPureRebase = (unit) => typeof unit?.fixOf === "string" && typeof unit?.rebased?.headBefore === "string";

// The rewritten branch goes to its PR only with a human's approval, a full suite passed at HEAD after the rebase, and the
// remote still at the PR head pb rebased from, which the push is leased on: anything pushed since is never overwritten.
function pureRebaseSteps(facts) {
  const { unit, head, remoteSha } = facts;
  const before = unit.rebased.headBefore;
  const reasons = [
    ...(facts.taskRunOpen ? ["a task run is open, so the unit is not finished"] : []),
    ...(facts.approval === "human" ? [] : ["a rewritten published branch is pushed only with a human's approval at G:publish"]),
    ...(facts.approval !== "human" || facts.approvedHead === head ? [] : [`HEAD moved since the approval: G:publish approved ${String(facts.approvedHead).slice(0, 7)} and HEAD is ${String(head).slice(0, 7)}`]),
    ...(unit.rebaseSuite?.passed === true && unit.rebaseSuite.head === head ? [] : [`no full suite passed at HEAD ${String(head).slice(0, 7)} after the rebase: run pb unit status`]),
    ...(remoteSha === before ? [] : [`the remote ${unit.branch} is at ${String(remoteSha).slice(0, 7)}, not the PR head ${before.slice(0, 7)} it was rebased from, so someone pushed since and nothing was pushed`]),
    ...(facts.dirty?.length > 0 ? [`the tree is dirty: ${facts.dirty.join(", ")}`] : []),
  ];
  if (reasons.length > 0) return refused(reasons);
  return {
    refusals: [],
    steps: [
      { do: "push", sha: head, branch: unit.branch, leaseFrom: before },
      { do: "delete-refs", prefix: unitRefPrefix(unit.branch) },
      { do: "close", result: "published" },
    ],
  };
}

// The whole sequence of pb publish, decided from the gathered facts. Returns { refusals, steps }: either reasons and no
// steps, or the steps in the order to run them. Facts:
//   runStop, publishMode, commits (SHAs past the base), taskRunOpen (a run other than the publish run is open),
//   changedConfigs, approval ("human" | "keep-local" | "auto" | "none"), voidReason, head (the approved SHA),
//   remoteSha (null when absent or unreadable), remoteRebased (the remote branch is the unit's own pre-rebase copy), unit,
//   plus what the checks above read.
export function publishSteps(facts) {
  if (facts.runStop !== null && facts.runStop !== undefined) return refused([stopped(facts)]);
  if (facts.commits.length === 0 && isPureRebase(facts.unit)) return pureRebaseSteps(facts);
  if (facts.commits.length === 0) {
    const open = facts.taskRunOpen ? ["a task run is open, so the unit is not finished"] : [];
    const reasons = [...open, ...reasonsOf([changedConfig], facts)];
    return reasons.length > 0 ? refused(reasons) : { refusals: [], steps: [{ do: "close", result: "skip", reason: NO_COMMITS_REASON }] };
  }
  if (facts.publishMode === "none") {
    const reasons = reasonsOf(LOCAL_CHECKS, facts);
    return reasons.length > 0 ? refused(reasons) : { refusals: [], steps: [{ do: "close", result: "local", reason: LOCAL_REASON }] };
  }
  const reasons = [...evidenceRefusals(facts), ...reasonsOf(BRANCH_CHECKS, facts)];
  if (reasons.length > 0) return refused(reasons);
  const { branch, pr } = facts.unit;
  // Only a human who answered a question that showed the comment lets pb post it as them; an auto pass holds it back for them.
  const text = postableComment(facts.coordination);
  const comment = facts.approval === "human" ? text : null;
  const held = facts.approval === "human" || text === null || pr?.commented === true ? [] : [{ do: "hold-comment", text }];
  return {
    refusals: [],
    steps: [
      ...(facts.remoteSha === facts.head ? [] : [{ do: "push", sha: facts.head, branch, ...(leaseOf(facts) && { leaseFrom: facts.remoteSha }) }]),
      { do: "set-upstream", branch },
      { do: "open-pr", recordedUrl: pr?.url ?? null },
      ...(comment === null || pr?.commented === true ? [] : [{ do: "comment", text: comment }]),
      ...held,
      { do: "plan-line" },
      { do: "delete-refs", prefix: unitRefPrefix(branch) },
      { do: "close", result: "published" },
    ],
  };
}
