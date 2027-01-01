import type { AgentSpawnInput, EngineInterface } from 'claude-code'
import { testListOf } from '../shared-node/test-list.mjs'
import { isStandingTests, newestKeyAmong, scenarioRows, scenarioTree, scenariosKeyOf } from '../shared-node/standing-scenarios.mjs'
import { withPermissionAsk } from '../shared-node/permission-wait.mjs'
import { standingGateOff, withGateOff } from '../shared-node/gate-off.mjs'
import { withBuildDrift } from '../shared-node/build-drift.mjs'
import { ownerProbePid, withStranded } from '../shared-node/stranded.mjs'
import { humanWaitOf, withHumanWait } from '../shared-node/human-wait.mjs'
import { humanQueue, withProposals } from '../shared-node/human-queue.mjs'
import { withCrash } from '../shared-node/crash.mjs'
import { readLabel } from '../shared-node/labels.mjs'
import { boxesUnder, humanTasksLeft } from '../shared-node/plan-text.mjs'
import { gitDirFrom, mainCheckoutFrom, sessionCheckout } from '../shared-node/plan-home.mjs'
import { parsePlan } from '../shared-node/plan.mjs'
import { openQuestions } from '../shared-node/questions.mjs'
import { questionCounts, withAnsweredStop } from '../shared-node/needs-you.mjs'
import { autoRunOf } from '../shared-node/auto-mode.mjs'
import { byUnblocking, parkedWait, unpublishedRootOf } from '../shared-node/parked-view.mjs'

const TESTS = '.pairingbuddy/tests.json'
const LEDGER = '.pairingbuddy/run/task/ledger.json'
const UNIT = '.pairingbuddy/run/unit.json'
const CHANGED = '.pairingbuddy/run/changed.json'
const ARTIFACTS = '.pairingbuddy/run/task/artifacts'
const GATE_OFF = '.pairingbuddy/run/gate-off.json'
// The session runs another pb build than the CLI it calls (shared-node/session-build.mjs): a stop until a restart.
const PB_CHANGED = '.pairingbuddy/pb-changed.json'
// A pb verb that failed with a bug in pb (shared-node/crash.mjs).
const CRASH = '.pairingbuddy/run/task/crash.json'
// The stage's newest refused try, with pb's count of the step's tries that made no progress (shared-node/limits.mjs).
const LAST_REFUSAL = '.pairingbuddy/run/task/last-refusal.json'
// The project's shim for pb (shared-node/verbs.mjs SHIM), which the take-over line names.
const SHIM = '.pairingbuddy/bin/pb'

// seconds: how long the agent's turn took, from its turn.complete; absent until it finishes.
export type Spawn = { kind: 'Agent' | 'workflow_agent'; name: string; subagentType?: string; startedAt?: string; agentId?: string; finished?: boolean; seconds?: number }
type Spend = { agents: number; tokens: number; tokensKnown: boolean }
type StageEntry = { name: string; status?: string; attempt?: number; startedAt?: string; spend?: Spend }
// The ledger as the mod reads it: every field is optional, since the file may be partial.
export type Ledger = {
  seq?: number
  runId?: string
  kind?: string
  taskType?: string | null
  stage?: { name?: string; status?: string; runId?: string | null; attempt?: number; startedAt?: string | null }
  stages?: StageEntry[]
  spend?: Spend
  tests?: { perTest?: Record<string, unknown> }
  task?: string
  commits?: string[]
  plan?: { path?: string; title?: string }
  // The pb verb that crashed (shared-node/crash.mjs); set by the mod, never by pb.
  crashed?: string
  stop?: { code?: string; reason?: string; seq?: number; head?: string; fix?: string; why?: string; detail?: string; options?: string[]; items?: string[]; noun?: string; failing?: string[] }
  // Set by the mod, never by pb: why the stop waits on nobody, answered or recovering (shared-node/needs-you.mjs).
  stopGoesOn?: string
  needsHuman?: { gate?: string | null; seq?: number; fix?: string; askedAt?: string; why?: string; detail?: string; options?: string[] }
  // When the run stopped working, which SPENT's clock stops at (glance's pausedAtOf); set by the mod, never by pb.
  pausedAt?: number
  // pb's count of the current step's refused tries (cli/pb.mjs noteRefusal), which NOW reads; set by the mod, never by pb.
  lastRefusal?: { item?: string | null; count?: number; progressed?: boolean }
} | undefined

