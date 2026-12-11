// What pb may post on a pull request as a comment, under the human's account. The drafter's coordination text is meant
// for reviewers: something true only while the PR is open ("merge after #12"). A note about how the draft was made, who
// approved it or what pb did is written for pb or the human, never for a reviewer, so it is never posted.

// The drafter's own notes have their own field (drafter_notes), which pb never posts: that field is the mark. These words
// are the backstop for a note that still lands in coordination: approval and provenance of the draft itself.
const INTERNAL_NOTE = [
  /\bthe human\b/i,
  /\bverbatim\b/i,
  /\bapproved (this|the) (body|draft|title|text|pull request|pr)\b/i,
  /\b(this|the) (body|draft) (is|was) kept\b/i,
  /\basked for it unchanged\b/i,
  /\bnot shown (in|by) the diff\b/i,
  /\bthe drafter\b/i,
  /\bpairing ?buddy\b/i,
  /\bpb\b/,
];

// True when the text reads as a note to pb or the human.
export const isInternalNote = (text) => INTERNAL_NOTE.some((pattern) => pattern.test(text));

// The comment pb may post, trimmed, or null: no text, blank text, or a note to pb or the human.
export function postableComment(coordination) {
  if (typeof coordination !== "string") return null;
  const text = coordination.trim();
  if (text === "" || isInternalNote(text)) return null;
  return text;
}
