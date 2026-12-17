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
const HUMAN_REVIEW_HEADING_ROOTS = ["skills/", "agents/"];

function humanReviewHeadingFindings(files) {
  return findingsWhere(
    "human-review-heading",
    HUMAN_REVIEW_HEADING_ROOTS,
    (text) => HUMAN_REVIEW_HEADING.test(text),
    files,
  );
}

const SOLO_MODE_HEADING = /^#+ .*Solo Mode/m;

function soloModeHeadingFindings(files) {
  return findingsWhere(
    "solo-mode-heading",
    HUMAN_REVIEW_HEADING_ROOTS,
    (text) => SOLO_MODE_HEADING.test(text),
    files,
  );
}

export function scanRetired(files) {
  return [
    ...humanReviewHeadingFindings(files),
    ...soloModeHeadingFindings(files),
    ...askHumanFindings(files),
    ...soloEnvFindings(files),
    ...askUserQuestionFindings(files),
  ];
}