export type Call = { agentId?: unknown; at?: string; input: Record<string, unknown> }
// unit: the open unit, by its identity (branch and base) and its last ended task's steps; since: when the unit's first run began.
// prUrl: the pull request the unit record names, once pb publish has opened it.
// humanLeft: the unit's [HUMAN] tasks its plan still has unticked, which a person does before pb publishes the unit.
// open: the unit record as unitStates reads it, to tell each plan unit's state.
export type OpenUnit = { unit?: string; plan?: string; tracer?: string; tasks: { title: string; headSha?: string }[]; branch?: string; base?: string; commits?: string[]; questions?: unknown[] }
// questions: how many doubts auto passes set aside for the human, waiting on the unit until G:publish asks them.
// asked: every question the unit was ever given, answered or not, with the text of those kept in full, for the quiet notice.
export type Unit = { key: string; taskStages: string[]; prUrl?: string; humanLeft?: string[]; open?: OpenUnit; questions?: number; likelySettled?: number; asked?: { count: number; texts: string[] } }
// What the pane keeps of the unit's last code run (shared-node/end-state.mjs codeRunOf), so the end state outlives its ledger.
export type CodeRun = { runId?: string; task?: string; taskEndPassed: boolean; perTest?: Record<string, { green?: { passed: boolean }; covered?: { done: boolean } }>; renamed?: Record<string, unknown>; cut?: { id: string }[]; safetyNet: { attempt?: number; startedAt?: string } | null; rollbacks: unknown[] }
// What the last pb publish printed: the url it opened, or the result when it opened none; codeRunId ties it to the code run it
// published, and unitKey to the unit that was open, for a publish whose code run the pane did not know.
// heldComment: the text of a comment pb publish held back, not posted, because nobody saw it at the gate.
export type Published = { url?: string; result?: string; heldComment?: string; codeRunId?: string | null; unitKey?: string | null }
// changed: the paths run/changed.json lists (null when it does not read); prUrl: the unit's pull request as the poller last saw it.
// unitOpen: whether a unit is open now, for a finished run drawn from its snapshot (whose unit is the one it last saw).
// task: what the runs pb kept say of the whole task once it has ended (endedTaskFacts in shared-node/task-runs.mjs).
// ran: the seconds its runs ran, each from its own start to its end, so the time between runs is left out (NaN when unknown).
// waited: the seconds its runs waited on the human, which SPENT leaves out.
export type TaskFacts = { spend: Spend; startedAt: string | null; endedAt: string; ran?: number; waited?: number; calls: Call[]; prUrl: string | null }
// earlierAgents: what the live run's task spent in agents in its earlier runs, the ones pb kept; earlier: all they spent.
// planUnit: the open unit the PLAN tree reads, when it is not `unit` (an ended run's view keeps the unit it last saw, the tree the one open now).
// What a live run's task spent in its earlier runs pb kept: agents and tokens summed, when the first began, the seconds they
// ran (each its own span, NaN when unknown), their waits, and the returns they kept.
export type EarlierSpend = { agents: number; tokens: number; tokensKnown: boolean; startedAt: string | null; ran?: number; waited: number; calls: Call[] }
// parked: the units pb set aside while they wait on the human (shared-node/parked-view.mjs), oldest first.
// typed: what words typed in place of a choice land as (pb human parked <id> <word> <words>) and the help line's account of it.
export type ParkedWait = { id: string; unit: string; kind: string; what: string; ask: string; full?: string; options: string[]; typed?: { word: string; does: string }; choices?: { label: string; does: string; typed?: boolean }[] }
// planQuestions: with no unit open, the open questions the session raised about the plan (run/plan-questions.json).
export type Inputs = { sessionMode?: unknown; parked?: ParkedWait[]; planQuestions?: unknown[]; earlierAgents?: number; earlier?: EarlierSpend | null; plan?: PlanRead | null; planPath?: string | null; planUnit?: Unit | null; task?: TaskFacts | null; unitOpen?: boolean; ledger: Ledger; spawns: Spawn[]; calls?: Call[]; tests: string[]; testsComplete: boolean; now: number | undefined; unit?: Unit | null; since?: string; ranFor?: number; waited?: number; changed?: string[] | null; codeRun?: CodeRun | null; prUrl?: string | null; published?: Published | null }

// Where the mod reads and writes everything: the checkout the session is in now (sessionCheckout), once per cwd and root.
const homes = new Map<string, Promise<string>>()
export async function sessionHome($: EngineInterface): Promise<string> {
  const root = await $.session.root()
  const cwd = await $.session.cwd().catch(() => root)
  const key = `${cwd}\n${root}`
  if (!homes.has(key)) homes.set(key, sessionCheckout({ cwd, root, dotGitAt: (dir: string) => $.fs.read(`${dir}/.git`).catch(() => null) }))
  return homes.get(key)!
}

// Never throws: an absent, empty, truncated or unreadable file reads as undefined.
async function readJson($: EngineInterface, relative: string): Promise<unknown> {
  try {
    return JSON.parse(await $.fs.read(`${await sessionHome($)}/${relative}`))
  } catch {
    return undefined
  }
}

// The wait on a line only the human types that the run under dir stands on: its leak hits not allowed, else the refusal pb
// kept (human-wait.mjs humanWaitOf, the one rule pb status reads). Never throws.
export async function readHumanWait($: EngineInterface, dir = '.pairingbuddy/run'): Promise<unknown> {
  const [refusal, findings, allowed] = await Promise.all(['human-wait.json', 'leak-findings.json', 'leak-allowed.json'].map(name => readJson($, `${dir}/${name}`)))
  return humanWaitOf({ refusal, findings, allowed })
}

// The test ids a test list holds, in its order: the placeholders return, or the legacy tests.json (same `tests[].test_id` shape).
function listedTests(file: unknown): string[] {
  const { tests } = (file ?? {}) as { tests?: { test_id?: unknown }[] }
  return (Array.isArray(tests) ? tests : []).map(test => test?.test_id).filter((id): id is string => typeof id === 'string' && id !== '')
}

