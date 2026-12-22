// The paths a Bash command writes, as far as its text says: output redirections and the file commands that create, change
// or remove what their operands name. A path the shell would build from a variable, other than HOME, is cut at the
// variable. A program that writes by itself (a script, an interpreter, a build) is not seen. Node built-ins only.
import { homedir } from "node:os";
import { statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { shellCommands } from "./shell-calls.mjs";

const HOME_PREFIX = /^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/;
const EXPANDS = /[$`*?[{]/;

// The absolute path a word names from dir, or null when the text does not say. Where the shell would expand a part, the
// directory before it stands for the whole: what lands there is somewhere below it.
export function writtenPath(word, dir) {
  const text = word.replace(HOME_PREFIX, homedir());
  const cut = text.search(EXPANDS);
  const literal = cut === -1 ? text : text.slice(0, cut);
  const path = cut === -1 || literal.endsWith("/") || literal === "" ? literal : `${dirname(literal)}/`;
  if (path === "") return cut === 0 && text[0] !== "*" && text[0] !== "?" ? null : dir;
  if (isAbsolute(path)) return resolve(path);
  return dir === null || path.startsWith("~") ? null : resolve(dir, path);
}

const isDirectory = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

// The operands of a command: past its options, `--` ending them. valued names the options whose value is the next word.
function operandsOf(args, valued = []) {
  const operands = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--") return [...operands, ...args.slice(i + 1)];
    if (args[i].startsWith("-") && args[i].length > 1) {
      if (valued.includes(args[i])) i += 1;
    } else if (args[i] !== "") {
      operands.push(args[i]);
    }
  }
  return operands;
}

// The directory cp, mv, ln and install name with -t or --target-directory, or undefined.
function targetDirectory(args) {
  const glued = args.find((word) => word.startsWith("--target-directory="));
  if (glued !== undefined) return glued.slice("--target-directory=".length);
  const at = args.findIndex((word) => word === "-t" || word === "--target-directory");
  return at === -1 ? undefined : args[at + 1];
}

// What copying or moving writes: the destination, and inside a directory one entry per source.
function copyWrites(args, { from = false, valued = [] } = {}) {
  const named = targetDirectory(args);
  const operands = operandsOf(args, ["-t", "--target-directory", ...valued]);
  const sources = named === undefined ? operands.slice(0, -1) : operands;
  const destination = named ?? (operands.length > 1 ? operands.at(-1) : undefined);
  if (destination === undefined) return [];
  return [destination, ...sources.map((source) => ({ into: destination, source })), ...(from ? sources : [])];
}

const IN_PLACE = /^(?:-[A-Za-z]*i|--in-place)/;

// The files sed -i or perl -i rewrites: the operands past the script, which -e or -f give instead.
function editedFiles(args) {
  if (!args.some((word) => IN_PLACE.test(word))) return [];
  const scripted = args.some((word) => /^-[A-Za-z]*[ef]$/.test(word) || /^--(?:expression|file)/.test(word));
  const operands = operandsOf(args, ["-e", "-f", "-pie", "-pe", "--expression", "--file"]);
  return scripted ? operands : operands.slice(1);
}

const perlFiles = (args) => (args.some((word) => /^-[A-Za-z0-9]*i/.test(word)) ? operandsOf(args, args.filter((word) => /^-[A-Za-z]*e$/i.test(word))) : []);

const everyOperand = (valued) => (args) => operandsOf(args, valued);

// find writes where it starts when it deletes or runs a command that removes or changes what it found.
function findWrites(args) {
  const acts = args.includes("-delete") || args.some((word, i) => /^-(?:exec|execdir|ok)$/.test(word) && Object.hasOwn(WRITERS, basename(args[i + 1] ?? "")));
  if (!acts) return [];
  const end = args.findIndex((word) => /^[-(!]/.test(word) && !/^-[HLP]$/.test(word));
  return args.slice(0, end === -1 ? args.length : end).filter((word) => !word.startsWith("-"));
}

const REMOVERS = new Set(["rm", "rmdir", "unlink", "mv"]);

// The words each command writes, from the words after its name.
const WRITERS = {
  tee: everyOperand([]),
  rm: everyOperand([]),
  rmdir: everyOperand([]),
  unlink: everyOperand([]),
  shred: everyOperand(["-n", "-s"]),
  touch: everyOperand(["-r", "-d", "-t", "-A"]),
  mkdir: everyOperand(["-m"]),
  truncate: everyOperand(["-s", "-r"]),
  chmod: (args) => operandsOf(args).slice(1),
  chown: (args) => operandsOf(args).slice(1),
  chgrp: (args) => operandsOf(args).slice(1),
  cp: (args) => copyWrites(args),
  install: (args) => (args.includes("-d") ? operandsOf(args, ["-m", "-o", "-g"]) : copyWrites(args, { valued: ["-m", "-o", "-g"] })),
  mv: (args) => copyWrites(args, { from: true }),
  ln: (args) => (operandsOf(args, ["-t", "--target-directory"]).length === 1 && targetDirectory(args) === undefined ? [basename(operandsOf(args)[0])] : copyWrites(args)),
  rsync: (args) => {
    const operands = operandsOf(args, ["-e", "--rsh", "--exclude", "--include", "--exclude-from", "--include-from", "--files-from", "-f", "--filter"]);
    if (operands.length < 2) return [];
    const sources = args.includes("--remove-source-files") ? operands.slice(0, -1) : [];
    return [operands.at(-1), ...sources].filter((word) => !/^[\w.@-]+:/.test(word));
  },
  dd: (args) => args.filter((word) => word.startsWith("of=")).map((word) => word.slice(3)),
  sed: editedFiles,
  gsed: editedFiles,
  perl: perlFiles,
  find: findWrites,
};

const writtenWords = ([name, ...args]) => (Object.hasOwn(WRITERS, basename(name)) ? WRITERS[basename(name)](args) : []);

const changesDirectory = (run) => run[0] === "cd" || run[0] === "pushd";

function directoryAfter(run, dir) {
  const operand = run.slice(1).find((word) => !(word.startsWith("-") && word.length > 1)) ?? "~";
  if (operand === "-" || EXPANDS.test(operand.replace(HOME_PREFIX, ""))) return null;
  return writtenPath(operand, dir);
}

// Programs whose words do not show what they write: an interpreter, a build, xargs, a shell given a script file. pb is not
// one, since it keeps its own records, and a shell's -c string is read like the command itself.
const CODE_RUNNER = /^(?:node(?:js)?|deno|bun|python[\d.]*|pypy\d*|ruby|perl|php|lua|osascript|[gmn]?awk|uvx?|npx|npm|pnpm|yarn|make|xargs|source|\.|(?:ba|z|da|k)?sh)$/;
const READ_RUN = (run) => /^pb(?:\.mjs)?$/.test(basename(run[0] ?? "")) || (/^(?:ba|z|da|k)?sh$/.test(basename(run[0] ?? "")) && run.some((word) => /^-[a-z]*c[a-z]*$/.test(word)));

export const runsUnreadCode = (command) =>
  shellCommands(command).some(({ words, run, scripts }) => (words.slice(0, words.length - run.length + 1).some((word) => CODE_RUNNER.test(basename(word))) && !READ_RUN(run)) || scripts.some(runsUnreadCode));

// Every path the command writes, absolute, as {path, link}: link says the command acts on the name itself, so a symlink
// there is not followed. cwd is where it starts.
export function writtenPaths(command, cwd) {
  const found = [];
  const subshells = [];
  let dir = cwd;
  const add = (word, link = false) => {
    if (typeof word !== "string") {
      // A source copied or moved into a directory lands under its own name.
      const into = writtenPath(word.into, dir);
      if (into !== null && isDirectory(into)) found.push({ path: join(into, basename(word.source)), link: false });
      return;
    }
    const path = writtenPath(word, dir);
    // A trailing slash names what a link points to.
    if (path !== null) found.push({ path, link: link && !word.endsWith("/") });
  };
  for (const { run, redirects, opens, closes, scripts } of shellCommands(command)) {
    if (opens) subshells.push(dir);
    redirects.forEach((word) => add(word));
    if (run.length > 0) {
      const removes = REMOVERS.has(basename(run[0]));
      writtenWords(run).forEach((word) => add(word, removes));
    }
    scripts.forEach((script) => found.push(...writtenPaths(script, dir ?? cwd)));
    if (run.length > 0 && changesDirectory(run)) dir = directoryAfter(run, dir);
    if (closes && subshells.length > 0) dir = subshells.pop();
  }
  return found;
}
