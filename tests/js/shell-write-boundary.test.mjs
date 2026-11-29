// Shell writes and the repo boundary: a redirect or a file command that lands in another repo's checkout is denied like
// a Write tool call, reads are left alone, and folders the human allowed take writes.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { bashBoundaryDenial, homeRepoOf } from "../../shared-node/repo-boundary.mjs";
import { fakeRepo, scratchDir } from "./d17-repos.mjs";

const originConfig = (url) => `[remote "origin"]\n\turl = ${url}\n`;
const homeRepo = () => fakeRepo({ config: originConfig("git@github.com:acme/private-app.git") });
const otherRepo = () => fakeRepo({ config: originConfig("https://github.com/acme/open-tool.git") });
const denialAt = (home) => (command, cwd = home) => bashBoundaryDenial({ command, cwd, home: homeRepoOf(home) });

describe("shell redirects", () => {
  test("into another repo are denied: >, >>, a heredoc, &> and after cd", () => {
    const other = otherRepo();
    const denial = denialAt(homeRepo());
    const commands = [`echo x > ${other}/a.txt`, `echo x >> ${other}/a.txt`, `cat >> "${other}/a.txt" <<'EOF'\nbody\nEOF`, `npm test &> ${other}/log`, `cd ${other} && echo x > a.txt`, `cd ${other}/sub\nprintf x >| ../a.txt`, `bash -c 'echo x > ${other}/a.txt'`];
    for (const command of commands) assert.match(denial(command) ?? "", /acme\/open-tool.*only the human/s, command);
  });
});

describe("file commands", () => {
  test("that write in another repo are denied, whatever the command", () => {
    const other = otherRepo();
    const denial = denialAt(homeRepo());
    const commands = [
      `echo x | tee -a ${other}/a.txt`, `cp a.txt ${other}/sub/`, `cp -r a ${other}`, `cp -t ${other}/sub a b`, `mv ${other}/sub/a.txt ./a.txt`, `mv a.txt ${other}/a.txt`,
      `rm -f ${other}/a.txt`, `rm -rf ${other}`, `rmdir ${other}/sub`, `sed -i '' 's/a/b/' ${other}/a.txt`, `sed -i.bak -e 's/a/b/' ${other}/a.txt`, `perl -pi -e 's/a/b/' ${other}/a.txt`,
      `rsync -av src/ ${other}/sub/`, `ln -s /etc/hosts ${other}/link`, `touch ${other}/a.txt`, `mkdir -p ${other}/new`, `dd if=a of=${other}/a.bin bs=1`, `truncate -s 0 ${other}/a.txt`,
      `chmod +x ${other}/a.sh`, `install -m 755 a ${other}/sub`, `find ${other} -name '*.tmp' -delete`, `cd ${other} && rm a.txt`, `cd ${other} && touch ./a`, `sudo rm ${other}/a`, `rm ${other}/sub/*.js`,
    ];
    for (const command of commands) assert.match(denial(command) ?? "", /acme\/open-tool/, command);
  });
});

describe("what stays allowed", () => {
  test("reading another repo, copying out of it, and paths that only look like writes", () => {
    const other = otherRepo();
    const home = homeRepo();
    const denial = denialAt(home);
    const commands = [
      `cat ${other}/a.txt`, `grep -r x ${other} > found.txt`, `cp ${other}/a.txt .`, `rsync -a ${other}/sub/ ./copy/`, `sed -n 1,5p ${other}/a.txt`, `sed 's/a/b/' ${other}/a.txt > local.txt`,
      `find ${other} -name '*.js'`, `diff <(cat ${other}/a) <(cat b)`, `(cd ${other} && cat a.txt) > local.txt`, `x=$(cd ${other} && cat a); echo "$x" > local.txt`,
      `ls ${other} 2>&1 | tee /dev/null`, `ls ${other} >/dev/null 2>&1`, `ls ${other} >&2`, `echo "a > ${other}/x"`, `git -C ${other} log > log.txt`, `cd ${other} && cat a > "$OUT/a"`,
    ];
    for (const command of commands) assert.equal(denial(command), null, command);
  });

  test("temp folders, scratch repos with no remote, caches and folders in no repo take writes", () => {
    const scratch = fakeRepo();
    const plain = scratchDir("pb-plain-");
    const denial = denialAt(homeRepo());
    const commands = [`echo x > ${scratch}/a`, `rm -rf ${scratch}/sub`, `mkdir -p ${plain}/a && touch ${plain}/a/b`, `echo x > "$TMPDIR/a"`, `npm ci --cache ~/.npm > ~/.npm/_logs/x.log`, `rm -rf ~/.cache/tool`, `touch ~/Library/Caches/x`];
    for (const command of commands) assert.equal(denial(command), null, command);
  });
});
