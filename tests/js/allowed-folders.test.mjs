// Folders the human allowed: a repo there takes file writes from the editing tools and the shell, while git, gh and the
// repo's own .git stay the human's. The list is user-level and only pb human allow-folder changes it.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { addAllowedFolder, allowListPath, allowedFolders, removeAllowedFolder } from "../../shared-node/allowed-folders.mjs";
import { bashBoundaryDenial, homeRepoOf, writeBoundaryDenial } from "../../shared-node/repo-boundary.mjs";
import { fakeRepo, scratchDir } from "./d17-repos.mjs";

const originConfig = (url) => `[remote "origin"]\n\turl = ${url}\n`;
const homeRepo = () => fakeRepo({ config: originConfig("git@github.com:acme/private-app.git") });
const notesRepo = () => fakeRepo({ config: originConfig("https://github.com/acme/notes.git") });

// Each test gets a home folder and a list of its own.
function userWith() {
  process.env.HOME = scratchDir("pb-home-");
  process.env.XDG_CONFIG_HOME = join(process.env.HOME, ".config");
}

describe("an allowed folder", () => {
  test("takes writes from the tools and the shell, under any spelling of its path", () => {
    userWith();
    const vault = join(process.env.HOME, "My Notes 📥");
    const repo = notesRepo();
    mkdirSync(vault);
    const linked = join(vault, "linked");
    symlinkSync(repo, linked);
    const home = homeRepoOf(homeRepo());
    const shell = (command) => bashBoundaryDenial({ command, cwd: scratchDir("pb-cwd-"), home });
    mkdirSync(join(vault, ".git"));
    writeFileSync(join(vault, ".git", "config"), originConfig("https://github.com/acme/vault.git"));
    assert.match(shell(`echo x >> "${vault}/a.md"`) ?? "", /acme\/vault.*only the human.*\/pb-questions allow /s);
    addAllowedFolder(vault);
    assert.equal(writeBoundaryDenial([join(vault, "a.md")], home), null);
    for (const command of [`cat >> "${vault}/0 INBOX/a.md" <<'EOF'\nx\nEOF`, `echo x > "$HOME/My Notes 📥/a.md"`, "echo x > ~/My\\ Notes\\ 📥/a.md", "touch \"${HOME}/My Notes 📥/b\""]) {
      assert.equal(shell(command), null, command);
    }
    // A link out of the folder leads to a repo nobody allowed.
    assert.match(shell(`echo x > "${linked}/a.md"`) ?? "", /acme\/notes/);
    assert.equal(shell(`rm "${linked}"`), null);
  });

  test("keeps git, gh, remote changes and the repo's own .git for the human", () => {
    userWith();
    const repo = notesRepo();
    addAllowedFolder(repo);
    const home = homeRepoOf(homeRepo());
    const commands = [`git -C ${repo} commit -am x`, `cd ${repo} && git push`, `cd ${repo} && gh issue create -t a -b b`, `git -C ${repo} remote set-url origin https://github.com/acme/other.git`, `echo x >> ${repo}/.git/config`, `cp hook ${repo}/.git/hooks/pre-commit`];
    for (const command of commands) assert.match(bashBoundaryDenial({ command, cwd: scratchDir("pb-cwd-"), home }) ?? "", /only the human/, command);
    assert.match(writeBoundaryDenial([join(repo, ".git", "config")], home) ?? "", /only the human/);
  });

  test("is listed until the human removes it", () => {
    userWith();
    const folder = scratchDir("pb-allow-");
    addAllowedFolder(folder);
    addAllowedFolder(folder);
    assert.deepEqual(allowedFolders(), [folder]);
    assert.equal(allowListPath(), join(process.env.XDG_CONFIG_HOME, "pairingbuddy", "allowed-folders.json"));
    removeAllowedFolder(folder);
    assert.deepEqual(allowedFolders(), []);
  });
});
