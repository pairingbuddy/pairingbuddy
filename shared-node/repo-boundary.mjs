// The repo boundary: a session pb works in stays in its home repo. A push to another repo's URL, a gh call that writes to
// another repo, and any write or git change inside another repo's checkout are the human's alone. Hooks never call git, so
// every fact here comes from plain files. Node built-ins only.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { allowedFolders, isInside } from "./allowed-folders.mjs";
import { callRepo, ghParts, gitVerb, readsOnly, recognizes } from "./d17.mjs";
import { commonDirectory, configValue, currentBranch, findRepo, remoteUrl } from "./git-files.mjs";
import { redacted, scanText } from "./leak-scan.mjs";
import { toolCalls } from "./shell-calls.mjs";
import { writtenPaths } from "./shell-writes.mjs";
import { shellWord } from "./shell-word.mjs";

// host/owner/name in lower case, from any URL form git and gh take, or a bare owner/name (GitHub's). null for a local path.
export function repoSlug(url) {
  const text = url.trim().replace(/\/+$/, "").replace(/\.git$/i, "");
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(text);
  const full = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(text);
  const bare = /^([\w-][\w.-]*\/[\w.-]+)$/.exec(text);
  const [host, path] = scp !== null ? [scp[1], scp[2]] : full !== null ? [full[1], full[2]] : bare !== null ? ["github.com", bare[1]] : [null, null];
  return host === null ? null : `${host}/${path}`.toLowerCase();
}

