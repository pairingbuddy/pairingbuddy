// A verb that takes free text or a structured value takes it from a file too, or from stdin with `-`. The Bash guard refuses
// a pb call with $ { \ ? * [ the shell could rewrite (shared-node/shell-calls.mjs disguisesPb), so a JSON list of objects, a
// glob or a quote cannot ride inline; the session writes the text with the Write tool and names the file. Node built-ins only.
import { isAbsolute, relative, resolve } from "node:path";

// Where the session writes such a file: run/ ignores itself, and the gate lets the Write tools reach this one folder of it.
export const INPUT_DIR = ".pairingbuddy/run/input";
export const STDIN = "-";

// Each verb's file flags, and what each stands for: the inline flag whose words the file holds, or null for the positional
// value it takes the place of.
export const FILE_FORMS = {
  "config propose": { "--value-file": null, "--reason-file": "--reason" },
  "question add": { "--text-file": "--text" },
  "final-check": { "--note-file": "--note" },
  "guidance record": { "--doubt-file": "--doubt" },
};

export class TextInputRefused extends Error {}

const insideRoot = (root, path) => {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

// The text a file form names, with one line ending dropped, as the Write tool leaves it.
function textOf(flag, spec, { cwd, root, readFile, readStdin }) {
  if (spec === STDIN) {
    const text = String(readStdin()).replace(/\r?\n$/, "");
    if (text === "") throw new TextInputRefused(`${flag} - read nothing: stdin is empty`);
    return text;
  }
  const path = resolve(cwd, spec);
  if (!insideRoot(root, path)) throw new TextInputRefused(`${flag} ${spec} is outside the repo: write it under ${INPUT_DIR}/`);
  let text;
  try {
    text = String(readFile(path)).replace(/\r?\n$/, "");
  } catch {
    throw new TextInputRefused(`${flag} ${spec} cannot be read: write it under ${INPUT_DIR}/ with the Write tool first`);
  }
  if (text.trim() === "") throw new TextInputRefused(`${flag} ${spec} is empty`);
  return text;
}

// The verb's words with each file form read: `--x-file <path|->` becomes the inline flag and the file's text as one word,
// or the text alone where it stands for a positional value. Throws TextInputRefused.
export function withFileForms(verb, args, io) {
  const forms = FILE_FORMS[verb];
  if (forms === undefined) return args;
  const out = [];
  let stdinUsed = false;
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (!Object.hasOwn(forms, flag)) {
      out.push(flag);
      continue;
    }
    const spec = args[i + 1];
    if (spec === undefined || spec === "") throw new TextInputRefused(`${flag} needs a path inside the repo, or - for stdin`);
    if (spec === STDIN) {
      if (stdinUsed) throw new TextInputRefused("only one file form may read stdin (-) in a call");
      stdinUsed = true;
    }
    const text = textOf(flag, spec, io);
    out.push(...(forms[flag] === null ? [text] : [forms[flag], text]));
    i += 1;
  }
  return out;
}

// The pb config propose step pb suggests for a value it worked out: the value inline in single quotes, or, when it holds a
// single quote no single-quoted word can carry, a file the session writes first. The reason is pb's own words, quote-free.
export function proposeLine({ file, key, value, reason }) {
  const json = JSON.stringify(value);
  if (!json.includes("'")) return `pb config propose ${file} ${key} '${json}' --reason '${reason}'`;
  const path = `${INPUT_DIR}/${key}.json`;
  return `write ${json} with the Write tool to ${path}, then run pb config propose ${file} ${key} --value-file ${path} --reason '${reason}'`;
}

const formsLine = (verb) => Object.keys(FILE_FORMS[verb]).map((flag) => `${flag} <path>`).join(" and ");

// The Bash guard's refusal of a pb call the shell could rewrite: the rule, then the form to use instead, the verb's own when
// it has one, else every verb's.
export function literalWordsDenial(verb) {
  const rule = "pb takes literal words: nothing a shell expands ($, a backtick, {, a backslash, ?, *, [) may follow its name, xargs may not feed it, and pb.mjs takes no other letter case.";
  const write = `write the text with the Write tool to a file under ${INPUT_DIR}/ and pass the file`;
  const instead = Object.hasOwn(FILE_FORMS, verb)
    ? `For free text or a structured value (a JSON list, a glob, a quote), ${write}: pb ${verb} ${formsLine(verb)}, or - in place of <path> to read stdin.`
    : `A verb's free text or structured value goes in a file: ${write} with ${Object.keys(FILE_FORMS).map((name) => `pb ${name} ${formsLine(name)}`).join("; ")}, or - in place of <path> to read stdin.`;
  return `${rule} ${instead} A value with no single quote inside may also go in single quotes: the shell leaves it as typed.`;
}
