// Retired-pattern rules: things that were removed and must not come back.
// Each rule reads a map of repo-relative path to file text and reports findings.

const ASK_HUMAN = "_ask_human";

function askHumanFindings(files) {
  return Object.entries(files)
    .filter(([path, text]) => path.startsWith("skills/") && text.includes(ASK_HUMAN))
    .map(([path]) => ({ rule: "ask-human", path }));
}

export function scanRetired(files) {
  return [...askHumanFindings(files)];
}