// The clock may be absent or fail; glance then shows the elapsed time as unknown.
async function readClock($: EngineInterface): Promise<number | undefined> {
  try {
    return await $.clock.now()
  } catch {
    return undefined
  }
}

// When a spawn began, from the clock; undefined when the clock is absent or fails, so a spawn is never lost for want of a time.
export async function startedAtOf($: EngineInterface): Promise<string | undefined> {
  try {
    return new Date(await $.clock.now()).toISOString()
  } catch {
    return undefined
  }
}

// What an agent.spawn event says about the agent. A workflow script's agent() label arrives as the spawn's description, with
// `workflow` set and no name; a named spawn is read as a workflow agent too. Any other is a subagent.
export function spawnOf(e: Partial<Pick<AgentSpawnInput, 'name' | 'subagentType' | 'description' | 'workflow'>>): Spawn {
  if (e.workflow) return { kind: 'workflow_agent', name: e.name ?? e.description ?? '', subagentType: e.subagentType }
  return e.name
    ? { kind: 'workflow_agent', name: e.name, subagentType: e.subagentType }
    : { kind: 'Agent', name: e.subagentType ?? e.description ?? '', subagentType: e.subagentType }
}

const PARKED_DIR = '.pairingbuddy/parked'
// The questions the session raised with no unit open (shared-node/unit-files.mjs PLAN_QUESTIONS_FILE).
const PLAN_QUESTIONS = '.pairingbuddy/run/plan-questions.json'
// The project's config proposals (shared-node/unit-files.mjs proposalsPathOf), which no run's or unit's end removes. They
// are in the project's store, the main checkout's (shared-node/project-store.mjs): readProjectJson.
const PROPOSALS = '.pairingbuddy/run/proposals.json'

// What a pb script prints run on its own (shared-node/<script> <plugin root>, in cwd), so one rule says it for the CLI and the
// mod too; read again only once key changes. It only reads: git takes no optional lock. Null when it cannot be told.
const printed = new Map<string, { key: unknown; text: string | null }>()
async function printedBy($: EngineInterface, script: string, key: unknown, cwd: string): Promise<string | null> {
  if (printed.get(script)?.key === key) return printed.get(script)!.text
  const ran = await $.process.run(['env', 'GIT_OPTIONAL_LOCKS=0', 'node', `${$.plugin.root}/shared-node/${script}`, $.plugin.root], { cwd }).catch(() => null)
  const text = ran?.exitCode === 0 && ran.stdout.trim() !== '' ? ran.stdout.trim() : null
  printed.set(script, { key, text })
  return text
}

// pb's build now (shared-node/pb-build.mjs): a parked unit that stopped on another build is pb's to take up again, so it is
// asked of nobody. Read at most once a minute, and only when a parked unit records the build it stopped on.
const BUILD_TTL_MS = 60_000
async function pbBuildOf($: EngineInterface) {
  return printedBy($, 'pb-build.mjs', Math.floor(Number(await $.clock.now()) / BUILD_TTL_MS), $.plugin.root)
}

// Under auto, whether a stop leaves nothing to go on without the human: pb status --action's answer (shared-node/auto-read.mjs),
// read once per ledger write. Any other stop, or an answer that cannot be read, waits on the human.
async function nothingCanGoOn($: EngineInterface, ledger: Ledger) {
  return !ledger?.stop || !autoRunOf(ledger) || (await printedBy($, 'auto-read.mjs', ledger.seq, await sessionHome($))) !== 'false'
}

// The main checkout of the session's checkout (shared-node/plan-home.mjs): itself, or, in a linked worktree, the one its
// .git file and the common dir lead to. Null when that does not read. Never throws.
async function mainCheckout($: EngineInterface, root: string): Promise<string | null> {
  let dotGit: string
  try {
    dotGit = await $.fs.read(`${root}/.git`)
  } catch {
    return null
  }
  const gitDir = gitDirFrom({ root, dotGit })
  if (gitDir === null) return null
  let commondir: string | null = null
  try {
    commondir = await $.fs.read(`${gitDir}/commondir`)
  } catch {
    commondir = null
  }
  return mainCheckoutFrom({ root, dotGit, commondir })
}

// A plan's or a persistent .pairingbuddy file's text (path relative to a checkout): the checkout's own copy, else the main
// checkout's, which a linked worktree with none of its own shares (plan-store.mjs). Null when neither reads. Never throws.
export async function readHomeText($: EngineInterface, path: string): Promise<string | null> {
  const root = await sessionHome($)
  try {
    return await $.fs.read(`${root}/${path}`)
  } catch {
    // Not here: the main checkout's, below.
  }
  const main = await mainCheckout($, root)
  if (main === null || main === root) return null
  try {
    return await $.fs.read(`${main}/${path}`)
  } catch {
    return null
  }
}

// A file of the project's store (shared-node/project-store.mjs): the main checkout's copy, which every linked worktree
// shares, else the checkout's own, an older pb's that the next pb call merges into the store. Undefined when neither reads.
// Never throws.
async function readProjectJson($: EngineInterface, path: string): Promise<unknown> {
  const root = await sessionHome($)
  const main = await mainCheckout($, root)
  for (const home of main === null || main === root ? [root] : [main, root]) {
    try {
      return JSON.parse(await $.fs.read(`${home}/${path}`))
    } catch {
      // Not here: the next one.
    }
  }
  return undefined
}

