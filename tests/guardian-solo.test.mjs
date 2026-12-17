// Guardian hook Solo mode tests.
//
// Tests for hooks/guardian.mjs - Solo mode constants, environment detection,
// hook registration, interval logic, and content injection.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { runGuardian } from "./helpers/guardian.mjs";
import { REPO_ROOT } from "./helpers/run-hook.mjs";
import { tempDir } from "./helpers/sandbox.mjs";

const HOOKS_JSON_PATH = join(REPO_ROOT, "hooks", "hooks.json");

// Minimum character count for a substantive Solo prompt (vs a short reminder)
const SOLO_PROMPT_MIN_LENGTH = 100;

const SOLO = { PAIRINGBUDDY_SOLO: "true" };
const additionalContext = ({ output }) => output.hookSpecificOutput.additionalContext;

describe("solo interval", () => {
  // The Solo mode injection interval is exactly 120s.
  test("solo does not inject 1s before interval", (t) => {
    const run = runGuardian(tempDir(t), { sessionId: "solo-119s-session", envExtra: SOLO, elapsedMs: 119_000 });

    assert.equal(additionalContext(run), "", "Should not inject at 119s (interval=120s)");
  });

  test("solo injects at exact interval", (t) => {
    const run = runGuardian(tempDir(t), { sessionId: "solo-120s-session", envExtra: SOLO, elapsedMs: 120_000 });

    assert.notEqual(additionalContext(run), "", "Should inject at 120s (interval=120s)");
  });

  test("solo injects 1s after interval", (t) => {
    const run = runGuardian(tempDir(t), { sessionId: "solo-121s-session", envExtra: SOLO, elapsedMs: 121_000 });

    assert.notEqual(additionalContext(run), "", "Should inject at 121s (interval=120s)");
  });
});

describe("hooks json session start", () => {
  // A SessionStart entry exists in hooks.json that invokes guardian.mjs.
  test("session start hook registered", () => {
    const hooksConfig = JSON.parse(readFileSync(HOOKS_JSON_PATH, "utf8"));

    const sessionStartHooks = hooksConfig.hooks?.SessionStart ?? [];
    assert.ok(sessionStartHooks.length > 0, "Expected SessionStart entries in hooks.json");
    const guardianCommands = sessionStartHooks
      .flatMap((entry) => entry.hooks ?? [])
      .map((hook) => hook.command ?? "")
      .filter((command) => command.includes("guardian.mjs"));
    assert.ok(guardianCommands.length > 0, "Expected at least one SessionStart hook to invoke guardian.mjs");
  });
});

describe("interactive interval", () => {
  // The interactive mode injection interval is exactly 240s.
  test("interactive does not inject 1s before interval", (t) => {
    const run = runGuardian(tempDir(t), { sessionId: "interactive-239s-session", elapsedMs: 239_000 });

    assert.equal(additionalContext(run), "", "Should not inject at 239s (interval=240s)");
  });

  test("interactive injects at exact interval", (t) => {
    const run = runGuardian(tempDir(t), { sessionId: "interactive-240s-session", elapsedMs: 240_000 });

    assert.notEqual(additionalContext(run), "", "Should inject at 240s (interval=240s)");
  });

  test("interactive injects 1s after interval", (t) => {
    const run = runGuardian(tempDir(t), { sessionId: "interactive-241s-session", elapsedMs: 241_000 });

    assert.notEqual(additionalContext(run), "", "Should inject at 241s (interval=240s)");
  });
});

describe("solo reminder content", () => {
  const SIX_MINUTES_MS = 6 * 60 * 1000;

  // Solo mode injects REMINDER + SOLO_ADDITIONS: injection occurs, and solo-specific content is returned on top of
  // the base reminder.
  test("solo injection has solo reminder", (t) => {
    const context = additionalContext(
      runGuardian(tempDir(t), { sessionId: "solo-content-session", envExtra: SOLO, elapsedMs: SIX_MINUTES_MS }),
    );

    assert.notEqual(context, "", "Expected hook to inject in solo mode after 6 min");
    // The base REMINDER mentions subagents (interactive workflow constraints)
    assert.ok(context.includes("subagents"), "Expected base REMINDER (mentioning subagents) to be present in Solo injection");
    // SOLO_ADDITIONS appends Solo-specific content
    assert.ok(context.includes("SOLO MODE"), "Expected SOLO_ADDITIONS content ('SOLO MODE') to be present in Solo injection");
  });

  test("interactive injection has interactive reminder", (t) => {
    const context = additionalContext(runGuardian(tempDir(t), { sessionId: "interactive-content-session", elapsedMs: SIX_MINUTES_MS }));

    assert.notEqual(context, "", "Expected hook to inject in interactive mode after 6 min");
    assert.ok(context.includes("subagents"), "Expected interactive reminder to mention subagents");
  });
});

describe("solo session start injection", () => {
  // Solo SessionStart injection always injects the full Solo constraint prompt.
  test("solo session start always injects", (t) => {
    const run = runGuardian(tempDir(t), {
      sessionId: "solo-start-session",
      envExtra: SOLO,
      args: ["always"],
      hookEventName: "SessionStart",
    });

    assert.notEqual(additionalContext(run), "", "Expected Solo mode SessionStart to always inject regardless of timer");
  });

  test("solo session start has full prompt", (t) => {
    const run = runGuardian(tempDir(t), {
      sessionId: "solo-prompt-session",
      envExtra: SOLO,
      args: ["always"],
      hookEventName: "SessionStart",
    });

    const context = additionalContext(run);
    assert.notEqual(context, "", "Expected injection to occur");
    // Solo SessionStart injects REMINDER + SOLO_ADDITIONS
    assert.ok(context.includes("subagents"), "Expected base REMINDER content (mentioning subagents) in Solo SessionStart injection");
    assert.ok(context.includes("SOLO MODE"), "Expected SOLO_ADDITIONS content ('SOLO MODE') in Solo SessionStart injection");
    assert.ok(context.length > SOLO_PROMPT_MIN_LENGTH, `Expected Solo SessionStart injection to be substantive (>${SOLO_PROMPT_MIN_LENGTH} chars)`);
  });
});
