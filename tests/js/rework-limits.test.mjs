// Scenario: rework limits. A rework round is worth it while it fixes more than it costs; severity sets how far to go; it is
// never unbounded, and hitting a limit never drops work. Pure tests of the rules in shared-node/rework-limits.mjs, over
// synthetic findings.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { MAX_ROUNDS } from "../../shared-node/questions.mjs";
import { ceilingReached, defectsLeft, findingClass, findingPrint, followUpPlace, followUpUnitText, inScope, openedFromReview, publishDefectDecision, reworkDecision, samePrint, scopeFiles } from "../../shared-node/rework-limits.mjs";

const finding = (title, severity = "medium", over = {}) => ({ rule: "", severity, kind: "fix-here", title, claim: `${title}.`, where: `src/${title.split(" ")[0]}.mjs:${over.line ?? 1}`, ...over });
const prints = (...findings) => findings.map(findingPrint);
const serious = (title, over) => finding(title, "high", over);
const messy = (title, over) => finding(title, "medium", over);
const style = (title, over) => finding(title, "low", over);
const entry = (kind, found, { agents = kind === "build" ? 100 : 2, sent = found } = {}) => ({ task: `${kind} ${Math.random()}`, kind, agents, findings: prints(...found), sent: prints(...sent) });
const now = (kind, found, agents = 2) => ({ kind, agents, findings: prints(...found) });
const gists = (list) => list.map(({ gist }) => gist);

const many = (n, make, word) => Array.from({ length: n }, (_, i) => make(`${word}${i} quirk number${i} differs`));

describe("each finding has a severity class", () => {
  test("high, loss of work and a behaviour risk are serious; medium is messy; low is style", () => {
    assert.equal(findingClass(serious("a")), "serious");
    assert.equal(findingClass(messy("a", { loses_work: true })), "serious");
    assert.equal(findingClass(messy("a", { losesWork: true })), "serious");
    assert.equal(findingClass(style("a", { kind: "risk" })), "serious");
    assert.equal(findingClass(messy("a")), "messy");
    assert.equal(findingClass(style("a")), "style");
  });

  test("a class the finding states wins over its severity", () => {
    assert.equal(findingClass({ ...serious("a"), class: "style" }), "style");
  });
});

describe("a finding's fingerprint", () => {
  test("a finding reworded and moved in the same file is the same finding", () => {
    const [a, b] = prints(messy("totals ignore the quantity field", { where: "src/cart.mjs:10" }), messy("totals ignore quantity field entirely", { where: "src/cart.mjs:42" }));
    assert.equal(samePrint(a, b), true);
  });

  test("the same words in another file, or other words in the same file, are another finding", () => {
    const [a, b, c] = prints(messy("totals ignore quantity", { where: "src/cart.mjs:10" }), messy("totals ignore quantity", { where: "src/order.mjs:10" }), messy("names shadow the import", { where: "src/cart.mjs:10" }));
    assert.equal(samePrint(a, b), false);
    assert.equal(samePrint(a, c), false);
  });
});

describe("the first review", () => {
  test("every finding it leaves gets a round", () => {
    const decision = reworkDecision([], now("build", [serious("drops rows"), messy("long function"), style("odd name")]));
    assert.deepEqual(gists(decision.rework).length, 3);
    assert.equal(decision.end, null);
  });

  test("a review that leaves nothing reworks nothing and stops nothing", () => {
    assert.deepEqual(reworkDecision([], now("build", [])), { rework: [], left: [], end: null });
  });
});

describe("serious findings", () => {
  test("go on while each round leaves fewer than the round before", () => {
    const first = entry("build", [serious("alpha breaks"), serious("beta breaks"), serious("gamma breaks")]);
    const decision = reworkDecision([first], now("rework", [serious("alpha breaks"), serious("beta breaks")]));
    assert.equal(decision.rework.length, 2);
  });

  test("stop at the first round that does not reduce them", () => {
    const first = entry("build", [serious("alpha breaks"), serious("beta breaks")]);
    const second = entry("rework", [serious("alpha breaks")]);
    const third = entry("rework", [serious("alpha breaks")], { sent: [] });
    const decision = reworkDecision([first, second], now("rework", [serious("alpha breaks"), serious("delta breaks")]));
    assert.equal(decision.rework.length, 0);
    assert.match(decision.end, /did not clearly improve/);
    assert.equal(reworkDecision([first, second, third], now("rework", [serious("alpha breaks")])).rework.length, 0, "once stopped, a later round never reopens them");
  });
});

