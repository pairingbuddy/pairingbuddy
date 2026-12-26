import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("designing-ux skill runs explorations one at a time, then one gallery, and reruns from the stage G:iterate names", () => {
  const skill = readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");
  const loop = /^for name in explorations:\n(?:(?: {4}.*)?\n)+/m.exec(skill)?.[0] ?? "";
  const iterate = skill.split(/^(?=## )/m).find((section) => section.startsWith("## G:iterate")) ?? "";

  assert.match(loop, /iteration, first_iteration, critique = /, "each exploration starts its own generation loop state");
  assert.match(loop, /"design-domain"[\s\S]*"design-build"/, "each exploration runs domain and build inside the loop");
  assert.doesNotMatch(loop, /"design-gallery"/, "the gallery runs after the loop, not per exploration");
  assert.match(skill, /^gallery_output = _start_stage\("design-gallery"/m, "one gallery runs after all explorations");
  assert.match(iterate, /start that stage and the later ones/, "G:iterate reruns the named stage and the later ones");
  assert.match(iterate, /Never answer it for the human/, "G:iterate is the human's to answer");
});

test("designing-ux skill starts the design-domain workflow with the args the runner reads", () => {
  const skill = readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");
  const argNames = ["task", "pluginRoot", "attempt", "name", "outputPath", "stateDir", "openingAnswers"];

  const starts = skill.split(/^(?=#{2,3} )/m).filter((section) => /Workflow tool/.test(section) && /\bdesign-domain\b/.test(section));

  assert.notEqual(starts.length, 0, "no section starts the design-domain workflow with the Workflow tool");
  const namesArg = (section, arg) => new RegExp(`\`${arg}\`|"${arg}"|\\b${arg}\\s*[:=]`).test(section);
  const missing = argNames.filter((arg) => !starts.some((section) => namesArg(section, arg)));
  assert.deepEqual(missing, [], "args the design-domain start does not name");
  assert.ok(
    starts.some((section) => /openingAnswers[\s\S]{0,200}opening questions|opening questions[\s\S]{0,200}openingAnswers/i.test(section)),
    "the design-domain start does not say openingAnswers holds the answers to the opening questions",
  );
});

test("designing-ux skill starts design-build and design-gallery the same way and calls no design agent directly", () => {
  const skill = readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");
  const argNames = ["task", "pluginRoot", "attempt", "name", "outputPath", "stateDir"];
  const sections = skill.split(/^(?=#{2,3} )/m);
  const namesArg = (section, arg) => new RegExp(`\`${arg}\`|"${arg}"|\\b${arg}\\s*[:=]`).test(section);

  const missing = ["design-build", "design-gallery"].flatMap((stage) => {
    const starts = sections.filter((section) => /Workflow tool/.test(section) && new RegExp(`\\b${stage}\\b`).test(section));
    if (starts.length === 0) return [`${stage}: no section starts it with the Workflow tool`];
    return argNames.filter((arg) => !starts.some((section) => namesArg(section, arg))).map((arg) => `${stage}: arg ${arg}`);
  });
  const directCalls = [
    ...skill.matchAll(/\bdesign_ux_(?:explorer|visual_builder|gallery_generator)\s*\(/g),
    ...skill.matchAll(/(?:\bTask\b|subagent_type)[^\n]*design-ux-(?:explorer|visual-builder|gallery-generator)\b/g),
  ].map((match) => match[0]);

  assert.deepEqual(missing, [], "design-build and design-gallery are not started the way design-domain is");
  assert.deepEqual(directCalls, [], "the skill still calls a design stage's agent directly");
});

test("designing-ux skill commits the named artifacts before every stage start", () => {
  const skill = readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");
  const rules = {
    "before every stage start, a re-run included": /\bbefore every stage start\b[^.]*\bre-?run\b[^.]*\bcommit\b/i,
    "adds only the named files": /`git add -- \{files\}`/,
    "commits only the named files": /`git commit [^`]*-- \{files\}`/,
    "never takes the whole folder": /\bnever the whole folder\b/i,
    "starts no stage when the commit fails": /\bfails\b[^.]*\bdo not start the stage\b/i,
  };

  const sections = skill.split(/^(?=#{2,3} )/m).map((section) => section.replace(/\s+/g, " "));
  const unsaid = (section) => Object.keys(rules).filter((rule) => !rules[rule].test(section));
  const fewestUnsaid = sections.map(unsaid).sort((a, b) => a.length - b.length)[0];
  const widerCommands = [...skill.matchAll(/\bgit (?:add|commit)\b[^`\n]*/g)]
    .map((match) => match[0])
    .filter((command) => !command.endsWith(" -- {files}"));

  assert.deepEqual(fewestUnsaid, [], "no section says the artifacts are committed before a stage; the closest leaves these unsaid");
  assert.deepEqual(widerCommands, [], "the skill adds or commits more than the named files");
});

test("designing-ux skill stops the exploration when a stage returns a stopReason", () => {
  const skill = readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");
  const rules = {
    "a stopReason or a stage that does not start": /(?:does not|doesn't|fails? to|cannot|can't) start/i,
    "ends the exploration": /\b(?:ends?|stops?)\b[^.]*\bexploration\b|\bexploration\b[^.]*\b(?:ends|stops)\b/i,
    "writes no state file from that stage": /\bno state file\b|\b(?:not|never) write\b[^.]*\bstate file/i,
    "starts no later stage or agent": /\bno (?:later|further|other) (?:stage|agent)|\b(?:not|never) start\b[^.]*\b(?:later|further|another|next) (?:stage|agent)/i,
  };

  const sections = skill.split(/^(?=#{2,3} )/m).filter((section) => /\bstopReason\b/.test(section));

  assert.notEqual(sections.length, 0, "no section says what a stage's stopReason does");
  const unsaid = (section) => Object.keys(rules).filter((rule) => !rules[rule].test(section.replace(/\s+/g, " ")));
  const fewestUnsaid = sections.map(unsaid).sort((a, b) => a.length - b.length)[0];
  assert.deepEqual(fewestUnsaid, [], "the stopReason section leaves these unsaid");
});

test("designing-ux skill writes the design-domain output to domain-spec.json before later steps read it", () => {
  const skill = readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");
  const rules = {
    "names the design-domain stage": /\bdesign-domain\b/,
    "writes the result's output": /\bwrit(?:e|es|ing)\b[\s\S]{0,200}\boutput\b|\boutput\b[\s\S]{0,200}\b(?:write|writes|written)\b/i,
    "to the exploration's domain-spec.json": /\{name\}\/domain-spec\.json/,
    "before a later step reads it": /\bbefore\b[\s\S]{0,200}?\b(?:architect|reads?|later (?:step|agent|stage))/i,
  };

  const sections = skill.split(/^(?=#{2,3} )/m);
  const unsaid = (section) => Object.keys(rules).filter((rule) => !rules[rule].test(section.replace(/\s+/g, " ")));
  const fewestUnsaid = sections.map(unsaid).sort((a, b) => a.length - b.length)[0];
  const explorerWrites = skill
    .split("\n")
    .filter((line) => /design.ux.explorer/.test(line) && /domain.spec/.test(line) && !/\breturns?\b/i.test(line));

  assert.deepEqual(fewestUnsaid, [], "no section says the skill writes the design-domain output; the closest leaves these unsaid");
  assert.deepEqual(explorerWrites, [], "the skill still says design-ux-explorer writes domain-spec.json");
});

test("designing-ux skill writes design-build and design-gallery outputs to config.json and the gallery output", () => {
  const skill = readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");
  const writesOutput = /\bwrit(?:e|es|ing|ten)\b.{0,200}?(?<![-\w])output\b|(?<![-\w])output\b.{0,200}?\b(?:write|writes|written)\b/i;
  const stages = {
    "design-build": {
      "names the design-build stage": /\bdesign-build\b/,
      "writes the result's output": writesOutput,
      "to the exploration's config.json": /\{name\}\/config\.json/,
      "before the validator, critic and gallery read it": /\bbefore\b(?=[^.]{0,200}\bvalidator\b)(?=[^.]{0,200}\bcritic\b)(?=[^.]{0,200}\bgallery\b)/i,
    },
    "design-gallery": {
      "names the design-gallery stage": /\bdesign-gallery\b/,
      "writes the result's output": writesOutput,
      "as the gallery output file": /\bgallery-output\.json\b/,
    },
  };
  const sections = skill.split(/^(?=#{2,3} )/m).map((section) => section.replace(/\s+/g, " "));
  const fewestUnsaid = (rules) =>
    sections.map((section) => Object.keys(rules).filter((rule) => !rules[rule].test(section))).sort((a, b) => a.length - b.length)[0];

  const unsaid = Object.entries(stages).flatMap(([stage, rules]) => fewestUnsaid(rules).map((rule) => `${stage}: ${rule}`));

  assert.deepEqual(unsaid, [], "no section says the skill writes these stage outputs; the closest leaves these unsaid");
});

test("designing-ux skill re-runs domain and visual iteration through the stages at the next attempt", () => {
  const skill = readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");
  const sentences = (section) => section.split(/\n|\.\s+/);
  const reRun = /\bre-?run|\bagain\b|\biteration\b/i;
  const says = (section, ...patterns) => sentences(section).some((sentence) => patterns.every((pattern) => pattern.test(sentence)));
  const rules = {
    "a domain-level re-run goes through design-domain": (section) =>
      says(section, reRun, /\bdomain[- ](?:level|issues?)\b/i, /\bdesign-domain\b/),
    "a visual-only iteration goes through design-build": (section) => says(section, reRun, /\b(?:visual|tactical)\b/i, /\bdesign-build\b/),
    "each at the next attempt": (section) => /\bnext `?attempt\b|`attempt`[^\n]*\b(?:one higher|next|plus one|add(?:s|ing)? (?:1|one))\b/i.test(section),
    "the new output is written over the old state file": (section) => /\boverwrit\w*|\bover the old\b|\breplac(?:e|es|ing)\b/i.test(section),
    "over domain-spec.json": (section) => /\bdomain-spec\.json\b/.test(section),
    "over config.json": (section) => /\bconfig\.json\b/.test(section),
  };

  const sections = skill.split(/^(?=#{2,3} )/m);
  const unsaid = (section) => Object.keys(rules).filter((rule) => !rules[rule](section));
  const fewestUnsaid = sections.map(unsaid).sort((a, b) => a.length - b.length)[0];
  const oldRoutes = [
    ...skill.matchAll(/\bre-?run (?:the )?(?:design-ux-)?(?:explorer|visual[- ]builder)\b/gi),
  ].map((match) => match[0]);

  assert.deepEqual(fewestUnsaid, [], "no section says how a re-run goes through the stages; the closest leaves these unsaid");
  assert.deepEqual(oldRoutes, [], "the skill still re-runs a design stage's agent directly");
});

test("designing-ux skill starts no stage and asks the user when git add or git commit of the artifacts fails", () => {
  const skill = readFileSync(new URL("../../skills/designing-ux/SKILL.md", import.meta.url), "utf8");
  const rules = {
    "covers a failure of git add and of git commit": /\beither (?:command )?fails\b|\bgit add\b[^.]*\bor\b[^.]*\bgit commit\b[^.]*\bfails\b/i,
    "starts no stage": /\bdo not start the stage\b/i,
    "asks the user how to proceed": /\bask\b[^.]*\bhow to proceed\b/i,
  };

  const sections = skill.split(/^(?=#{2,3} )/m).filter((section) => /`git add\b/.test(section) && /`git commit\b/.test(section));
  const failureSentences = sections.flatMap((section) => section.replace(/\s+/g, " ").split(/(?<=\.)\s+/)).filter((sentence) => /\bfails\b/i.test(sentence));
  const unsaid = (sentence) => Object.keys(rules).filter((rule) => !rules[rule].test(sentence));
  const fewestUnsaid = failureSentences.map(unsaid).sort((a, b) => a.length - b.length)[0];

  assert.notEqual(failureSentences.length, 0, "the section that commits the artifacts does not say what a failed command does");
  assert.deepEqual(fewestUnsaid, [], "the sentence on a failed git add or git commit leaves these unsaid");
});
