// Auto mode: no human answers in this session, so pb keeps going as far as it can and never waits on a person. The one
// definition (principle 5): Claude Code's auto permission mode, the auto gate policy, claude -p, or a Solo run. A hook
// passes the session's permission_mode; the gate hook records the verdict on the ledger (gate-rules.mjs observedPolicy),
// and the CLI reads only that (autoRunOf); with no run open, the hooks' session-level record (session-mode.mjs autoNow,
// the CLI's one reader of both). Outside auto mode a stop is fine: Claude Code asks the human anyway.
export const POLICY_ENV = "PAIRINGBUDDY_GATE_POLICY";

export const isAutoMode = (mode, env = process.env) =>
  mode === "auto" || env[POLICY_ENV] === "auto" || env.CLAUDE_CODE_ENTRYPOINT === "sdk-cli" || env.PAIRINGBUDDY_SOLO === "true";

// The CLI never sees the session's permission mode, and an env var set on a Bash call is no one's word: it reads the
// verdict the gate hook recorded on the run's ledger. session: the session's own record, which rules where the mod reads it.
export const autoRunOf = (ledger, session) => (session ? session.auto === true : ledger?.policy?.mode === "auto");
