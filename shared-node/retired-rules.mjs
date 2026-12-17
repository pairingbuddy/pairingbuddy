// Retired-pattern rules: things that were removed and must not come back.
// Each rule reads a map of repo-relative path to file text and reports findings.

// Findings for every file under one of the roots whose text contains the needle.
function findingsFor(rule, roots, needle, files) {
  return Object.entries(files)
    .filter(
      ([path, text]) => roots.some((root) => path.startsWith(root)) && text.includes(needle),
    )
    .map(([path]) => ({ rule, path }));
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

export function scanRetired(files) {
  return [
    ...askHumanFindings(files),
    ...soloEnvFindings(files),
    ...askUserQuestionFindings(files),
  ];
}
