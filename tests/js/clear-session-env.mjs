// A run inside a Claude Code session inherits the installed plugin's root, which would make this checkout's gate match
// that copy's CLI, and variables that tell pb no human answers. A test that needs one of these sets it itself.
// isolated-tmpdir.mjs and pb-in-process.mjs load this, so a file run directly with `node --test` is cleared too.
for (const name of ["CLAUDE_PLUGIN_ROOT", "CLAUDE_CODE_ENTRYPOINT", "PAIRINGBUDDY_GATE_POLICY", "PAIRINGBUDDY_SOLO"]) delete process.env[name];
