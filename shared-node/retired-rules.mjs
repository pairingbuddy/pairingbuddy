// Retired-pattern rules: things that were removed and must not come back.
// Each rule reads a map of repo-relative path to file text and reports findings.

// Findings for every file under one of the roots whose text the matcher accepts.
function findingsWhere(rule, roots, matches, files) {
  return Object.entries(files)
    .filter(([path, text]) => roots.some((root) => path.startsWith(root)) && matches(text))
    .map(([path]) => ({ rule, path }));
}

// Findings for every file under one of the roots whose text contains the needle.
function findingsFor(rule, roots, needle, files) {
  return findingsWhere(rule, roots, (text) => text.includes(needle), files);
}

const ASK_HUMAN = "_ask_human";

function askHumanFindings(files) {
  return findingsFor("ask-human", ["skills/"], ASK_HUMAN, files);
}

const SOLO_ENV = "PAIRINGBUDDY_SOLO";
const SOLO_ENV_ROOTS = ["skills/", "agents/", "tests/"];

function soloEnvFindings(files) {
  return findingsFor("solo-env", SOLO_ENV_ROOTS, SOLO_ENV, files);
}

const ASK_USER_QUESTION = "AskUserQuestion";
const ASK_USER_QUESTION_ROOTS = ["agents/"];

function askUserQuestionFindings(files) {
  return findingsFor("ask-user-question", ASK_USER_QUESTION_ROOTS, ASK_USER_QUESTION, files);
}

const HUMAN_REVIEW_HEADING = /^#+ .*Human Review/m;
const HEADING_ROOTS = ["skills/", "agents/"];

function humanReviewHeadingFindings(files) {
  return findingsWhere(
    "human-review-heading",
    HEADING_ROOTS,
    (text) => HUMAN_REVIEW_HEADING.test(text),
    files,
  );
}

const SOLO_MODE_HEADING = /^#+ .*Solo Mode/m;

function soloModeHeadingFindings(files) {
  return findingsWhere(
    "solo-mode-heading",
    HEADING_ROOTS,
    (text) => SOLO_MODE_HEADING.test(text),
    files,
  );
}

const PYTHON_FENCE = /^```python/m;
const ORCHESTRATOR_SKILL_ROOTS = ["skills/coding/", "skills/planning/", "skills/designing-ux/"];

function pythonFenceFindings(files) {
  return findingsWhere(
    "python-fence",
    ORCHESTRATOR_SKILL_ROOTS,
    (text) => PYTHON_FENCE.test(text),
    files,
  );
}

const SOLO_BUDDY_PR = "gh pr create";
const SOLO_BUDDY_SCRIPT = "scripts/solo-buddy.sh";

// Findings for the one file at exactly this path, when its text is accepted by the matcher.
function findingsAtPath(rule, exactPath, matches, files) {
  return Object.entries(files)
    .filter(([path, text]) => path === exactPath && matches(text))
    .map(([path]) => ({ rule, path }));
}

function soloBuddyPrFindings(files) {
  return findingsAtPath(
    "solo-buddy-pr",
    SOLO_BUDDY_SCRIPT,
    (text) => text.includes(SOLO_BUDDY_PR),
    files,
  );
}

const COMMIT_CHANGES_AGENT_FILE = "agents/commit-changes.md";

// The whole name only: a longer name such as pre-commit-changes does not match.
const COMMIT_CHANGES_NAME = /(?<![\w-])commit-changes(?![\w-])/;
const COMMIT_CHANGES_REGISTRATION_FILES = [
  "contracts/agent-config.yaml",
  ".claude-plugin/plugin.json",
];

function commitChangesAgentFindings(files) {
  return [
    ...findingsAtPath("commit-changes-agent", COMMIT_CHANGES_AGENT_FILE, () => true, files),
    ...COMMIT_CHANGES_REGISTRATION_FILES.flatMap((path) =>
      findingsAtPath(
        "commit-changes-agent",
        path,
        (text) => COMMIT_CHANGES_NAME.test(text),
        files,
      ),
    ),
  ];
}

const NO_VERIFY = "--no-verify";
const CLI_ROOTS = ["cli/"];

function noVerifyFindings(files) {
  return findingsFor("no-verify", CLI_ROOTS, NO_VERIFY, files);
}

const NO_GPG_SIGN = "--no-gpg-sign";

function noGpgSignFindings(files) {
  return findingsFor("no-gpg-sign", CLI_ROOTS, NO_GPG_SIGN, files);
}

// The bare flag in a cli file, except cli/pb.mjs: it does not yet tell a git
// invocation from another command's --force, so the rule is only as narrow as
// the flag. pb human adopt takes its own --force in cli/pb.mjs, not a git flag,
// so that file is not scanned (a git --force added there goes unreported).
const FORCE_FLAG = "--force";
const ADOPT_FORCE_FILE = "cli/pb.mjs";

function gitForceFindings(files) {
  const scanned = Object.fromEntries(
    Object.entries(files).filter(([path]) => path !== ADOPT_FORCE_FILE),
  );
  return findingsFor("git-force", CLI_ROOTS, FORCE_FLAG, scanned);
}

// Hardcoded tracker names: the cli stays tracker-neutral.
const TRACKER_TERM = /jira|trello|asana/i;

const TRACKER_TERM_ROOTS = [...CLI_ROOTS, "hooks/", "workflows/", "skills/"];

function trackerTermFindings(files) {
  return findingsWhere("tracker-term", TRACKER_TERM_ROOTS, (text) => TRACKER_TERM.test(text), files);
}

export function scanRetired(files) {
  return [
    ...trackerTermFindings(files),
    ...noVerifyFindings(files),
    ...noGpgSignFindings(files),
    ...gitForceFindings(files),
    ...commitChangesAgentFindings(files),
    ...soloBuddyPrFindings(files),
    ...pythonFenceFindings(files),
    ...humanReviewHeadingFindings(files),
    ...soloModeHeadingFindings(files),
    ...askHumanFindings(files),
    ...soloEnvFindings(files),
    ...askUserQuestionFindings(files),
  ];
}
