// Control session (Task 141): what a session announces to the control session.

export function announce({ session_id, goal, state, now }) {
  return { session_id, goal, state, written_at: now };
}
