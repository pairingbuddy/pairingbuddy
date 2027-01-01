// Every question pb puts to the human fits the question box: one builder bounds each gate question (gates.mjs) and every
// /pb-questions dialog (mod/ask.ts). Each line, then the whole, is cut with an ellipsis naming the page that holds it in
// full; the tail (the ask, how to answer) stays whole. Pure, so the mod loads it.
export const ASK_TEXT_MAX = 1200;
export const ASK_LINE_MAX = 500;
export const ASK_LABEL_MAX = 60;
export const ASK_OPTIONS_MAX = 4;

const cut = (text, max) => (text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`);
export const boundedLabel = (label) => cut(String(label ?? ""), ASK_LABEL_MAX);
export const boundedHeader = (header) => String(header ?? "").slice(0, 12);
// A list that grows with its input: the first `keep` rows, then "+ n more" (`noun` after n) and where all are (fullAt, null: none to fold).
export const folded = (rows, keep, fullAt, noun = () => "") => (fullAt === null || rows.length <= keep ? rows : [...rows.slice(0, keep), `+ ${rows.length - keep} more${noun(rows.length - keep)}: ${fullAt}`]);

export function boundedText(body, { tail = "", page }) {
  const lines = String(body ?? "").split("\n");
  const shown = lines.map((line) => cut(line, ASK_LINE_MAX)).join("\n");
  if (shown === lines.join("\n") && shown.length + tail.length <= ASK_TEXT_MAX) return `${shown}${tail}`;
  const pointer = `\n(in full: ${page})`;
  return `${cut(shown, ASK_TEXT_MAX - tail.length - pointer.length)}${pointer}${tail}`;
}

export function boundedQuestion({ lines = [], ask, page, header, options }) { // AskUserQuestion's: ask kept whole
  const body = lines.join("\n");
  const question = boundedText(body, { tail: body === "" ? ask : `\n${ask}`, page });
  return { question, header: boundedHeader(header), options: options.slice(0, ASK_OPTIONS_MAX).map((option) => ({ ...option, label: boundedLabel(option.label) })), multiSelect: false };
}