// A repo's identity: its slug, or the absolute path of a local one.
// A bare owner/name is gh's form only: to git it is a path.
const isNetworkUrl = (url) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^file:/i.test(url)) || /^[\w.-]+@[\w.-]+:/.test(url);
export const identityOf = (url, baseDir) => (isNetworkUrl(url) ? repoSlug(url) : resolve(baseDir, url.replace(/^file:\/\//i, "")));

export const HOME_REPO_FILE = "home-repo.json";
const CLI_PATH = fileURLToPath(new URL("../cli/pb.mjs", import.meta.url));

function recordedSlug(root) {
  try {
    const { slug } = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", HOME_REPO_FILE), "utf8"));
    return typeof slug === "string" && slug !== "" ? slug : null;
  } catch {
    return null;
  }
}

// The run's home repo: the slug pb unit open recorded (origin can be changed after it), else origin's (a local origin's
// absolute path); and the git common
// directory every linked worktree of it shares. slug is null when neither names a repo.
export function homeRepoOf(root) {
  const repo = findRepo(root);
  const gitDir = repo?.gitDir ?? null;
  const origin = remoteUrl(gitDir, "origin");
  return { slug: recordedSlug(root) ?? (origin === null ? null : identityOf(origin, repo.top)), common: gitDir === null ? null : commonDirectory(gitDir) };
}

export const crossRepo = (what, target, home) =>
  `${what} reaches ${target}, which is not this run's home repo ${home.slug ?? "(unknown)"}. A Pairing Buddy session never writes to, pushes to or files anything in another repo, so the call is denied: only the human can do a cross-repo action, by running it themselves.`;

// Options of git push that take the next word.
const PUSH_VALUE = new Set(["-o", "--push-option", "--receive-pack", "--exec", "--repo"]);

// The remote word a push names: --repo, else its first operand, else the one git picks for the branch (pushRemote,
// remote.pushDefault, the branch's remote), else origin.
function pushRemote(tail, gitDir) {
  const operands = [];
  for (let i = 0; i < tail.length; i += 1) {
    const word = tail[i];
    if (word.startsWith("--repo=")) return word.slice("--repo=".length);
    if (word === "--repo") return tail[i + 1];
    if (PUSH_VALUE.has(word)) i += 1;
    else if (!word.startsWith("-")) operands.push(word);
  }
  if (operands.length > 0) return operands[0];
  const branch = currentBranch(gitDir);
  const byBranch = (key) => (branch === null ? null : configValue(gitDir, "branch", branch, key));
  return byBranch("pushremote") ?? configValue(gitDir, "remote", null, "pushdefault") ?? byBranch("remote") ?? "origin";
}

// Where a push goes, as an identity, or null when it cannot be read.
function pushTarget(call, cwd) {
  const found = callRepo(call, cwd);
  if (found === null || found.repo === null) return null;
  const { tail } = gitVerb(call.rest, call.before);
  const remote = pushRemote(tail, found.repo.gitDir);
  if (remote === undefined || /[$`{]/.test(remote)) return null;
  const url = /[:/]/.test(remote) ? remote : remoteUrl(found.repo.gitDir, remote);
  return url === null ? null : identityOf(url, found.dir);
}

// gh calls that make a repo or a gist, which belong to no run.
const GH_NEW_PLACES = { gist: ["create", "new", "edit", "delete", "rename", "clone"], repo: ["create", "new", "fork", "delete", "rename", "archive", "unarchive"] };

const GITHUB_URL = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)/i;
const API_PATH = /^\/?repos\/([\w.-]+\/[\w.-]+)/;

// Every repo a gh call names: -R/--repo, a github.com URL, an api path under repos/.
function ghNamedRepos(rest) {
  const named = [];
  rest.forEach((word, i) => {
    if (word === "-R" || word === "--repo") named.push(rest[i + 1]);
    else if (word.startsWith("--repo=")) named.push(word.slice("--repo=".length));
    else if (word.startsWith("-R") && word.length > 2) named.push(word.slice(2));
    else if (GITHUB_URL.test(word)) named.push(GITHUB_URL.exec(word)[1]);
    else if (API_PATH.test(word)) named.push(API_PATH.exec(word)[1]);
  });
  return named.filter((word) => word !== undefined).map((word) => repoSlug(word) ?? word);
}

// The repo a gh call with none named acts on: the one its directory is in.
function ghImplicitRepo(call, cwd) {
  const found = callRepo(call, cwd);
  const origin = found?.repo?.gitDir == null ? null : remoteUrl(found.repo.gitDir, "origin");
  return origin === null ? null : identityOf(origin, found.repo.top);
}

function ghDenial(call, cwd, home) {
  const { group, sub } = ghParts(call.rest);
  if (GH_NEW_PLACES[group]?.includes(sub)) return crossRepo(`gh ${group} ${sub}`, `a new ${group}`, home);
  if (readsOnly(call)) return null;
  const named = ghNamedRepos(call.rest);
  const targets = named.length > 0 ? named : [ghImplicitRepo(call, cwd)].filter((target) => target !== null);
  const foreign = targets.find((target) => target !== home.slug);
  return foreign === undefined ? null : crossRepo(`gh ${[group, sub].filter(Boolean).join(" ")}`, foreign, home);
}

// The identity of the repo a found repo is, when it is not the home repo, else null. A linked worktree of the home repo
// shares its common directory, and another clone of it has the same origin: neither is foreign.
function foreignIdentity(repo, home) {
  if (repo === null || repo.gitDir === null) return null;
  if (home.common !== null && commonDirectory(repo.gitDir) === home.common) return null;
  const origin = remoteUrl(repo.gitDir, "origin");
  const identity = origin === null ? repo.top : identityOf(origin, repo.top);
  return identity === home.slug ? null : identity;
}

const isDirectory = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

function realOrSame(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

// Devices and package managers' caches hold no one's code: writing there is never a write into another repo.
const CACHES = [".cache", ".npm", ".pnpm-store", ".yarn/cache", ".cargo/registry", ".cargo/git", ".m2/repository", ".gradle/caches", "Library/pnpm", ".local/share/pnpm", "go/pkg/mod", "Library/Caches"];
const isDeviceOrCache = (target) => isInside(target, "/dev") || CACHES.some((cache) => isInside(target, join(realOrSame(homedir()), cache)));

// A repo under a temp folder with no origin is something the session made to work in: it is no one's checkout.
function isScratchRepo(repo) {
  const temps = [tmpdir(), "/tmp", "/var/folders"].map(realOrSame);
  return remoteUrl(repo.gitDir, "origin") === null && temps.some((temp) => isInside(repo.top, temp));
}

// A repo's own .git holds its remotes and hooks, so no allowed folder opens it.
const inGitDirectory = (path) => path.split("/").some((part) => part.toLowerCase() === ".git");

const allowHint = (folder) =>
  ` If the session should write to that folder (notes, say), only the human can allow it, by typing this at the prompt: !pb human allow-folder add ${shellWord(folder)} (pb's full path is: node ${shellWord(CLI_PATH)}).`;

// The reason to deny a write to these paths, or null: none may land in another repo's checkout, unless the human allowed
// a folder that holds it.
export function writeBoundaryDenial(targets, home) {
  const allowed = allowedFolders();
  for (const target of targets) {
    if (isDeviceOrCache(target)) continue;
    if (!inGitDirectory(target) && allowed.some((folder) => isInside(target, folder))) continue;
    const repo = findRepo(isDirectory(target) ? target : dirname(target));
    const foreign = repo?.gitDir != null && isScratchRepo(repo) ? null : foreignIdentity(repo, home);
    if (foreign !== null) return `${crossRepo(`Writing ${target}`, foreign, home)}${inGitDirectory(target) ? "" : allowHint(repo.top)}`;
  }
  return null;
}

// The real path of the deepest part that exists, with the rest as written.
function realWithMissing(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return dirname(path) === path ? path : join(realWithMissing(dirname(path)), basename(path));
  }
}

// Where a written path lands. Removing or moving a link changes the link, not what it points to.
function canonicalWrite({ path, link }, canonical) {
  try {
    return link ? join(canonical(dirname(path)), basename(path)) : canonical(path);
  } catch {
    return path;
  }
}

// git remote add|set-url with a URL of another repo: a later push to that remote would leave the home repo.
function remoteChangeDenial(call, cwd, home) {
  const { verb, tail } = gitVerb(call.rest, call.before);
  const words = tail.filter((word) => !word.startsWith("-"));
  if (verb !== "remote" || !["add", "set-url"].includes(words[0])) return null;
  const url = words.at(-1);
  if (url === undefined || words.length < 3) return null;
  const found = callRepo(call, cwd);
  const target = identityOf(url, found?.dir ?? cwd);
  return target === home.slug ? null : crossRepo(`git remote ${words[0]}`, target, home);
}

// A git call that changes anything, run in another repo's checkout. A fetch sends nothing out and touches no file there.
function gitElsewhereDenial(call, cwd, home) {
  if (readsOnly(call) || gitVerb(call.rest, call.before).verb === "fetch") return null;
  const found = callRepo(call, cwd);
  const foreign = found === null ? null : foreignIdentity(found.repo, home);
  return foreign === null ? null : crossRepo(`git ${gitVerb(call.rest, call.before).verb ?? ""}`.trim(), foreign, home);
}

// The reason to deny this Bash command, or null. home is homeRepoOf the run's root.
export function bashBoundaryDenial({ command, cwd, home, canonical = realWithMissing }) {
  const written = writeBoundaryDenial(writtenPaths(command, cwd).map((write) => canonicalWrite(write, canonical)), home);
  if (written !== null) return written;
  for (const call of toolCalls(command, ["git", "gh"], recognizes)) {
    if (call.name === "git" && gitVerb(call.rest, call.before).verb === "push") {
      const target = pushTarget(call, cwd);
      if (target !== home.slug) return crossRepo("git push", target ?? "a remote that cannot be read", home);
    } else if (call.name === "git") {
      const reason = remoteChangeDenial(call, cwd, home) ?? gitElsewhereDenial(call, cwd, home);
      if (reason !== null) return reason;
    }
    if (call.name === "gh") {
      const reason = ghDenial(call, cwd, home);
      if (reason !== null) return reason;
    }
  }
  return null;
}

// ---------- text a gh call sends out ----------

// gh verbs whose words are posted: a title, a body, a comment, release notes.
const GH_POSTS = { pr: ["create", "edit", "comment", "review"], issue: ["create", "edit", "comment"], release: ["create", "edit"] };
const TEXT_FLAGS = new Set(["-t", "--title", "-b", "--body", "-n", "--notes"]);
const FILE_FLAGS = new Set(["-F", "--body-file", "--notes-file"]);

function flagValues(rest, flags) {
  const values = [];
  rest.forEach((word, i) => {
    const [name, glued] = word.startsWith("--") && word.includes("=") ? [word.slice(0, word.indexOf("=")), word.slice(word.indexOf("=") + 1)] : [word, undefined];
    if (flags.has(name)) values.push(glued ?? rest[i + 1]);
  });
  return values.filter((value) => value !== undefined);
}

function readOrEmpty(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

// The leak findings in what one gh call posts, its body files' contents included.
function postedFindings(call, cwd, options) {
  const { group, sub } = ghParts(call.rest);
  if (!GH_POSTS[group]?.includes(sub)) return [];
  const dir = call.cd === undefined ? cwd : resolve(cwd, call.cd);
  const files = flagValues(call.rest, FILE_FLAGS).filter((path) => path !== "-").map((path) => readOrEmpty(resolve(dir, path)));
  return scanText([...flagValues(call.rest, TEXT_FLAGS), ...files].join("\n"), options);
}

// The author's own addresses: user.email in the repo's config and in the global git config files.
export function authorEmails(root) {
  const gitDir = findRepo(root)?.gitDir ?? null;
  const global = [join(homedir(), ".gitconfig"), join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "git", "config")];
  const fromFiles = global.map((path) => /^\s*email\s*=\s*(\S+)\s*$/im.exec(readOrEmpty(path))?.[1]);
  return [configValue(gitDir, "user", null, "email"), ...fromFiles].filter((address) => typeof address === "string" && address !== "");
}

export const leakList = (findings) => findings.map((finding) => `${finding.kind} ${redacted(finding)}`).join("; ");

// The reason to deny a gh call whose posted text holds a secret or personal data, or null. Only the human can send it.
export function outgoingTextDenial({ command, cwd, allowedEmails = [] }) {
  for (const call of toolCalls(command, ["gh"], recognizes)) {
    const findings = postedFindings(call, cwd, { allowedEmails });
    if (findings.length > 0) {
      return `This gh call would post what looks like a secret or personal data: ${leakList(findings)}. Nothing that leaves the machine may carry one, so the call is denied. Take it out and try again; if it is a false alarm, only the human can send it, by running it themselves.`;
    }
  }
  return null;
}

// ---------- a comment posted as the human ----------

// gh verbs that post a comment or review under the human's account.
const GH_COMMENTS = { pr: ["comment", "review"], issue: ["comment"] };

const POSTED_UNSEEN = (what) =>
  `This ${what} would post on GitHub under the human's account, and no one has seen what it sends. pb posts only what the human approved at a gate question that showed its exact text, so the call is denied. Show the human the text; only the human can post it, by running the call themselves.`;

const API_FIELD_FLAGS = new Set(["-f", "-F", "--field", "--raw-field"]);

// The values of a gh api call's fields, each as name=value.
function apiFields(after) {
  return after.flatMap((word, i) => {
    if (API_FIELD_FLAGS.has(word)) return after[i + 1] === undefined ? [] : [after[i + 1]];
    const glued = /^(--field|--raw-field)=(.*)$/.exec(word) ?? /^(-[fF])(.+)$/.exec(word);
    return glued === null ? [] : [glued[2]];
  });
}

// A gh api graphql call that only reads: no --input, and every query field is readable text that holds no mutation.
function graphqlReadsOnly(after) {
  if (after.some((word) => word === "--input" || word.startsWith("--input="))) return false;
  const queries = apiFields(after).filter((field) => field.startsWith("query="));
  return queries.every((field) => {
    const text = field.slice("query=".length);
    return !text.startsWith("@") && !/[$`]/.test(text) && !/\bmutation\b/i.test(text);
  });
}

// gh verbs that always post text, and the ones that post text only with these flags.
const GH_ALWAYS_POSTS = { issue: ["create"], pr: ["create"], release: ["create", "edit", "upload"] };
// During a run the D17 rules deny these already, naming pb publish and pb pr refresh as the route.
const D17_PR_WRITES = ["create", "edit"];
const GH_POSTS_WITH = {
  edit: new Set(["-t", "--title", "-b", "--body", "-F", "--body-file"]),
  close: new Set(["-c", "--comment"]),
  reopen: new Set(["-c", "--comment"]),
};
const usesFlag = (words, flags) => words.some((word) => flags.has(word.includes("=") ? word.slice(0, word.indexOf("=")) : word));

// What a session's gh call would post unseen, or null: a comment or review, an issue, a release, a pull request's
// title or body, or a gh api call that writes.
function ghPostUnseen(call, inRun) {
  const { group, sub, after } = ghParts(call.rest);
  const what = `gh ${group} ${sub}`;
  if (inRun && group === "pr" && D17_PR_WRITES.includes(sub)) return null;
  if (GH_COMMENTS[group]?.includes(sub) || GH_ALWAYS_POSTS[group]?.includes(sub)) return what;
  if (["issue", "pr"].includes(group) && Object.hasOwn(GH_POSTS_WITH, sub) && usesFlag(after, GH_POSTS_WITH[sub])) return what;
  if (group !== "api" || readsOnly(call)) return null;
  return after.includes("graphql") && graphqlReadsOnly(after) ? null : "gh api call";
}

// GitHub's API hosts, GitHub Enterprise's /api/ paths included.
const GITHUB_API = /^(?:https?:\/\/)?(?:(?:api|uploads)\.github\.com(?:[/:?]|$)|[\w.-]+\/api\/(?:v3|graphql|uploads)\b)/i;
const CURL_SENDS = /^(?:-d|--data(?:-raw|-binary|-urlencode|-ascii)?|-F|--form(?:-string)?|--json|-T|--upload-file)(?:=|$)/;
const WGET_SENDS = /^--(?:post-data|post-file|body-data|body-file)(?:=|$)/;

// The methods a curl or wget call names: -X/--request (curl), --method (wget), glued or not.
function httpMethods(rest) {
  return rest.flatMap((word, i) => {
    if (["--request", "--method"].includes(word) || /^-[a-zA-Z]*X$/.test(word)) return [rest[i + 1] ?? ""];
    const glued = /^(?:-[a-zA-Z]*X|--request=|--method=)(.+)$/.exec(word);
    return glued === null ? [] : [glued[1]];
  });
}

// True when a curl or wget call sends something to GitHub's API: a body, an upload, or a method other than GET or HEAD.
function httpWritesToGitHub({ name, rest }) {
  if (!rest.some((word) => GITHUB_API.test(word))) return false;
  // curl's short options group (-sd), and -d, -F and -T take their value glued or as the next word.
  const curlShortSends = (word) => /^-[a-zA-Z]+$/.test(word) ? /[dFT]/.test(word.slice(1).split(/[XHoAeuUw]/)[0]) : /^-[dFT]./.test(word);
  const sends = rest.some((word) => (name === "curl" ? CURL_SENDS.test(word) || curlShortSends(word) : WGET_SENDS.test(word)));
  return sends || httpMethods(rest).some((method) => !["GET", "HEAD"].includes(method.toUpperCase()));
}

// The reason to deny a session's call that posts on GitHub, or null. pb posts only after a human answered a gate
// question that showed the exact text; a session's own call has shown it to no one. Which D17 row a git or gh call falls
// under (push, revert, branch change) is another question, d17.mjs tableKinds.
export function commentDenial({ command, inRun = false }) {
  for (const call of toolCalls(command, ["gh"], recognizes)) {
    const what = ghPostUnseen(call, inRun);
    if (what !== null) return POSTED_UNSEEN(what);
  }
  for (const call of toolCalls(command, ["curl", "wget"], () => false)) {
    if (httpWritesToGitHub(call)) return POSTED_UNSEEN(`${call.name} call`);
  }
  return null;
}
