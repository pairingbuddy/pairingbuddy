// Control session (Task 141): what a session announces to the control session.

export function announce({ session_id, goal, state, question, question_id, now }) {
  const record = { session_id, goal, state, written_at: now };
  if (state === "asking") {
    return { ...record, question, question_id, needs_you: true };
  }
  if (state === "done") {
    return { ...record, needs_you: true };
  }
  return { ...record, needs_you: false };
}

export function view({ records }) {
  const rows = records.map(({ session_id, goal, state, needs_you }) => ({ session_id, goal, state, needs_you }));
  return { rows: rows.sort((a, b) => Number(b.needs_you) - Number(a.needs_you)) };
}
