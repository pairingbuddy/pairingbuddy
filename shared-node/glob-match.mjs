// Pure glob matching, the one matcher for config_globs and every runner's file_pattern. A pattern without a slash matches the file name anywhere (like .gitignore);
// one with a slash matches the whole repo-relative path. * stays inside one directory, ** crosses directories, ? is one character.
const escaped = (char) => char.replace(/[.+^${}()|[\]\\]/g, "\\$&");

function toRegExp(pattern) {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*" && pattern[i + 1] === "*") {
      const slash = pattern[i + 2] === "/";
      source += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += escaped(char);
  }
  return new RegExp(`^${source}$`);
}

// {a,b} is either alternative, as a shell and every test runner read it (live, 2026-12-22: `*.test.{ts,tsx}` missed a .ts
// test); a brace with no partner stays literal.
export function alternatives(pattern) {
  const group = /\{([^{}]*,[^{}]*)\}/.exec(pattern);
  if (group === null) return [pattern];
  return group[1].split(",").flatMap((one) => alternatives(pattern.slice(0, group.index) + one + pattern.slice(group.index + group[0].length)));
}

export function matchesGlob(pattern, path) {
  const subject = pattern.includes("/") ? path : path.split("/").at(-1);
  return alternatives(pattern.replace(/^\//, "")).some((one) => toRegExp(one).test(subject));
}

// The files that no glob covers.
export function outsideGlobs(globs, files) {
  return files.filter((file) => !globs.some((glob) => matchesGlob(glob, file)));
}
