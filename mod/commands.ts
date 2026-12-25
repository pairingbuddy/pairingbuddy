// The mod's slash commands, in one list: register.tsx registers each of them from it, and the band's hint names each one
// that has a hint label, in this order, so no command is registered and left out of the hint, or named and never registered.
// The hint drops whole commands from the right when the band is narrow, so the order is also what gives way first: report
// (the WHY row, the stop options and the alerts all name /pb-report), then plan (the PLAN block names /pb-plan), then task.
// /pb-questions has no hint label: the band's lead and the notices name it whenever questions wait.
export const MOD_COMMANDS = [
  { name: 'pb', hint: 'details', description: 'Open or close the Pairing Buddy pane' },
  { name: 'pb-task', hint: 'task', description: 'Write the current Pairing Buddy task, its scenarios and test cases, as a page and open it' },
  { name: 'pb-plan', hint: 'plan', description: 'Write the whole Pairing Buddy plan as a page and open it (with no plan, the current task)' },
  { name: 'pb-report', hint: 'report', description: 'Write the Pairing Buddy run report and open it' },
  { name: 'pb-questions', hint: undefined, description: 'Answer everything Pairing Buddy waits on you for: questions, approvals, steps only you do' },
] as const

// The control session's command lives apart from MOD_COMMANDS: every session registers MOD_COMMANDS at start and names
// them in its band, while /pb-control would show every running session and only the control session needs it. The mod
// registers it only when PB_CONTROL_SESSION is 1; the same view is also the CLI verb pb human control-view.
export const CONTROL_COMMANDS = [
  { name: 'pb-control', hint: undefined, description: 'Show every running Pairing Buddy session, its goal and state, and which need you' },
] as const
