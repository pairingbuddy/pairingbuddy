// pb's text carries absolute paths (its own CLI, the project root, temp folders), and a checkout's path can hold any
// word: a test that says a word is absent from such text checks withoutPaths(text), or the verbs of its pb lines.
import { matchVerb } from "../../shared-node/verbs.mjs";

const SHELL_QUOTED = /'\/[^']*'/g;
const FILE_URL = /file:\/\/\/[^\s'"`]+/g;
const BARE = /(?<![\w.~/-])\/[^\s'"`]+/g;

export const withoutPaths = (text) => text.replace(SHELL_QUOTED, "<path>").replace(FILE_URL, "<path>").replace(BARE, "<path>");

// The words after the CLI (node …/pb.mjs) or the project's shim (.pairingbuddy/bin/pb).
const PB_LINE = /(?:pb\.mjs'?|\/bin\/pb)\s+([a-z][\w-]*)(?:\s+([a-z][\w-]*))?/g;

// The verb of each pb line the text names, in order.
export const pbVerbs = (text) => [...text.matchAll(PB_LINE)].map(([, first, second]) => matchVerb([first, second].filter(Boolean))).filter(Boolean);
