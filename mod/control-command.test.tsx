// /pb-control is the control session's own command: it shows every running session, and only the control session
// (PB_CONTROL_SESSION=1) registers it, so every other session never sees it.
import { expect, test } from 'claude-code/testing'
import { engine, ROOT, start } from './testing/band'
import { HEAVY } from './testing/time'

test('a session that is not the control session never registers pb-control', HEAVY, async ($, on) => {
  const { calls } = engine(on)
  await start($)

  const names = calls.registered.map((entry: { name: string }) => entry.name)

  expect(names, 'every other session registers its usual commands').toContain('pb')
  expect(names, 'and never /pb-control').not.toContain('pb-control')
})

test('the control session (PB_CONTROL_SESSION=1) registers pb-control', HEAVY, async ($, on) => {
  const { calls } = engine(on)
  on('env.get', (_: unknown, e: { name: string }) => ({ value: e.name === 'PB_CONTROL_SESSION' ? '1' : undefined }))
  await start($)

  const names = calls.registered.map((entry: { name: string }) => entry.name)

  expect(names, 'the control session registers /pb-control').toContain('pb-control')
  expect(names, 'next to its usual commands').toContain('pb')
})

test('pb-control answers with the control view the CLI prints, run in the session root', HEAVY, async ($, on) => {
  const runs: { argv: string[] }[] = []
  engine(on)
  on('process.run', async (_: unknown, e: { argv: string[] }) => {
    runs.push(e)
    return { value: { stdout: '{"rows":[{"session_id":"s1","goal":"Goal one","state":"asking","needs_you":true}]}', stderr: '', exitCode: 0 } }
  })
  await start($)

  const result: any = await $.command.run({ command: 'pb-control', args: '' })

  expect(runs.length, 'one process is run').toBe(1)
  expect(runs[0].argv.slice(-2), 'it is the control view verb').toEqual(['human', 'control-view'])
  expect(runs[0].argv[runs[0].argv.length - 3], 'run from the pb CLI of the plugin').toMatch(/cli\/pb\.mjs$/)
  expect(JSON.stringify(runs[0]), 'in the session root').toContain(ROOT)
  expect(result?.text, 'the command answers with what the view printed').toContain('Goal one')
})
