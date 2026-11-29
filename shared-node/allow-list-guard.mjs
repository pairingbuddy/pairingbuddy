// Keeps the allowed-folders list the human's: no write to it by tool or shell, and no pb human allow-folder from a model.
// Node built-ins only.
import { allowListDir, isInside } from "./allowed-folders.mjs";
import { disguisesPb, pbInvocations } from "./shell-calls.mjs";
import { writtenPaths } from "./shell-writes.mjs";

const DENIAL =
  "The folders a session may write to outside its repo are the human's to choose: their list cannot be written by an agent, and only the human runs pb human allow-folder. Ask them to type it, with its leading !, at the prompt.";

// The verb as a word of its own, not part of a path.
const VERB_WORD = /(?<![\w./-])allow-folder(?![\w./-])/;

const callsAllowFolder = (command) =>
  pbInvocations(command).some(([first, second]) => first === "human" && second === "allow-folder") || (disguisesPb(command) && VERB_WORD.test(command));

function realOr(path, canonical) {
  try {
    return canonical(path);
  } catch {
    return path;
  }
}

export function allowListAccessDenial({ command, cwd, targets, canonical }) {
  if (command !== undefined && callsAllowFolder(command)) return DENIAL;
  const dir = realOr(allowListDir(), canonical);
  const written = command === undefined ? targets : writtenPaths(command, cwd).map(({ path }) => realOr(path, canonical));
  return written.some((path) => isInside(path, dir)) ? DENIAL : null;
}
