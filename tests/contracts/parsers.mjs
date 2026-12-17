// Parsers for extracting references from skill markdown files.

// Remove fenced and indented code blocks from markdown content, so a code example is never mistaken for a bare reference.
export function removeCodeBlocks(content) {
  // Fenced code blocks (``` ... ```).
  const unfenced = content.replace(/```[\s\S]*?```/g, "");

  // Indented code blocks (4 spaces or 1 tab at line start), only when preceded by a blank line (standard markdown).
  const result = [];
  let inIndentedBlock = false;
  let prevBlank = true;

  for (const line of unfenced.split("\n")) {
    const isIndented = line.startsWith("    ") || line.startsWith("\t");
    const isBlank = line.trim() === "";

    if (isIndented && prevBlank) {
      inIndentedBlock = true;
    } else if (!isIndented && !isBlank) {
      inIndentedBlock = false;
    }

    if (!inIndentedBlock) result.push(line);

    prevBlank = isBlank;
  }

  return result.join("\n");
}

// Markdown links as [text, path] pairs, from [text](path) patterns.
export function extractMarkdownLinks(content) {
  return [...content.matchAll(/\[([^\]]*)\]\(([^)]+)\)/g)].map((match) => [match[1], match[2]]);
}

// A path is a local file reference unless it is a URL, an anchor or an absolute path.
function isLocalFileReference(path) {
  if (["http://", "https://", "mailto://", "//"].some((prefix) => path.startsWith(prefix))) return false;
  if (path.startsWith("#")) return false;
  return !path.startsWith("/");
}

// Unique local file paths from markdown links, sorted.
export function extractFileReferences(content) {
  const references = new Set();
  for (const [, path] of extractMarkdownLinks(content)) {
    if (isLocalFileReference(path)) references.add(path);
  }
  return [...references].sort();
}

// File and URL references that do not use markdown link syntax: all references should use [text](path).
export function findBareReferences(content) {
  const contentNoCode = removeCodeBlocks(content);
  const bareRefs = [];

  // Pattern 1: bare backtick paths with a directory separator, such as `modules/foo.md`.
  for (const match of contentNoCode.matchAll(/`([a-zA-Z0-9_\-./]+\.[a-zA-Z]+)`/g)) {
    const path = match[1];
    const start = match.index;
    // Preceded by ]( means it is part of a link.
    if (start >= 2 && contentNoCode.slice(start - 2, start) === "](") continue;
    // Runtime state file references (.pairingbuddy/ directory) are not skill references.
    if (path.startsWith(".pairingbuddy/")) continue;
    if (path.includes("/")) bareRefs.push(`\`${path}\``);
  }

  // Pattern 2: bare URLs, the ones not inside a markdown link.
  const markdownLinkUrls = new Set(extractMarkdownLinks(contentNoCode).map(([, path]) => path));
  for (const match of contentNoCode.matchAll(/https?:\/\/[^\s)\]<>]+/g)) {
    const url = match[0];
    if (markdownLinkUrls.has(url)) continue;
    const start = match.index;
    if (start >= 2 && contentNoCode[start - 1] === "(" && contentNoCode[start - 2] === "]") continue;
    bareRefs.push(url);
  }

  // Pattern 3: "Read path/to/file" without a markdown link, only for paths WITH a directory separator.
  const readPattern = /\b[Rr]ead\s+(?!\[)([a-zA-Z0-9_\-./]+\/[a-zA-Z0-9_\-./]+\.[a-zA-Z]+)/g;
  for (const match of contentNoCode.matchAll(readPattern)) {
    const path = match[1];
    if (path.startsWith(".pairingbuddy/")) continue;
    bareRefs.push(`Read ${path}`);
  }

  return bareRefs;
}

// Skill references from SKILL.md content, as [plugin_name, skill_name] pairs: @plugin-name:skill-name patterns.
export function extractSkillReferences(content) {
  return [...content.matchAll(/@([\p{L}\p{N}_-]+):([\p{L}\p{N}_-]+)/gu)].map((match) => [match[1], match[2]]);
}