// A plan path counts only inside the repo.
const inRepoPath = (path: unknown): path is string => typeof path === 'string' && path !== '' && !path.startsWith('/') && !path.split(/[\\/]/).includes('..')

// The parked units that wait on the human, each as the human is asked about it, the one whose answer unblocks most work
// first (the queue's order among equals). Never throws.
export async function readParked($: EngineInterface): Promise<ParkedWait[]> {
  let ids: string[]
  try {
    ids = (await $.fs.list(`${await sessionHome($)}/${PARKED_DIR}`)).filter(entry => entry.kind === 'dir').map(entry => entry.name).sort()
  } catch {
    return []
  }
  const entries = (await Promise.all(ids.map(async id => {
    const entry = (await readJson($, `${PARKED_DIR}/${id}/parked.json`)) as Record<string, unknown> | undefined
    return entry && typeof entry === 'object' ? { ...entry, id } : null
  }))).filter((entry): entry is Record<string, unknown> & { id: string } => entry !== null)
  // A unit opened from its pull request has no plan of its own: the plan another unit or the open one names is the one.
  const plan = [...entries.map(entry => entry.plan), ((await readJson($, UNIT)) as { plan?: unknown } | undefined)?.plan].find(inRepoPath)
  const planText = plan === undefined ? null : await readHomeText($, plan)
  const build = entries.some(entry => entry.kind === 'decision' && typeof entry.pbBuild === 'string') ? await pbBuildOf($) : null
  // The names of the units parked now: a [HUMAN] task that depends on one of them is later, not the human's now.
  const parked = entries.map(entry => entry.unit).filter((name): name is string => typeof name === 'string')
  const waits = await Promise.all(entries.map(async entry => {
    const run = `${PARKED_DIR}/${entry.id}/.pairingbuddy/run`
    const [ledger, refusal, unit] = await Promise.all([readJson($, `${run}/task/ledger.json`), readHumanWait($, run), readJson($, `${run}/unit.json`)])
    // The unpublished unit it stacks on, read from the parked units as pb reads it (parked.mjs stackFacts): it waits on that.
    const waitsOn = unpublishedRootOf(entry, entries) ?? undefined
    const wait = parkedWait(entry, ledger ?? null, { build, refusal: refusal ?? null, planText, unit: unit ?? null, parked, waitsOn }) as ParkedWait | null
    // The question the dialog asks cut to its box is on the questions page in full (shared-node/bounded-ask.mjs).
    const full = wait === null ? null : await $.fs.read(`${await sessionHome($)}/${run}/question.md`).catch(() => null)
    return wait === null || full === null ? wait : { ...wait, full }
  }))
  return byUnblocking(waits.filter((wait): wait is ParkedWait => wait !== null), planText) as ParkedWait[]
}

type ParkedEntry = { kind?: unknown; branch?: unknown; plan?: unknown }

// Every parked unit's parked.json, oldest first, whether it waits or not. Never throws.
async function readParkedEntries($: EngineInterface): Promise<ParkedEntry[]> {
  let ids: string[] = []
  try {
    ids = (await $.fs.list(`${await sessionHome($)}/${PARKED_DIR}`)).filter(entry => entry.kind === 'dir').map(entry => entry.name).sort()
  } catch {
    ids = []
  }
  const entries = await Promise.all(ids.map(id => readJson($, `${PARKED_DIR}/${id}/parked.json`)))
  return entries.filter((entry): entry is ParkedEntry => Boolean(entry) && typeof entry === 'object')
}

// The tests that stand: the newest placeholders return of an attempt that is not void.
const standingTestsKey = (names: string[], ledger: Ledger) => newestKeyAmong(names, isStandingTests(ledger))

// The return pick names among the task's artifacts, or undefined when none reads. Never throws.
async function readStandingReturn($: EngineInterface, ledger: Ledger, pick: (names: string[], ledger: Ledger) => string | null): Promise<unknown> {
  try {
    const entries = await $.fs.list(`${await sessionHome($)}/${ARTIFACTS}`)
    const key = pick(entries.filter(entry => entry.kind === 'file').map(entry => entry.name), ledger)
    if (key === null) return undefined
    const artifact = (await readJson($, `${ARTIFACTS}/${key}.json`)) as { pb_key?: unknown } | undefined
    return artifact?.pb_key === key ? artifact : undefined
  } catch {
    return undefined
  }
}

// A stop or a question with no time of its own (a stop carries none) stops SPENT's clock at the ledger's last write, which
// is the one that raised it, since nothing runs after it.
function pausedAtLastWrite(ledger: Ledger, writtenMs: number | undefined): Ledger {
  if (!ledger || !(ledger.stop || ledger.needsHuman) || ledger.pausedAt !== undefined || ledger.needsHuman?.askedAt || writtenMs === undefined) return ledger
  return { ...ledger, pausedAt: writtenMs }
}

