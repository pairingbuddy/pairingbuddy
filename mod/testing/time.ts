// A test's time cap is 5 s by default. Replays and full renders take about 1-3.5 s on an idle machine, and pb runs the mod
// suite beside other work (its check of the tests a change reaches, the safety net's full suite): under that load ten of
// them ran past 5 s and failed with nothing wrong (2026-12-05). A heavy test takes this cap instead.
export const HEAVY = { timeoutMs: 60_000 } as const
