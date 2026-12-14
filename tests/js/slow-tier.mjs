// The slow tier (human, 2026-12-13): a whole-run test file imports this module first. Without PB_SLOW=1 the file ends
// here, before any of its tests is registered, so the suite pb runs at each step's commit skips it. The full suite a task
// ends and publishes on sets PB_SLOW=1 through the runner's full_env in .pairingbuddy/test-config.json, and
// tests/js_suite.py lists these files (JS_SLOW_FILES) to leave them out of a run without it. ESM runs an imported
// module's body before the importing file's own, so nothing of the file runs.
if (process.env.PB_SLOW !== "1") {
  console.log("# slow tier: this file runs only on the full suite (PB_SLOW=1)");
  process.exit(0);
}
