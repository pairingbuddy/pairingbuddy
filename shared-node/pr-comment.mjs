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

// Known findings are fixed in the unit or listed in the body's Findings section, which the human already sees: a comment
// pointing reviewers at them ("the gaps listed under Findings are known, please check them before merging") is no
// coordination, and is never posted.
const FINDINGS_NUDGE = [/\bfindings?\b/i, /\bknown (gaps?|issues?|problems?|limitations?|bugs?|risks?)\b/i];

// True when the text reads as a note to pb or the human, or points reviewers at known findings.
export const isInternalNote = (text) => [...INTERNAL_NOTE, ...FINDINGS_NUDGE].some((pattern) => pattern.test(text));

// The comment pb may post, trimmed, or null: no text, blank text, or a note to pb or the human.
export function postableComment(coordination) {
  if (typeof coordination !== "string") return null;
  const text = coordination.trim();
  if (text === "" || isInternalNote(text)) return null;
  return text;
}

// The two wordings of a comment pb would post as the human, whole on one line. Before pb publish posted it, it is only
// what will be posted; "Posted as you" is only for a comment gh accepted. pb posts nothing the human did not see.
const oneLine = (text) => text.trim().replace(/\s+/g, " ");
export const toPostLine = (text) => `Will be posted as you when you publish: ${oneLine(text)}`;
export const postedLine = (text) => `Posted as you: ${oneLine(text)}`;
// A pull request the unit record marks commented gets no comment from pb publish (pb commented on it already, or it is the
// pull request a fix unit was opened for).
export const notPostedLine = (text) => `Not posted, since pb posts no comment on this pull request: ${oneLine(text)}`;

// An older pb stored the G:publish question with the comment worded as posted before it was. A question still shown from
// such a store (a parked unit's) reads with today's wording.
const OLD_TO_POST = "Comment posted on it as you: ";
export const currentCommentWording = (text) => (typeof text === "string" ? text.replaceAll(OLD_TO_POST, "Will be posted as you when you publish: ") : text);
