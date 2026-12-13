// node:test's `test`, filtered to one part of a long file. The JS suite (tests/js_suite.py, JS_PARTS) runs a long file as
// several jobs side by side, each with PB_TEST_PART=<i>/<n>: a part keeps the tests whose order of registration is i
// modulo n, so the parts together run every test once. With no PB_TEST_PART, every test is kept.
import { test as nodeTest } from "node:test";

function partOf(value) {
  if (value === undefined || value === "") return null;
  const match = /^(\d+)\/(\d+)$/.exec(value);
  const [index, count] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
  if (!(count >= 1 && index >= 1 && index <= count)) throw new Error(`PB_TEST_PART must be <i>/<n> with 1 <= i <= n, got ${JSON.stringify(value)}`);
  return { index, count };
}

const part = partOf(process.env.PB_TEST_PART);
let registered = 0;

export function test(...args) {
  const order = registered;
  registered += 1;
  if (part !== null && order % part.count !== part.index - 1) return undefined;
  return nodeTest(...args);
}