// Whether a file under the root is there. Never throws.
async function exists($: EngineInterface, relative: string): Promise<boolean> {
  try {
    return await $.fs.exists(`${await sessionHome($)}/${relative}`)
  } catch {
    return false
  }
}

// What this machine says of the owner's recorded process ({ host, start }, shared-node/stranded.mjs ownerProcessAlive), or
// undefined when there is no pid to ask about or ps cannot tell, which keeps the lastSeen rule. ps runs with LC_ALL=C, as
// the hook that recorded the start time ran it. The host's name is read once; a pid's start at most once a minute.
let hostRead: string | null | undefined
let startRead: { pid: number; at: number; start: string | null } | null = null
async function probeOwner($: EngineInterface, pid: number | null): Promise<{ host: string; start: string | null } | undefined> {
  if (pid === null) return undefined
  try {
    if (hostRead === undefined) {
      const ran = await $.process.run(['hostname'])
      hostRead = ran.exitCode === 0 && ran.stdout.trim() !== '' ? ran.stdout.trim() : null
    }
    if (hostRead === null) return undefined
    const now = Number(await $.clock.now())
    if (startRead === null || startRead.pid !== pid || !(now - startRead.at < BUILD_TTL_MS)) {
      const ran = await $.process.run(['env', 'LC_ALL=C', 'ps', '-o', 'lstart=', '-p', String(pid)])
      const text = ran.stdout.trim().split(/\s+/).join(' ')
      startRead = { pid, at: now, start: ran.exitCode === 0 && text !== '' ? text : null }
    }
    return { host: hostRead, start: startRead.start }
  } catch {
    return undefined
  }
}

// This session's id, or undefined when the engine does not say, which claims no session gone. Never throws.
async function readSelf($: EngineInterface): Promise<string | undefined> {
  try {
    return await $.session.id()
  } catch {
    return undefined
  }
}

// When a file under the root was last written, or undefined when it does not stat. Never throws.
async function writtenMs($: EngineInterface, relative: string): Promise<number | undefined> {
  try {
    return (await $.fs.stat(`${await sessionHome($)}/${relative}`)).mtimeMs
  } catch {
    return undefined
  }
}

// The gate-watch marker while it stands (shared-node/gate-off.mjs), else null. gate-boot.mjs is stat'd so a restored file
// clears it at once, before any hook runs again; a stat that fails leaves it standing. Never throws.
async function readGateOff($: EngineInterface): Promise<unknown> {
  const marker = (await readJson($, GATE_OFF)) as { path?: unknown } | undefined
  if (!marker || typeof marker.path !== 'string') return null
  let stat: { mtimeMs: number; size: number } | null = null
  try {
    stat = await $.fs.stat(marker.path)
  } catch {
    // Out of reach or gone: the marker stands.
  }
  return standingGateOff(marker, stat)
}

// The inputs, with the test list from the placeholders return a stage wrote (a new-path run writes no tests.json), else
// the legacy tests.json.
// Claude Code's permission prompt, while it stands, reads as the question waiting on the human (withPermissionAsk), so STATUS,
// the band and the alert treat it as any NEEDS YOU.
export async function readInputs($: EngineInterface, spawns: Spawn[]): Promise<Inputs> {
  const [read, legacyFile, now, gateOff, ledgerWrittenMs, shim, refusal, crash, self, pbChanged, lastRefusal] = await Promise.all([readJson($, LEDGER) as Promise<Ledger>, readJson($, TESTS), readClock($), readGateOff($), writtenMs($, LEDGER), exists($, SHIM), readHumanWait($), readJson($, CRASH), readSelf($), readJson($, PB_CHANGED), readJson($, LAST_REFUSAL)])
  const last = spawns.at(-1)
  const stageRanHere = spawns.some(spawn => readLabel(spawn.name).stage === read?.stage?.name)
  // self: this session's id, so a run it owns never reads as its session gone (shared-node/stranded.mjs, the gone rule).
  const quietSeen = { now, ledgerWrittenMs, spawnAt: last?.startedAt, spawnRunning: spawns.some(spawn => !spawn.finished), shim, stageRanHere, self }
  // ownerProbe: what this machine says of the owner's recorded process, asked only when the gone rule would claim it gone.
  const seen = { ...quietSeen, ownerProbe: await probeOwner($, ownerProbePid(read, quietSeen)) }
  const ledger = withLastRefusal(pausedAtLastWrite(withBuildDrift(withGateOff(withStranded(withHumanWait(withCrash(withPermissionAsk(read), crash) as Ledger, { refusal }), seen), gateOff), pbChanged) as Ledger, ledgerWrittenMs), lastRefusal)
  const testsFile = (await readStandingReturn($, ledger, standingTestsKey)) ?? legacyFile
  return inputsOf({ ledger, testsFile, now, spawns })
}

// A run's ledger with its stage's newest refused try, when that is of the stage attempt running now.
function withLastRefusal(ledger: Ledger, file: unknown): Ledger {
  const last = file as { stage?: string; attempt?: number } | undefined
  return ledger && typeof last?.stage === 'string' && last.stage === ledger.stage?.name && last.attempt === ledger.stage?.attempt ?{ ...ledger, lastRefusal: last as NonNullable<Ledger>['lastRefusal'] } : ledger
}

