// Helpers for the mistake check: compare approaches across attempts. No imports, no Node APIs.
export const normalizeApproach = (approach) => String(approach ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
