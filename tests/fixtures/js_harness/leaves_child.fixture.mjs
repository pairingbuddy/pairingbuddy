// Passes, but leaves a child running after the file ends: one that set up a group of its own, so no group kill of the
// file's run reaches it. The harness must fail the file and stop the child.
import { test } from "node:test";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

test("passes and leaves a child behind", () => {
  const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true, stdio: "ignore" });
  child.unref();
  writeFileSync(process.env.LEFT_PID_FILE, String(child.pid));
});