// The human's queue: on the open unit, else on the plan-level list (shared-node/unit-files.mjs queuePathOf), with the
// project's config proposals (shared-node/human-queue.mjs withProposals).
export async function readQueue($: EngineInterface): Promise<unknown> {
  const [record, store] = await Promise.all([readJson($, UNIT).then(unit => unit ?? readJson($, PLAN_QUESTIONS)), readProjectJson($, PROPOSALS)])
  return withProposals(record, store)
}

// The test list as pb runs it (shared-node/test-list.mjs): renames and splits applied, cut tests off. Whole when it holds
// every seen test; otherwise the seen tests alone, with no invented total.
function inputsOf({ ledger, testsFile, now, spawns }: { ledger: Ledger; testsFile: unknown; now: number | undefined; spawns: Spawn[] }): Inputs {
  const { tests, complete } = testListOf(listedTests(testsFile), (ledger as { tests?: object } | undefined)?.tests)
  return { ledger, spawns, tests, testsComplete: complete, now }
}

// The open unit from run/unit.json, or null when none is open or the file does not read; its last task's steps, each once.
export function unitOf(file: unknown): Unit | null {
  const { branch, baseSha, tasks } = (file ?? {}) as { branch?: unknown; baseSha?: unknown; tasks?: unknown }
  if (typeof branch !== 'string' || !Array.isArray(tasks)) return null
  const last = tasks.at(-1) as { stages?: unknown } | undefined
  const stages = Array.isArray(last?.stages) ? last.stages.filter((name): name is string => typeof name === 'string') : []
  const url = ((file as { pr?: { url?: unknown } }).pr)?.url
  const { unit, plan, tracer, base, commits } = file as { unit?: unknown; plan?: unknown; tracer?: unknown; base?: unknown; commits?: unknown }
  // Each task's title, with the last commit pb recorded for it, which tells the plan page whose commits are whose.
  const named = tasks
    .map(task => task as { title?: unknown; headSha?: unknown })
    .filter((task): task is { title: string; headSha?: unknown } => typeof task?.title === 'string')
    .map(({ title, headSha }) => (typeof headSha === 'string' ? { title, headSha } : { title }))
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
  const open: OpenUnit = {
    unit: text(unit), plan: text(plan), tracer: text(tracer), tasks: named,
    branch, base: text(base), commits: Array.isArray(commits) ? commits.filter((sha): sha is string => typeof sha === 'string') : [],
  }
  const { count } = openQuestions(file)
  // The questions ride on the open unit too, so the /pb-plan page lists them under it (the page bounds what it shows), and
  // FOR YOU asks them.
  const waiting = openQuestions(file).kept
  if (waiting.length > 0) Object.assign(open, { questions: waiting })
  const listed = humanQueue(file).filter(({ kind }) => kind === 'question')
  const asked = { count: listed.length, texts: listed.map(question => String(question?.ambiguity ?? '')) }
  // The open ones a task that ended green probably settled, which the human can close at once.
  const likelySettled = questionCounts(file).settled
  return { key: `${branch} ${String(baseSha)}`, taskStages: [...new Set(stages)], ...(typeof url === 'string' && url !== '' ? { prUrl: url } : {}), open, ...(count > 0 ? { questions: count } : {}), ...(likelySettled > 0 ? { likelySettled } : {}), ...(asked.count > 0 ? { asked } : {}) }
}


// A plan path the unit record names is read only inside the repo: relative, with no ".." part.
const inRepo = (path: unknown): path is string => typeof path === 'string' && path !== '' && !path.startsWith('/') && !path.split(/[\\/]/).includes('..')

// The unit with the [HUMAN] tasks its plan still has unticked under its heading, as pb publish reads them. A unit with no
// plan, or a plan that does not read, has none. Never throws.
async function withHumanLeft($: EngineInterface, unit: Unit | null, file: unknown): Promise<Unit | null> {
  const { plan, unit: name } = (file ?? {}) as { plan?: unknown; unit?: unknown }
  if (!unit || !inRepo(plan) || typeof name !== 'string' || name === '') return unit
  const text = await readHomeText($, plan)
  if (text === null) return unit
  const left = humanTasksLeft(boxesUnder(text, name))
  return left.length > 0 ? { ...unit, humanLeft: left } : unit
}

// The paths run/changed.json lists ({ path, status } entries), or null when it is absent or does not read.
export function changedOf(file: unknown): string[] | null {
  if (!Array.isArray(file)) return null
  return file.map(entry => (entry as { path?: unknown })?.path).filter((path): path is string => typeof path === 'string' && path !== '')
}

export type PlanRead = ReturnType<typeof parsePlan>

// Where the plan is: the path the ledger names, else the one the open unit's unit.json names, else the one the last run pb
// kept names. A publish run's ledger names none, and with no run going there is no ledger and, once published, no unit.
// Only a path inside the repo counts.
// With no run, no unit and no kept run naming one, the newest parked unit's plan is the plan: every unit may be parked.
async function planPathOf($: EngineInterface, ledger: Ledger | null, unitFile: unknown, cache?: Map<string, KeptRun>, parked: ParkedEntry[] = []): Promise<string | null> {
  const named = [ledger?.plan?.path, (unitFile as { plan?: unknown } | undefined)?.plan].find(inRepo)
  if (named) return named
  const newestFirst = (await readKeptRuns($, cache)).sort((a, b) => (Date.parse(b.endedAt ?? '') || 0) - (Date.parse(a.endedAt ?? '') || 0))
  return newestFirst.map(run => run.ledger?.plan?.path).find(inRepo) ?? [...parked].reverse().map(entry => entry.plan).find(inRepo) ?? null
}

