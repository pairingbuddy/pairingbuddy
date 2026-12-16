// pb's text carries absolute paths (its own CLI, the project root), and a checkout's path can hold any word. A test that
// says a word is absent checks the words outside those paths, or the verbs of the pb lines the text names.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { pbVerbs, withoutPaths } from "./path-words.mjs";

const CHECKOUT = "/tmp/approve-abandon/conflicts/usage";

describe("withoutPaths", () => {
  test("drops every absolute path, bare, shell-quoted or in JSON, and keeps the words around it", () => {
    const text = `Run node ${CHECKOUT}/cli/pb.mjs status. Type !cd '${CHECKOUT}/my repo' && x. {"path":"${CHECKOUT}/a.json"} at file://${CHECKOUT}/t.mjs:3`;

    const left = withoutPaths(text);

    assert.doesNotMatch(left, /approve|abandon|conflicts|usage/);
    assert.match(left, /^Run node \S+ status\. Type !cd \S+ && x\. \{"path":"\S+"\} at \S+$/);
  });

  test("keeps a word that only looks like a path piece: and/or, a / between spaces, a relative path", () => {
    const text = "approve and/or stop / redo .pairingbuddy/bin/pb human accept";

    assert.equal(withoutPaths(text), text);
  });
});

describe("pbVerbs", () => {
  test("names the verb of each pb line, long or short, and never a word of the path before it", () => {
    const text = `Then run node ${CHECKOUT}/cli/pb.mjs status --action. Or show them !cd '${CHECKOUT}' && node '${CHECKOUT}/cli/pb.mjs' human accept, or !.pairingbuddy/bin/pb human approve G:type`;

    assert.deepEqual(pbVerbs(text), ["status", "human accept", "human approve"]);
  });

  test("text with no pb line names no verb", () => {
    assert.deepEqual(pbVerbs(`approve it at ${CHECKOUT}`), []);
  });
});