describe("messy findings", () => {
  test("get at most two rounds", () => {
    const rounds = [entry("build", [messy("long function"), messy("copied block"), messy("deep nesting"), messy("magic number")]), entry("rework", [messy("long function"), messy("copied block")]), entry("rework", [messy("long function")])];
    assert.equal(reworkDecision(rounds.slice(0, 1), now("rework", [messy("long function"), messy("copied block")])).rework.length, 2, "the second round, after the first fixed half");
    const third = reworkDecision(rounds.slice(0, 2), now("rework", [messy("long function")]));
    assert.equal(third.rework.length, 0, "no third round");
    assert.match(third.end, /limit for its class/);
  });

  test("get the second round only when the first fixed at least half of them", () => {
    const first = entry("build", [messy("long function"), messy("copied block"), messy("deep nesting")]);
    const decision = reworkDecision([first], now("rework", [messy("long function"), messy("copied block")]));
    assert.equal(decision.rework.length, 0, "one of three fixed is less than half");
  });

  test("get three rounds when the first review found more than ten, never more", () => {
    const eleven = many(11, messy, "m");
    const rounds = [entry("build", eleven), entry("rework", eleven.slice(0, 4)), entry("rework", eleven.slice(0, 2))];
    assert.equal(reworkDecision(rounds.slice(0, 2), now("rework", eleven.slice(0, 2))).rework.length, 2, "the third round");
    assert.equal(reworkDecision(rounds, now("rework", eleven.slice(0, 1))).rework.length, 0, "no fourth");
  });
});

describe("style findings", () => {
  test("get one round", () => {
    const first = entry("build", [style("odd name"), style("long line"), style("stray space"), style("trailing comma")]);
    const decision = reworkDecision([first], now("rework", [style("odd name")]));
    assert.equal(decision.rework.length, 0);
    assert.deepEqual(gists(decision.left), gists(prints(style("odd name"))));
  });

  test("a style finding new in a later round still gets its one round", () => {
    const first = entry("build", [serious("alpha breaks"), serious("beta breaks")]);
    const decision = reworkDecision([first], now("rework", [serious("alpha breaks"), style("odd name")]));
    assert.equal(decision.rework.length, 2);
  });

  test("a finding that comes back reworded counts the rounds already spent on it", () => {
    const first = entry("build", [serious("alpha breaks"), serious("beta breaks"), style("variable name is odd", { where: "src/x.mjs:3" })]);
    const decision = reworkDecision([first], now("rework", [serious("alpha breaks"), style("odd variable name", { where: "src/x.mjs:9" })]));
    assert.deepEqual(decision.rework.map(({ class: c }) => c), ["serious"]);
    assert.deepEqual(decision.left.map(({ class: c }) => c), ["style"]);
  });
});

describe("each round must make progress", () => {
  test("a round that only moves problems around ends the rework", () => {
    const first = entry("build", [messy("long function"), messy("copied block")]);
    const decision = reworkDecision([first], now("rework", [messy("deep nesting"), messy("magic number")]));
    assert.equal(decision.rework.length, 0);
    assert.match(decision.end, /did not clearly improve/);
  });

  test("a weighted total at least a quarter lower is progress, a smaller drop is not", () => {
    const first = entry("build", many(8, style, "s"));
    assert.equal(reworkDecision([first], now("rework", many(6, style, "t"))).rework.length, 6, "8 to 6 is 25% lower");
    assert.equal(reworkDecision([first], now("rework", many(7, style, "t"))).rework.length, 0, "8 to 7 is not");
  });
});

describe("the overall ceiling", () => {
  test("no unit gets more than five rounds, whatever the severity", () => {
    const counts = [12, 10, 8, 6, 4, 2];
    const rounds = counts.map((n, i) => entry(i === 0 ? "build" : "rework", many(n, serious, "s")));
    const decision = reworkDecision(rounds.slice(0, MAX_ROUNDS), now("rework", many(2, serious, "s")));
    assert.equal(decision.rework.length, 0);
    assert.match(decision.end, /5 rework rounds/);
  });

  test("the ceiling counts the reworks settled and not run yet", () => {
    const rounds = [entry("build", [serious("a")]), entry("rework", [serious("a")]), entry("rework", [serious("a")])];
    assert.equal(ceilingReached(rounds, 3), false, "two run and three more make five");
    assert.equal(ceilingReached(rounds, 4), true);
  });
});