// The plan MD at `path`, parsed, or null when there is no path or the file is missing, empty or unreadable. Never throws.
async function readPlan($: EngineInterface, path: string | null): Promise<PlanRead | null> {
  if (path === null) return null
  const text = await readHomeText($, path)
  return text === null || text.trim() === '' ? null : parsePlan(text)
}

export type Polled = { sessionMode?: unknown; parked?: ParkedWait[]; planQuestions?: unknown[]; ledger: Ledger | null; tests: string[]; testsComplete: boolean; now: number | null; unit: Unit | null; changed: string[] | null; plan?: PlanRead | null; planPath?: string | null; since?: string | null; codeRun?: CodeRun | null; prUrl?: string | null; task?: TaskFacts | null; earlierAgents?: number; earlier?: EarlierSpend | null }

// The pieces the poller reads; spawns are the mod's own, so render takes them from memory.
// spawns: this session's, so a stage its own agents are still running never reads as stranded.
// kept: the kept runs read before, by folder (readKeptRuns).
export async function pollInputs($: EngineInterface, spawns: Spawn[] = [], kept?: Map<string, KeptRun>): Promise<Polled> {
  const { ledger, tests, testsComplete, now } = await readInputs($, spawns)
  const [queue, changedFile, parked, parkedEntries, [record, self]] = await Promise.all([readQueue($), readJson($, CHANGED), readParked($), readParkedEntries($), Promise.all([ledger ? null : readProjectJson($, '.pairingbuddy/run/session-mode.json'), readSelf($)])])
  // With no run open, the session's own auto verdict (shared-node/session-mode.mjs), which counts only for this session.
  const sessionMode = self !== undefined && (record as { sessionId?: unknown } | null)?.sessionId === self ? record : null
  const unit = unitOf(queue)
  const unitFile = unit === null ? undefined : queue
  // The plan is named by the ledger, the unit record, a kept run or a parked unit, so it is read once they are.
  const planPath = await planPathOf($, ledger ?? null, unitFile, kept, parkedEntries)
  const plan = await readPlan($, planPath)
  // With no unit open, /pb-questions asks the plan's questions, so they are counted as the unit's would be.
  const planQuestions = unit === null ? openQuestions(queue).kept : []
  // A stop that waits on nobody, answered or left to the session under auto, reads so on every view (shared-node/needs-you.mjs).
  const questions = (unitFile as { questions?: unknown[] } | undefined)?.questions ?? []
  return { sessionMode, ledger: (withAnsweredStop(ledger, questions, await nothingCanGoOn($, ledger)) as Ledger) ?? null, tests, testsComplete, now: now ?? null, unit: await withHumanLeft($, unit, unitFile), changed: changedOf(changedFile), plan, planPath: plan ? planPath : null, ...(parked.length > 0 ? { parked } : {}), ...(planQuestions.length > 0 ? { planQuestions } : {}) }
}

type PolledState = { sessionMode?: unknown; parked?: ParkedWait[]; planQuestions?: unknown[]; plan?: PlanRead | null; planPath?: string | null; ledger: unknown; tests: string[]; testsComplete?: boolean; now: number | null; unit?: Unit | null; since?: string | null; changed?: string[] | null; codeRun?: CodeRun | null; prUrl?: string | null; task?: TaskFacts | null; earlierAgents?: number; earlier?: EarlierSpend | null } | null

// The one place the atom's loosely typed ledger is narrowed; null until the first poll, which reads as idle.
export function fromPolled(polled: PolledState, spawns: Spawn[], calls: Call[] = [], published: Published | null = null): Inputs {
  return {
    ledger: (polled?.ledger ?? undefined) as Ledger, spawns, calls, tests: polled?.tests ?? [], testsComplete: polled?.testsComplete ?? false, now: polled?.now ?? undefined,
    unit: polled?.unit ?? null, since: polled?.since ?? undefined,
    ...(polled?.parked ? { parked: polled.parked } : {}), sessionMode: polled?.sessionMode,
    ...(polled?.planQuestions ? { planQuestions: polled.planQuestions } : {}),
    plan: polled?.plan ?? null, planPath: polled?.planPath ?? null, changed: polled?.changed ?? null, codeRun: polled?.codeRun ?? null, prUrl: polled?.prUrl ?? null, published, task: polled?.task ?? null, earlierAgents: polled?.earlierAgents ?? 0, earlier: polled?.earlier ?? null,
  }
}

export type ScenarioRow = { description: string; tests: string[] }

// Where pb keeps each ended run (keepRun in shared-node/unit-files.mjs): reports/runs/<runId>/ with its ledger, its returns
// and kept.json, which names its unit, when it ended and the pull request a publish opened.
const KEPT_RUNS = '.pairingbuddy/reports/runs'

