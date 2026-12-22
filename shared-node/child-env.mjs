// What pb keeps to itself when it runs a command for the project (a test runner, a lint command). pb tells its own job
// where to write its exit code (PB_JOB_DONE), a caller how long to wait (PB_JOB_WAIT_MS), and a session switches pb's
// gates (PAIRINGBUDDY_*); node --test hands a child its report channel (NODE_TEST_CONTEXT); a git hook points git at its
// repo (GIT_DIR and its kin); a hook points at the installed plugin (CLAUDE_PLUGIN_ROOT). A project's tests that start pb, node --test or git would act on pb's settings, not their
// own: a nested pb wrote the real job's done file (T11w, 2026-12-12). Node built-ins only.
export const PRIVATE_ENV = Object.freeze({
  names: Object.freeze([
    "PB_JOB_DONE", "PB_JOB_WAIT_MS", "NODE_TEST_CONTEXT", "CLAUDE_PLUGIN_ROOT",
    "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_QUARANTINE_PATH", "GIT_NAMESPACE",
  ]),
  prefixes: Object.freeze(["PAIRINGBUDDY_"]),
});

export const isPrivateEnv = (name) => PRIVATE_ENV.names.includes(name) || PRIVATE_ENV.prefixes.some((prefix) => name.startsWith(prefix));

// The environment a project command runs with: the caller's, less what is pb's own.
export const projectEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => !isPrivateEnv(name)));
