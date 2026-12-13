// What every claude -p that pb starts needs on top of the caller's env. A stage runs as a background Workflow and the main
// turn ends while it runs; claude -p waits for background work, but by default stops it 10 minutes after the last turn and
// drops its result (Claude Code docs, headless "Background tasks at exit"). A stage runs 20 to 60 minutes, so the cap is
// lifted: 0 waits with no cap. Node built-ins only.
export const HEADLESS_ENV = Object.freeze({ CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "0" });

// The caller's env with the headless settings over it: a ceiling the caller set is replaced, never kept.
export const headlessEnv = (env = process.env) => ({ ...env, ...HEADLESS_ENV });