// A kept run as the report reads it: its returns stand in for the session's calls, so a review outlives the session.
export type KeptRun = { ledger: Ledger; unit: string | null; endedAt?: string; prUrl?: string; calls: Call[]; scenarios?: ScenarioRow[]; scenarioTree?: ScenarioNode[]; testRows?: TestRow[] }

// One kept run, or null when its ledger does not read. A return whose pb_key is not its file's name is left out.
async function readKeptRun($: EngineInterface, dir: string): Promise<KeptRun | null> {
  const [kept, ledger] = await Promise.all([readJson($, `${dir}/kept.json`), readJson($, `${dir}/ledger.json`)]) as [{ unit?: unknown; endedAt?: unknown; prUrl?: unknown } | undefined, Ledger]
  if (!ledger || typeof ledger !== 'object') return null
  let names: string[] = []
  try {
    names = (await $.fs.list(`${await sessionHome($)}/${dir}/artifacts`)).filter(entry => entry.kind === 'file').map(entry => entry.name)
  } catch {
    // A run with no returns kept still reports its ledger.
  }
  const returns = await Promise.all(names.filter(name => name.endsWith('.json') && !name.startsWith('.')).map(async name => ({ key: name.slice(0, -'.json'.length), input: await readJson($, `${dir}/artifacts/${name}`) as Record<string, unknown> | undefined })))
  const calls = returns.filter(({ key, input }) => input?.pb_key === key).map(({ input }) => ({ input: input as Record<string, unknown> }))
  const scenariosKey = scenariosKeyOf(names, ledger)
  const raw = scenariosKey === null ? undefined : calls.find(call => call.input.pb_key === scenariosKey)?.input.scenarios
  const scenarios = scenariosKey === null ? undefined : scenarioRows(raw)
  const tree = scenariosKey === null ? undefined : scenarioTree(raw)
  const testsKey = newestKeyAmong(names, isStandingTests(ledger))
  const rows = testsKey === null ? undefined : testRowsOf(calls.find(call => call.input.pb_key === testsKey)?.input)
  const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined)
  return { ledger, unit: text(kept?.unit) ?? null, endedAt: text(kept?.endedAt), prUrl: text(kept?.prUrl), calls, scenarios, ...(tree ? { scenarioTree: tree } : {}), ...(rows ? { testRows: rows } : {}) }
}

// Every run pb kept, in no order. Never throws: a folder that does not list is no runs, and a run that does not read is left out.
// cache: the runs read before, by folder. pb writes a run's kept.json last and never changes it after, so a run read with its
// end is read once; one read before its end is read again.
export async function readKeptRuns($: EngineInterface, cache?: Map<string, KeptRun>): Promise<KeptRun[]> {
  try {
    const entries = await $.fs.list(`${await sessionHome($)}/${KEPT_RUNS}`)
    const read = async (name: string) => {
      const known = cache?.get(name)
      if (known) return known
      const run = await readKeptRun($, `${KEPT_RUNS}/${name}`)
      if (run?.endedAt) cache?.set(name, run)
      return run
    }
    const runs = await Promise.all(entries.filter(entry => entry.kind === 'dir').map(entry => read(entry.name)))
    return runs.filter((run): run is KeptRun => run !== null)
  } catch {
    return []
  }
}

// What the report lists in full where a gate question folds: the standing scenarios and every changed file. With them, the
// scenarios with their ids and the placeholders' test rows, which tie each test to its test case, so the report and the task
// page group the tests under their scenarios. Never throws.
export async function readReportLists($: EngineInterface, ledger: Ledger): Promise<{ scenarios?: ScenarioRow[]; scenarioTree?: ScenarioNode[]; testRows?: TestRow[]; changed: string[] | null }> {
  const [artifact, testsFile, changedFile] = await Promise.all([readStandingReturn($, ledger, scenariosKeyOf), readStandingReturn($, ledger, standingTestsKey), readJson($, CHANGED)])
  const raw = (artifact as { scenarios?: unknown } | undefined)?.scenarios
  const scenarios = artifact ? scenarioRows(raw) : undefined
  const tree = artifact ? scenarioTree(raw) : undefined
  const rows = testRowsOf(testsFile)
  return { scenarios, ...(tree ? { scenarioTree: tree } : {}), ...(rows ? { testRows: rows } : {}), changed: changedOf(changedFile) }
}

// A test row as the task page and the report read it: the test and the test case and scenario it is for.
export type TestRow = { test_id: string; test_case_id?: string; scenario_id?: string }
export type ScenarioNode = { id: string; description: string; cases: { id: string; description: string }[] }

// The test rows a test list holds, or undefined when it holds none.
function testRowsOf(file: unknown): TestRow[] | undefined {
  const { tests } = (file ?? {}) as { tests?: unknown }
  if (!Array.isArray(tests)) return undefined
  const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined)
  const rows = tests.map(row => row as Record<string, unknown>).filter(row => text(row?.test_id)).map(row => ({ test_id: row.test_id as string, ...(text(row.test_case_id) ? { test_case_id: row.test_case_id as string } : {}), ...(text(row.scenario_id) ? { scenario_id: row.scenario_id as string } : {}) }))
  return rows.length > 0 ? rows : undefined
}
