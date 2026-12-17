// Retired-pattern rules: things that were removed and must not come back.
// Each rule reads a map of repo-relative path to file text and reports findings.

const ASK_HUMAN = "_ask_human";

function askHumanFindings(files) {
  return Object.entries(files)
    .filter(([path, text]) => path.startsWith("skills/") && text.includes(ASK_HUMAN))
    .map(([path]) => ({ rule: "ask-human", path }));
}

const SOLO_ENV = "PAIRINGBUDDY_SOLO";
const SOLO_ENV_ROOTS = ["skills/", "agents/", "tests/"];

function soloEnvFindings(files) {
  return Object.entries(files)
    .filter(
      ([path, text]) =>
        SOLO_ENV_ROOTS.some((root) => path.startsWith(root)) && text.includes(SOLO_ENV),
    )
    .map(([path]) => ({ rule: "solo-env", path }));
}

export function scanRetired(files) {
  return [...askHumanFindings(files), ...soloEnvFindings(files)];
}
