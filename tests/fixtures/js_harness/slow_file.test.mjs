import "../../js/slow-tier.mjs";
import { test } from "node:test";
import { appendFileSync } from "node:fs";

test("a slow test", () => {
  appendFileSync(process.env.SLOW_FIXTURE_LOG, "ran\n");
});