describe("the cost limit", () => {
  test("once the reworks cost as much as the unit's build, rework stops", () => {
    const first = entry("build", many(6, serious, "s"), { agents: 10 });
    const second = entry("rework", many(4, serious, "s"), { agents: 6 });
    const decision = reworkDecision([first, second], now("rework", many(2, serious, "s"), 4));
    assert.equal(decision.rework.length, 0);
    assert.match(decision.end, /cost as much as the unit's build \(10 of 10 agents\)/);
  });

  test("a build whose cost was not recorded sets no cost limit", () => {
    const first = entry("build", many(3, serious, "s"), { agents: 0 });
    assert.equal(reworkDecision([first], now("rework", many(2, serious, "s"), 9)).rework.length, 2);
  });
});

describe("a follow-up", () => {
  test("counts as a round and goes on under the same limits", () => {
    const rounds = [entry("build", many(4, serious, "s")), entry("rework", many(3, serious, "s")), entry("rework", many(2, serious, "s")), entry("rework", many(2, serious, "s"))];
    const decision = reworkDecision(rounds, now("follow-up", many(1, serious, "s")));
    assert.equal(decision.rework.length, 0, "serious stopped at the round that did not reduce them");
  });

  test("its scope is the carried findings only", () => {
    const carried = prints(messy("long function", { where: "src/a.mjs:1" }));
    const { kept, outside } = inScope(prints(messy("function is long", { where: "src/a.mjs:30" }), messy("copied block", { where: "src/b.mjs:2" })), carried);
    assert.deepEqual(gists(kept), ["function is long (src/a.mjs:30)"]);
    assert.deepEqual(gists(outside), ["copied block (src/b.mjs:2)"]);
  });

  test("with serious findings left goes right after the unit; with only messy or style, at the end of the plan", () => {
    assert.equal(followUpPlace(prints(messy("a"), serious("b"))), "after");
    assert.equal(followUpPlace(prints(messy("a"), style("b"))), "end");
  });

  test("is one plan unit that depends on the unit and names every carried finding with its class", () => {
    const text = followUpUnitText({ unit: "T1a", name: "T1a follow-up", heading: "#### PR:", findings: prints(serious("drops rows"), style("odd name")), reason: "5 rework rounds, the most a unit gets" });
    assert.match(text, /^#### PR: T1a follow-up\n\nDepends on: T1a\n\n- \[ \] \*\*Follow-up of T1a: 2 findings left at the rework limit\*\*/);
    assert.match(text, /- serious: drops rows \(src\/drops\.mjs:1\)/);
    assert.match(text, /- style: odd name \(src\/odd\.mjs:1\)/);
    assert.match(text, /goes in the pull request as a note/);
  });
});

describe("a rework run", () => {
  test("is the rework a settled question names, whoever settled it", () => {
    const settled = (answeredBy) => ({ questions: [{ settled: "rework", rework: "Rework 1 in T1a: x", answeredBy }] });
    assert.equal(openedFromReview(settled("pb"), { planTitle: "Rework 1 in T1a: x" }), true);
    assert.equal(openedFromReview(settled(undefined), { planTitle: "Rework 1 in T1a: x" }), true, "the human's rework is a round too");
    assert.equal(openedFromReview(settled("pb"), { planTitle: "Task 2: totals" }), false);
  });
});

// The live loop (#363): past the limits each new draft's drafter named a new set of likely defects (3, then 2 different,
// then 1 different), each set held G:publish again and asked for one more draft. Once a publish weighing left its
// defects at the limits, every later one is left too: none is reworked, so nothing asks for another draft.
describe("the drafter's defects once past the limits", () => {
  const publish = (found, sent = []) => entry("publish", found, { agents: 0, sent });
  const ceiling = () => Array.from({ length: MAX_ROUNDS }, () => entry("rework", [], { agents: 1, sent: [] }));
  const first = [serious("hook takes the inbox early"), messy("cache key ignores the branch"), style("log line names the wrong unit")];
  const second = [messy("retry loop never backs off"), serious("lock file is never removed")];
  const third = [serious("timer outlives the session")];

  test("a new set after a publish that left its defects at the limits is left at once, never reworked", () => {
    const entries = [entry("build", []), ...ceiling(), publish(first)];

    const decided = publishDefectDecision(entries, prints(...second));

    assert.deepEqual(decided.rework, []);
    assert.deepEqual(gists(decided.left.map(({ print }) => print)), gists(prints(...second)));
    assert.ok(decided.left.every(({ reason }) => /limit/.test(reason)), JSON.stringify(decided.left));
  });

  test("a fresh defect under a class limit is left too once an earlier publish left its own (no ceiling reached)", () => {
    const entries = [entry("build", [], { agents: 100 }), publish([style("log line names the wrong unit")])];

    assert.deepEqual(publishDefectDecision(entries, prints(serious("timer outlives the session"))).rework, []);
  });

  test("the live sequence 3, then 2 different, then 1 different sends nothing to a rework", () => {
    const entries = [entry("build", []), ...ceiling()];
    for (const set of [first, second, third]) {
      const decided = publishDefectDecision(entries, prints(...set));
      assert.deepEqual(decided.rework, [], `nothing reworked for ${gists(prints(...set))}`);
      entries.push(publish(set));
    }
  });

  test("every defect left so far is listed once; one sent to a rework is not", () => {
    const sentOnce = messy("parser drops the last row");
    const entries = [publish([sentOnce], [sentOnce]), publish(first), publish([first[0], ...second])];

    assert.deepEqual(gists(defectsLeft(entries)), gists(prints(...first, ...second)));
  });
});

// Live (T12a, 2026-12-26): past the limits a drafter defect its refuter upheld, which breaks a core command, went out as a
// likely defect and nothing reworked it. A defect the refuter confirmed is no doubt: past the limits the confirmed ones get
// one more round together, once per unit, marked in the ledger (confirmedRound) so it can never repeat. What is unrefuted,
// or new after that round, is left for review as before.
describe("a defect its refuter confirmed, past the limits", () => {
  const publish = (found, sent = [], over = {}) => ({ ...entry("publish", found, { agents: 0, sent }), ...over });
  const ceiling = () => Array.from({ length: MAX_ROUNDS }, () => entry("rework", [], { agents: 1, sent: [] }));
  const breaks = serious("workflow step no longer opens the unit");
  const suspect = serious("timer outlives the session");

  test("gets one more round, with only the confirmed ones in it", () => {
    const entries = [entry("build", []), ...ceiling()];
    const [confirmed, unrefuted] = prints(breaks, suspect);

    const decided = publishDefectDecision(entries, [confirmed, unrefuted], { confirmed: [confirmed] });

    assert.deepEqual(gists(decided.rework), gists([confirmed]));
    assert.equal(decided.confirmedRound, true);
    assert.deepEqual(gists(decided.left.map(({ print }) => print)), gists([unrefuted]), "an unrefuted defect is still a note");
  });

  test("an unrefuted defect alone gets no round", () => {
    const entries = [entry("build", []), ...ceiling()];

    const decided = publishDefectDecision(entries, prints(breaks));

    assert.deepEqual(decided.rework, []);
    assert.equal(decided.confirmedRound ?? false, false);
  });

  test("one an earlier draft left as a note, confirmed now, gets that round too", () => {
    const entries = [entry("build", []), ...ceiling(), publish([breaks])];
    const [confirmed] = prints(breaks);

    const decided = publishDefectDecision(entries, [confirmed], { confirmed: [confirmed] });

    assert.deepEqual(gists(decided.rework), gists([confirmed]));
    assert.deepEqual(decided.known, [], "it holds the gate again, for its one round");
  });

  test("never twice: after that round a new confirmed suspect, and the same defect again, are notes", () => {
    const entries = [entry("build", []), ...ceiling(), publish([breaks], [breaks], { confirmedRound: true }), entry("rework", [], { agents: 1, sent: [] })];
    const [again, fresh] = prints(breaks, suspect);

    const decided = publishDefectDecision(entries, [again, fresh], { confirmed: [again, fresh] });

    assert.deepEqual(decided.rework, []);
    assert.equal(decided.confirmedRound ?? false, false);
    assert.deepEqual(gists(decided.left.map(({ print }) => print)), gists([again, fresh]));
  });

  test("the ceiling makes room for that one round, and no more", () => {
    const spent = [entry("build", []), ...ceiling()];
    assert.equal(ceilingReached(spent, 1), true);

    const granted = [...spent, publish([breaks], [breaks], { confirmedRound: true })];
    assert.equal(ceilingReached(granted, 1), false, "the confirmed round may run");
    assert.equal(ceilingReached([...granted, entry("rework", [], { agents: 1, sent: [] })], 1), true, "and nothing after it");
  });
});

describe("a follow-up's scope", () => {
  test("is the files its carried findings name, in their place and in their gist", () => {
    const carried = [{ file: "contracts/ledger.schema.json", words: [], class: "messy", gist: "drops routeBack (contracts/ledger.schema.json (routeBack removed); shared-node/typed-record.mjs:11-13; shared-node/ledger.mjs:193)" }];
    assert.deepEqual(scopeFiles(carried), ["contracts/ledger.schema.json", "shared-node/typed-record.mjs", "shared-node/ledger.mjs"]);
  });

  test("keeps a finding in one of those files, or with no file, and sets aside the rest", () => {
    const carried = [{ file: "src/a.mjs", words: ["long"], class: "messy", gist: "long (src/a.mjs:1)" }];
    const found = [{ file: "src/a.mjs", words: ["other"], class: "messy", gist: "other claim (src/a.mjs:9)" }, { file: null, words: ["vague"], class: "style", gist: "vague" }, { file: "src/b.mjs", words: ["copied"], class: "messy", gist: "copied (src/b.mjs:2)" }];
    const { kept, outside } = inScope(found, carried);
    assert.deepEqual(kept.map(({ gist }) => gist), ["other claim (src/a.mjs:9)", "vague"]);
    assert.deepEqual(outside.map(({ gist }) => gist), ["copied (src/b.mjs:2)"]);
  });
});
