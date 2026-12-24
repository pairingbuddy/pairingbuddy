// Every skill the coding and planning orchestrators tell the session to run exists in skills/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SKILLS = new URL("../../skills/", import.meta.url);

// A skill named as `name` skill, the name skill, or hyphenated-name skill. The plural "skills" names none.
const NAMED_SKILL = /(?:`([a-z][a-z-]*)`|\bthe ([a-z][a-z-]*)|(?<![\w-])([a-z]+(?:-[a-z]+)+)) skill\b/g;

const skillsNamedIn = (url) =>
  [...readFileSync(url, "utf8").matchAll(NAMED_SKILL)].map(([, backticked, afterThe, hyphenated]) => backticked ?? afterThe ?? hyphenated);
const skillsNamedBy = (orchestrator) => skillsNamedIn(new URL(`${orchestrator}/SKILL.md`, SKILLS));

// The coding skill also has the session do what `pb status --action` says, and that text names skills too.
const NEXT_ACTION = new URL("../../shared-node/next-action.mjs", import.meta.url);

test("orchestrator-named-skills-exist", () => {
  const coding = skillsNamedBy("coding");
  const planning = skillsNamedBy("planning");
  const nextAction = skillsNamedIn(NEXT_ACTION);

  const missing = [...new Set([...coding, ...planning, ...nextAction])].filter(
    (name) => !existsSync(fileURLToPath(new URL(`${name}/SKILL.md`, SKILLS))),
  );

  // Guards against a pattern that finds nothing and so passes on anything.
  assert.ok(coding.includes("curating-guidance") && coding.includes("setting-up-spike"), "the coding skill's named skills were not found");
  assert.ok(planning.includes("curating-guidance"), "the planning skill's named skills were not found");
  assert.ok(nextAction.length > 0, "the next action's named skills were not found");
  assert.deepEqual(missing, [], "an orchestrator tells the session to run a skill that is not in skills/");
});
