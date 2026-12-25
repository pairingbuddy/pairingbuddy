// A session shows only what belongs to the checkout it is in. One that started in the main checkout and then moved into a
// linked worktree (a shell cd keeps the project root where the session started) shows that worktree's run, plan and
// reports, never the main checkout's: with none of its own, the pane and every /pb-* command show the empty state.
import { expect, test } from 'claude-code/testing'
import { setupPlanReplay } from './testing/replay'
import { ROOT, start } from './testing/band'
import { recordReportCalls } from './testing/report'
import { POLL_MS } from './poll'
import { HEAVY } from './testing/time'

const PLAN = ['# Shop', '', '## Tasks', '', '### TB1: Cart', '', '- [x] Task 1: Add widget', '- [ ] Task 2: Remove widget', ''].join('\n')
const WORKTREE = `${ROOT}/worktrees/b`

test('a session moved into a worktree with no run of its own sees nothing of the main checkout\'s run, plan or reports', HEAVY, async ($, on) => {
  // The main checkout runs a plan, with a unit open and a question waiting.
  const { rig } = setupPlanReplay(on, PLAN)
  rig.served.set(`${ROOT}/.pairingbuddy/run/unit.json`, JSON.stringify({ unit: 'TB1: Cart', plan: 'docs/plans/shop.md', tracer: 'TB1: Cart', branch: 'feat/cart', base: 'main', baseSha: 'abc', tasks: [], commits: [], questions: [{ gate: 'G:task-end', ambiguity: 'Keep the widget?' }] }))
  rig.served.set(`${WORKTREE}/.git`, `gitdir: ${ROOT}/.git/worktrees/b\n`)
  on('session.cwd', () => ({ value: `${WORKTREE}/src` }))
  const { writes } = recordReportCalls(on)
  await start($)
  await rig.clock.advance(POLL_MS * 2)

  const answers = await Promise.all(['pb-plan', 'pb-task', 'pb-report', 'pb-questions'].map(command => $.command.run({ command, args: '' }) as Promise<any>))

  // Only the way to the main checkout and the config files a worktree with none of its own shares with it (configFileOf).
  const shared = (path: string) => path.startsWith(`${ROOT}/.git/`) || (path.startsWith(`${ROOT}/.pairingbuddy/`) && path.endsWith('-config.json'))
  const mainReads = [...rig.reads.keys()].filter(path => !path.startsWith(`${WORKTREE}/`) && !shared(path))
  expect(mainReads, 'nothing else outside the worktree is read').toEqual([])
  expect(writes.filter(write => !write.path.startsWith(`${WORKTREE}/`)), 'nothing outside the worktree is written').toEqual([])
  expect(answers.map(answer => String(answer?.text ?? '')).some(text => text.includes('.html')), 'no page of the main checkout\'s run').toBe(false)
})
