// A merged unit and one `pb unit cleanup` run on it through the gh shim, for the CLI-level tests of remote clean-up, the
// stacked retarget and the tracker convention.
import { pbWithEnv } from "./cli-repo-fixture.mjs";
import { installGhShim, viewEnv } from "./gh-shim-fixture.mjs";
import { git } from "./publish-fixture.mjs";
import { publishRun, setGitConfig } from "./publishable-unit-fixture.mjs";

// cleanup is the git-config cleanup section; hostDeletes is what the host says about deleting head branches on merge;
// childPrs is a function of the unit's branch giving the open PRs the host lists as stacked on it; failGh is a GH_SHIM_FAIL subcommand prefix. The unit's
// branch is pushed first, so there is a remote branch to keep or delete.
export function cleanUpMergedUnit({ cleanup, hostDeletes = false, childPrs = () => [], failGh } = {}) {
  const { repo, branch } = publishRun({ approve: false });
  git({ dir: repo.rootDir }, "push", "-q", "origin", branch);
  if (cleanup !== undefined) setGitConfig(repo, { cleanup });
  const gh = installGhShim();
  const env = gh.env({
    ...viewEnv({ head: branch, base: "main", state: "MERGED", mergeCommit: { oid: "squash123" } }),
    GH_SHIM_DELETE_BRANCH_ON_MERGE: String(hostDeletes),
    GH_SHIM_PR_LIST: JSON.stringify(childPrs(branch)),
    ...(failGh === undefined ? {} : { GH_SHIM_FAIL: failGh }),
  });
  const result = pbWithEnv(repo, env, "unit", "cleanup");
  return { repo, branch, gh, result, out: result.stdout.trim().startsWith("{") ? JSON.parse(result.stdout) : null };
}
