#!/usr/bin/env node
// pb: deterministic workflow CLI. Verbs live in the VERBS table; later tasks add more.
import { postableComment, postedLine } from "../shared-node/pr-comment.mjs";
import { changeMoveReason } from "../shared-node/approval-carry.mjs";
import { earlySuiteDue, fullRunStanding, fullSuiteStage, lastGreenSha, lastTaskGreen, reusableFull, suiteAtHead, suiteSummary, unitSuites } from "../shared-node/full-suite.mjs";
import { laterFixJudge } from "../shared-node/stale-findings.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { caseMismatchText, caseOnlySpelling, declaresTest, isDefinedIn, testBlockOf } from "../shared-node/test-names.mjs";
import { namesIn } from "../shared-node/ran-tests.mjs";
import { placeholderReason } from "../shared-node/placeholder-test.mjs";
import { envBlocker, skipGuardVars } from "../shared-node/env-guard.mjs";
import { handedFailing, placeholdersBase, resolveTestName } from "../shared-node/existing-tests.mjs";
import { CheckpointRefused, droppedNote, isStatePath, statePathsListed, OwnTestFileChanged, OutsideStepScope, isRetype, CheckpointStopped, CommitHookRefused, assertCurrentKey, assertKeyIsCurrent, branchOf, checkedPath, checkpointVerbSteps, commitPaths, diffOfCommit, fileAtCommit, headOf, treeOfCommit, workingTreeOf, isCheckpointCall, isKey, isOnHead, parseRollbackArgs, planCommit, remainingFiles, statusEntries, stepCommitType, stepRoles, stepRunsFor, stepTests, taskTypesOfStep, typesByPaths, untrackedFiles, writesDiff } from "../shared-node/checkpoint.mjs";
import { repeatAfterPass, repeatingNode } from "../shared-node/repeat.mjs";
import { gateFacts } from "../shared-node/gate-facts.mjs";
import { backToRedRecord, cycleRefusal, rebuildStop, reopenedRecord } from "../shared-node/cycle-route.mjs";
import { baselineFailures, excusedByBaseline, failed, greenBefore, judgedRecord, runKey, suiteGreen, suiteRed, testsOnly } from "../shared-node/baseline.mjs";
import { judgedShrink, shrankDoubt, shrinkText, suiteReach } from "../shared-node/suite-shrink.mjs";
import { judgedConditions, unmetConditions, unmetText } from "../shared-node/done-conditions.mjs";
import { RestoreFailed, leftChanged, proofDoubtText, proveByMutation, sendBackText } from "../shared-node/mutation-proof.mjs";
import { GAPS_NO_BUILD, GAPS_SPENT, withUntestedGaps, acceptanceGaps, codeFilesOf, edgeBehaviourProblem, edgeGapStates, edgeGapsReport, edgeGapsToHand, gapDoubtText, gapsWithNoTestCase, newBehaviourOf, noTestCaseText, pendingEdgeGaps, sourceTextOnly, testBodyOf, unbuiltEdgeGaps, withBlockedGapsLeft, namedFullEnvTest, newStructureOf, withEdgeGaps, withFullEnvCover, withGapsHanded, withGapsLeft } from "../shared-node/edge-behaviour.mjs";
import { KEEP_LOCAL_LABEL, PUBLISH_LABEL, REVIEW_FIRST_LABEL, acting, draftTextLine, draftTextProblems, confirmedPrints, openDraftDefects, addRedoNote, appendGuidance, recordAnswer, GO_ON_WAIT, PUBLISH_GATE, answeredGate, carriedReviewDoubt, fixedReviewFindings, runLaterFixJudge, suiteGreenAtHead, untestedScenarios, findingGist, isHumanApproved, reviewQueuedAtTaskEnd, triageUnfixed, reviewDoubts, goOnQuestion, approvalRecord, askReason, autoPublishPasses, blockingGate, deferredAtGate, endReviewFacts, dueGate, fileHash, fullQuestion, gateQuestion, gatesFor, isPassed, isBindingRefusal, currentBinding, redoDraft, reopenStage, scopeDoubts, publishApproval, publishBinding, publishFacts, publishLint, publishVoidReason, questionDoubts, recordApproval, reopenedGate, statedTypeOf, takeBackRedoNote, typePassedOn, voidPublish, withdrawApproval, withdrawnStanding } from "../shared-node/gates.mjs";
import { isHumanWait, recordWaitAnswer } from "../shared-node/human-waits.mjs";
import { addTypedNote, recordTyped } from "../shared-node/typed-record.mjs";
import { handDecisionToBuild, writeDecision } from "../shared-node/task-decision.mjs";
import { typedRule } from "../shared-node/typed-answer.mjs";
import { KINDS, LEDGER_VERSION, UNOWNED, isPublishRun, isRefreshRun, ownerAgeMs, seenRecently, LedgerRefused, LedgerShaMismatch, NoHandEdit, acceptLedger, readLedger, updateLedger, writeLedger } from "../shared-node/ledger.mjs";
import { adoptNeedsForce, ownerProcessAlive } from "../shared-node/stranded.mjs";
import { ownerProbe } from "../shared-node/owner-process.mjs";
import { DEFAULTS as GIT_DEFAULTS, GitConfigRefused, baseBranch, defaultBranchOf, gitConfigPath, isBranchProtected, loadGitConfig, protectedBranches, readGitConfig, validateGitConfig } from "../shared-node/gitconf.mjs";
import { doctorWarnings } from "../shared-node/git-doctor.mjs";
import { remoteOf } from "../shared-node/git-files.mjs";
import { isChangelogPath, isKeptBothChangelog, keepBothChangelog } from "../shared-node/changelog-merge.mjs";
import { GENERATOR_TIMEOUT_MS, GeneratedRefused, REBUILD_SUBJECT, declaredGenerators, generatorFailedSuite, generatorsOf, isGeneratedOf, mendSweep, mergeSplit, rebuildDue } from "../shared-node/generated-files.mjs";
import { outsideGlobs } from "../shared-node/glob-match.mjs";
import { PlanRefused, boxesUnder, checkboxes, planFile, planLocation, replaceFile, tickPlanBox, withHandDone, withMergedByPb, withSkipped, withTicked, writePlanText, writePrLine } from "../shared-node/plan-boxes.mjs";
import { humanTasksLeft, insertTaskInUnit, removeTask, replaceTask } from "../shared-node/plan-text.mjs";
import { choosePlan, configFileOf, createPlan, listPlans, planDirOf, planFileOf } from "../shared-node/plan-store.mjs";
import { sliceProblems } from "../shared-node/slice-check.mjs";
import { draftSteps, renderPlanDraftPage } from "../shared-node/plan-draft-page.mjs";
import { KEPT_LOCAL_REASON, NO_COMMITS_REASON, commitsOutsideTasks, PR_URL, isPureRebase, rewrittenBranch, branchShapeProblem, foreignPrReason, prCreateArgv, prEditArgv, prRefreshViewArgv, prViewArgv, publishSteps, pushArgv, recordedTasks, SUITE_STAGE, suiteMissingOnHead, refreshPrReason, targetBranch, untickedTasks, upstreamArgv, unitRefPrefix } from "../shared-node/publish.mjs";
import { UnitStatusRefused, unitStatus as baseStatusOf } from "../shared-node/unit-status.mjs";
import { UnmatchedCommit, keptByMerge, remapCommits, undoesRebase } from "../shared-node/rebase-map.mjs";
import { UnitRefused, newTaskRecord, newUnit, renderBranch } from "../shared-node/unit.mjs";
import { ceilingReached, ceilingRefusal, defectsLeft, findingPrint, leftNote, openedFromReview, publishDefectDecision, scopeFiles } from "../shared-node/rework-limits.mjs";
import { defectReworkAnswer, defectsAmbiguity, withDefectsForReview } from "../shared-node/draft-defects.mjs";
import { chainOf, readReworkLedger, recordReworkRound, ledgerKeyOf } from "../shared-node/rework-ledger.mjs";
import { pbConfigChanges, withNotes } from "../shared-node/human-queue.mjs";
import { approvalSummary } from "../shared-node/approval-summary.mjs";
import { ANSWERED, linkedToStop, questionCounts, stopLink, stopStanding } from "../shared-node/needs-you.mjs";
import { QuestionRefused, addQuestions, taskTitle, answerAct, answeredQuestions, rejudgeQuestions, settleQuestion, settleVerb, markLikelySettled } from "../shared-node/questions.mjs";
import { isKnownConfig, putBack, recordConfigChange } from "../shared-node/config-known.mjs";
import { dropDrafts, holdDraft, readDrafts, recordDraft } from "../shared-node/drafts.mjs";
import { unitCandidates, unitNamed } from "../shared-node/unit-names.mjs";
import { SPIKE_SETUP_FILE, abandonRun, proposalsPathOf, readProposals, readQueue, answerQuestionInUnit, clearQuestionsInUnit, closeLikelySettledInUnit, reopenApprovedDoubts, settleQuestionInUnit, settleVerbOf, closeUnit, decideInUnit, deferQuestionsInUnit, queueAtGate, queuePathOf, takePlanQuestions, endRun, keepRun, KEPT_RUNS, unitIsOpen } from "../shared-node/unit-files.mjs";
import { OUTPUT_MAX_BUFFER } from "../shared-node/output-buffer.mjs";
import { CHANGED_FILE, CORPUS_FILE, GIT_ENV, SUBJECT_DIFF_FILE, SUBJECT_PIECES_DIR, buildCorpus, changedArgv, namedFiles, nearestFiles, parseChanged, parseTracked, piecePath, repoRelative, earlierRoundOf, reviewBaseOf, subjectDiffArgv, subjectIndex, subjectPieces, subjectStatArgv, trackedFilesArgv } from "../shared-node/snapshot.mjs";
import { MERGE_SETTLE, MergeInProgress, RollbackRefused, mergeInProgress, pathsOfCommit, removeCreated, rollbackCommitted, rollbackTo, rollbackUncommitted } from "../shared-node/rollback.mjs";
import { normalizeApproach } from "../shared-node/mistake-check.mjs";
import { addedSkipMarkers, onlyResolvesConflicts, taskOwnStart } from "../shared-node/skip-markers.mjs";
import { configDiff } from "../shared-node/config-seen.mjs";
import { parseFixNotes, rollbackHeading } from "../shared-node/fix-notes.mjs";
import { StackRefused, closedParentReason, dependencyChainOf, inferredDependency, inferredStackDoubt, partParentDoubt, restackAct, stackFor } from "../shared-node/stack.mjs";
import { renumberPbRepeats, withRenamedTasks } from "../shared-node/task-numbers.mjs";
import { handDoneTitles, humanRecorded, humanTaskProblems, isHumanTitle, letterChainNotices, parsePlan, planStep, stepPastHumans, taskDone, unitStates } from "../shared-node/plan.mjs";
import { readsPieces } from "../shared-node/lens-merge.mjs";
import { unitSummary as unitSummaryForLenses } from "../shared-node/unit-summary.mjs";
import { clearRunInputs, publishTask, retaskProblem, retaskedLedger, runEndProblem, runTask, stampedTask, taskText, withoutStaleQuestions } from "../shared-node/run-task.mjs";
import { checkCoverage, missingChecks } from "../shared-node/check-detect.mjs";
import { shellWord } from "../shared-node/shell-word.mjs";
import { gitLooker, standingSplit } from "../shared-node/finding-standing.mjs";
import { findRunRoot } from "../shared-node/run-root.mjs";
import { healHumanQueue, recoverCountedQuestions } from "../shared-node/question-recovery.mjs";
import { HUMAN_WAIT_FILE, humanLinesIn } from "../shared-node/human-wait.mjs";
import { ROUTED_VERBS, refusalState, standingRefusal } from "../shared-node/refused-verb.mjs";
import { planStepFor, readUnitPlanTasks, unitReadyToPublish } from "../shared-node/next-unit.mjs";
import { CRASH_FILE } from "../shared-node/crash.mjs";
import { KEY_TOKEN, buildKey, parseKey } from "../shared-node/keys.mjs";
import { carriedTests, closedTestsPutBack, isClosedCycle, recheckRoutes } from "../shared-node/build-pass.mjs";
import { LOOP_FILE, noteTold, stateFingerprint } from "../shared-node/auto-loop.mjs";
import { SKIP_HOLD, planShaOf, readSkips, skipsPathOf } from "../shared-node/route-skip.mjs";
import { autoRunOf, isAutoMode } from "../shared-node/auto-mode.mjs";
import { SESSION_RECORD_SOURCE, autoNow } from "../shared-node/session-mode.mjs";
import { HARD, STALL_AFTER, routeOf as holdRouteOf, conflictRunStep, pausedOver, retryCause, sendBackMayGo, dirtyHold, takeBaseHold, takeInStep, takeInWay, triesSpentAt, withStageTry } from "../shared-node/auto-route.mjs";
import { clearPause, limitHold, readPause, writePause } from "../shared-node/pause.mjs";
import { noteBuildDrift, readDriftMarker } from "../shared-node/session-build.mjs";
import { driftOver } from "../shared-node/build-drift.mjs";
import { parseProblem, parseRefusalText } from "../shared-node/parse-check.mjs";
import { autoParkInfo, futileOf, runStatus, stageStopOf, statusText, actionFor, readRun, seenRun, unlessRefusedNoRun } from "../shared-node/next-action.mjs";
import { plainName, stageRun } from "../shared-node/plain-names.mjs";
import { needsTestSelection, returnFileKey } from "../shared-node/stage-graph.mjs";
import { LENS_MAP, lensRoundAt, buildReport, rolledBackCount, closeStage, finishProblems, handoffProblem, unkeepableFixProblem, keptIntakeReturn, lensRecordOf, newestReturn, newestReturnMatching, perTestOf, readReportOf, readReturn, refactorSteps, resumeOf, returnsAt, scenariosKey, standingScope, suiteRedProblem, unknownSpend, writeReport } from "../shared-node/stage-run.mjs";
import { CYCLE_STEPS, SELECTOR_FIELDS, coveredBy, staleRecord } from "../shared-node/cycle-rules.mjs";
import { droppedCaseRowIds, familyRows, finalCheckRows, fixesToSetAside, scenariosVersions } from "../shared-node/standing-scenarios.mjs";
import { failingBlock, failingIdsInTask, failingTestIds, outsideFailures, scenariosProblem, spikeDocumentProblem } from "../shared-node/handoffs.mjs";
import { FAILED_STATUS, REDO_STATUS, safetyNetStages, graphFor, withStageStatus, isStageActive, isStageUnstarted, isVoidedAttempt, loadStages, nextAttempt, runTypeOf, nextStage } from "../shared-node/stages.mjs";
import { ConfigHashChanged, NoRunnerTakes, TestRunRefused, exampleFor, acceptancePlans, batchSpeaksForAll, closedCheckGroups, collectedNoTest, failingRuns, namesTest, ownFilePlan, cycleRun, failedRunsText, wholeRunnerPlan, isTestFileOf, ranNoTest, runnerIdOfTestFile, fullSuitePlans, narrowPlans, parsePlans, timedOutText, hasSelector, withFileRunner, lintNote, meetsStep, readTestConfig, selectorAdvice, passBudget, runPlan, runPlans, runRecord, fixWords, selectedPlans, settledRuns, skippedRerun, fullTierRun, fullTierEnv, narrowRerun, taskTestRows, testDirectoryOf, testPlan, validatedConfigHash, maxTestSecondsOf } from "../shared-node/test-run.mjs";
import { addedLines, finalCheckRowIds, heavyTestProblem, suiteSpawnProblem } from "../shared-node/final-checks.mjs";
import { finalCheckResults, liveFinalChecks, pendingFinalChecks, unitFinalChecks, withFinalChecks } from "../shared-node/final-check-results.mjs";
import { isLiveCheck, mainBeforeParityProblems, realFinalChecks, taskFinalChecks, withOpenChecks } from "../shared-node/plan-checks.mjs";
import { missingLabels, missingLabelText } from "../shared-node/pr-labels.mjs";
import { addAllowedFolder, allowedFolders, isInside, removeAllowedFolder } from "../shared-node/allowed-folders.mjs";
import { FINDINGS_FILE, allowLeak, leakRefusalText, outgoingFindings, pendingLeaks } from "../shared-node/leak-check.mjs";
import { HOME_REPO_FILE, authorEmails, crossRepo, homeRepoOf, identityOf } from "../shared-node/repo-boundary.mjs";
import { keepRunnerNames, namingRunArgs, runNamesTests, runnerNames } from "../shared-node/runner-names.mjs";
import { ATTEMPT_CAP, BLOCKED, CHECK_FAILED, COMMIT_FAILED, MISSING_ARTIFACT, CONFIG_CANNOT_RUN, STAGE_STOP_REASONS, TESTS_NOT_BUILT } from "../shared-node/stop-codes.mjs";
import { failingCount, refusalSummary } from "../shared-node/run-summary.mjs";
import { unitStatusRunning, withUnitStatusMark } from "../shared-node/unit-status-mark.mjs";
import { baseMoveOf, heldBaseLift, heldBaseRef, parentPublishedCause, parentPublishedOf, unpublishedRootOf, markSettled, offerCause, recordOffer, queueHumanTask, parkRun, parkedAnswerLines, parkedContext, parkedDirOf, parkedEntries, parkedLedgerPath, parkedRootOf, parkedUnitNames, parkedUnitPath, readEntry, retireEntry, retiredRootOf, settledEntries, staleStopOf, unparkRun, writeEntry } from "../shared-node/parked.mjs";
import { staleClearing, staleStop, staleWords } from "../shared-node/stale-stop.mjs";
import { answerWord, autoGateCause, firstPendingTask, greenWorkAt, isHeld, openPartOf, parkedAnswers, parkedRoute, parkedUnitName, parkedWait, settledTypeAsk, settlesItself, staleRoute } from "../shared-node/parked-view.mjs";
import { lineChoices } from "../shared-node/ask-evidence.mjs";
import { pbBuild } from "../shared-node/pb-build.mjs";
import { firesFor, retireStale, staleRestoreTasks } from "../shared-node/detector-born.mjs";
import { parkedPaths } from "../shared-node/parked-paths.mjs";
import { isOrphaned, parkingAction, parkingFacts } from "../shared-node/park-route.mjs";
import { PrLintRunRefused, listRepoLabels, prBodyPath, prLintPath, newestDraftKey, readDraftArtifact, readPrSubject, readUnit, refreshBodyPathOf, refreshPathOf, runPrLint, sha256 } from "../shared-node/pr-lint-run.mjs";
import { derivedSetup, readyProblem, runSetup, runnerFor } from "../shared-node/ready.mjs";
import { linearSince, readReady, readyMove, readyStamp, writeReady } from "../shared-node/ready-stamp.mjs";
import { isResolutionError } from "../shared-node/resolution-error.mjs";
import { PROPOSABLE, ProposalRefused, parsedValue, valueAt, withValue } from "../shared-node/config-propose.mjs";
import { stallAfter, stalled, stalledTries, withTry } from "../shared-node/limits.mjs";
import { progressLine, refusalRoute } from "../shared-node/step-recovery.mjs";
import { isLongVerb, recordJobExit, runAsJob, takeJobEnv } from "../shared-node/long-job.mjs";
import { stageDead, stageLimit } from "../shared-node/stage-liveness.mjs";
import { nextStalledRuns, watchDecision, watchGate } from "../shared-node/watch.mjs";
import { headlessEnv } from "../shared-node/headless-env.mjs";
import { changedSince, dirtyOids, runLeftovers, treeRecord, withWritten, writtenDuring } from "../shared-node/leftovers.mjs";
import { attemptPutAway, putAwayAtStart, putAwayStopped, recordMergeDoubt } from "../shared-node/attempt-start.mjs";
import { mergeRefOfTask } from "../shared-node/ref-merge-task.mjs";
import { releasedBySwitch } from "../shared-node/movable.mjs";
import { pbTypeLine, statedOf, statedType } from "../shared-node/stated-type.mjs";
import { appendCallResult, splitCall } from "../shared-node/call-results.mjs";
import { MEND_CONTEXT, PUBLISH_RUN_FILES, baseMoved, baseTakeInDue, publishTakeInOf, conflictFilesLeft, conflictMendStep, conflictsLeft, freshMendTask, freshSuiteMendTask, isConflictMendTitle, isSuiteMendTitle, mendTaskEdits, mendRouteFor, mendTaskType, nothingToMendAt, nothingToMendIn, pinnedRoute, mendCommitsOf, mendResolvedUncommitted, pendingMendMerge, conflictHold, conflictMendAction, conflictMendTask, conflictNeedingTask, failedSuiteNeedingTask, unitDeletedIn, nextMendNumber, mendTask, runForBase, baselineBehindMerge, suiteMendsDone, CODE_MEND_TYPE, isMendRun, isMergeReviewTitle, mergeReviewDue, mergeReviewTask, mergesNeedingReview, reviewedMergesOf, withMendReviewedMerges, withMergeReviewed, droppedMergeRoute, heldBaseRoute, isRestoreRun, markedFilesAt, restoreRan, restoreStepOf, restoreVerdict } from "../shared-node/unit-end.mjs";
import { FILE_FORMS, TextInputRefused, proposeLine, withFileForms } from "../shared-node/file-forms.mjs";
import { VERB_CLASSES, ensureShim, handedLines, humanCommand, humanLine, isHelpLine, matchVerb, pbCommand, shaMismatchRemedy, taskDoneCommand, typedCommand } from "../shared-node/verbs.mjs";
import { unitGitCwd } from "../shared-node/unit-git-cwd.mjs";
import { PB_GAPS_FILE, recordPbGap } from "../shared-node/pb-gaps.mjs";
import { baseStep, baseStepWords, isBranchWork, planBaseOf, withBasePr } from "../shared-node/plan-base.mjs";
import { humanStepWaitWords, unitsBeforeHumanStep, unitsBeforePromotion } from "../shared-node/human-step.mjs";
import { checkRedText, fixProposal, mendChoice, redCause, redChecks, redSignature, sameRedStart, withGreenChecks } from "../shared-node/check-red.mjs";
import { readStageInputs } from "../shared-node/stage-inputs.mjs";
import { inputsChanged } from "../shared-node/futile-rerun.mjs";
import { renameLeftovers, renamesBetween } from "../shared-node/rename-leftovers.mjs";
import { stagePaths } from "../shared-node/stage-paths.mjs";
import { droppedBaseWork, droppedHold, droppedText, restoreTask, restoreTitle } from "../shared-node/dropped-base-work.mjs";

export { KINDS };
const RUN_OPEN_KINDS = KINDS.filter((k) => k !== "refresh");

// The one line each verb's usage error names, and what pb --help and pb <verb> --help print, so the two never drift.
export const USAGE = {
  rollback: "pb rollback [--artifact] [--unjudged] --from <key>",
  snapshot: "pb snapshot",
  "unit open": "pb unit open --type <type> --slug <slug> [--branch <name>] [--plan <plan.md>]",
  "unit fix": "pb unit fix (with the pull request's branch checked out)",
  "unit status": "pb unit status",
  "unit rebase": "pb unit rebase [--onto <unit>]",
  "unit merge": "pb unit merge <ref> | pb unit merge --continue | pb unit merge --abort",
  "unit park": "pb unit park [[<unit>] --hold '<why it waits for the human>']",
  "unit rework": "pb unit rework <unit> [--onto <unit>] '<what to change>'",
  "unit switch": "pb unit switch <parked id>",
  "unit drop": "pb unit drop <unit> '<why>'",
  "git doctor": "pb git doctor",
  "human watch": "pb human watch --session <session id> [--plugin-dir <dir>] [--hours <n>]",
  "human pause": "pb human pause",
  "human resume": "pb human resume",
  "pr lint": "pb pr lint",
  "run open": `pb run open --kind ${RUN_OPEN_KINDS.join("|")} | pb run open --kind code [--plan <plan.md>]`,
  "run retask": "pb run retask",
  "run end": "pb run end",
  "pr refresh": "pb pr refresh",
  "gate eval": "pb gate eval",
  "gate withdraw": "pb gate withdraw <gate> '<why>'",
  "human approve": "pb human approve <gate> ['<your words>']   (words in place of a choice never approve: the step goes back with them as guidance)",
  "human parked": "pb human parked list | pb human parked <id> <answer> | pb human parked <id> rework '<what to change>' | pb human parked <id> redo '<your words>'   (a parked unit's own wait, while another unit builds: publish|keep-local, review (pb reviews the files resolved by hand in its base merge first, then asks again), approve|redo|stop, go-on|stay-stopped; words typed in place of a choice go with the answer they land as: rework, redo, go-on; pb human approve answers only the open unit)",
  "human abandon": "pb human abandon",
  "human reopen": "pb human reopen --plan <plan.md>",
  "human cut-test": "pb human cut-test <test_id>... --reason '<why>'",
  "human adopt": "pb human adopt [--force]",
  "human accept": "pb human accept [--legacy <unit> --plan <plan.md>]",
  "human answer": "pb human answer <question number> '<your answer>' | pb human answer settled",
  "human config": "pb human config keep <n>... | reverse <n> | show [<n>]",
  "human leak": "pb human leak allow all | refuse",
  "human ready": "pb human ready all | pb human ready rework '<unit>: <what to change>'",
  "human task": "pb human task done <task number or title> [--plan <plan.md>] | pb human task skip <task number or title> ['<reason>'] [--plan <plan.md>]",
  "human allow-folder": "pb human allow-folder add <folder> | remove <folder> | list",
  "human take-base": "pb human take-base",
  "human base": "pb human base create|update|land [--plan <plan.md>]",
  test: "pb test [--full | --baseline]",
  checkpoint: `pb checkpoint --step ${checkpointVerbSteps().join("|")} --from <key>`,
  "plan next": "pb plan next [<plan id> | <plan.md>] [--dry-run]",
  "plan new": "pb plan new <title>",
  "plan list": "pb plan list",
  "plan slices": "pb plan slices [<plan id>]",
  "plan draft": "pb plan draft [<plan id>] [--no-open]",
  "question settle": "pb question settle <n> --rework | --run | --restack | --keep",
  "question add": "pb question add [--recommend '<what you would do, which pb takes as its answer>'] --text <one plain line on what is decided and why it matters, then the details> | --text-file <path|->   (a gap in pb itself, not in the project: pb question add --pb-gap --text <what is wrong in pb>, which goes to pb's gaps record and never into the task)",
  "config propose": "pb config propose <test-config.json|git-config.json> <key> <value> | --value-file <path|-> --reason <words> | --reason-file <path|->   (a file under .pairingbuddy/run/input/, written with the Write tool, holds a value the Bash guard refuses inline)",
  checks: "pb checks",
  "final-check": "pb final-check <id> --pass|--fail --note <what happened> | --note-file <path|-> | pb final-check run",
  "guidance record": "pb guidance record --mode auto|human --kept <n> --dropped <n> [--doubt <words> | --doubt-file <path|->]",
  "stage finish": "pb stage finish",
  "stage stop": `pb stage stop ${Object.keys(STAGE_STOP_REASONS).join("|")}`,
  "stage back": "pb stage back",
  "tdd state": "pb tdd state",
  "tdd carry": "pb tdd carry <key>",
  "tdd recheck": "pb tdd recheck",
  "tdd skip": "pb tdd skip <test_id>",
  "refactor state": "pb refactor state",
  "spike state": "pb spike state",
  "spike write": "pb spike write",
  "spike setup": "pb spike setup",
  "stage fail": "pb stage fail",
  "stage release": "pb stage release",
  "stage report": "pb stage report",
  "artifact check": "pb artifact check <key>",
  status: "pb status [--action [--skip '<why the named step is wrong>']] [--json]",
  "task end": "pb task end",
  publish: "pb publish",
};

// What a verb that ends, moves, clears or rewrites work does to it, printed under its usage by pb <verb> --help, so a
// session can tell before it runs one what happens to an unfinished task, its commits and its tree (live, 2026-12-17: pb
// run end's help did not say, so a session could not use it). Every other verb is a routine one (ROUTINE_VERBS).
export const EFFECTS = {
  "run end": "Ends the open run with no task record: the task is not done, so its box in the plan stays unticked and pb plan next names it again, for a fresh run from its first stage. Its commits stay on the branch and join the unit's; what it left uncommitted is put away under a rollback ref (named in the output); its records are kept under .pairingbuddy/reports/runs. Refused while a stage runs or the run is stopped.",
  status: "Prints the run's state; --action adds the one next step. --skip '<why>' (with --action) is the way out of a step the session finds wrong: pb records the doubt for the human to keep or reverse from /pb-questions, sets aside what the step named (a parked unit is held, the open unit is parked with a hold, the plan's next unit is set aside while the plan reads as it does) and prints the next step. Commits and branches stay as they are; nothing is pushed, published, deleted or approved. A hold or stop only the human lifts, or a safety refusal, is not skipped: the answer is that dead end, unchanged.",
  "run retask": "Sets the open code run's task to the unit's pb-named step (a Mend). While only intake and G:type judged the old task they are set aside and the run starts again at intake; past that it is refused, and pb run end is the way out. Commits and the tree are not touched.",
  "unit park": "Sets the open unit aside under .pairingbuddy/parked/: its run moves there and its branch stays where it is; nothing is pushed. What the run left uncommitted is put away under a rollback ref; the human's own changes refuse it. Parks a unit waiting on the human, between tasks, or stopped with no stage running (its stop is kept for the human's ask); refused while a stage runs. pb unit switch takes it up again. Parking alone holds nothing: a unit whose next step needs no one (its G:publish approved, say) is taken up again at the next task boundary and goes on, publish included. With --hold '<why>' it stays parked whatever its next step, its reason shown in /pb-questions, until the human picks go on there or pb unit rework adds the work it waits for. pb unit park <unit> --hold '<why>' holds a unit already parked, where it is: no route takes it up (status, the stop hook, a task boundary, an approved publish, pb settling it); the unit is named by its plan title, parked id, branch, or pull request URL or number.",
  "unit rework": "Sends a unit that is approved but not published yet (open, or parked) back for rework, as a later instruction from the human: its G:publish approval, the human's or pb's own, is withdrawn and kept in the ledger's voidedGates with the reason, and pb never passes G:publish again on that same HEAD on its own. A rework task is added to the unit through the rework ledger (past the ceiling it is a note for the human's review instead), and an idle publish run ends, kept for the report; pb status then routes to the rework, not to publish. With --onto <unit> the unit is first moved onto that unit's branch as pb unit rebase --onto moves it (a parked unit is taken up first, as pb unit switch takes it; what the move would refuse is refused before that, and a refusal after it puts the unit back parked as it was, with the unit set aside open again); a conflict is left marked for the Mend, which runs first, and the rework task names the files. Each unit is named by any of its names, as pb unit rebase --onto names it. A draft already out is refused: pb human ready rework asks for its rework. Refused while a task's run is open.",
  "gate withdraw": "Withdraws the open run's answer at a gate, the human's or pb's own, before it took effect (no stage after the gate has started): the record leaves the gates and is kept in voidedGates with the reason, the gate comes due again, and pb asks the human at it, never passing it on its own again on the same HEAD. Refused once a later stage started.",
  "unit drop": "Retires a parked unit for good, named by its parked id, plan title, branch, or pull request URL or number: its entry moves from .pairingbuddy/parked/ to .pairingbuddy/retired/, kept for the report with why it went and who decided (pb under auto, else the human). Its branch and its commits stay as they are; nothing is deleted or pushed. The open unit with no run open is parked first. Refused for the open unit while a run is open in it, and for a unit whose pull request is open and not a draft. A parked unit whose plan no longer holds its unit (its heading removed, or renamed with no PR line naming its branch) takes no route: under auto pb status sends pb to retire it with this verb, and with a human present it names this verb.",
  "unit switch": "Takes a parked unit up again, named by its parked id, plan title or branch (as every verb that takes a unit names it): the open unit, if any, is parked first, and the parked unit's run comes back with its branch checked out. Once the human said go on, or pb changed since it stopped, its stop is cleared and its stage runs again, keeping every test done. In auto mode a unit set aside on a refusal or a loop that no retry can move is settled instead: its stuck run ends, its branch goes back to its ended tasks (the rest kept under a rollback ref), its open tasks are skipped by pb and named as a decision pb made, and it goes on to publish as a draft; with no ended task it publishes nothing and pb status lists it. Refused on a dirty tree.",
  "unit rebase": "Takes the moved base into the unit's branch now: by a merge once the branch was pushed, holds a merge or has commits of its own, so no pushed or recorded commit is rewritten; else by a rebase. Conflicts stay marked for the Mend. Refused on a dirty tree, off the unit's branch, or while the take-in is held. With --onto <unit>, moves the unit onto another unit's branch instead (a restack), the same way: that branch's head is merged into the unit, so no commit is rewritten and a branch holding base merges moves too; its record and pull request base name the new base, and a branch pb pushed before is pushed again as a fast-forward. A conflict is committed marked for the Mend, as a base merge's, and nothing is pushed until it is mended. The other unit is named by its plan title, parked id, branch, or pull request URL or number, whether it is parked, published or only planned. Refused while a task's run is open, on a dirty tree, or off the unit's branch.",
  "unit merge": "Brings any ref (main, origin/main, another branch) into the open unit's branch the way pb takes a moved base in: fetched, merged as a merge commit (the unit's own commits stay as they are, none rewritten), a conflict committed marked for the Mend task (which pb plan next adds first), a merge that dropped the ref's work undone, and the merge recorded among the unit's base merges (baseMerges, refMerges), so publish, the safety net and the review see it. A ref that names the unit's base is a take-in, as pb unit rebase. With no marker left, the full suite runs at HEAD, and on green the plan's merge task for the ref (\"Bring main into the branch\") is ticked. pb runs such a task with this verb: pb plan next names it, and pb run open refuses to hand it to a stage. --continue settles a merge started by hand (MERGE_HEAD) the same way; --abort drops it. A stage's start or stop never puts a merge in progress away: it refuses and names --continue. Refused while a task's run is open, on a dirty tree, off the unit's branch, or while an earlier merge's conflicts are marked.",
  "stage fail": "Clears the run's stop, crash or dead stage and closes the active stage as failed, so it runs again at its next attempt, keeping every test already done. Commits stay; what the stopped stage left uncommitted is put away at once under a rollback ref (nothing is lost), and the next attempt redoes the work. Refused on the human's own stop.",
  "stage release": "Frees a stage start the gate marked but no workflow took up: the stage stays active at its attempt and restarts there. Nothing else changes.",
  "stage back": "Sends the run back to rerun the stage upstream once: this stage's attempt is void, the upstream stage runs again past its last attempt, and its gate comes due again. A red suite no build before the stage left goes to intake as a bug fix, and the task resumes its own type at this stage once that build ends; once those mends stall, the stage goes on with the suite a doubt at G:publish. Commits stay; what the attempt left uncommitted is put away under a rollback ref.",
  rollback: "Undoes the fix with that key: a committed fix is taken off the branch, an uncommitted one's changes are put away; either way they are kept under a rollback ref, a note on what went wrong goes to the next fixer, and it counts against the stage's cap of fix attempts.",
  "tdd skip": "Leaves a test whose RED or GREEN ran out of tries for the build's end: its tries' changes are put away under a rollback ref, its last refusal is kept as advice, and the build goes on to its next test.",
  "task end": "Ends the open run as done: appends the task's record to the unit, ticks the task's box in the plan and removes the run's task folder; commits stay on the branch. Every refusal comes first, so a refused call changes nothing.",
  publish: "Pushes the approved commit, opens or adopts the pull request, writes the plan's PR line, deletes the refs under the unit's own prefix (its rollback refs) and closes the unit. Only what G:publish approved goes out; the branch stays.",
  "human abandon": "Leaves the unit: everything under .pairingbuddy/run/ goes (the unit's record and its open run). Commits, the branch and the working tree are not touched.",
  "human cut-test": "Takes the named tests off the code run's list, evidence and all; each cut keeps its reason and evidence and becomes a final check a person still runs, listed in the report.",
  "human take-base": "Merges the open unit's moved base in now; a merge rewrites no recorded commit. Conflicts stay marked and recorded for the Mend. Refused while a stage runs or on a dirty tree.",
  "human base": "Your approval for the plan's base branch (its Base branch: line): create pushes it from the trunk; update merges the trunk into it in a temporary worktree and pushes the merge, and on a conflict pushes nothing and opens a unit on a branch of its own whose Mend resolves it, as a unit's base merge does; land opens its pull request into the trunk and writes the plan's Base PR: line. Never a force push; the base is not touched until the human approves.",
  "human adopt": "Makes this session the open run's owner; nothing else changes. --force takes it from an owner seen recently.",
  "human pause": "The running stage finishes, then no new stage starts until pb human resume. Nothing is cleared or undone: the run stays as it is.",
};

// The verbs that end, move, clear or rewrite no work: they read, record or step the run on (tests/js/pb-help.test.mjs: every
// verb is in EFFECTS or here, once).
export const ROUTINE_VERBS = [
  "snapshot", "unit open", "unit fix", "unit status", "git doctor", "human watch", "human resume", "pr lint", "run open", "pr refresh", "gate eval",
  "human approve", "human parked", "human reopen", "human accept", "human answer", "human config", "human leak", "human ready", "human task",
  "human allow-folder", "test", "checkpoint", "plan next", "plan new", "plan list", "plan slices", "plan draft", "question settle", "question add", "config propose", "checks", "final-check", "guidance record",
  "stage finish", "stage stop", "tdd state", "tdd carry", "tdd recheck", "refactor state", "spike state", "spike write", "spike setup", "stage report",
  "artifact check",
];

const usageLine = (verb) => `usage: ${USAGE[verb]}`;
const usageError = (verb) => new UsageError(usageLine(verb));

const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

const TESTS_ROLE = "create-test-placeholders";
const COVERAGE_ROLE = "verify-test-coverage";
const SPIKE_UNIT_STAGE = "code-spike-unit";
const SPIKE_SETUP_PATH = `.pairingbuddy/run/task/${SPIKE_SETUP_FILE}`;
class UsageError extends Error {}
class Refusal extends Error {}
// A refusal no new try can change: the test needs an environment the run does not give (shared-node/env-guard.mjs). The
// step's tries end at once, as for a try that repeats the last (noteRefusal), and the build's end settles the test.
class EnvBlocked extends Refusal {}

function toplevel() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    throw new Refusal("no git repository here");
  }
}

// Of the run root, which a nested repository's cwd is not.
function currentBranch(root) {
  const branch = branchOf(root);
  if (branch === null) throw new Refusal("no branch checked out (detached HEAD)");
  return branch;
}

function loadGitConfigOrRefuse(root) {
  try {
    const config = loadGitConfig(root);
    generatorsOf(config);
    return config;
  } catch (e) {
    if (e instanceof GitConfigRefused || e instanceof GeneratedRefused) throw new Refusal(e.message);
    throw e;
  }
}

// One rule for every verb that refuses a protected branch: the configured list plus the repo's default branch.
function isProtected(gitConfig, root, branch) {
  return isBranchProtected(protectedBranches(gitConfig, defaultBranchOf(root, gitConfig.remote)), branch);
}

function assertBranchNotProtected(gitConfig, root, branch, action, hint = "") {
  if (isProtected(gitConfig, root, branch)) throw new Refusal(`refusing to ${action} on protected branch ${branch}${hint}`);
}

function parseKind(args) {
  const i = args.indexOf("--kind");
  const kind = i === -1 ? undefined : args[i + 1];
  if (!RUN_OPEN_KINDS.includes(kind)) throw usageError("run open");
  return kind;
}

const NO_RUN_OPENED = "so no run was opened";
// What the spike setup refusals say: they run from pb spike setup, after the run is open.
const SETUP_NOT_RECORDED = "so pb spike setup recorded nothing";

function refuseMissing(path, outcome = NO_RUN_OPENED) {
  throw new Refusal(`${path} is missing, ${outcome}`);
}

function readStateJson(path, outcome = NO_RUN_OPENED) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw new Refusal(`${path} is not valid JSON, ${outcome}`);
  }
}

const taskJsonPathOf = (root) => join(root, ".pairingbuddy", "task.json");

// The task a run opens with (shared-node/run-task.mjs runTask): a publish run's from its unit, a code run's from its plan
// task or the unit's pb-named step (the Mend of a base merge's conflicts), and only otherwise from task.json, which the
// session wrote for this run, so that a later turn with no memory of it can still pass it to a stage. Null when there is
// none: the text that starts a stage then says so. A task.json another run already took (its run_id stamp) is refused,
// never used again; task.json is read only when it is the source.
function openTaskOf(root, kind, planned) {
  const path = taskJsonPathOf(root);
  const unitTask = kind === "publish" ? unitPublishTask(root) : null;
  const named = kind === "code" && planned === null ? namedStepTask(root) : null;
  const fromFile = kind === "code" && planned === null && named === null && existsSync(path);
  const { task, problem } = runTask({ kind, planned: planned?.task ?? null, named, publish: unitTask, taskJson: fromFile ? readStateJson(path) : undefined, path });
  if (problem !== undefined) throw new Refusal(`${problem}, ${NO_RUN_OPENED}`);
  return task;
}

// The open unit's pb-named next step as a run's task, or null: a unit with no plan whose base merge's conflicts no task
// has mended yet (shared-node/unit-end.mjs conflictMendStep).
const namedStepTask = (root) => conflictMendStep(root, readOpenUnit(root));

// A publish run's task, from the unit record and its plan tasks (what its pull request is about), never from task.json,
// which holds the last task the session wrote. The pr-draft start passes it as args.task, so the session never makes one up.
function unitPublishTask(root) {
  const unit = readOpenUnit(root);
  return publishTask(unit, planTasksOf(root, unit));
}

// The unit's tasks as its plan writes them ({ title, body }), or none when it has no plan or the plan cannot be read.
function planTasksOf(root, unit) {
  if (typeof unit.plan !== "string" || unit.plan === "" || typeof unit.unit !== "string" || unit.unit === "") return [];
  try {
    return parsePlan(readFileSync(planFileOf(root, unit.plan), "utf8")).units.find((u) => u.unit === unit.unit)?.tasks ?? [];
  } catch {
    return [];
  }
}

// A task that ends removes run/task and a stopped one cannot end, so a stop stands in the way of any next open. It is
// looked for from the cwd too, because a repository nested under the run has a toplevel of its own. An unreadable
// ledger is not read as a stop: the claim in runOpen refuses that.
function assertNotStopped(root) {
  let stop;
  try {
    ({ stop } = readLedger(join(findRunRoot(process.cwd()) ?? root, ".pairingbuddy", "run", "task", "ledger.json")));
  } catch {
    return;
  }
  if (stop !== null) throw new Refusal(`the run has stopped, so no next task can open: ${stop.reason}`);
}

// Creates .pairingbuddy/run with a '*' .gitignore so nothing under it shows up as untracked. Returns the run root.
function ensureRunRoot(root) {
  const runRoot = join(root, ".pairingbuddy", "run");
  mkdirSync(runRoot, { recursive: true });
  try {
    writeFileSync(join(runRoot, ".gitignore"), "*\n", { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  return runRoot;
}

// One refusal for an existing run/task of any shape, whether or not its ledger reads. A publish open adds what it was for.
function refuseRunOpen(dir, kind) {
  const base = `a run is already active at ${dir}`;
  throw new Refusal(kind === "publish" ? `${base}, so no publish run was opened. Run ${pbCommand("status --action")} to go on; a task run is ended with ${pbCommand("task end")}` : base);
}

// A publish run needs a unit whose planned tasks all have a task record (the evidence pb publish checks) and no run in
// run/task. A stop is refused before this, by assertNotStopped.
function assertPublishable(root) {
  const runDir = join(root, ".pairingbuddy", "run");
  const unit = readUnitOrRefuse(root);
  if (!Array.isArray(unit?.tasks)) throw new Refusal(`${join(runDir, "unit.json")} has no tasks list, so no publish run was opened`);
  if (existsSync(join(runDir, "task"))) refuseRunOpen(join(runDir, "task"), "publish");
  if (unit.tasks.length === 0) throw new Refusal(`the unit has no ended task, so there is nothing to publish yet and no publish run was opened. End the task with ${pbCommand("task end")} first`);
  const hold = conflictHold(root, unit);
  if (hold !== null) throw new Refusal(`${hold.reason}, so no publish run was opened. ${conflictMendAction(root, unit)}`);
  refuseDroppedMerge(root, unit, "no publish run was opened");
  const facts = unitPlan(root, unit);
  const unrecorded = recordedTasks({ unit, ...facts });
  if (unrecorded !== null) throw new Refusal(`${unrecorded}, so no publish run was opened. End each task with ${pbCommand("task end")} first`);
  const unticked = untickedTasks(facts);
  if (unticked !== null) throw new Refusal(`${unticked}, so no publish run was opened`);
}

// Claims run/task and writes the first ledger; a failed write removes the claim.
// task is { description, context? } or null when the run has none; a run with one leaves it in task.json stamped with its
// runId, so task.json always says the open run's task and no later run can take it for its own.
function claimRun({ root, kind, taskType, task, configHash, plan = { path: "", title: "" }, guidance = null }) {
  const runRoot = ensureRunRoot(root);
  const dir = join(runRoot, "task");
  // A non-recursive mkdir is the claim: exactly one concurrent opener wins, and an existing
  // run/task of any shape (with or without a ledger) refuses.
  try {
    mkdirSync(dir);
  } catch (e) {
    if (e.code === "EEXIST") refuseRunOpen(dir, kind);
    throw e;
  }
  try {
    mkdirSync(join(dir, "artifacts"));
    // runId is the pb run identity, set once here; stage.runId is the separate workflow run id per stage attempt.
    const runId = randomUUID();
    writeLedger(join(dir, "ledger.json"), {
      v: LEDGER_VERSION, seq: 0, sha: "0".repeat(64), kind, taskType, runId,
      owner: UNOWNED,
      task: task === null ? "" : taskText(task), plan, configHash, gitConfigHash: fileHash(gitConfigPath(root)),
      policy: { mode: "", source: "" },
      stage: { name: "", status: "", runId: null, attempt: 0, startedAt: null },
      stages: [], gates: {}, tests: {}, commits: [], retries: {},
      spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
      ...(guidance ? { guidance } : {}),
      tree: treeRecord(dirtyOids(root)) ?? { at: null },
    });
    if (task !== null) writeJsonAtomic(taskJsonPathOf(root), stampedTask(task, runId));
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return dir;
}

// The plan's next task as the run's task (title, blank line, body) and the plan reference the ledger keeps, with the
// open unit read once here, before the claim.
// A plan task whose job is to bring a ref into the branch (ref-merge-task.mjs) is pb's own, never a stage's: { mergeRef,
// action } naming pb unit merge for it, else {}.
function mergeTaskRoute(next) {
  const ref = next ? mergeRefOfTask(next) : null;
  if (ref === null) return {};
  return { mergeRef: ref, action: `"${next.title}" brings ${ref} into the branch, which pb does itself: run ${pbCommand(`unit merge ${shellWord(ref)}`)}, not pb run open. It ticks the task once the suite is green; a conflict adds the Mend task first, then pb plan next again.` };
}

function planTask(plan) {
  const { next, context, units } = steppedPlan(plan);
  if (!next) throw new Refusal(`the plan ${plan} has no task left, ${NO_RUN_OPENED}`);
  const merge = mergeTaskRoute(next);
  if (merge.mergeRef !== undefined) throw new Refusal(`"${next.title}" brings ${merge.mergeRef} into the branch, which pb does itself, never a stage, ${NO_RUN_OPENED}. Run ${pbCommand(`unit merge ${shellWord(merge.mergeRef)}`)}: it ticks the task once the suite is green, and a conflict adds the Mend task first`);
  if (context.openUnit === null) {
    // --plan runs the stacking rule: without it a unit with a Depends on (a follow-up) opened on the base (live, Gap 15).
    throw new Refusal(`a plan task runs inside a unit, and no unit is open, ${NO_RUN_OPENED}. Open one with ${pbCommand(`unit open --type <type> --slug <slug> --plan ${shellWord(plan)}`)}, so it stacks on the unit it depends on`);
  }
  assertUnitTakes(context.openUnit, next, context.plan);
  return {
    task: { description: next.title, ...(next.body ? { context: next.body } : {}) },
    plan: { path: context.plan, title: next.title },
    // The unit.json to write when the open unit is still unnamed; null when it already carries the planned unit.
    namedUnit: context.openUnit.unit == null ? { ...context.openUnit, unit: next.unit, plan: context.plan, ...planIdField(context), tracer: next.tracer } : null,
    // The unit is named here, so this is where it starts in the plan: say when it follows an unlinked parked letter.
    notices: context.openUnit.unit == null ? openingNotices({ next, context, units }) : [],
  };
}

// What a plan unit opening tells the human, never a stop: each parked, unpublished earlier letter of its tracer (T8a before
// T8b) that no Depends on line leads it to (shared-node/plan.mjs letterChainNotices).
function openingNotices({ next, context, units }) {
  return letterChainNotices(units, next.unit, context.parked);
}

// The stepped plan with the Depends on pb inferred for the opening unit (stack.mjs inferredDependency), so no notice says
// it opens on the base without the work it was stacked on.
const withInferred = (planned, inferred) => (inferred ? { ...planned, units: planned.units.map((unit) => (unit.unit === planned.next.unit ? { ...unit, dependsOn: inferred.unit } : unit)) } : planned);

// The notices as a result field: none means no field.
const noticesField = (notices) => (notices.length === 0 ? {} : { notices });

// A pb-made repeat of a task title that an older pb left in the plan (an unticked Rework or Mend titled as a ticked one) is
// renumbered before the plan is checked (task-numbers.mjs renumberPbRepeats), and the records that name the renumbered
// task by its title follow it: the settled rework of the open unit and of each parked unit. A person's repeat stays for
// the check to refuse.
function renumberPlanRepeats(plan) {
  const { root, realPlan, text } = readPlan(plan);
  const { text: fixed, renamed } = renumberPbRepeats(text);
  if (renamed.length === 0) return;
  writePlanText(realPlan, fixed);
  const units = [unitPathOf(root), ...parkedEntries(root).filter(({ id }) => typeof id === "string").map(({ id }) => parkedUnitPath(root, id))];
  for (const path of units.filter((each) => existsSync(each))) {
    const unit = JSON.parse(readFileSync(path, "utf8"));
    const followed = withRenamedTasks(unit, renamed);
    if (followed !== unit) writeJsonAtomic(path, followed);
  }
}

// Reads the plan and steps it, refusing on format problems; the stop is returned for the caller to act on.
function planStepOf(plan) {
  renumberPlanRepeats(plan);
  const { root, units, problems, context } = readPlanContext(plan);
  refusePlanProblems(problems);
  const { next, stop } = planStep(units, context);
  return { root, units, context, next, stop };
}

// planStepOf that also refuses on a stop: the shared start of run open and unit open.
function steppedPlan(plan) {
  const { root, units, context, next, stop } = planStepOf(plan);
  if (stop) throw new Refusal(planStopMessage(root, plan, stop));
  return { next, context, units };
}

// Refuses when the open unit cannot take the plan's next task: it is a different unit, or it is fresh but already holds
// a task that is not from a plan.
function assertUnitTakes(openUnit, next, planPath) {
  if (openUnit.unit != null) {
    if (openUnit.unit !== next.unit) {
      throw new Refusal(`the open unit is "${openUnit.unit}", but the plan's next task is in "${next.unit}", ${NO_RUN_OPENED}. Publish or close the open unit first`);
    }
    if (openUnit.plan !== planPath) {
      throw new Refusal(`the open unit "${openUnit.unit}" is from ${openUnit.plan}, but the plan's next task is from ${planPath}, ${NO_RUN_OPENED}. Publish or close the open unit first`);
    }
  } else if (openUnit.tasks.length > 0) {
    throw new Refusal(`the open unit already holds a task that is not from a plan, ${NO_RUN_OPENED}. Publish or close it first`);
  }
}

function runOpen(args) {
  const kind = parseKind(args);
  const planPath = flagValue(args, "--plan");
  const hasPlan = args.includes("--plan");
  if (hasPlan && (kind !== "code" || planPath === undefined || planPath.startsWith("-"))) throw usageError("run open");
  const root = toplevel();
  assertNotStopped(root);
  if (kind === "publish") assertPublishable(root);
  const branch = currentBranch(root);
  const gitConfig = loadGitConfigOrRefuse(root); // bootstraps git-config.json when missing; hashed below
  assertBranchNotProtected(gitConfig, root, branch, "open a run", "; start the work on a unit branch with pb unit open");

  const configHash = validatedConfigHash(root);
  // A Mend names the merge whose conflicts are open now before its text becomes the run's task.
  if (kind === "code" && !existsSync(taskDirOf(root))) freshenMendTasks(root);
  const planned = hasPlan ? planTask(planPath) : null;
  // An open run is the refusal to give, before what task.json holds: that run took it.
  if (existsSync(taskDirOf(root))) refuseRunOpen(taskDirOf(root), kind);
  const task = openTaskOf(root, kind, planned);
  const taskType = kind === "publish" ? "publish" : kind === "code" ? lightMendTypeOf(root, task, configHash) : null;
  const fromReview = kind === "code" ? reviewBorn(root, planned) : null;

  const curated = kind === "code" ? curatedGuidance(root) : null;
  const dir = claimRun({ root, kind, taskType, task, configHash, plan: planned?.plan, guidance: curated && { mode: curated.mode, kept: curated.kept, dropped: curated.dropped } });
  // A failed write is a disk error that leaves the run unnamed; `pb plan next` then reads its ticked box as hand-ticked
  // and stops, which is the safe side.
  if (planned?.namedUnit) writeJsonAtomic(unitPathOf(root), planned.namedUnit);
  if (curated) takeCurated(root, curated, task === null ? "" : taskText(task));
  if (fromReview !== null) markReviewBorn(root, fromReview);
  if (kind === "publish") writeRepoLabels(dir);
  // A spike setup another run left is never this run's: pb spike setup reads only the files written after this claim.
  const cleared = clearRunInputs(join(root, ".pairingbuddy"));
  // The short pb a human's ! line names from here on.
  ensureShim(root);
  const takenIn = kind === "code" ? baseFirstAtOpen(root, gitConfig) : null;
  return { ok: true, kind, branch: takenIn === null ? branch : currentBranch(root), runDir: dir, ...(cleared.length === 0 ? {} : { cleared }), ...(takenIn === null ? {} : { baseFirst: takenIn }), ...noticesField(planned?.notices ?? []) };
}

// pb run retask: the open code run's task set to the unit's pb-named step, in its ledger and in task.json stamped with the
// run, for a run that opened on another run's task (before pb took a Mend from the unit's record). The one way to change an
// open run's task: task.json is never rewritten for it. While only intake and G:type judged the old text, they are set aside
// and the run starts again at intake, with the questions queued on that text taken off the unit; past that it is refused,
// and pb run end is the way out (shared-node/run-task.mjs retaskProblem).
function runRetask(args) {
  if (args.length > 0) throw usageError("run retask");
  const { root, path } = runLedgerPath();
  const named = namedStepTask(root);
  const unit = readOpenUnit(root);
  let runId;
  let stale;
  updateLedger(path, (ledger) => {
    const problem = retaskProblem({ ledger, named, namedCommits: namedStepCommits(root, ledger, unit) });
    if (problem !== null) throw new Refusal(problem);
    runId = ledger.runId;
    stale = ledger.task;
    return retaskedLedger(ledger, named);
  });
  writeJsonAtomic(taskJsonPathOf(root), stampedTask(named, runId));
  const kept = unit === null ? null : withoutStaleQuestions(unit, stale);
  if (kept !== null && kept !== unit) writeJsonAtomic(unitPathOf(root), kept);
  return { ok: true, task: named.description, next: `Run ${pbCommand("status --action")} and go on` };
}

// The run's commits that are the named step's own work: the mend of the pending base merge, on HEAD's first-parent line
// past that merge. [] with no pending mend.
function namedStepCommits(root, ledger, unit) {
  const merge = unit === null ? null : pendingMendMerge(root, unit);
  if (merge === null) return [];
  const past = new Set((tryGit(root, ["rev-list", "--first-parent", `${merge.sha}..HEAD`]) ?? "").split("\n").filter(Boolean));
  return ledger.commits.filter((sha) => past.has(sha));
}

// pb run end: the open run ends with no task record, and nothing is lost. Its commits stay on the branch and join the open
// unit's, so they go out with it; what it left uncommitted is put away under a rollback ref, as pb unit park does; the run
// is kept under reports/runs for the task's report; its stamped task.json goes, so the next pb run open is not refused.
// Refused while a stage runs or the run is stopped (shared-node/run-task.mjs runEndProblem).
function runEnd(args) {
  if (args.length > 0) throw usageError("run end");
  const { root, path } = runLedgerPath("no run is open, so there is nothing to end");
  const ledger = readLedger(path);
  const problem = runEndProblem({ ledger });
  if (problem !== null) throw new Refusal(problem);
  const { kept, leftovers, putAway } = endOpenRun(root, ledger, "pb run end");
  return { ok: true, ended: ledger.runId, keptCommits: kept, ...(putAway === null ? {} : { putAway: { paths: leftovers, ref: putAway.ref } }), next: `Run ${pbCommand("status --action")} and go on` };
}

// The open run ended with no task record: what it left uncommitted is put away under a rollback ref, its commits on HEAD
// join the unit's, its records are kept under reports/runs, and its task folder goes. pb run end, and pb settling a unit.
function endOpenRun(root, ledger, because) {
  const unit = readOpenUnit(root);
  const { left: leftovers, sha: rebuilt } = withCurrentOutputsCommitted(root, runLeftovers(root, ledger));
  const putAway = leftovers.length === 0 ? null : rollbackUncommitted(root, { key: "run end", prefix: rollbackPrefix(unit?.branch ?? currentBranch(root), "run-end"), paths: leftovers });
  const kept = [...ledger.commits, ...(rebuilt === null ? [] : [rebuilt])].filter((sha) => isOnHead(root, sha));
  if (unit !== null && kept.length > 0) {
    const human = (ledger.humanCommits ?? []).filter((sha) => kept.includes(sha));
    const commits = [...unit.commits, ...kept.filter((sha) => !unit.commits.includes(sha))];
    writeJsonAtomic(unitPathOf(root), { ...unit, commits, ...(human.length > 0 ? { humanCommits: [...new Set([...(unit.humanCommits ?? []), ...human])] } : {}) });
  }
  keepRun(join(root, ".pairingbuddy", "run"), { endedBecause: because });
  rmSync(taskDirOf(root), { recursive: true, force: true });
  if (readStateJson(taskJsonPathOf(root))?.run_id === ledger.runId) rmSync(taskJsonPathOf(root), { force: true });
  return { kept, leftovers, putAway };
}

// The light route (unit-end.mjs mendTaskType) when the code run's task is the Mend of the pending merge and that merge's
// files are prose that no test runner reads as a test, or when the task is a conflict Mend with nothing left to resolve on
// the branch (it only verifies); null otherwise, so intake types the task.
function lightMendTypeOf(root, task, configHash = validatedConfigHash(root)) {
  // The review of a base merge's files resolved by hand is reviewing only: the code mend route, its safety net alone. A
  // suite Mend brings no behaviour to test first: the same route, whose safety net hands the red to its fixer first.
  if (task !== null && (isMergeReviewTitle(task.description) || isSuiteMendTitle(task.description))) return CODE_MEND_TYPE;
  const unit = existsSync(unitPathOf(root)) ? readOpenUnit(root) : null;
  if (unit === null || task === null || !isConflictMendTitle(task.description)) return null;
  const merge = pendingMendMerge(root, unit);
  return mendTaskType({ title: task.description, merge, isTestFile: isTestFileOf(readTestConfig(root, configHash)), nothingLeft: nothingToMendIn(root) });
}

// Base first (auto-route.mjs baseHold): a code run opened in a unit takes the unit's moved base in before its first stage,
// as pb unit status does, so the task never builds and runs its suites on old code. Null when there was nothing to take
// in or the remote cannot be read; a take-in pb refused is reported, and pb status --action names it again.
function baseFirstAtOpen(root, gitConfig) {
  const unit = readOpenUnit(root);
  if (unit === null || !fetchedQuietly(root, gitConfig.remote) || !baseTakeInDue(root, unit)) return null;
  // The run was just claimed, so intake has recorded no baseline yet: nothing here runs a suite.
  try {
    return reconcileBeforeSuite(root, unit).done;
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, refused: e.message };
    throw e;
  }
}

// A fetch that may fail (no remote, offline): false when it did.
function fetchedQuietly(root, remote) {
  return spawnSync("git", ["fetch", "-q", remote], { cwd: unitGitCwd(root), stdio: "ignore" }).status === 0;
}

// Whether the code run opening on the open unit is a rework round (shared-node/rework-limits.mjs), or null with no unit
// open. A round past the ceiling is refused before anything is claimed: what the reworks left is in the unit's notes.
function reviewBorn(root, planned) {
  const unit = readOpenUnit(root);
  if (unit === null) return null;
  const fromReview = openedFromReview(unit, { planTitle: planned?.plan.title });
  if (fromReview && ceilingReached(chainOf(readReworkLedger(root), ledgerKeyOf(unit)).entries, 1)) throw new Refusal(ceilingRefusal(pbCommand("run open --kind publish")));
  return fromReview;
}

// The open unit keeps the mark until pb task end moves it onto the task's record. A unit the mark leaves as it was is not
// written.
function markReviewBorn(root, fromReview) {
  const { openedFromReview: last, ...unit } = JSON.parse(readFileSync(unitPathOf(root), "utf8"));
  if ((last === true) === fromReview) return;
  writeJsonAtomic(unitPathOf(root), fromReview ? { ...unit, openedFromReview: true } : unit);
}

// The labels the repo has, for the pull request draft to choose from (run/task/repo-labels.json, so it ends with the run;
// null when gh cannot list them). gh refuses a PR with a label the repo lacks, and only after the push, so the draft picks
// from these.
function writeRepoLabels(runDir) {
  writeJsonAtomic(join(runDir, "repo-labels.json"), { labels: listRepoLabels(runDir) });
}

// What the curating-guidance skill recorded on the open unit (pb guidance record) before this run opened, or null when there
// is no usable record. A bad record is ignored, never a refusal: the guidance itself is untouched.
function curatedGuidance(root) {
  try {
    const curated = JSON.parse(readFileSync(unitPathOf(root), "utf8"))?.curated;
    const count = (x) => Number.isInteger(x) && x >= 0;
    return (curated?.mode === "auto" || curated?.mode === "human") && count(curated.kept) && count(curated.dropped) ? curated : null;
  } catch {
    return null;
  }
}

// The run now holds the record, so the unit gives it up, and a doubt in it waits with the gates' doubts as a question for
// the human, so the run goes on. The next task's run never reads this one's record.
function takeCurated(root, curated, task) {
  const unit = JSON.parse(readFileSync(unitPathOf(root), "utf8"));
  const { curated: _taken, ...rest } = unit;
  const doubt = typeof curated.doubt === "string" ? curated.doubt.trim() : "";
  writeJsonAtomic(unitPathOf(root), doubt === "" ? rest : addQuestions(rest, { gate: "guidance", task, doubts: [{ step: "guidance carried over", ambiguity: doubt }] }));
}

// Validates spike-config.json and spike-questions.json and trims them to what the run keeps: the config's goal, code
// location, mode and doc path, and each unit's id, name, description and execution.
function spikeSetupOf(root) {
  const read = (name) => {
    const path = join(root, ".pairingbuddy", name);
    return readStateJson(path, SETUP_NOT_RECORDED) ?? refuseMissing(path, SETUP_NOT_RECORDED);
  };
  const { goal, code_location, exploration_mode, doc_path } = read("spike-config.json");
  const rawUnits = read("spike-questions.json").units;
  assertSpikeUnits(rawUnits);
  assertRepoRelative("code_location", code_location);
  assertRepoRelative("doc_path", doc_path);
  if (!doc_path.endsWith(".md")) throw new Refusal(`doc_path ${doc_path} does not end in .md, ${SETUP_NOT_RECORDED}`);
  assertUnitsInside(code_location, rawUnits);
  const units = rawUnits.map(({ id, name, description, execution }) => ({ id, name, description, execution }));
  return { goal, code_location, exploration_mode, doc_path, units };
}

function assertRepoRelative(label, path) {
  const bad = (why) => new Refusal(`${label} ${JSON.stringify(path)} ${why}, ${SETUP_NOT_RECORDED}`);
  if (typeof path !== "string" || path === "") throw bad("is not a path");
  if (isAbsolute(path)) throw bad("is absolute");
  const parts = path.split("/");
  if (parts.includes("..")) throw bad("goes up with ..");
  const first = posix.normalize(path).split("/")[0];
  if (first === ".pairingbuddy" || first === ".git") throw bad(`is inside ${first}/`);
}

function assertUnitsInside(code_location, units) {
  const prefix = `${code_location.replace(/\/$/, "")}/`;
  for (const { execution } of units) {
    const wd = execution?.working_directory;
    assertRepoRelative("a unit working_directory", wd);
    const inside = wd === code_location || wd.startsWith(prefix);
    if (!inside) throw new Refusal(`a unit working_directory ${JSON.stringify(wd)} is not inside code_location ${code_location}, ${SETUP_NOT_RECORDED}`);
  }
}

function assertSpikeUnits(units) {
  if (!Array.isArray(units) || units.length === 0) throw new Refusal(`spike-questions.json has no unit, ${SETUP_NOT_RECORDED}`);
  const seen = new Set();
  for (const { id } of units) {
    if (typeof id !== "string" || !KEY_TOKEN.test(id)) throw new Refusal(`spike unit id ${JSON.stringify(id)} does not fit the key rule, ${SETUP_NOT_RECORDED}`);
    if (seen.has(id)) throw new Refusal(`spike unit id ${id} repeats, ${SETUP_NOT_RECORDED}`);
    seen.add(id);
  }
}

// Phase 1 of pb pr refresh: records the PR as it stands and opens a refresh run for the draft stage.
function prRefresh() {
  const root = toplevel();
  if (existsSync(unitPathOf(root))) throw new Refusal("a unit is open (run/unit.json exists); refresh a pull request once its unit has published, so nothing was touched");
  const taskDir = taskDirOf(root);
  if (existsSync(taskDir)) {
    if (isRefreshRun(readLedger(join(taskDir, "ledger.json")))) return applyRefresh(root);
    refuseRunOpen(taskDir, "refresh");
  }
  const branch = currentBranch(root);
  const gitConfig = loadGitConfigOrRefuse(root); // bootstraps git-config.json when missing; hashed by claimRun
  assertBranchNotProtected(gitConfig, root, branch, "refresh a pull request", "; refresh from the unit branch that opened it");
  const view = viewPr(root, branch, "", prRefreshViewArgv(branch));
  const foreign = refreshPrReason(view, { branch, head: runGit(root, ["rev-parse", "HEAD"]) });
  if (foreign !== null) throw new Refusal(`${foreign}, so no refresh run was opened and nothing was touched`);
  const remoteBase = `refs/remotes/${gitConfig.remote}/${view.baseRefName}`;
  const baseRef = tryGit(root, ["rev-parse", "--verify", "--quiet", remoteBase]) ? remoteBase : `refs/heads/${view.baseRefName}`;
  const baseSha = runGit(root, ["merge-base", "HEAD", baseRef]);
  const task = { description: `Refresh the title and body of the pull request ${view.url} from its whole diff` };
  // Claim first: a refused opener must not overwrite an open run's refresh record.
  const runDir = claimRun({ root, kind: "refresh", taskType: "refresh", task, configHash: validatedConfigHash(root) });
  const refreshPath = refreshPathOf(root);
  const bodyPath = refreshBodyPathOf(root);
  try {
    writeJsonAtomic(refreshPath, { url: view.url, number: view.number, branch, base: view.baseRefName, baseSha, headSha: view.headRefOid, title: view.title });
    writeFileSync(bodyPath, view.body);
  } catch (e) {
    rmSync(runDir, { recursive: true, force: true });
    rmSync(refreshPath, { force: true });
    rmSync(bodyPath, { force: true });
    throw e;
  }
  return { ok: true, result: "opened", kind: "refresh", url: view.url, runDir };
}

// Writes the approved body to a pid-named file for gh --body-file, runs fn with its path, and removes it after.
function withBodySnapshot(root, body, fn) {
  const snapshot = join(root, ".pairingbuddy", "run", `pr-body.${process.pid}.snapshot.md`);
  writeFileSync(snapshot, body ?? "");
  try {
    return fn(snapshot);
  } finally {
    rmSync(snapshot, { force: true });
  }
}

const REFRESH_KEPT_REASON = "the human answered keep local at G:publish, so the pull request was left unchanged";

function endRefreshRun(root) {
  endRun(join(root, ".pairingbuddy", "run"));
  rmSync(refreshPathOf(root), { force: true });
  rmSync(refreshBodyPathOf(root), { force: true });
}

// Phase 2 of pb pr refresh: sets the approved title and body on the PR, then ends the refresh run.
function applyRefresh(root) {
  const runRoot = join(root, ".pairingbuddy", "run");
  const ledger = readLedger(join(runRoot, "task", "ledger.json"));
  if (ledger.stop !== null) throw new Refusal(`not refreshed: the run stopped: ${ledger.stop.reason}`);
  const approval = publishApproval(ledger);
  if (approval === "keep-local") {
    endRefreshRun(root);
    return { ok: true, result: "kept-local", reason: REFRESH_KEPT_REASON };
  }
  if (approval !== "human") throw new Refusal(`not refreshed: ${PUBLISH_GATE} has no approval; run pb gate eval, and the human approves it with ${approveCommand(root, PUBLISH_GATE)}`);
  const { url } = readPrSubjectOrRefuse(root);
  const bound = readBound(root, ledger);
  const voidReason = refusing(() => publishVoidReason(ledger, root, bound.current));
  if (voidReason !== null) {
    updateLedger(join(runRoot, "task", "ledger.json"), (current) => voidPublish(current, voidReason));
    reopenApprovedDoubts(root, ledger.gates?.[PUBLISH_GATE]);
    throw new Refusal(`not refreshed: ${voidReason}`);
  }
  refuseTextLeaks(root, draftTexts(bound), loadGitConfigOrRefuse(root), "not refreshed");
  withBodySnapshot(root, bound.body, (snapshot) => run(root, "gh", prEditArgv({ url, title: bound.draft.title, bodyFile: snapshot })));
  const comment = postableComment(bound.draft.coordination);
  const posted = comment === null ? { warnings: [] } : postComment({ root }, url, comment);
  endRefreshRun(root);
  return { ok: true, result: "refreshed", url, warnings: posted.warnings, ...(posted.posted ? { posted: postedLine(comment) } : {}), ...(posted.pendingComment === undefined ? {} : { pendingComment: posted.pendingComment }) };
}

const approveCommand = (root, gate) => humanCommand(root, `approve ${gate}`);

function runLedgerPath(message = "no run here") {
  const root = findRunRoot(process.cwd());
  const path = root === null ? null : ledgerPathOf(root);
  if (path === null || !existsSync(path)) throw new Refusal(message);
  return { root, path };
}

const fixDiffPathOf = (root) => join(ensureRunRoot(root), "fix.diff");
const taskDirOf = (root) => join(root, ".pairingbuddy", "run", "task");
const ledgerPathOf = (root) => join(taskDirOf(root), "ledger.json");
const artifactsDirOf = (root) => join(taskDirOf(root), "artifacts");
const notesDirOf = (root) => join(taskDirOf(root), "notes");
const reportPathOf = (root) => join(taskDirOf(root), "report.json");


// An auto pass that deferred the gate's doubts keeps them on its record: passed by the policy, not approved by a human.
// noted: how many open notes it set down on the unit (G:task-end of a follow-up), so nothing carries them back.
function recordDeferred(ledger, gate, doubts, noted = 0) {
  return { ...ledger, gates: { ...ledger.gates, [gate]: { source: "auto", deferred: doubts, ...(noted > 0 ? { noted } : {}) } } };
}

// passedOn: a G:type pass on a type that was not certain keeps its confidence (and noHuman), so the report says so.
const TYPE_GATE = "G:type";

// stated: { type, by } when G:type passed on the type the task states (stated-type.mjs: the human's answer, pb's own line
// or the approved plan's), recorded as who stated it.
function recordAuto(ledger, gate, binding = {}, passedOn = null, stated = null) {
  const record = gate === PUBLISH_GATE ? approvalRecord("auto", binding) : { source: "auto", ...(stated !== null ? { stated: stated.type, statedBy: stated.by } : passedOn ?? {}) };
  return { ...ledger, gates: { ...ledger.gates, [gate]: record } };
}

// The doubts open at G:type when the auto policy takes the classifier's type, each answered with that type, for the unit's
// questions (pb decided under auto). None when nothing was in doubt.
function typeDecisions(root, ledger, contract) {
  const confidence = keptIntakeReturn(join(root, ".pairingbuddy", "run", "task", "artifacts"), ledger.stage.attempt)?.content?.confidence;
  const type = plainName(ledger.taskType ?? "") ?? ledger.taskType;
  const answer = `Went on as ${type}, the classifier's type${typeof confidence === "string" && confidence !== "certain" ? ` (${confidence})` : ""}: in auto mode nobody is asked, so check it in the draft`;
  return (gateFacts(TYPE_GATE, root, ledger, contract).doubts ?? []).map(({ step, ambiguity }) => ({ step, ambiguity, autoAnswer: answer }));
}

// A file written whole or not at all, so a reader never sees half of it.
function writeWhole(path, text) {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, path);
}

// Takes no arguments: the gate comes from the ledger, and the policy from what the gate hook recorded.
function gateEval(args) {
  if (args.length > 0) throw usageError("gate eval");
  const { root, path } = runLedgerPath();
  const current = readLedger(path);
  const { needsHuman } = current;
  if (needsHuman !== null) {
    const { gate, reason } = needsHuman;
    return { ok: true, result: "needs-human-command", gate, reason, humanCommand: approveCommand(root, gate) };
  }
  const contract = loadStages(PLUGIN_ROOT);
  rejudgeUnitAtHead(root);
  const answered = answeredGate(gatesFor(contract, current.taskType), current);
  if (answered !== undefined && answered.answer === "stop") return askGoOn(path, answered, root);
  if (answered !== undefined) return autoRun(current) ? takeAnswered(path, answered, root) : answeredResult(answered, current, root);
  const rebase = pureRebaseAsk(contract, path, current, root);
  if (rebase !== null) return rebase;
  const voided = refusing(() => publishVoidReason(current, root));
  // The doubts a voided approval was given over are open again, so the question that asks the human again shows them.
  if (voided !== null) reopenApprovedDoubts(root, current.gates?.[PUBLISH_GATE]);
  const standing = voided === null ? current : voidPublish(current, voided);
  const skipped = publishSkip(contract, standing, root);
  if (skipped !== null) {
    if (voided !== null) updateLedger(path, (ledger) => voidPublish(ledger, voided));
    return skipped;
  }
  const publishDue = dueGate(gatesFor(contract, standing.taskType), standing)?.name === PUBLISH_GATE;
  // The body is pb's own file: a missing one sends the draft back to be written again, never asks anyone.
  if (publishDue && !existsSync(prBodyPath(root))) {
    updateLedger(path, (ledger) => redoDraft(ledger, gatesFor(contract, ledger.taskType), "run/pr-body.md is missing"));
    throw new Refusal(`run/pr-body.md is missing, so the draft goes back to be written again: run ${pbCommand("status --action")} and start the step it names`);
  }
  // The likely defects the pull request drafter found in the code hold G:publish while one stands: under auto, or once the
  // human picked rework first, pb queues their rework. Past the rework limits pb sets them down as notes, writes them into
  // the draft's body itself and goes on to weigh the gate on that draft: no draft is written again for them.
  if (publishDue && voided === null && !isRefreshRun(standing) && (autoRun(standing) || standing.defectRework !== undefined)) {
    const defects = openDraftDefects(root, standing);
    const queued = defects.length > 0 ? queueDefectRework(root, path, standing, defects) : null;
    if (queued !== null) return queued;
  }
  // Under auto the problems the draft's review left in the text after its one redraft go out in the body's list for
  // review, never to the human: the draft opens and the one approval at the end judges them (pb gap 18).
  if (publishDue && voided === null && !isRefreshRun(standing) && autoRun(standing) && draftTextProblems(root, standing).length > 0) writeReviewList(root, standing);
  const shown = publishDue ? publishShown(root, standing) : null;
  // The binding re-runs the lint (it rewrites run/pr-lint.json), so it is read only when the gate will pass by itself.
  const autoBinding = shown !== null && voided === null && autoPublishPasses(standing, root) ? refusing(() => publishBinding(root, standing, shown)) : undefined;
  let gate;
  let reason;
  let question;
  let full;
  let deferred = null;
  let aside = null;
  let stated = null;
  let typeDecided = [];
  const fullAt = join(ensureRunRoot(root), "question.md");
  const headNow = tryGit(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  // One transaction: the void of a stale approval, the due gate and the question, so no state sits between them.
  updateLedger(path, (ledger) => {
    const open = voided === null ? ledger : voidPublish(ledger, voided);
    const due = dueGate(gatesFor(contract, open.taskType), open);
    if (due === undefined) throw new Refusal(noGateDue(open));
    gate = due.name;
    if (gate === PUBLISH_GATE && shown === null) throw new Refusal("the ledger changed while G:publish was being prepared; run pb gate eval again");
    // An approval withdrawn at this HEAD is never applied again by pb (gates.mjs withdrawnStanding): the human is asked.
    const withdrawn = withdrawnStanding(open, gate, headNow);
    reason = withdrawn === null ? askReason(contract, open, due, root, voided) : `${gate}: ${withdrawn}`;
    if (reason === null && gate === PUBLISH_GATE && autoBinding === undefined) throw new Refusal("the ledger changed while G:publish was being prepared; run pb gate eval again");
    if (reason === null && gate === TYPE_GATE) stated = statedOf(open, contract.migratedTypes);
    const unitOpen = unitIsOpen(root);
    // Under auto with a unit open, a continue gate never stops on a decision for the human: its doubts, the real problems
    // the review left unfixed, failed final checks and the like wait on the unit's questions for G:publish, and what the
    // triage accepts with a note is kept for G:publish to show. Only pb being stuck still stops (deferredAtGate). A
    // withdrawn approval is the human's to give again, so it is never set aside.
    aside = unitOpen && withdrawn === null ? deferredAtGate(contract, open, due, root, readUnit(root)) : null;
    // A gate that would pass still sets aside what the rework limits send to another round or to the draft's notes.
    const holds = aside !== null && (aside.items.length > 0 || aside.notes.length > 0);
    // Under auto pb takes the classifier's type: its doubt becomes a decision pb made on the unit's questions, so the
    // draft pull request shows it (live, T14: the doubt waited for the human at G:type).
    if (reason === null && !holds && gate === TYPE_GATE && stated === null && autoRun(open) && unitOpen) typeDecided = typeDecisions(root, open, contract);
    if (reason === null && !holds) return repeatedAfter(contract, recordAuto(open, gate, autoBinding, typePassedOn(root, open, gate), stated), gate, root);
    if (aside !== null) {
      const doubts = [...(gateFacts(gate, root, open, contract).doubts ?? []), ...(gate === "G:scope" ? scopeDoubts(root, open) : []), ...aside.items];
      if (doubts.length > 0 || aside.notes.length > 0) deferred = doubts;
    }
    if (deferred !== null) {
      reason = null;
      return repeatedAfter(contract, recordDeferred(open, gate, deferred.map(({ autoAnswer: _pb, distinct: _own, findings: _gists, places: _places, ...doubt }) => doubt), aside.notes.length), gate, root);
    }
    const facts = gate === PUBLISH_GATE ? { shown: { headSha: shown.headSha, changeId: shown.changeId, base: shown.base, target: shown.target } } : {};
    // The facts go into the stored text, so the session cannot change or misreport what the human judges by.
    // The body is named by its file, the exact bytes that go out, since a real body does not fit the question box.
    // Files resolved by hand that pb can review in the unit's plan: the question offers that review beside publishing them.
    const reviewMerge = gate === PUBLISH_GATE && !isRefreshRun(open) && unitOpen && mergeReviewDue(root, readUnit(root), open, true) !== null ? { reviewMerge: true } : {};
    const asked = gate === PUBLISH_GATE ? { title: shown.title, body: shown.body, bodyAt: resolve(prBodyPath(root)), coordination: shown.comment, drafterNotes: shown.drafterNotes, ...defectFacts(root, open), commented: !isRefreshRun(open) && readUnit(root)?.pr?.commented === true, ...gateFacts(gate, root, open, contract), ...endReviewFacts(root), ...reviewMerge } : gateFacts(gate, root, open, contract);
    const shape = { reason, taskType: open.taskType, refresh: isRefreshRun(open), facts: asked };
    question = gateQuestion(gate, { ...shape, fullAt });
    full = fullQuestion(gate, shape);
    // The question folds long lists into the full question file; the ledger keeps the doubts in full for the report.
    const doubts = questionDoubts(reason, asked);
    // askedAt: the wait on the human starts here, and is no working time (the answer records when it ended).
    return { ...open, needsHuman: { gate, reason, seq: open.seq + 1, askedAt: new Date().toISOString(), question, ...facts, ...(doubts === null ? {} : { doubts }) } };
  });
  const queuedAside = { accepted: aside?.accepted ?? [], notes: deferred === null ? [] : (aside?.notes ?? []) };
  // The rework ledger keeps every task end the gate passed (shared-node/rework-ledger.mjs), and the follow-up a limit opened.
  if (reason === null && aside?.round !== undefined) recordReworkRound(root, readUnit(root), aside);
  if (deferred !== null) {
    queueAtGate(root, { gate, task: readLedger(path).task, doubts: deferred, ...queuedAside });
    return { ok: true, result: "auto-pass", gate, source: "auto", deferred: deferred.length, ...acceptedCount(queuedAside), ...(queuedAside.notes.length > 0 ? { noted: queuedAside.notes.length } : {}) };
  }
  if (reason === null && queuedAside.accepted.length > 0) queueAtGate(root, { gate, task: readLedger(path).task, doubts: [], ...queuedAside });
  if (typeDecided.length > 0) queueAtGate(root, { gate, task: readLedger(path).task, doubts: typeDecided });
  if (reason === null) return { ok: true, result: "auto-pass", gate, source: "auto", ...(stated === null ? {} : { stated: stated.type, statedBy: stated.by }), ...acceptedCount(queuedAside) };
  writeWhole(fullAt, full);
  const asked = { ok: true, result: "needs-human", gate, reason, question, humanCommand: approveCommand(root, gate) };
  return gate === PUBLISH_GATE ? { ...asked, shown } : asked;
}

// How many unfixed findings the triage accepted with a note, for gate eval's answer; {} for none.
const acceptedCount = ({ accepted }) => (accepted.length === 0 ? {} : { accepted: accepted.length });

// The likely defects the pull request drafter found that still stand, one line each, for G:publish's question; {} for none.
function defectFacts(root, ledger) {
  const open = openDraftDefects(root, ledger);
  return open.length === 0 ? {} : { defects: open.map(findingGist) };
}

// The drafter's defects on pb's fix path, as a review's findings take it (ARCHITECTURE.md, Rework limits), weighed over the
// unit's rework ledger (publishDefectDecision). Those that may have another round become one rework question, answered
// rework (by pb under auto, or the human's rework first), settled into a rework task of the unit; the idle publish run
// ends, so the rework runs next and a new publish run drafts again. What the limits hold back is a note for the human's
// review: with nothing to rework (or the rework past the ceiling), pb writes every likely defect left so far into the
// draft's body (draft-defects.mjs withDefectsForReview) and returns null, so the gate is weighed on that draft. Never a
// redraft: live, each redraft's drafter named a new set of likely defects and the loop never ended. Each weighing is a
// publish entry of the ledger, so a defect left once is known and holds nothing again.
function queueDefectRework(root, path, ledger, defects) {
  const unit = readUnitOrRefuse(root);
  const name = unit.unit ?? unit.branch;
  const { entries } = chainOf(readReworkLedger(root), ledgerKeyOf(unit));
  const prints = defects.map(findingPrint);
  const { rework, left, confirmedRound } = publishDefectDecision(entries, prints, { confirmed: confirmedPrints(defects, prints) });
  const notes = left.map(({ print, reason }) => ({ gate: PUBLISH_GATE, task: name, note: leftNote(print, reason) }));
  // The confirmed round past the limits is marked on its weighing (rework-limits.mjs confirmedRoundOf), and kept marked
  // whatever the settle does, so it is spent once and never granted again.
  const round = { task: `Publish check ${entries.filter(({ kind }) => kind === "publish").length + 1} of ${name}`, kind: "publish", agents: 0, findings: prints, ...(confirmedRound ? { confirmedRound: true } : {}) };
  const noted = withNotes(unit, notes);
  const sent = defects.filter((_, i) => rework.includes(prints[i]));
  if (sent.length > 0) {
    const question = { gate: PUBLISH_GATE, task: name, step: "the pull request drafter", ambiguity: defectsAmbiguity(sent), answer: defectReworkAnswer(sent), ...(ledger.defectRework === undefined ? { answeredBy: "pb" } : {}), answeredAt: new Date().toISOString() };
    writeJsonAtomic(unitPathOf(root), { ...noted, questions: [...(noted.questions ?? []), question] });
    // Recorded before the settle, so the ceiling makes room for this one round (rework-limits.mjs ceilingReached).
    if (confirmedRound) recordReworkRound(root, unit, { round: { ...round, sent: rework } });
    const settled = settleQuestionInUnit(root, (noted.questions ?? []).length + 1, "rework");
    if (settled.settled === "rework") {
      recordReworkRound(root, unit, { round: { ...round, sent: rework } });
      const ended = endIdlePublishRun(root);
      return { ok: true, result: "rework-queued", gate: PUBLISH_GATE, defects: sent.length, task: settled.task, ...(notes.length > 0 ? { noted: notes.length } : {}), endedPublishRun: ended, next: `Run ${pbCommand("status --action")} and go on: the rework of the likely defects the drafter found runs next, and a new publish run drafts the pull request once it is done` };
    }
    // Past the rework ceiling the settle kept the question with a note that says so: the defects are left for the review.
  } else {
    writeJsonAtomic(unitPathOf(root), noted);
  }
  recordReworkRound(root, unit, { round: { ...round, sent: [] } });
  writeReviewList(root, ledger, unit);
  updateLedger(path, ({ defectRework: _asked, ...current }) => current);
  return null;
}

// The body's list for review (draft-defects.mjs withDefectsForReview), written by pb itself so no draft is written again
// only to add it: every likely code defect left so far past the rework limits, and under auto every real problem the
// draft's review left in the text after its one redraft (gates.mjs draftTextProblems), which then holds G:publish no more.
// The lint runs again on the body that stands, so G:publish never shows a lint of the body before the list.
function writeReviewList(root, ledger, unit = readUnitOrRefuse(root)) {
  const defects = defectsLeft(chainOf(readReworkLedger(root), ledgerKeyOf(unit)).entries);
  const text = autoRun(ledger) ? draftTextProblems(root, ledger).map((finding) => ({ gist: draftTextLine(finding) })) : [];
  const body = readFileSync(prBodyPath(root), "utf8");
  const listed = withDefectsForReview(body, [...defects, ...text]);
  if (listed === body) return;
  writeWhole(prBodyPath(root), listed);
  const { title, labels } = readDraft(root, ledger.stage);
  refusing(() => runPrLint(root, title, labels ?? []));
}

// The open unit when it is a fix unit only rebased onto its moved base, with no task commits; else null.
function rebaseOnlyUnit(root) {
  if (!unitIsOpen(root)) return null;
  const unit = readUnitOrRefuse(root);
  return unitCommits(root, unit).length === 0 && isPureRebase(unit) ? unit : null;
}

// What a human approves for a pure rebase is the rewritten branch the question showed: its change (approval-carry.mjs).
function rebaseBinding(root, shown) {
  const { headSha, changeId } = refusing(() => publishFacts(root));
  const why = shown === null ? null : changeMoveReason(shown, { headSha, changeId });
  if (why !== null) throw new Refusal(`HEAD moved since the question: G:publish was shown ${String(shown.headSha).slice(0, 7)} and HEAD is ${headSha.slice(0, 7)}, so nothing was approved (${why.split(": ").at(-1)})`);
  return { headSha, changeId };
}

// A fix unit only rebased onto its moved base has no draft and no task commits: what G:publish decides is the force push
// of a rewritten published branch, which always needs a human, under any policy. The human types the approve line, since
// there is no draft body to bind an in-session answer to.
function pureRebaseAsk(contract, path, ledger, root) {
  if (dueGate(gatesFor(contract, ledger.taskType), ledger)?.name !== PUBLISH_GATE || isRefreshRun(ledger)) return null;
  const unit = rebaseOnlyUnit(root);
  if (unit === null) return null;
  const reason = `${rewrittenBranch(unit)} of ${unit.fixOf}, and it has no other change: the new head is ${headOf(root).slice(0, 7)}, and the push is leased on the old one`;
  updateLedger(path, (open) => ({ ...open, needsHuman: { gate: PUBLISH_GATE, reason, seq: open.seq + 1, askedAt: new Date().toISOString(), shown: { headSha: headOf(root), changeId: refusing(() => publishFacts(root)).changeId, base: unit.base, target: unit.base }, question: { question: `${reason}. To push it, type: ${approveCommand(root, PUBLISH_GATE)}`, header: "Publish", options: [], multiSelect: false } } }));
  return { ok: true, result: "needs-human-command", gate: PUBLISH_GATE, reason, humanCommand: approveCommand(root, PUBLISH_GATE) };
}

// A unit with no commits past its base has nothing to publish (D19): the gate is skipped and no approval is recorded.
// Recording a skip so blockingGate and next-action agree is left to Task 71 (pb publish).
function publishSkip(contract, ledger, root) {
  if (dueGate(gatesFor(contract, ledger.taskType), ledger)?.name !== PUBLISH_GATE || isRefreshRun(ledger)) return null;
  if (unitCommits(root, readUnitOrRefuse(root)).length !== 0) return null;
  return { ok: true, result: "skip", gate: PUBLISH_GATE, reason: NO_COMMITS_REASON };
}

function readUnitOrRefuse(root) {
  try {
    return readUnit(root);
  } catch (e) {
    throw e instanceof PrLintRunRefused ? new Refusal(e.message) : e;
  }
}

function readPrSubjectOrRefuse(root) {
  try {
    return readPrSubject(root);
  } catch (e) {
    throw e instanceof PrLintRunRefused ? new Refusal(e.message) : e;
  }
}

function publishCommits(root, subject) {
  const rows = runGit(root, ["log", "--reverse", "--format=%H%x09%s", `${subject.baseSha}..HEAD`]).split("\n").filter(Boolean);
  return rows.map((row) => {
    const [sha, ...title] = row.split("\t");
    return { sha, subject: title.join("\t"), inUnit: (subject.commits ?? []).includes(sha) };
  });
}

// What the human sees at G:publish: the draft, its lint, the coordination text apart from the body, and what would go out.
// headSha, base and target are the facts a publish answer is held to (needsHuman.shown).
function publishShown(root, ledger) {
  const subject = readPrSubjectOrRefuse(root);
  const draft = readDraft(root, ledger.stage);
  const lint = publishLint(root);
  const config = readTestConfig(root, ledger.configHash);
  const runner = config.runners?.[config.default_runner];
  const { headSha, changeId, base, target } = refusing(() => publishFacts(root));
  return {
    title: draft.title,
    body: readFileSync(prBodyPath(root), "utf8"),
    lint: { ok: lint.ok, failures: lint.failures },
    coordination: draft.coordination ?? "no comment",
    comment: draft.coordination ?? null,
    drafterNotes: draft.drafter_notes ?? null,
    base,
    target,
    headSha,
    changeId,
    testCommand: runner?.command ?? "none",
    commits: publishCommits(root, subject),
  };
}

// The human stopped the run at this gate: ask them in the session whether to go on, rather than send them to a ! line.
function askGoOn(path, { name }, root) {
  const question = goOnQuestion(name);
  let reason;
  updateLedger(path, (ledger) => {
    reason = ledger.stop?.reason ?? `the human answered stop at ${name}`;
    return { ...ledger, needsHuman: { gate: name, wait: GO_ON_WAIT, reason, seq: ledger.seq + 1, askedAt: new Date().toISOString(), question } };
  });
  return { ok: true, result: "needs-human", gate: name, reason, question, humanCommand: approveCommand(root, name) };
}

// Under auto nobody types the line that finishes a gate the human answered with words of their own: pb decides it. Their
// words become guidance the next agents read, the gate passes as the policy passes it (the record keeps what they said),
// and the decision is listed for the end review, where answering it again reverses it.
function takeAnswered(path, { name, answer }, root) {
  const ledger = readLedger(path);
  appendGuidance(root, [{ agent: gateStageOf(ledger, name), timestamp: new Date().toISOString(), context: `the human's answer at ${name}`, feedback: answer }]);
  updateLedger(path, (current) => ({ ...current, gates: { ...current.gates, [name]: { source: "auto", answer: "approve", humanAnswer: answer } } }));
  const doubt = { step: name, ambiguity: `The human answered "${answer}" at ${name}. Under auto nobody types the line that finishes it, so pb took their words as guidance and went on.` };
  if (unitIsOpen(root)) deferQuestionsInUnit(root, { gate: name, task: ledger.task, doubts: [doubt] });
  return { ok: true, result: "auto-pass", gate: name, source: "auto", humanAnswer: answer };
}

const gateStageOf = (ledger, name) => gatesFor(loadStages(PLUGIN_ROOT), ledger.taskType).find((gate) => gate.name === name)?.stage ?? ledger.stage.name;

function answeredResult({ name, answer }, { stop }, root) {
  return { ok: true, result: "answered", gate: name, answer, reason: stop?.reason ?? `the human answered ${answer}`, humanCommand: approveCommand(root, name) };
}

function noGateDue(ledger) {
  const { name, status } = ledger.stage;
  return status === REDO_STATUS ? `no gate is due: the human answered redo, so ${name} starts again on ${stageRun(nextAttempt(ledger, name))}` : "no gate is due";
}

// While a gate is pending it is the only one a human can pass: the next gate stays behind it. A gate answered redo
// or stop still waits, so a human always has a way out of either.
function awaitedGate(ledger, gates) {
  if (ledger.needsHuman !== null) return ledger.needsHuman.gate;
  return (blockingGate(gates, ledger) ?? reopenedGate(gates, ledger))?.name;
}

function approved(ledger, gate, root) {
  const contract = loadStages(PLUGIN_ROOT);
  const gates = gatesFor(contract, ledger.taskType);
  const awaited = awaitedGate(ledger, gates);
  if (gate !== awaited) {
    throw new Refusal(`gate ${gate} is neither due nor pending. ${awaited === undefined ? "No gate is waiting." : `Gate ${awaited} is waiting.`}`);
  }
  // The question's shown HEAD binds the answer here as it does in the tap: a commit since then is not approved.
  const shown = ledger.needsHuman?.gate === gate ? ledger.needsHuman.shown : null;
  const binding = gate !== PUBLISH_GATE ? undefined : rebaseOnlyUnit(root) ? rebaseBinding(root, shown) : refusing(() => publishBinding(root, ledger, shown));
  return repeatedAfter(contract, recordApproval(ledger, gate, gates, binding), gate, root);
}

// A passed gate on a repeating node sends the stage round again while units remain; the unit ids are only read for such a node.
function repeatedAfter(contract, ledger, gate, root) {
  return repeatingNode(contract, ledger.taskType, gate) !== undefined ? repeatAfterPass(contract, ledger, gate, readSpikeSetup(root).units.map(({ id }) => id)) : ledger;
}

function humanApprove(args) {
  if (args.length === 0) throw usageError("human approve");
  const [gate, ...words] = args;
  if (words.length > 0) return humanTyped(gate, words.join(" ").trim());
  let root;
  let path;
  let before;
  let after;
  try {
    ({ root, path } = runLedgerPath());
    updateLedger(path, (ledger) => {
      before = ledger;
      after = approved(ledger, gate, root);
      return after;
    });
  } catch (e) {
    throw e instanceof Refusal ? parkedGateRefusal(root ?? pauseRoot(), gate, e) : e;
  }
  // An approval that undid a redo takes its note back, so the next run never follows a redo the human took back.
  takeBackRedoNote(root, before, after, gatesFor(loadStages(PLUGIN_ROOT), before.taskType));
  if (gate === PUBLISH_GATE) clearQuestionsInUnit(root);
  return { ok: true, gate, source: "human-cli" };
}

// pb human approve <gate> <words>: words typed in place of a choice at the open unit's question, answered by the one rule
// (shared-node/typed-answer.mjs): never an approval, a redo with the words as guidance where a step can go back.
function humanTyped(gate, text) {
  const { root, path } = runLedgerPath();
  const asked = readLedger(path);
  if (asked.needsHuman?.gate !== gate) throw new Refusal(`${gate} is not asking${asked.needsHuman ? ` (${asked.needsHuman.gate} is)` : ""}, so your words were not recorded. Nothing was touched`);
  const contract = loadStages(PLUGIN_ROOT);
  const gates = gatesFor(contract, asked.taskType);
  const { answer, taskType } = typedRule(asked.needsHuman, text, contract.migratedTypes);
  updateLedger(path, (ledger) => recordTyped(ledger, text, { root, gates, types: contract.migratedTypes }));
  addTypedNote(root, asked, text, gates);
  return { ok: true, gate, answer, ...(taskType === null ? {} : { taskType }), source: "human-cli" };
}

// pb human approve answers only the open unit's gate. A parked unit waiting at that gate is answered with pb human parked:
// the refusal names each such unit and the line that answers it, so the human's next line works.
function parkedGateRefusal(root, gate, refusal) {
  if (root === null) return refusal;
  const holders = parkedEntries(root).filter((entry) => {
    const ledgerPath = parkedLedgerPath(root, entry.id);
    return existsSync(ledgerPath) && readLedger(ledgerPath).needsHuman?.gate === gate;
  });
  if (holders.length === 0) return refusal;
  const each = holders.map((entry) => `parked unit "${entry.unit}" waits at ${gate}: ${answerHow(root, entry)}`);
  return new Refusal(`${refusal.message.replace(/\.$/, "")}. Approving in /pb-questions answers only the open unit; ${each.join(" ")}`);
}

// The spike runs pb kept under reports/runs, each with its ledger and the unit key ("<branch> <baseSha>") it ran in.
function keptSpikeRuns(root) {
  const runsDir = join(root, ".pairingbuddy", ...KEPT_RUNS);
  if (!existsSync(runsDir)) return [];
  return readdirSync(runsDir).flatMap((runId) => {
    try {
      const kept = JSON.parse(readFileSync(join(runsDir, runId, "kept.json"), "utf8"));
      const ledger = readLedger(join(runsDir, runId, "ledger.json"));
      const [branch, baseSha] = String(kept.unit ?? "").split(" ");
      return ledger.taskType === "spike" && branch && baseSha ? [{ ledger, branch, baseSha }] : [];
    } catch {
      return [];
    }
  });
}

// The kept spike run of each ticked task, on the checked-out branch, for this plan, with all its commits on HEAD: what tells
// a tick pb made from a hand tick. Refuses, naming the first task it cannot vouch for.
function spikeRunsFor(root, plan, titles) {
  const branch = branchOf(root);
  const kept = keptSpikeRuns(root).filter((run) => run.branch === branch && posix.normalize(run.ledger.plan?.path ?? "") === posix.normalize(plan));
  return titles.map((title) => {
    const run = kept.find(({ ledger }) => ledger.plan.title === title);
    if (!run) throw new Refusal(`"${title}" has no spike run kept for branch ${branch}, so its tick cannot be told from a hand tick; nothing was touched`);
    const missing = run.ledger.commits.filter((sha) => !isOnHead(root, sha));
    if (missing.length > 0) throw new Refusal(`"${title}"'s commits are not on HEAD (${missing.join(", ")}); nothing was touched`);
    return run;
  });
}

// Whether pb human reopen would rebuild the unit: every ticked task without a record is a spike pb kept on this branch.
function reopenable(root, plan, titles) {
  try {
    const { home, file } = planLocation(root, choosePlan({ arg: plan, plans: listPlans(root), verb: "plan next" }).plan);
    return spikeRunsFor(root, relative(home, file), titles).length > 0;
  } catch {
    return false;
  }
}

// Every test any tests artifact of this task planned, newest attempt and round first, so a test a later artifact already dropped still has
// its selector. Unreadable files plan nothing.
function plannedRows(root, dir = artifactsDirOf(root)) {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((name) => /\.create-test-placeholders\..*\.json$/.test(name));
  const order = (name) => { const [, round, attempt] = name.match(/\.r(\d+)\.a(\d+)\.json$/) ?? [, 0, 0]; return Number(attempt) * 1000 + Number(round); };
  const byAge = files.sort((a, b) => order(b) - order(a)).map((name) => join(dir, name));
  return byAge.flatMap((file) => {
    try {
      const tests = JSON.parse(readFileSync(file, "utf8")).tests;
      return Array.isArray(tests) ? tests.filter((row) => typeof row?.test_id === "string") : [];
    } catch {
      return [];
    }
  });
}

// pb human cut-test <id>... --reason '<why>': the human takes tests off a code run's list, evidence and all, which nothing
// else may do: a list that drops a finished row leaves the test standing on its records. Each cut keeps its reason and
// evidence shas in ledger.tests.cut, and becomes a final check: something a person still runs, which the report lists.
function humanCutTest(args) {
  const reasonAt = args.indexOf("--reason");
  const reason = reasonAt === -1 ? undefined : args[reasonAt + 1];
  const ids = reasonAt === -1 ? args : args.slice(0, reasonAt);
  if (ids.length === 0 || !reason?.trim() || reason.startsWith("--") || args.length !== ids.length + 2) throw usageError("human cut-test");
  const { root, path } = runLedgerPath("no run here, so there is no test to cut");
  const ledger = readLedger(path);
  if (isPublishRun(ledger) || isRefreshRun(ledger)) throw new Refusal("this run publishes, so it has no tests to cut. Nothing was touched");
  const perTest = ledger.tests?.perTest ?? {};
  const planned = plannedRows(root);
  const known = new Set([...Object.keys(perTest), ...planned.map(({ test_id: id }) => id)]);
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length > 0) throw new Refusal(`no test ${unknown.join(", ")} in this run (it has ${[...known].join(", ") || "none"}). Nothing was touched`);
  const cuts = cutEntries(perTest, planned, ids, { reason: reason.trim() });
  updateLedger(path, withTestsCut(cuts));
  return { ok: true, cut: cuts.map(({ id }) => id), reason: reason.trim() };
}

// The cut records for ids, each with its reason, selector and evidence shas. by: "pb" marks a cut pb made itself.
function cutEntries(perTest, planned, ids, { reason, by = null }) {
  const at = new Date().toISOString();
  const selectorFor = (id) => perTest[id]?.selector ?? selectorOf(planned.find(({ test_id: rowId }) => rowId === id));
  const shas = (id) => ({ ...(perTest[id]?.red?.sha ? { red: perTest[id].red.sha } : {}), ...(perTest[id]?.green?.sha ? { green: perTest[id].green.sha } : {}) });
  // A cut older test the task was to change stays in its file: the cut only means the task leaves it as it was.
  const older = (id) => isExistingRow(planned.find(({ test_id: rowId }) => rowId === id));
  return ids.map((id) => ({ id, reason, at, selector: selectorFor(id), ...shas(id), ...(older(id) ? { existing: true } : {}), ...(by === null ? {} : { by }), ...keptOf(perTest[id]) }));
}

// A test pb saw skipped at its RED or GREEN is never deleted silently, whatever cuts it: it stays in its file (kept: why),
// and cutTestsPresent never hands it to a cut removal.
function keptOf(entry) {
  const record = [entry?.red, entry?.green].find((one) => typeof one?.blocked?.why === "string" || typeof one?.skipped === "string");
  if (record === undefined) return {};
  return { kept: typeof record.blocked?.why === "string" ? record.blocked.why : `${record.skipped}: pb could not tell why it was skipped where pb runs single tests` };
}

// Each kept cut's test committed where it is, so the run's end never puts it away with the leftovers. A file pb cannot
// commit stays as it is, and the doubt says where the test is.
function commitKeptTests(root, path, cuts, rows) {
  const files = [...new Set(cuts.filter(({ kept }) => typeof kept === "string").map(({ id, selector }) => selector?.test_file ?? rows.find(({ test_id: rowId }) => rowId === id)?.test_file).filter((file) => typeof file === "string"))];
  const dirty = new Set(remainingFiles(root));
  const paths = files.filter((file) => dirty.has(posix.normalize(file)));
  if (paths.length === 0) return;
  try {
    const { sha } = commitPaths(root, { paths, message: `test: keep ${paths.length === 1 ? "a test" : "tests"} that need the full environment`, branch: currentBranch(root), head: headOf(root) });
    updateLedger(path, (current) => ({ ...current, commits: [...current.commits, sha] }));
  } catch {
    // The file stays in the tree; the doubt names it.
  }
}

// The ledger with the cut tests off the task: their evidence leaves perTest and each joins tests.cut.
const withTestsCut = (cuts) => (current) => {
  const ids = cuts.map(({ id }) => id);
  const kept = Object.fromEntries(Object.entries(current.tests?.perTest ?? {}).filter(([id]) => !ids.includes(id)));
  return { ...current, tests: { ...current.tests, perTest: kept, cut: [...(current.tests?.cut ?? []), ...cuts] } };
};

// Final checks are pb's (live, a base-merge Mend, 2026-12-16): a test any list of this task planned for a case that only
// says the full suite, lint, format or a smoke run passes is no test. pb takes it off the task itself, as the human's cut
// would, and its code goes out as a cut test's does. Returns the ids it cut.
const PB_FINAL_CHECK_CUT = "a final check pb runs itself (the full suite, lint and format at the task's end; a live smoke run is the human's), so it is no test";
function cutFinalCheckTests(root, path, ledger) {
  const planned = plannedRows(root);
  const cut = new Set(cutIdsOf(ledger));
  const ids = [...new Set(finalCheckRowIds(planned))].filter((id) => !cut.has(id));
  if (ids.length === 0) return [];
  updateLedger(path, withTestsCut(cutEntries(ledger.tests?.perTest ?? {}, planned, ids, { reason: PB_FINAL_CHECK_CUT, by: "pb" })));
  return ids;
}

// A built test whose test case the scenarios' fix dropped is no test of the task: a build that read the scenarios from
// before their fix wrote it (live, a Mend, 2026-12-16: 8 tests built where the fixed scenarios kept 2). pb takes it off the
// task as it does a final check, and the stage that removes cut tests takes its code out. Returns the ids it cut.
const PB_DROPPED_CASE_CUT = "its test case is no longer in the scenarios G:scenarios passed";
const isScenariosVersion = ({ role, item, stage }) => stage === SCENARIOS_STAGE && ((role === "enumerate-scenarios-and-test-cases" && item === null) || role === "fix");
function cutDroppedCaseTests(root, path, ledger) {
  const dir = artifactsDirOf(root);
  const key = scenariosKey(dir, ledger);
  if (key === null) return [];
  const earlier = readdirSync(dir)
    .map((file) => ({ file, parsed: returnFileKey(file) }))
    .filter(({ file, parsed }) => parsed !== null && isScenariosVersion(parsed) && file !== `${key}.json`)
    .map(({ file }) => readReturn(dir, file.slice(0, -".json".length)))
    .filter((version) => version !== null);
  const planned = plannedRows(root);
  const cut = new Set(cutIdsOf(ledger));
  const ids = droppedCaseRowIds(planned, readReturn(dir, key), earlier).filter((id) => !cut.has(id));
  if (ids.length === 0) return [];
  updateLedger(path, withTestsCut(cutEntries(ledger.tests?.perTest ?? {}, planned, ids, { reason: PB_DROPPED_CASE_CUT, by: "pb" })));
  return ids;
}

// The tests pb takes off the task itself, before a stage that removes cut tests reads them: final checks, and tests for
// cases the scenarios' fix dropped. Returns the ledger as it stands after.
function cutOffTaskTests(root, path, ledger) {
  if (ledger.stop !== null) return ledger;
  const finalChecks = cutFinalCheckTests(root, path, ledger);
  const current = finalChecks.length > 0 ? readLedger(path) : ledger;
  return cutDroppedCaseTests(root, path, current).length > 0 ? readLedger(path) : current;
}

// Rebuilds a plan unit that a spike closed while the unit still had tasks to run: its ticked tasks have no record, so pb plan
// next reads them as hand-ticked. Each such task must be a spike pb ran on the checked-out branch, kept under reports/runs,
// with all its commits on HEAD; then run/unit.json is written again with those records, as the unit had before the close.
function humanReopen(args) {
  const plan = flagValue(args, "--plan");
  if (!plan || plan.startsWith("--") || args.length !== 2) throw usageError("human reopen");
  const root = toplevel();
  if (existsSync(unitPathOf(root))) throw new Refusal("a unit is already open (run/unit.json exists); nothing was touched");
  if (existsSync(taskDirOf(root))) throw new Refusal("a task is in flight (run/task exists), so no unit can be reopened; nothing was touched");
  const { units, context } = readPlanContext(plan);
  const { stop } = planStep(units, context);
  if (stop?.reason !== "hand-ticked") throw new Refusal(`the plan has no unit with ticked tasks missing their record, so there is nothing to reopen; nothing was touched`);
  const unit = units.find((u) => u.unit === stop.unit);
  const branch = branchOf(root);
  const runs = spikeRunsFor(root, context.plan, stop.tasks);
  const baseShas = [...new Set(runs.map(({ baseSha }) => baseSha))];
  if (baseShas.length !== 1) throw new Refusal(`the kept runs name different bases (${baseShas.join(", ")}); nothing was touched`);
  const gitConfig = loadGitConfigOrRefuse(root);
  const base = baseBranch(gitConfig, defaultBranchOf(root, gitConfig.remote));
  if (base === null) throw new Refusal(unknownBaseMessage(root, gitConfig.remote));
  const record = { ...newUnit({ branch, base, baseSha: baseShas[0], configHash: validatedConfigHash(root), gitConfigHash: fileHash(gitConfigPath(root)) }), type: branch.split("/")[0] };
  Object.assign(record, {
    unit: unit.unit,
    plan: context.plan,
    tracer: unit.tracer,
    tasks: runs.map(({ ledger }) => newTaskRecord({ ledger, headSha: ledger.commits.at(-1) ?? baseShas[0], lessons: [] })),
    commits: runs.flatMap(({ ledger }) => ledger.commits),
  });
  ensureRunRoot(root);
  writeJsonAtomic(unitPathOf(root), record, { exclusive: true });
  return { ok: true, reopened: unit.unit, branch, base, baseSha: baseShas[0], tasks: stop.tasks };
}

// Leaves the unit: everything under run/ goes except run/.gitignore. Commits, branch and working tree are not touched.
function humanAbandon(args) {
  if (args.length > 0) throw usageError("human abandon");
  const runDir = join(findRunRoot(process.cwd()) ?? toplevel(), ".pairingbuddy", "run");
  const names = abandonRun(runDir);
  if (names.length === 0) return { ok: true, result: "nothing-to-abandon", removed: [], message: "nothing to abandon: no unit or task is open" };
  return { ok: true, result: "abandoned", removed: names.map((name) => `.pairingbuddy/run/${name}`) };
}

const minutesSince = (lastSeen) => Math.floor(ownerAgeMs(lastSeen) / 60_000);

// Refuses when no run is open; a run with no owner has nothing to adopt, so that is an ok no-op.
function humanAdopt(args) {
  if (args.some((arg) => arg !== "--force")) throw usageError("human adopt");
  const force = args.includes("--force");
  const { root, path } = runLedgerPath("no run is open: nothing to adopt");
  const { owner } = readLedger(path);
  if (owner?.sessionId == null) return { ok: true, adopted: false, message: "the run has no owner: nothing to adopt" };
  const minutesAgo = minutesSince(owner.lastSeen);
  // On this host, the owner's recorded process still running is the session still there (a long Workflow call writes no
  // ledger), so it needs --force whenever it was last seen (shared-node/stranded.mjs adoptNeedsForce).
  const needs = force ? null : adoptNeedsForce({ alive: ownerProcessAlive(owner, ownerProbe(owner)), seenRecently: seenRecently(owner.lastSeen) });
  if (needs === "alive") {
    throw new Refusal(`the run's owner session ${owner.sessionId} was last seen ${minutesAgo} ${minutesAgo === 1 ? "minute" : "minutes"} ago (at ${owner.lastSeen}), and its process ${owner.process.pid} still runs on this machine, so it is likely still working (a long workflow writes nothing for a while); if that session is closed or stuck, close it first; then pick ${humanCommand(root, "adopt --force")}`);
  }
  if (needs === "recent") {
    const unit = minutesAgo === 1 ? "minute" : "minutes";
    throw new Refusal(`the run's owner session ${owner.sessionId} was active ${minutesAgo} ${unit} ago (at ${owner.lastSeen}); if that session is still working, close it first; then pick ${humanCommand(root, "adopt --force")}`);
  }
  return { ok: true, adopted: true, previousOwner: owner.sessionId, failedStage: takeOver(root, path) };
}

// The run with no owner, its running stage failed so the next session starts it again; the failed stage, or null.
function takeOver(root, path) {
  let failedStage = null;
  updateLedger(path, (ledger) => {
    // An interrupted stage's uncommitted edits are pb's own: put away at once, under a rollback ref (putAwayStopped).
    const result = isStageActive(ledger) ? failActiveStage(root, putAwayStopped(root, ledger, { stage: ledger.stage.name, attempt: ledger.stage.attempt }), { keepStop: true }) : null;
    if (result) failedStage = { stage: result.failed.stage, attempt: result.failed.attempt, nextAttempt: result.failed.nextAttempt, ...putAwayField(result.ledger, ledger) };
    return { ...(result?.ledger ?? ledger), owner: UNOWNED };
  });
  return failedStage;
}

// The night watch takes over a run another session owns once that session's process is gone from this host: the human
// started the watch, and a dead process is positive evidence nobody drives the run (shared-node/stranded.mjs
// ownerProcessAlive). A process that runs, or one this host cannot tell about, keeps the run where it is.
function adoptGoneOwner(root, session) {
  const path = ledgerPathOf(root);
  if (!existsSync(path)) return;
  const { owner } = readLedger(path);
  if (owner?.sessionId == null || owner.sessionId === session || ownerProcessAlive(owner, ownerProbe(owner)) !== false) return;
  watchLog(`taking the run over from session ${owner.sessionId}: its process is gone`);
  takeOver(root, path);
}

function acceptedEdit(path) {
  try {
    return acceptLedger(path);
  } catch (e) {
    if (e instanceof NoHandEdit) return null;
    throw e;
  }
}

// A human's own change to test-config, recorded as known (config-known.mjs, the one record every pin is read through).
// Only a config every test run can use is recorded, so this cannot strand the run. Null when the change is known already.
function acceptedConfig(root, path) {
  const configPath = configFileOf(root, "test-config.json");
  const oldHash = readLedger(path).configHash;
  if (!existsSync(configPath) || isKnownConfig(root, "test-config.json", oldHash, fileHash(configPath))) return null;
  const newHash = validatedConfigHash(root);
  recordConfigChange(root, { file: "test-config.json", oldHash, newHash, how: "accepted" });
  return { oldHash, newHash };
}


// The plan a verb runs when its plan argument may be left out (plan-store.mjs choosePlan): the one named, else the open
// unit's, else the only plan in the store. Several, with nothing naming one, is a refusal that lists them: pb never
// guesses.
function chosenPlan(arg, verb) {
  const root = toplevel();
  const chosen = choosePlan({ arg, unitPlan: readOpenUnit(root)?.plan ?? null, plans: listPlans(root), verb });
  if (chosen.refusal) throw new Refusal(`${chosen.refusal}. Nothing was written`);
  return chosen.plan;
}

// The unit record's planId: the store id of the plan it runs, none for a plan file outside the store.
const planIdField = (context) => (context.planId ? { planId: context.planId } : {});

// pb plan new <title>: a new plan in a folder of its own in the main checkout's store, never one another plan holds.
function planNew(args) {
  const title = args.join(" ").trim();
  if (title === "" || title.startsWith("-")) throw usageError("plan new");
  const { id, plan, dir } = createPlan(toplevel(), title);
  return { ok: true, id, title, plan, dir };
}

// pb plan list: every plan in the store, with its id, title, plan file and how many of its tasks are ticked.
function planList(args) {
  if (args.length > 0) throw usageError("plan list");
  const root = toplevel();
  return { ok: true, plans: listPlans(root).map(({ id, title, plan }) => ({ id, title, plan, ...boxCounts(root, plan) })) };
}

// pb plan slices [<plan id>]: the decomposer's slices of a plan in the store, each with what the human can run at its end
// (demo) and how (entry_point), and the problems shared-node/slice-check.mjs finds in them. Writes nothing.
const TRACER_BULLETS_FILE = "plan-tracer-bullets.json";

function planSlices(args) {
  if (args.length > 1 || args[0]?.startsWith("-")) throw usageError("plan slices");
  const root = toplevel();
  const chosen = choosePlan({ arg: args[0] ?? null, plans: listPlans(root), verb: "plan slices" });
  if (chosen.refusal) throw new Refusal(`${chosen.refusal}. Nothing was written`);
  if (chosen.id === null) throw new Refusal(`${args[0]} is no plan in the store: name a plan id from pb plan list`);
  const file = join(planDirOf(root, chosen.id), TRACER_BULLETS_FILE);
  if (!existsSync(file)) throw new Refusal(`plan ${chosen.id} has no ${TRACER_BULLETS_FILE} yet: the decompose-tracer-bullets agent writes it`);
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Refusal(`plan ${chosen.id}'s ${TRACER_BULLETS_FILE} is not valid JSON`);
  }
  const slices = (Array.isArray(doc?.tracer_bullets) ? doc.tracer_bullets : []).map(({ id, name, demo, entry_point }) => ({ id, name, demo: demo ?? "", entry_point: entry_point ?? "" }));
  return { ok: true, plan: chosen.id, slices, problems: sliceProblems(doc) };
}

// pb plan draft [<plan id>] [--no-open]: the plan's draft so far as one page (shared-node/plan-draft-page.mjs), written to
// draft.html in the plan's folder and opened, so each planning question has the whole draft in front of the human. A state
// file not there yet, or half written, is a step still to come.
const DRAFT_FILES = { config: "plan-config.json", requirements: "plan-requirements.json", architecture: "plan-architecture.json", tracerBullets: TRACER_BULLETS_FILE };

function planDraft(args) {
  const noOpen = args.includes("--no-open");
  const rest = args.filter((arg) => arg !== "--no-open");
  if (rest.length > 1 || rest[0]?.startsWith("-")) throw usageError("plan draft");
  const root = toplevel();
  const chosen = choosePlan({ arg: rest[0] ?? null, plans: listPlans(root), verb: "plan draft" });
  if (chosen.refusal) throw new Refusal(`${chosen.refusal}. Nothing was written`);
  if (chosen.id === null) throw new Refusal(`${rest[0]} is no plan in the store: name a plan id from pb plan list`);
  const dir = planDirOf(root, chosen.id);
  const readJson = (file) => {
    try {
      return JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch {
      return null;
    }
  };
  const state = Object.fromEntries(Object.entries(DRAFT_FILES).map(([key, file]) => [key, readJson(file)]));
  const planMd = typeof state.config?.output_path === "string" ? planFileOf(root, state.config.output_path) : join(dir, "plan.md");
  state.planText = existsSync(planMd) ? readFileSync(planMd, "utf8") : null;
  const page = join(dir, "draft.html");
  const first = !existsSync(page);
  writeFileSync(page, renderPlanDraftPage(state));
  // Opened the first time only: the open page reloads itself, so a refresh opens no new tab. `open` is the macOS opener, as
  // the mod's pages use it; elsewhere the page is written and its path is the way in.
  const opened = first && !noOpen && spawnSync("open", [page], { cwd: root, stdio: "ignore" }).status === 0;
  return { ok: true, plan: chosen.id, page, first, opened, steps: draftSteps(state) };
}

// How many of the plan's boxes are ticked, of how many; none when its file does not read.
function boxCounts(root, plan) {
  try {
    const boxes = checkboxes(readFileSync(planFileOf(root, plan), "utf8"));
    return { done: boxes.filter(({ ticked }) => ticked).length, total: boxes.length };
  } catch {
    return {};
  }
}

// The repo toplevel, the plan's resolved path and its text, and the plan as the checkout that holds it names it (ref),
// for the verbs that read a plan.
function readPlan(plan) {
  const root = toplevel();
  const plans = listPlans(root);
  const { home, file: realPlan } = planLocation(root, choosePlan({ arg: plan, plans, verb: "plan next" }).plan);
  const ref = relative(home, realPlan);
  return { root, realPlan, ref, planId: choosePlan({ arg: ref, plans, verb: "plan next" }).id, text: readFileSync(realPlan, "utf8") };
}

// The plan read with its parsed units and problems, and the context planStep and unitStates take.
function readPlanContext(plan) {
  const { root, ref, planId, text } = readPlan(plan);
  const { units, problems } = parsePlan(text);
  return { root, units, problems, context: { plan: ref, planId, planBase: planBaseOf(text), openUnit: readOpenUnit(root), parked: parkedUnitNames(root) } };
}

// Refuses, writing nothing, when the plan has format problems.
function refusePlanProblems(problems) {
  if (problems.length > 0) throw new Refusal(`the plan has format problems, so nothing was written: ${problems.join("; ")}`);
}

// Records Legacy: accepted directly under the unit's own heading line, found by the parser rather than by name.
function acceptLegacy(unit, plan) {
  const { realPlan, text } = readPlan(plan);
  const { units, problems } = parsePlan(text);
  refusePlanProblems(problems);
  const found = units.find((u) => u.unit === unit);
  if (!found) throw new Refusal(`no unit named "${unit}", so nothing was written`);
  if (found.pr) throw new Refusal(`unit "${unit}" is already published (it has a PR: line), so nothing was written`);
  if (!found.tasks.every(taskDone)) throw new Refusal(`unit "${unit}" is not fully checked: legacy is only for a fully checked unit, so nothing was written`);
  if (found.legacy) return { ok: true, unit, plan, legacy: "already accepted" };
  const lines = text.split("\n");
  lines.splice(found.headingLine + 1, 0, "Legacy: accepted");
  writePlanText(realPlan, lines.join("\n"));
  return { ok: true, unit, plan, legacy: "accepted" };
}

function legacyArgs(args) {
  const [flag, unit, planFlag, plan] = args;
  const ok = args.length === 4 && flag === "--legacy" && planFlag === "--plan" && !unit.startsWith("-") && !plan.startsWith("-");
  if (!ok) throw usageError("human accept");
  return [unit, plan];
}

// The human's answer to question n of the unit's questions for you, typed or sent from /pb-questions. Only a person runs it:
// the gate refuses pb human from a model.
function humanAnswer(args) {
  const [number, ...words] = args;
  if (number === "settled" && words.length === 0) {
    try {
      return { ok: true, ...closeLikelySettledInUnit(toplevel()) };
    } catch (e) {
      if (e instanceof QuestionRefused) throw new Refusal(`${e.message}. Nothing was recorded.`);
      throw e;
    }
  }
  if (!/^\d+$/.test(number ?? "") || words.length === 0) throw usageError("human answer");
  const n = Number(number);
  try {
    const { open } = answerQuestionInUnit(toplevel(), n, words.join(" "));
    return { ok: true, n, open };
  } catch (e) {
    if (e instanceof QuestionRefused) throw new Refusal(`${e.message}. Nothing was recorded.`);
    throw e;
  }
}

// The session settles the answer to question n between tasks, as pb plan next asks: --rework adds a rework task to the
// plan, --keep only records it, as does --run (an older pb's answer asking to run final checks: pb now runs each it can
// before the draft). The human's answer that asks pb to act is carried out whatever the flag; over pb's own answer the
// session's flag wins (unit-files.mjs settleVerbOf), and a question pb kept on its own reopens as a rework.
function questionSettle(args) {
  const [number, flag] = args;
  if (!/^\d+$/.test(number ?? "") || !["--rework", "--run", "--restack", "--keep"].includes(flag) || args.length !== 2) throw usageError("question settle");
  const root = toplevel();
  // A publish run nothing runs in waits on the unit, so an answer is settled there too (pb plan next then ends that run).
  if (branchHoldingRun(root) !== null) throw new Refusal("a task's run is open, so the answer waits: answers are settled between tasks, when pb plan next asks. Nothing was touched");
  const n = Number(number);
  // An answer a detector raised that no longer fires at HEAD is retired, never settled into work (pb gap 17).
  if (retireDetectorWork(root).some((retired) => retired.n === n)) return { ok: true, n, settled: "retired", note: readOpenUnit(root).questions[n - 1].retired };
  const restack = restackSettle(root, n, flag.slice(2));
  if (restack !== null) return restack;
  try {
    const settled = settleQuestionInUnit(root, n, flag.slice(2));
    // With no plan, no pb plan next ends the publish run the rework outgrew, so the settle does.
    return { ok: true, n, ...settled, ...(namedStepTask(root) !== null && openRunOf(root)?.kind === "publish" ? { endedPublishRun: endIdlePublishRun(root) } : {}) };
  } catch (e) {
    if (e instanceof QuestionRefused) throw new Refusal(`${e.message}. Nothing was touched`);
    throw e;
  }
}

// An answer that asks pb to restack the unit (stack.mjs restackAct), settled between tasks: in auto mode, or when the
// human gave it, pb moves the unit onto the other unit's branch now (restackUnit) and settles it as restack; a restack
// git could not make is settled as keep beside the doubt that says why. Outside auto mode pb's own answer moves nothing:
// it rewrites the unit's branch, so the question is opened again for the human, as Claude Code asks before such a step.
// Null for any other answer, and for pb's own restack answer the session settles with another verb (its verb wins).
function restackSettle(root, n, how) {
  if (!existsSync(unitPathOf(root))) return null;
  const question = readUnitOrRefuse(root).questions?.[n - 1];
  const act = question === undefined || typeof question.answer !== "string" || question.settled !== undefined ? null : answerAct(question);
  if (act?.does !== "restack" || typeof act.onto !== "string") return null;
  if (settleVerbOf(question, how) !== "restack") return null;
  const auto = autoHere(root);
  if (question.answeredBy === "pb" && !auto) {
    const { answer: _answer, answeredBy: _by, answeredAt: _at, ...open } = question;
    const unit = readUnitOrRefuse(root);
    writeJsonAtomic(unitPathOf(root), { ...unit, questions: unit.questions.map((q, i) => (i === n - 1 ? open : q)) });
    return { ok: true, n, settled: null, asks: `pb would move this unit onto ${act.onto}'s branch, since its work is needed here and is not on this branch. That rewrites the unit's branch, so the human decides: question ${n} is open in /pb-questions; answer it "${act.answer}" to move it, or "Leave it on this branch". Run pb plan next and go on.` };
  }
  // A restack pb refuses (the other unit merged or closed since, the tree is dirty) is settled too, beside a doubt that
  // says why: an answer that can never be carried out must not hold the plan.
  let done;
  try {
    done = restackUnit(root, act.onto);
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    done = restackLeft(root, readUnitOrRefuse(root), act.onto, e.message.replace(/[.\s]*Nothing was touched\.?$/, ""), []);
  }
  const unit = readUnitOrRefuse(root);
  writeJsonAtomic(unitPathOf(root), settleQuestion(unit, n, done.restacked || done.already ? "restack" : "keep"));
  return { ok: true, n, settled: done.restacked || done.already ? "restack" : "keep", restack: done };
}

// pb question add [--recommend '<what you would do>'] --text <words>: a doubt the session has, inside or between tasks. The
// session never asks the human: pb decides the doubt at once (questions.mjs addQuestions), taking the session's
// recommendation when it gives one, writes the decision into the task (unit-files.mjs decideInUnit), and the run goes on.
// G:publish lists it for the human's end review, where answering it again reverses it.
// The task a ledger runs, by its plan title, else the first line of its description.
const taskTitleOf = (ledger) => ledger.plan?.title || String(ledger.task?.description ?? ledger.task ?? "").split("\n")[0];

function questionAdd(args) {
  const usage = usageLine("question add");
  const at = args.indexOf("--text");
  const said = at === -1 ? "" : args.slice(at + 1).join(" ").trim();
  const before = at === -1 ? [] : args.slice(0, at);
  // --recommend '<a rework inside this unit>': the way on the session recommends, which pb takes as its answer.
  const r = before.indexOf("--recommend");
  const recommend = r === -1 ? null : String(before[r + 1] ?? "").trim();
  const rest = r === -1 ? before : [...before.slice(0, r), ...before.slice(r + 2)];
  // --pb-gap: the doubt is a gap in pb itself, not in the project, so it takes no recommendation for the project.
  const pbGap = rest.includes("--pb-gap");
  const flags = rest.filter((flag) => flag !== "--pb-gap");
  if (at === -1 || said === "" || recommend === "" || flags.length > 0 || (pbGap && recommend !== null)) throw new UsageError(usage);
  if (pbGap) return pbGapAdd(said);
  const text = recommend === null ? said : `${said} Recommended: ${recommend}`;
  const root = toplevel();
  const path = ledgerPathOf(root);
  const inUnit = existsSync(unitPathOf(root));
  if (!inUnit) ensureRunRoot(root);
  const file = queuePathOf(root);
  const record = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const ledger = inUnit && existsSync(path) ? readLedger(path) : null;
  const where = inUnit ? { gate: "session", task: ledger !== null ? taskTitleOf(ledger) : "between tasks" } : { gate: "plan", task: "the plan" };
  const doubt = { step: "the session", ambiguity: text, ...(recommend === null ? {} : { ...acting(TAKE_RECOMMENDED, "Leave it as it is", { does: "rework" }), autoAnswer: `${TAKE_RECOMMENDED}: ${recommend}` }) };
  const linked = withStopLink(decideInUnit(root, record, { ...where, doubts: [doubt] }), ledger?.stop ?? null, text);
  const n = linked.questions.length;
  // A recommendation the human's earlier decision overrides (questions.mjs humanDecisionFor) is never taken.
  const takes = recommend !== null && ledger !== null && linked.questions[n - 1].followed === undefined && takesRecommended(ledger, record);
  // A recommended rework taken while the run is held reruns the held stage with it as guidance, so it is settled as that.
  const marks = { ...(recommend === null ? {} : { recommended: recommend }), ...(takes ? { settled: "rework", rework: taskTitle(where.task), takenAt: ledger.stage.name } : {}) };
  const added = { ...linked, questions: linked.questions.map((q, i) => (i === n - 1 ? { ...q, ...marks } : q)) };
  writeJsonAtomic(file, added);
  // A rework taken into this task is its build work: its behaviour goes to the build as a gap (task-decision.mjs).
  if (takes) {
    takeRecommended(root, path);
    handDecisionToBuild(root, added.questions[n - 1]);
  }
  const { answer } = added.questions[n - 1];
  return { ok: true, added: true, n, answer, action: `pb decided it: ${answer}. ${takes ? "The stop is cleared and the stage runs again with it as guidance. " : ""}It is written into the task, and the end review lists it. Run ${pbCommand("status --action")} and go on.` };
}

// pb question add --pb-gap --text <words>: a gap in pb itself (a step that cannot work, a check pb lacks, a wrong route),
// which is no decision about the project. It goes to pb's own gaps record (pb-gaps.mjs), kept with the reports, never into
// the unit's questions or its task: it holds nothing, and the unit's end review lists it for the human to pass on.
function pbGapAdd(text) {
  const root = toplevel();
  const unit = unitIsOpen(root) ? readOpenUnit(root) : null;
  const ledger = unit !== null && existsSync(ledgerPathOf(root)) ? readLedger(ledgerPathOf(root)) : null;
  const task = ledger === null ? null : taskTitleOf(ledger) || null;
  const count = recordPbGap(root, { text, unit: typeof unit?.unit === "string" ? unit.unit : null, task });
  return { ok: true, pbGap: true, recorded: count, action: `The gap in pb is recorded in .pairingbuddy/reports/${PB_GAPS_FILE}, apart from the project's work: it is no question and holds nothing, and the unit's end review lists it. Run ${pbCommand("status --action")} and go on.` };
}

// The option a question offers for the rework the session recommends (--recommend): picking it asks for that rework.
const TAKE_RECOMMENDED = "Do as recommended";

// Whether pb's decision reruns the held stage: under auto, while the run is held on its way to being set aside (a stop only
// the human cannot lift, or a stage whose tries are spent), once per task and stage, since it gives the stage its tries
// again. A second hold there parks.
function takesRecommended(ledger, record) {
  if (!autoRun(ledger)) return false;
  const held = ledger.stop !== null ? holdRouteOf({ kind: "stop", code: ledger.stop.code }) !== HARD : triesSpentAt(ledger, ledger.stage?.name);
  const title = taskTitle(taskTitleOf(ledger));
  return held && !(record.questions ?? []).some((q) => q.takenAt === ledger.stage?.name && q.task === title);
}

// pb's decision is new input, as the human's is: the stop clears as an answered one does, and the stage gets its tries again.
function takeRecommended(root, path) {
  const name = readLedger(path).stage?.name || "intake";
  updateLedger(path, (current) => {
    const cleared = current.stop === null ? current : answeredCleared(root, current);
    return { ...cleared, stopsCleared: { ...(cleared.stopsCleared ?? {}), [name]: 0 } };
  });
}

// A doubt asked while a stop stands is raised at that stop: it carries the stop's link, so the stop is answered once
// every question it raised is (shared-node/needs-you.mjs stopStanding), and pb status --action then takes the next step.
function withStopLink(record, stop, text) {
  if (stop === null) return record;
  const at = record.questions.findLastIndex((q) => q.ambiguity === text && q.forStop === undefined);
  return at === -1 ? record : { ...record, questions: record.questions.map((q, i) => (i === at ? { ...q, forStop: stopLink(stop) } : q)) };
}

// The config file's own object with the change made, checked as pb checks the file when it loads it. Throws a Refusal.
function proposedFile(root, file, key, value) {
  const path = configFileOf(root, file);
  const own = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  try {
    const changed = withValue(own, key, value);
    if (file === "git-config.json") validateGitConfig(changed);
    else fullSuitePlans(changed, root);
    return changed;
  } catch (e) {
    if (e instanceof ProposalRefused || e instanceof GitConfigRefused || e instanceof TestRunRefused) throw new Refusal(`${e.message}. Nothing was proposed`);
    throw e;
  }
}

// pb checks: the project's own checks (typecheck, lint, format) that the full suite does not run.
function checks(args) {
  if (args.length > 0) throw usageError("checks");
  const root = toplevel();
  const config = JSON.parse(readFileSync(configFileOf(root, "test-config.json"), "utf8"));
  const missing = missingChecks(config, root);
  const lintCommands = [...(config.lint_commands ?? []), ...missing];
  const add = proposeLine({ file: "test-config.json", key: "lint_commands", value: lintCommands, reason: "run the project checks with the full suite" });
  // In a workspace, each check names the members it runs in and those with no such script, so a partial check shows.
  const coverage = checkCoverage(config, root);
  return { ok: true, configured: config.lint_commands ?? [], missing, ...(coverage.length > 0 && { coverage }), ...(missing.length > 0 && { add: existsSync(join(root, ".pairingbuddy", "run", "unit.json")) ? add : `add to lint_commands in .pairingbuddy/test-config.json: ${missing.join(", ")}` }) };
}

// pb config propose <file> <key> <value> --reason <words>: a change to a config file a run pins. pb decides it, as it decides
// every question of a run (ARCHITECTURE.md, "Plan to PRs unattended"): checked, written and known at once, and listed for
// the human at the end review, where they can reverse it. Nothing waits on the human.
function configPropose(args) {
  const usage = usageLine("config propose");
  const [file, key, value, flag, ...reasonWords] = args;
  const reason = reasonWords.join(" ").trim();
  if (!PROPOSABLE.includes(file) || !key || value === undefined || flag !== "--reason" || reason === "") throw new UsageError(usage);
  const root = toplevel();
  if (!existsSync(join(root, ".pairingbuddy", "run"))) throw new Refusal(`no run or unit is open, so ${file} is not pinned: edit .pairingbuddy/${file} directly`);
  const proposal = applyConfigChange(root, file, key, parsedValue(value), reason);
  const summary = approvalSummary(proposal);
  return { ok: true, proposal, summary, next: `pb applied it: ${summary}. Go on with the run: the change takes effect at the next check run, and the end review lists it` };
}

// The file's own object written as pb writes it, and the change recorded as known, so no unit's or run's pin, parked ones
// included, reads it as changed (config-known.mjs).
function writeConfigFile(root, file, changed) {
  const path = configFileOf(root, file);
  const oldHash = existsSync(path) ? fileHash(path) : null;
  writeFileSync(path, `${JSON.stringify(changed, null, 2)}\n`);
  if (oldHash !== null) recordConfigChange(root, { file, oldHash, newHash: fileHash(path), how: "applied" });
}

// pb's change to file's key, applied now and kept in the project's store (unit-files.mjs proposalsPathOf) with the unit it
// was made in, for the end review. One applied with the same key and value that still stands is returned as it is. Its
// number is one past every number the store ever gave.
function applyConfigChange(root, file, key, proposed, reason) {
  // git-config's old value is the one in force, a default included; test-config has no defaults.
  const current = file === "git-config.json" ? loadGitConfigOrRefuse(root) : JSON.parse(readFileSync(configFileOf(root, file), "utf8"));
  const changed = proposedFile(root, file, key, proposed); // refuses a change the file would not accept
  const proposals = readProposals(root);
  const same = proposals.find((one) => one.status === "applied" && one.file === file && one.key === key && JSON.stringify(one.new) === JSON.stringify(proposed));
  if (same !== undefined && JSON.stringify(valueAt(current, key)) === JSON.stringify(proposed)) return same;
  writeConfigFile(root, file, changed);
  const n = Math.max(0, ...proposals.map((one) => one.n)) + 1;
  const unit = unitIsOpen(root) ? readUnit(root)?.unit : undefined;
  const proposal = { kind: "proposal", n, file, key, old: valueAt(current, key) ?? null, new: proposed, reason, status: "applied", by: "pb", at: new Date().toISOString(), ...(typeof unit === "string" ? { unit } : {}), lines: { reverse: humanLine(root, `config reverse ${n}`) } };
  writeJsonAtomic(proposalsPathOf(root), { proposals: [...proposals, proposal] });
  return proposal;
}

// pb human config keep|reverse <n>: the human's end review of change n pb applied. Keep leaves it as it is and off the
// review; reverse puts its old value back, known to every pin as the change was. Keep takes several numbers at once
// (/pb-questions "Keep all"), each recorded as kept on its own, and touches none unless every one waits for the review.
// pb human config show [<n>]: the changes pb applied that wait for the review (or change n), each with what it changed
// and why. It only reads, so the session may run it too.
function humanConfig(args) {
  const [action, number, ...more] = args;
  const n = Number(number);
  if (action === "show" && args.length <= 2 && (number === undefined || Number.isInteger(n))) return { ok: true, changes: pbConfigChanges(readQueue(toplevel())).filter((one) => number === undefined || one.n === n) };
  const ns = [number, ...more].map(Number);
  if (!["keep", "reverse"].includes(action) || number === undefined || !ns.every(Number.isInteger) || (action === "reverse" && more.length > 0)) throw usageError("human config");
  const root = toplevel();
  const proposals = readProposals(root);
  for (const each of ns) {
    const found = proposals.find((one) => one.n === each);
    if (found === undefined) throw new Refusal(`there is no config change ${each}. Nothing was touched`);
    if (found.status !== "applied") throw new Refusal(`config change ${each} is ${found.status}, so there is nothing to ${action}. Nothing was touched`);
  }
  if (action === "keep" && more.length > 0) return keepAll(root, ns);
  if (action === "keep") return finishProposal(root, n, { status: "kept", keptAt: new Date().toISOString() });
  const proposal = proposals.find((one) => one.n === n);
  const path = configFileOf(root, proposal.file);
  const own = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  writeConfigFile(root, proposal.file, putBack(own, proposal.key, proposal.old ?? null));
  return finishProposal(root, n, { status: "reversed", reversedAt: new Date().toISOString() });
}

// Every change of ns kept in one write, each with its own keptAt, as one keep at a time would leave them.
function keepAll(root, ns) {
  const keptAt = new Date().toISOString();
  const proposals = readProposals(root).map((one) => (ns.includes(one.n) ? { ...one, status: "kept", keptAt } : one));
  writeJsonAtomic(proposalsPathOf(root), { proposals });
  return { ok: true, proposals: ns.map((each) => proposals.find((one) => one.n === each)) };
}

function finishProposal(root, n, outcome) {
  const proposals = readProposals(root).map((one) => (one.n === n ? { ...one, ...outcome } : one));
  writeJsonAtomic(proposalsPathOf(root), { proposals });
  return { ok: true, proposal: proposals.find((one) => one.n === n) };
}

// The repo boundary's home (shared-node/repo-boundary.mjs), fixed for the unit: origin can change later, this cannot,
// since run/ is closed to every write tool during a run.
function recordHomeRepo(root) {
  const { slug } = homeRepoOf(root);
  if (slug !== null) writeJsonAtomic(join(root, ".pairingbuddy", "run", HOME_REPO_FILE), { slug });
}

// The human's one decision on the hits of pb publish's last leak check, at any time: pb human leak allow all lets them
// through at the next check whenever it runs; pb human leak refuse tells the run to take them out.
function humanLeak(args) {
  const root = toplevel();
  const runDir = join(root, ".pairingbuddy", "run");
  const hits = (jsonOrNull(join(runDir, FINDINGS_FILE)) ?? []).map(({ kind, shown, where }) => `${kind} ${shown} in ${where}`);
  if (!["allow all", "refuse"].includes(args.join(" "))) throw usageError("human leak");
  if (hits.length === 0) throw new Refusal("there is no leak finding from the last pb publish. Nothing was recorded");
  if (args[0] === "refuse") addTypedNote(root, jsonOrNull(ledgerPathOf(root)), `Take out what the leak check found before anything is published: ${hits.join("; ")}.`, []);
  else allowLeak(runDir);
  return { ok: true, [args[0] === "refuse" ? "refused" : "allowed"]: hits, next: "Tell the session to go on: pb publish checks again" };
}

// pb human ready all: the human's one approval at the end of a night under auto. Every draft pull request pb opened is
// marked ready for review (gh pr ready), in the order they opened, so parents first. A draft whose rework the human asked
// for (pb human ready rework '<unit>: <what to change>') waits for its fix, and one gh refuses stays a draft: both are named.
function humanReady(args) {
  const root = toplevel();
  const drafts = readDrafts(root);
  if (args[0] === "rework" && args.length > 1) {
    const [, name, rework] = /^([^:]+):\s*(\S[\s\S]*)$/.exec(args.slice(1).join(" ").trim()) ?? [];
    // The draft's unit by any of its names (shared-node/unit-names.mjs): its title, branch, pull request number or kept id.
    const named = unitNamed(name?.trim() ?? "", unitCandidates({ drafts })).match;
    const draft = named === null ? undefined : drafts.find(({ unit }) => unit === named.unit);
    if (draft === undefined) throw new Refusal(`name the unit as "<unit>: what to change", the unit one of the drafts: ${drafts.map(({ unit }) => unit).join(", ") || "none"}. Nothing was recorded`);
    holdDraft(root, draft.unit, rework.trim());
    return { ok: true, unit: draft.unit, rework: rework.trim(), next: `pb reworks ${draft.unit} before it is marked ready` };
  }
  if (args.join(" ") !== "all") throw usageError("human ready");
  if (drafts.length === 0) throw new Refusal("no draft pull request waits to be marked ready. Nothing was done");
  const readied = [];
  const waiting = [];
  for (const { unit, url, rework } of drafts) {
    if (typeof rework === "string") {
      waiting.push(`${unit}: its rework goes out first (${rework})`);
      continue;
    }
    try {
      run(root, "gh", ["pr", "ready", url]);
      readied.push(url);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      waiting.push(`${unit}: ${e.message}`);
    }
  }
  dropDrafts(root, readied);
  return { ok: true, readied, ...(waiting.length === 0 ? {} : { waiting }) };
}

// pb human allow-folder add|remove|list [<path>]: the folders outside a run's home repo that sessions may write files to.
// It needs no repo. The gate refuses it from a model and keeps every agent out of the list itself.
function humanAllowFolder(args) {
  const [action, path] = args;
  const ok = (action === "list" && args.length === 1) || ((action === "add" || action === "remove") && args.length === 2 && path !== "");
  if (!ok) throw usageError("human allow-folder");
  if (action === "list") return { ok: true, folders: allowedFolders() };
  const folder = resolve(path.replace(/^~(?=\/|$)/, homedir()));
  if (action === "remove") {
    if (!removeAllowedFolder(folder)) throw new Refusal(`${folder} is not an allowed folder. Nothing was changed`);
    return { ok: true, removed: folder, folders: allowedFolders() };
  }
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Refusal(`${folder} is not a folder. Nothing was allowed`);
  const real = realpathSync.native(folder);
  if (isInside(realpathSync.native(homedir()), real)) throw new Refusal(`${real} holds your whole home folder: allow only the folder the session needs. Nothing was allowed`);
  return { ok: true, added: addAllowedFolder(real), folders: allowedFolders(), next: "Sessions may now write files there. git commit, git push and gh there stay yours" };
}

// pb human task done <n|title> [--plan <plan.md>]: the human finished plan task n by hand, or a run did it without being
// linked to the plan. Its box is ticked and "Done by hand: accepted" is written under it, so pb plan next counts it as
// done and goes on. The plan is the open unit's when --plan is left out. The gate refuses pb human from a model.
const TASK_NUMBER = /^Task\s+(\d+[a-z]?)\b/i;

function humanTaskArgs(args) {
  const usage = usageLine("human task");
  const at = args.indexOf("--plan");
  const plan = at === -1 ? null : (args[at + 1] ?? "");
  const [action, which, ...reason] = at === -1 ? args : [...args.slice(0, at), ...args.slice(at + 2)];
  const ok = ["done", "skip"].includes(action) && typeof which === "string" && which !== "" && !which.startsWith("-") && (action === "skip" || reason.length === 0) && (plan === null || (plan !== "" && !plan.startsWith("-")));
  if (!ok) throw new UsageError(usage);
  return { action, which, plan, reason: reason.join(" ").trim() || "no reason given" };
}

const matchesTask = (which) => (task) => (/^\d+[a-z]?$/i.test(which) ? TASK_NUMBER.exec(task.title)?.[1] === which : task.title === which);

function humanTask(args) {
  const { action, which, plan: planArg, reason } = humanTaskArgs(args);
  const root = toplevel();
  const unitPlan = readOpenUnit(root)?.plan;
  const named = planArg ?? (typeof unitPlan === "string" && unitPlan !== "" ? unitPlan : null);
  if (named === null && listPlans(root).length === 0) throw new Refusal(`no unit with a plan is open, so name the plan with --plan <plan.md>. Nothing was written`);
  // With no plan named and no unit, the only plan in the store; several is a refusal that names each.
  const plan = named ?? chosenPlan(null, `human task ${action} ${which} --plan`);
  const { realPlan, text } = readPlan(plan);
  const { units, problems } = parsePlan(text);
  refusePlanProblems(problems);
  const found = units.flatMap((unit) => unit.tasks.filter(matchesTask(which)).map((task) => ({ unit, task })));
  if (found.length === 0) throw new Refusal(`the plan ${plan} has no task ${JSON.stringify(which)}. Nothing was written`);
  if (found.length > 1) throw new Refusal(`the plan ${plan} has ${found.length} tasks matching ${JSON.stringify(which)}: ${found.map(({ task }) => task.title).join(", ")}. Name it by its full title. Nothing was written`);
  const [{ unit, task }] = found;
  if (unit.pr) throw new Refusal(`unit "${unit.unit}" is already published (it has a PR: line). Nothing was written`);
  const said = { ok: true, task: task.title, unit: unit.unit, plan };
  if (action === "skip") {
    if (task.checked) throw new Refusal(`"${task.title}" is already ticked, so there is nothing to skip. Nothing was written`);
    if (task.skipped) return { ...said, skipped: "already recorded" };
    skipInPlan(realPlan, text, plan, [task.title], reason);
    return { ...said, skipped: "recorded", reason, next: "Tell the session to go on: pb plan next passes over this task. To take it back, delete the line under its box" };
  }
  // A [HUMAN] task is the human's by its title: their command ticks its box, with no record line under it.
  if (humanRecorded(task)) return { ...said, done: "already recorded" };
  writePlanText(realPlan, (task.human ? withTicked : withHandDone)(text, { path: plan, title: task.title }));
  return { ...said, done: "recorded", next: "Tell the session to go on: pb plan next counts this task as done" };
}

// The plan's tasks recorded skipped with the reason under each box, in one write: pb human task skip's record, and pb's own
// when it settles a unit in auto mode (settleOpenUnit), so pb plan next passes over them.
function skipInPlan(realPlan, text, plan, titles, reason, by = "the human") {
  writePlanText(realPlan, titles.reduce((current, title) => withSkipped(current, { path: plan, title }, reason, { by }), text));
}

// pb final-check <id> --pass|--fail --note <words>: the result of a final check the session ran itself (a live, paid or manual
// run no test covers), kept on the run's ledger, newest last. A failed one is no doubt for the inbox: G:task-end asks the
// human while it stands, under auto too, and the report shows each result.
function finalCheck(args) {
  if (args.length === 1 && args[0] === "run") return finalChecksRun();
  const usage = usageLine("final-check");
  const [id, verdict] = args;
  const at = args.indexOf("--note");
  const note = at === -1 ? "" : args.slice(at + 1).join(" ").trim();
  if (!id || id.startsWith("--") || !["--pass", "--fail"].includes(verdict) || at !== 2 || note === "") throw new UsageError(usage);
  const { path } = runLedgerPath("no run here, so there is no task to record a final check on");
  const check = { id, result: verdict.slice(2), note, at: new Date().toISOString() };
  updateLedger(path, (ledger) => withFinalChecks(ledger, [check]));
  return { ok: true, recorded: id, result: check.result };
}

// How long pb waits on one final check it runs: a live smoke run takes minutes.
const FINAL_CHECK_LIMIT_MS = 30 * 60 * 1000;

// pb final-check run: the final checks the unit's tasks named, before the draft, with no question. Each with a command runs
// once in the repo; one that needs a person, or whose command pb could not run, is not run and goes to the draft's How to
// test locally and a line at G:publish, holding nothing. All are recorded on the publish run's ledger; a failed one is a
// G:publish question. A check a later task's check replaced is retired (final-check-results.mjs unitFinalChecks): it stays
// in the unit's record and is never run, and the run names it with the check that replaced it.
function finalChecksRun() {
  const root = toplevel();
  const unit = readOpenUnit(root);
  if (unit === null) throw new Refusal("no unit is open, so there is no final check to run");
  const { path } = runLedgerPath("no run here, so there is no final check to record");
  const named = unitFinalChecks(unit);
  const retired = named.filter(({ retired: by }) => by !== undefined).map(({ id, retired: { by } }) => ({ id, by }));
  const ran = pendingFinalChecks(realFinalChecks(liveFinalChecks(named)), readLedger(path)).map(({ replaces: _replaces, ...check }) => {
    // A live smoke run calls the model and costs money: pb never starts one unattended, whatever command it was given.
    const live = isLiveCheck(check);
    const run = check.person === true || live || !check.command ? null : spawnSync("sh", ["-c", check.command], { cwd: root, encoding: "utf8", timeout: FINAL_CHECK_LIMIT_MS });
    const said = run === null ? `${live && check.person !== true ? "a live run pb does not start unattended" : "needs a person"}${check.why ? `: ${check.why}` : ""}` : run.error?.code === "ETIMEDOUT" ? `it did not finish in ${FINAL_CHECK_LIMIT_MS / 60000} minutes` : `${`${run.stdout ?? ""}${run.stderr ?? ""}`.trim().split("\n").slice(-3).join(" ")} (exit ${run.status})`;
    const result = run === null || run.status === 127 || (run.error && run.error.code !== "ETIMEDOUT") ? "not run" : run.status === 0 ? "pass" : "fail";
    return { ...check, result, note: said.slice(0, 200), at: new Date().toISOString() };
  });
  const failed = ran.filter(({ result }) => result === "fail").map(({ task, description, note }) => ({ step: "final checks", task, ambiguity: `A final check pb ran failed: ${description}: ${note}. Rework, or publish as it is?`, ...acting("Rework it in this unit", "Publish as it is", { does: "rework" }) }));
  updateLedger(path, (ledger) => withFinalChecks(ledger, ran));
  let next = unit;
  for (const doubt of failed) next = addQuestions(next, { gate: PUBLISH_GATE, task: doubt.task, doubts: [doubt] });
  if (failed.length > 0) writeJsonAtomic(unitPathOf(root), next);
  carryOpenChecks(root, unit, ran.filter(({ result }) => result === "not run"));
  return { ok: true, ran: ran.map(({ description, result, note }) => ({ description, result, note })), ...(retired.length === 0 ? {} : { retired }) };
}

// The checks pb did not run, each written once into the plan's final verification task (plan-checks.mjs withOpenChecks),
// so the human runs it there; the draft's How to test locally lists them too. A plan with no such task, or none to
// carry, is left as it is.
function carryOpenChecks(root, unit, open) {
  if (open.length === 0 || typeof unit.plan !== "string") return;
  try {
    const file = planFileOf(root, unit.plan);
    const text = readFileSync(file, "utf8");
    const carried = withOpenChecks(text, open);
    if (carried !== null && carried !== text) writePlanText(file, carried);
  } catch {
    // A plan pb cannot read or write keeps the checks in the draft only.
  }
}

// pb guidance record --mode auto|human --kept N --dropped M [--doubt <words>]: the curating-guidance skill's record of how it
// carried the guidance over, kept on the open unit until pb run open moves it onto the task's run.
function guidanceRecord(args) {
  const usage = usageLine("guidance record");
  const mode = flagValue(args, "--mode");
  const [kept, dropped] = ["--kept", "--dropped"].map((flag) => flagValue(args, flag));
  if (!["auto", "human"].includes(mode) || ![kept, dropped].every((n) => /^\d+$/.test(n ?? ""))) throw new UsageError(usage);
  const root = toplevel();
  // The doubt's words run to the next flag, so an unquoted question still arrives whole.
  const at = args.indexOf("--doubt");
  const after = at === -1 ? [] : args.slice(at + 1);
  const end = after.findIndex((arg) => arg.startsWith("--"));
  const words = end === -1 ? after : after.slice(0, end);
  const doubt = words.join(" ").trim();
  if (at !== -1 && doubt === "") throw new UsageError(usage);
  const curated = { mode, kept: Number(kept), dropped: Number(dropped), ...(doubt ? { doubt } : {}) };
  if (!existsSync(unitPathOf(root))) return { ok: true, recorded: false, reason: "no unit is open, so there is no run to report it on" };
  const unit = JSON.parse(readFileSync(unitPathOf(root), "utf8"));
  writeJsonAtomic(unitPathOf(root), { ...unit, curated });
  return { ok: true, recorded: true };
}

function humanAccept(args) {
  if (args.length > 0) return acceptLegacy(...legacyArgs(args));
  const { root, path } = runLedgerPath();
  const edit = acceptedEdit(path);
  const config = acceptedConfig(root, path);
  if (edit === null && config === null) throw new Refusal(`nothing to accept: ledger ${path} has no sha mismatch, and test-config.json has not changed`);
  return { ok: true, ...edit, ...(config === null ? {} : { config }) };
}

// No suite runs on code a base merge left conflict-marked: no check can judge it, and a runner may hang on it (live,
// 2026-12-16: 23 minutes). The mend comes first, inside the open code run (auto-route.mjs conflictRunStep).
// A suite never needs the unit's plan: it reads only what the record holds (conflicts, base merges, suites), and runs on
// a record with no tasks list or one that is not JSON as on none (live, 2026-12-17: pb test --full refused a unit record
// with no tasks list, "the plan cannot be read").
function unitForSuite(root) {
  try {
    const unit = JSON.parse(readFileSync(unitPathOf(root), "utf8"));
    return unit !== null && typeof unit === "object" && !Array.isArray(unit) ? unit : null;
  } catch {
    return null;
  }
}

function refuseSuiteOnMarkedConflicts(root) {
  const unit = unitForSuite(root);
  const marked = unit === null ? [] : conflictFilesLeft(root, unit);
  if (marked.length > 0) throw new Refusal(`no suite runs on conflict markers: a base merge left them still marked in ${marked.join(", ")}, and no test can judge that code. Nothing was run. Mend them first: ${pbCommand("status --action")} names the step`);
}

// The full suite's plans, once the generated outputs a take-in or a commit left stale are rebuilt and committed
// (rebuildAfterTakeIn): every full suite pb runs or judges (pb test --full and --baseline, a checkpoint's, the rebase
// suite) comes through here, so none fails on a generator's sync check (live, 2026-12-18: T8c's safety net, mid-task,
// failed it three times and parked). Called before HEAD and the tree are read, so the run records the rebuilt ones.
// The checkout is made ready first: a HEAD that moved since pb last made it ready reruns the setup (freshenReady).
function fullSuiteFresh(config, root) {
  freshenReady(root, "the checkout moved since pb last made it ready, and a full suite was about to run");
  rebuildStale(root);
  recordRebuild(root, fixChecks(root, config));
  // What the slow tier needs runs first (full_setup_commands): a setup that fails leaves its tests to say so in the run.
  for (const id of Object.keys(config.runners ?? {})) startFullServices(root, config, id);
  return fullSuitePlans(config, root);
}

// Mechanical checks are pb's to fix, never the human's: before every full suite of a code run on a clean tree, the
// project's fix_commands run, and what they change goes in as one commit of the task's own, so the suite judges the fixed
// code. What they leave red fails the suite and goes to the build like a failing test. { sha } when it committed.
const FIX_SUBJECT = "style: Apply the project's fix commands";
function fixChecks(root, config) {
  const commands = fixWords(config);
  if (commands.length === 0 || !inCodeRun(root) || remainingFiles(root).length > 0) return {};
  for (const [command, ...args] of commands) spawnSync(command, args, { cwd: unitGitCwd(root), stdio: "ignore", timeout: GENERATOR_TIMEOUT_MS });
  const changed = remainingFiles(root);
  if (changed.length === 0) return {};
  stageToCommit(root, changed, "the fixed files are left unstaged");
  if (spawnSync("git", ["commit", "-q", "-m", FIX_SUBJECT], { cwd: unitGitCwd(root), stdio: "ignore" }).status === 0) return { sha: headOf(root) };
  putOutputsBack(root, changed);
  return {};
}

async function suiteRecord(plans, root, stage) {
  refuseSuiteOnMarkedConflicts(root);
  return runRecord(plans, await runPlans(plans, root), stage);
}

// A run of many tests (the full suite, a step's check of the tests outside its own) believes a failing check only once
// it fails again on the same tree: each failing plan whose failure would count runs once more, from what the pass left of
// its runner's limit, and what passed the second time is listed as flaky (shared-node/flaky.mjs), not counted. A green
// suite runs once, and so does a failure that would not count anyway (counts(run) false: the baseline's, a placeholder's),
// so a red that changes nothing costs no rerun (settledRuns).
// tolerant: a runner that cannot start is a run that says so (pb's own check judges it), not a refusal.
// A red on a package or module that did not resolve, with no setup since HEAD last moved, reruns the setup once and the
// suite again (staleInstallRerun), before anything reads the red: a mend, the futile-rerun guard, a park.
async function settledSuiteRecord(plans, root, stage, counts = () => true, { tolerant = false } = {}) {
  refuseSuiteOnMarkedConflicts(root);
  const settle = () => settledRuns(plans, root, tolerant ? tolerantRun : runPlan, counts);
  const runs = await settle();
  const reinstalled = staleInstallRerun(root, runs);
  if (reinstalled === null) return runRecord(plans, runs, stage);
  return { ...runRecord(plans, await settle(), stage), reinstalled };
}

// ---------- the checkout made ready again ----------
//
// One checkout can run every unit, pb switching it between their branches; installed packages and built folders are left
// from the branch before (live: a unit whose branch added a workspace dependency failed every full run on "Cannot find
// package", mends could not fix it, and the futile-rerun guard parked it). pb keeps the stamp of the state it last made
// ready (shared-node/ready-stamp.mjs) and reruns the setup when the checkout no longer matches it: after any pb command
// that moves HEAD (main), before every full suite (fullSuiteFresh), and once per HEAD on a red that is a resolution error.

// The checkout's setup: its setup_commands, else what pb derives from its lock files (derived). Null with no test config.
function setupOf(root) {
  let config;
  try {
    config = JSON.parse(readFileSync(configFileOf(root, "test-config.json"), "utf8"));
  } catch {
    return null;
  }
  if (Array.isArray(config?.setup_commands)) return { commands: config.setup_commands, derived: false, env: config.setup_env };
  return { commands: derivedSetup(unitGitCwd(root)), derived: true, env: config?.setup_env };
}

// The stamp of a checkout the setup just ran in, at its HEAD (error: the setup failed there, so it is not run again at it).
// The full setups this run ran (fullSetup, startFullServices) are kept: the checkout's setup does not stop their services.
const setupRan = (now, prev, error) => ({ ...now, setupHead: now.head, setupAt: new Date().toISOString(), setups: (prev?.setups ?? 0) + 1, ...(error === undefined ? {} : { failed: error }), ...(prev?.fullSetup === undefined ? {} : { fullSetup: prev.fullSetup }) });

// What a stamp keeps of the setup's last run when only HEAD moved.
const setupFields = (prev) => Object.fromEntries(["setupHead", "setupAt", "setups", "fullSetup"].filter((key) => prev?.[key] !== undefined).map((key) => [key, prev[key]]));

// Runs the setup in the unit's checkout and records the stamp of what it made ready, where and when it ran. A setup pb
// derived that worked is applied as setup_commands, as pb applies every config change it derives (the end review lists
// it). Returns { ran, at, why, error? }, or null when no setup is known (the stamp is recorded all the same).
function rerunSetup(root, why) {
  const cwd = unitGitCwd(root);
  const now = readyStamp(cwd);
  if (now === null) return null;
  const prev = readReady(root);
  const setup = setupOf(root);
  if (setup === null || setup.commands.length === 0) {
    writeReady(root, { ...setupFields(prev), ...now });
    return null;
  }
  const failed = runSetup(cwd, { setup_env: setup.env, setup_commands: setup.commands });
  if (failed === null && setup.derived) applyConfigChange(root, "test-config.json", "setup_commands", setup.commands, why);
  writeReady(root, setupRan(now, prev, failed?.error));
  return { ran: setup.commands, at: now.head, why, ...(failed === null ? {} : { error: failed.error }) };
}

// The checkout compared with the stamp of the state pb last made ready: the setup reruns when a lock file, a manifest or
// HEAD's tree differs (readyMove), else the stamp follows HEAD. Returns what rerunSetup ran, or null. Never stops a verb.
function freshenReady(root, why) {
  try {
    if (!existsSync(configFileOf(root, "test-config.json"))) return null;
    const cwd = unitGitCwd(root);
    const prev = readReady(root);
    const now = readyStamp(cwd);
    const linear = typeof prev?.head === "string" && now !== null && prev.head !== now.head && prev.deps === now.deps && prev.tree !== now.tree && linearSince(cwd, prev, now);
    const move = readyMove({ prev, now, linear });
    if (move === null) return null;
    if (move === "stamp") {
      writeReady(root, { ...setupFields(prev), ...now });
      return null;
    }
    return rerunSetup(root, why);
  } catch {
    return null;
  }
}

// A red full run whose failure is a resolution error ("Cannot find package", "ERR_MODULE_NOT_FOUND"), with no setup run
// since HEAD last moved: pb reruns the setup, once per HEAD, and records it as a doubt it decided (principle 4). The setup's
// run is a changed input (stage-inputs.mjs), so the rerun after it is never judged futile. Returns what ran, or null.
function staleInstallRerun(root, runs) {
  const cause = runs.filter(failed).map((run) => String(run.excerpt ?? "")).find(isResolutionError);
  if (cause === undefined) return null;
  const head = headOf(root);
  if (typeof head !== "string" || readReady(root)?.setupHead === head) return null;
  let rerun = null;
  try {
    rerun = rerunSetup(root, "a red suite on a package or module that did not resolve: the installed packages or builds were stale");
  } catch {
    return null;
  }
  if (rerun === null) return null;
  recordReinstallDoubt(root, rerun, cause);
  return rerun;
}

function recordReinstallDoubt(root, rerun, cause) {
  if (!unitIsOpen(root)) return;
  try {
    const line = (cause.split("\n").find(isResolutionError) ?? "").trim().slice(0, 300);
    const outcome = rerun.error === undefined ? "" : `, which failed: ${rerun.error}`;
    const doubt = { step: "the full suite", ambiguity: `The suite failed on a package or module that did not resolve (${line}) at ${String(rerun.at).slice(0, 12)}, with no setup run since HEAD last moved. pb ran the setup again (${rerun.ran.join(", then ")})${outcome} and ran the suite again before anything mended it: stale installed packages or builds are not the code's failure.` };
    writeJsonAtomic(unitPathOf(root), decideInUnit(root, JSON.parse(readFileSync(unitPathOf(root), "utf8")), { gate: "G:next-unit", task: "running the suite", doubts: [doubt] }));
  } catch {
    // The suite's record says it all the same (reinstalled).
  }
}

// The repo's files as they stand: tracked and untracked but not ignored, the ones still on disk.
function repoFiles(root) {
  const listed = tryGit(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]) ?? "";
  return [...new Set(listed.split("\0").filter(Boolean))].filter((file) => existsSync(join(root, file)));
}

// The files the run's own commits changed: what the task touched so far. One git call, however many commits.
function filesOfCommits(root, commits) {
  const shas = (commits ?? []).filter((sha) => typeof sha === "string" && /^[0-9a-f]{7,64}$/.test(sha));
  if (shas.length === 0) return [];
  const listed = tryGit(root, ["log", "--no-walk=unsorted", "--name-only", "--format=", "-z", ...shas]) ?? "";
  return [...new Set(listed.split(/[\0\n]/).filter(Boolean))];
}

// A baseline keeps the suite's reach, so a later full run can tell a test file that left it (suite-shrink.mjs).
const withReach = (record, root, config) => withGreenBefore({ ...record, reach: suiteReach(config, repoFiles(root)) }, root, config);

// A baseline taken past a base merge on a unit that was green before it judges from that green point (baseline.mjs
// greenBefore): it excuses no failure, and a test file the merge brought where no runner reaches it counts as unreached.
// The baseline always says it was checked (greenBefore null when no green point stands before a merge): a baseline that
// does not say so, as an older pb wrote it, excuses nothing (baseline.mjs).
function withGreenBefore(record, root, config) {
  const unit = unitForSuite(root);
  if (unit === null) return { ...record, greenBefore: null };
  const holds = (sha, of) => tryGit(root, ["merge-base", "--is-ancestor", sha, of]) !== null;
  const merges = [...(unit.baseMerges ?? []), ...(unit.mergeConflicts ?? [])].map((merge) => merge?.sha).filter((sha) => typeof sha === "string" && holds(sha, "HEAD"));
  const green = merges.length === 0 ? null : greenBefore({ suites: unitSuites(unit), merges, holds });
  if (green === null) return { ...record, greenBefore: null };
  const files = (tryGit(root, ["ls-tree", "-r", "-z", "--name-only", green]) ?? "").split("\0").filter(Boolean);
  return { ...record, greenBefore: green, greenReach: suiteReach(config, files) };
}

// A full run judged against the task's baseline: its failures the baseline had are excused (baseline.mjs), and a suite
// that leaves a test file no runner reaches does not pass; one that runs fewer tests keeps that as a doubt for G:publish
// (suite-shrink.mjs).
const judgedFull = (run, baseline, { root, config, ledger }) => judgedShrink(judgedRecord(run, testsOnly(baseline), baselineFacts(root, baseline)), { baseline, reach: suiteReach(config, repoFiles(root)), cuts: ledger.tests?.cut ?? [], config });

// What git says of a baseline for the excuse rule (baseline.mjs): whether a merge came since it was taken. Its head is
// HEAD (or both are unborn): none. A merge between them, a head git cannot read, or one HEAD does not hold: one did.
function baselineFacts(root, baseline) {
  const head = headOf(root);
  const at = baseline?.head ?? null;
  if (at === head) return { mergedSince: false };
  if (typeof at !== "string" || typeof head !== "string" || tryGit(root, ["merge-base", "--is-ancestor", at, head]) === null) return { mergedSince: true };
  const merges = tryGit(root, ["rev-list", "--merges", "--count", `${at}..${head}`]);
  return { mergedSince: merges !== "0" };
}

// The shrink a full record carries, as a sentence to add to its refusal; "" with none.
const shrinkNote = (record) => (Array.isArray(record?.shrink) && record.shrink.length > 0 ? ` ${shrinkText(record.shrink)}` : "");

// A full run's failure counts unless the task's baseline already had it.
const notInBaseline = (root, baseline) => {
  const facts = baselineFacts(root, baseline);
  return (run) => !excusedByBaseline(run, baseline, facts);
};


// Which run: null for the selected tests, "full" for the full suite, "baseline" for the full suite before the task changed anything.
function runKind(args) {
  if (args.length === 0) return null;
  if (args.length === 1 && args[0] === "--full") return "full";
  if (args.length === 1 && args[0] === "--baseline") return "baseline";
  throw usageError("test");
}

function testPlans(kind, config, root, ledger) {
  if (kind !== null) return { key: kind, plans: fullSuiteFresh(config, root), selection: lintNote(config, root) };
  const { plans, testIds, attribution } = selectedPlans(config, join(root, ".pairingbuddy", "run", "task", "artifacts"), ledger);
  return { key: "selected", plans, selection: { tests: testIds, attribution } };
}

// Takes no selector: a model must not choose what RED is recorded for. A run that happened exits 0 whatever the
// tests did, because exit 1 here means a refusal.
async function runTests(args) {
  const kind = runKind(args);
  const { root, path } = runLedgerPath();
  const ledger = readLedger(path);
  const { configHash, stage, tests } = ledger;
  const config = readTestConfig(root, configHash);
  const { key, plans, selection } = testPlans(kind, config, root, ledger);
  const head = headOf(root);
  // A whole-suite run also records the tree it ran on and the config it ran under, so a later commit of exactly that tree
  // keeps the run (assertGreenRunStands), and a full suite asked again on that tree is not run again (reusableFull).
  const tree = kind === null ? null : workingTreeOf(root);
  const ranOn = tree === null ? {} : { tree, configHash: fileHash(configFileOf(root, "test-config.json")) };
  const reuse = kind === "full" ? reusableFull(tests, ranOn) : null;
  if (reuse !== null) return reusedFull(path, reuse, { root, config, stage, ledger, baseline: tests?.baseline, head, ranOn });
  const run = { ...(await (kind === null ? suiteRecord(plans, root, stage) : settledSuiteRecord(plans, root, stage, kind === "full" ? notInBaseline(root, tests?.baseline) : undefined))), ...selection, head, ...ranOn };
  const record = kind === "full" ? judgedFull(run, tests?.baseline, { root, config, ledger }) : kind === "baseline" ? withReach(run, root, config) : run;
  updateLedger(path, (ledger) => withGreenAt({ ...ledger, tests: { ...ledger.tests, [key]: record } }, kind === null ? [] : record.runs, head, true));
  // The first use of the config: whether each runner names its failing tests, kept, with a reporter proposed for one that
  // does not (a RED it cannot judge then stands on its failing exit, with advice to set the reporter).
  const unnamed = kind === null ? [] : keptRunnerNamings(root, configHash, run.runs ?? []);
  // The baseline says up front what already fails, a runner that could not start named broken, so it is seen once at task start.
  return { ok: true, key, ...record, ...standingOf(kind, record, head, tree), ...(kind === "baseline" ? { alreadyFailing: baselineFailures(record, baselineFacts(root, record)) } : {}), ...(unnamed.length === 0 ? {} : { runnersNameNoTest: unnamed }) };
}

// A full suite pb already ran on this tree under this config stands for this one: a passing full run, or the baseline,
// its runs judged again against the baseline as it stands now (a verdict is never carried over: the rule may have
// changed, or a merge come since). It is stamped with this stage and attempt, and says where it came from (reused), so
// the safety net's end after a review that changed nothing, or a refactoring's scope right after the baseline, costs no
// second suite.
function reusedFull(path, { from, record: kept }, { root, config, stage, ledger, baseline, head, ranOn }) {
  const { reach: _reach, reused: _earlier, preexisting: _excused, shrink: _shrink, shrank: _shrank, greenBefore: _green, greenReach: _greenReach, ...run } = kept;
  const judged = judgedFull({ ...run, key: "full", passed: !run.runs.some(failed) }, baseline, { root, config, ledger });
  const record = { ...judged, stage: stage.name, attempt: stage.attempt, head, ...ranOn, reused: { from, stage: kept.stage, attempt: kept.attempt } };
  updateLedger(path, (ledger) => withGreenAt({ ...ledger, tests: { ...ledger.tests, full: record } }, record.runs, head, true));
  return { ok: true, key: "full", ...record, ...standingOf("full", record, head, ranOn.tree) };
}

// How a full run pb just made stands on HEAD (shared-node/full-suite.mjs): the one verdict a stage reads of it.
const standingOf = (kind, record, head, tree) => (kind === "full" ? { standing: fullRunStanding(record, head, tree) } : {});

function parseCheckpoint(args) {
  const [stepFlag, step, fromFlag, key] = args;
  if (args.length !== 4 || stepFlag !== "--step" || fromFlag !== "--from" || !isCheckpointCall(step, key)) {
    throw usageError("checkpoint");
  }
  return { step, key };
}

// A failed run is evidence, so it lands in the ledger before the refusal.
// Failures the task's baseline already had are excused (judgedRecord), so they never refuse a commit or roll a fix back.
// A step's commit never runs the slow tier whole: a runner's full_env reaches only the test files that need it
// (full_test_files, or a file whose run ran no test: narrowRecordInTiers); the rest waits for the task's full suite.
// A step that runs narrow (a fix, a docs update, a refactoring step) runs only the test files the task touched and those
// its change reaches (narrowPlans), never the whole suite (human, 2026-12-17); config runs the whole fast tier, as it
// changes how every test runs. Its record is tests.checkpoint, which no end reads, and says what ran and why.
// changed: the files the step commits.
async function requirePassingTests(root, path, { configHash, stage, tests, commits }, { step, changed = [] } = {}) {
  const config = readTestConfig(root, configHash);
  const { plans, narrow } = step !== undefined && stepTests(step) === "narrow" ? narrowPlans(config, { changed, touched: filesOfCommits(root, commits), repoFiles: repoFiles(root), root }) : { plans: fullSuitePlans(config, root, "step"), narrow: undefined };
  const ran = narrow === undefined ? await settledSuiteRecord(plans, root, stage, notInBaseline(root, tests?.baseline)) : await narrowRecordInTiers(root, config, plans, narrow, stage, notInBaseline(root, tests?.baseline));
  const record = { ...judgedRecord(ran, tests?.baseline, baselineFacts(root, tests?.baseline)), ...(narrow === undefined ? {} : { narrow }) };
  updateLedger(path, (ledger) => ({ ...ledger, tests: { ...ledger.tests, checkpoint: record } }));
  if (!suiteGreen(record)) throw new Refusal(`the tests failed, so nothing was committed. ${cutTestsCause(root, { tests })}${failedRunsText(record.runs)}`);
}

// A step's narrow run in the environment each test file needs, the choice RED and GREEN make (inTestTier): a file its
// runner's full_test_files names runs under full_env after the runner's full setup (once in the run), and a file whose
// run ran no test (it skipped) runs again there. Live (2026-12-27): a fix that touched a file whose tests need the full
// tier was rolled back every time, its tests skipped and "ran no test" read as no pass. A file whose full setup fails is
// left to the full suite at the task's end, and narrow.notes says so with the setup's error. Mutates narrow.notes.
async function narrowRecordInTiers(root, config, plans, narrow, stage, counts) {
  const setups = new Map();
  const setupOf = (id) => {
    if (!setups.has(id)) setups.set(id, startFullServices(root, config, id, { once: true }).error);
    return setups.get(id);
  };
  const leftToEnd = (plan, error) => narrow.notes.push(`pb left ${narrow.files.filter((file) => plan.argv.includes(file)).join(", ") || plan.argv.join(" ")} to the full suite at the task's end: runner ${plan.runner}'s full setup failed: ${error}`);
  const runnable = plans.filter((plan) => {
    if (plan.fullTier === undefined) return true;
    const error = setupOf(plan.fullTier);
    if (error !== null) leftToEnd(plan, error);
    return error === null;
  });
  const first = await settledSuiteRecord(runnable, root, stage, counts);
  const kept = [];
  const runs = [];
  for (const [i, run] of first.runs.entries()) {
    const again = narrowRerun(config, runnable[i], run);
    if (again === null) {
      kept.push(runnable[i]);
      runs.push(run);
      continue;
    }
    const error = setupOf(again.fullTier);
    if (error !== null) {
      leftToEnd(again, error);
      continue;
    }
    kept.push(again);
    runs.push(await runPlan(again, root));
  }
  return { ...runRecord(kept, runs, stage), ...(first.reinstalled === undefined ? {} : { reinstalled: first.reinstalled }) };
}

// A step at the edge (docs, the safety net's last change before its end) runs the full suite itself, slow tier included,
// judged against the baseline and recorded as tests.full on the tree it commits: the stage's own pb test --full right
// after keeps that record (reusableFull) rather than run the suite again. A red one refuses the commit, as before, and is
// kept as tests.checkpoint, so the stage's start suite still tells whether the stage found the suite red or the step made it.
async function requireFullSuite({ root, path, ledger }) {
  const record = await fullSuiteNow(root, path, ledger, workingTreeOf(root), (judged) => (suiteGreen(judged) ? "full" : "checkpoint"));
  if (!suiteGreen(record)) throw new Refusal(`the tests failed, so nothing was committed.${shrinkNote(record)} ${cutTestsCause(root, ledger)}${failedRunsText(countedFailures(record))}`);
}

// A cut test left in its file is the likeliest cause of a red suite no change of the step's own explains, so it comes first.
function cutTestsCause(root, ledger) {
  const present = cutTestsPresent(root, ledger);
  return present.length === 0 ? "" : `The likely cause is not this change: the human cut ${present.length === 1 ? "a test" : "tests"} whose code is still there, ${cutTestsText(present)}. `;
}

function assertCommitAllowed(step, key, ledger) {
  if (ledger.stop !== null) throw new Refusal(`the run has stopped: ${ledger.stop.reason}`);
  assertCurrentKey(step, key, ledger);
}

// A stop belongs to the attempt that raised it. A key that is no longer current is refused here, so an orphan cannot
// halt a later attempt or a finished stage.
function orStop(path, { step, key }, code, action) {
  try {
    return action();
  } catch (e) {
    if (!(e instanceof CheckpointStopped)) throw e;
    updateLedger(path, (ledger) => {
      assertCurrentKey(step, key, ledger);
      return { ...ledger, stop: { reason: e.message, seq: ledger.seq + 1, code } };
    });
    throw new Refusal(`the run stopped: ${e.message}`);
  }
}

// The evidence for stage finish, so a step with no change counts as done too. It is stamped from the key, which was
// checked against the ledger: whatever the ledger says by now is someone else's attempt.
function withCheckpoint(ledger, record) {
  const { stage, attempt } = parseKey(record.key);
  return { ...ledger, checkpoints: [...(ledger.checkpoints ?? []), { ...record, stage, attempt }] };
}

// Checked under the lock, since the attempt can end at any moment up to here. A commit exists whatever became of its
// attempt, so the ledger lists it, and only a current key makes it evidence.
function recordCheckpoint(path, record, withEvidence = (ledger) => ledger) {
  let orphaned = null;
  updateLedger(path, (ledger) => {
    const listed = record.committed ? { ...ledger, commits: [...ledger.commits, record.sha] } : ledger;
    try {
      assertCurrentKey(record.step, record.key, ledger);
      return withEvidence(withCheckpoint(listed, record));
    } catch (e) {
      if (!(e instanceof CheckpointRefused)) throw e;
      orphaned = e;
      return listed;
    }
  });
  if (orphaned !== null) throw new Refusal(`${record.committed ? `commit ${record.sha} landed, and it is no evidence: ` : ""}${orphaned.message}`);
}

const keyCommitted = (ledger, key) => (ledger.checkpoints ?? []).some((record) => record.key === key && record.committed);

// Whether a new row's test is still as the placeholders step wrote it: its file was last changed by a placeholders commit
// (or is not committed at all), and is unchanged in the tree since. An older test the task names has no placeholder.
function stillPlaceholder(root, ledger, row) {
  if (isExistingRow(row) || !placeholderStillIn(root, row)) return false;
  const last = tryGit(root, ["log", "-1", "--format=%H", "--", row.test_file]);
  if (last === null || last === "") return true;
  if (tryGit(root, ["diff", "--quiet", "HEAD", "--", row.test_file]) === null) return false;
  return (ledger.checkpoints ?? []).some(({ step, sha }) => step === "placeholders" && sha === last);
}

// Whether an older test the task changes differs, in its own lines, from what it was before the task: the test as it was
// (its name before the task, by the one resolver) is no longer there as it was, or the test is there under a new name too.
function existingTestChanged(root, ledger, row) {
  const before = fileAtCommit(root, placeholdersBase({ root, ledger }), row.test_file);
  if (before === null) return true;
  let now = null;
  try {
    now = readFileSync(join(root, row.test_file), "utf8");
  } catch {
    return true;
  }
  const { older } = resolveTestName(row, { ...taskNamesOf({ root, ledger }, row), textAtBase: before, textNow: now });
  if (older === null) return true;
  return testBlockOf(before, older) !== testBlockOf(now, older) || (older !== row.test_function && declaresTest(now, row.test_function));
}

// The step's own checks come first, so their refusals (and the recoveries some of them start) stand as they were; then
// a change of the run no step listed is put away.
function planFor(context, scope = null) {
  const { step, key, root, path, ledger } = context;
  const alreadyCommitted = keyCommitted(ledger, key);
  const plan = planCommit(root, artifactsDirOf(root), step, key, { alreadyCommitted, taskType: ledger.taskType, scope });
  putAwayUnlisted(context);
  return plan;
}

function noChange({ step, key, path, record }, withEvidence) {
  recordCheckpoint(path, { step, key, committed: false, sha: null, ...record }, withEvidence);
  return { ok: true, step, key, committed: false };
}

// A fix the commit hook refused is the fixer's mistake, as a red suite is: nothing stays staged, the change stays in the
// tree for pb rollback, and the run goes on.
function hookRefusalOfFix(root, path, key, commit) {
  try {
    return commit();
  } catch (e) {
    if (!(e instanceof CommitHookRefused)) throw e;
    execFileSync("git", ["reset", "-q"], { cwd: unitGitCwd(root), stdio: ["ignore", "pipe", "pipe"] });
    updateLedger(path, (ledger) => ({ ...ledger, fixes: { rollbacks: [], ...ledger.fixes, hookRefusals: [...(ledger.fixes?.hookRefusals ?? []), { key, output: e.output }] } }));
    throw new Refusal(`the commit hook refused the fix, so nothing was committed: ${e.output}`);
  }
}

// Any other step's change the commit hook refused is its agent's miss too: nothing stays staged, the change stays in the
// tree, and the step is refused with the hook's words, so the next try fixes what the hook names.
function hookRefusalOfStep(root, step, commit) {
  try {
    return commit();
  } catch (e) {
    if (!(e instanceof CommitHookRefused)) throw e;
    execFileSync("git", ["reset", "-q"], { cwd: unitGitCwd(root), stdio: ["ignore", "pipe", "pipe"] });
    throw new Refusal(`the commit hook refused step ${step}, so nothing was committed. Fix what it names in the files you changed: ${e.output}`);
  }
}

// A fix is judged on its first test run: once red, a run of the same key again repeats the red verdict, so a runner that
// retries a refused command cannot turn the red fix into a commit, and the fix loop still rolls it back.
async function fixJudgedOnce({ key, path, ledger }, run) {
  if ((ledger.tests?.redFixes ?? []).includes(key)) throw new Refusal(`the tests failed, so nothing was committed: ${key} already ran red, and a fix is judged on its first run. Roll it back.`);
  try {
    await run();
  } catch (e) {
    if (e instanceof Refusal && /^the tests failed/.test(e.message)) updateLedger(path, (now) => ({ ...now, tests: { ...now.tests, redFixes: [...(now.tests?.redFixes ?? []), key] } }));
    throw e;
  }
}

// A fix whose return pb cannot commit from (an empty subject, say) is the fixer's mistake, as a hook refusal is: nothing
// stays staged, the change stays in the tree for pb rollback, and the fix loop retries with pb's words.
function returnRefusalOfFix({ root, path, key }, plan) {
  try {
    return plan();
  } catch (e) {
    if (!(e instanceof CheckpointRefused)) throw e;
    execFileSync("git", ["reset", "-q"], { cwd: unitGitCwd(root), stdio: ["ignore", "pipe", "pipe"] });
    updateLedger(path, (ledger) => ({ ...ledger, fixes: { rollbacks: [], ...ledger.fixes, hookRefusals: [...(ledger.fixes?.hookRefusals ?? []), { key, output: e.message, source: "return" }] } }));
    throw new Refusal(`the fix's return was refused, so nothing was committed: ${e.message}`);
  }
}

// The attempt can end while the tests run, so that is looked at again here.
function commitPlan({ step, key, root, path, branch, record }, plan, head, evidenceFor) {
  assertCommitAllowed(step, key, readLedger(path));
  const commit = () => (step === "fix" ? hookRefusalOfFix(root, path, key, () => commitPaths(root, { ...plan, branch, head })) : hookRefusalOfStep(root, step, () => commitPaths(root, { ...plan, branch, head })));
  const { sha, hookRetried } = orStop(path, { step, key }, COMMIT_FAILED, commit);
  recordCheckpoint(path, { step, key, committed: true, sha, ...record }, evidenceFor?.(sha));
  return { ok: true, step, key, committed: true, sha, message: plan.message, paths: plan.paths, hookRetried };
}

// Only a step that types its commit by paths needs a scope: the test directories, and the key's role for a refactor scope check. The others never read the test config.
function scopeFor({ step, key, root, ledger }) {
  if (!typesByPaths(step)) return null;
  const config = readTestConfig(root, ledger.configHash);
  return { testDirectories: allTestDirectories(config), role: parseKey(key).role };
}

// A step with no change runs no test. The tests run code in the repo, so what they could change is looked at again
// before the commit.
async function suiteCheckpoint(context) {
  // A fix that already ran red keeps its verdict whatever the tree holds now, so it is refused before anything else.
  if (context.step === "fix" && (context.ledger.tests?.redFixes ?? []).includes(context.key)) await fixJudgedOnce(context, async () => {});
  const plan = context.step === "fix" ? returnRefusalOfFix(context, () => planFor(context, scopeFor(context))) : planFor(context, scopeFor(context));
  if (plan === null) return context.step === "refactor-step" ? refactorNoChange(context) : noChange(context);
  assertNoEdgeBehaviour(context, plan);
  const head = headOf(context.root);
  const renamed = testRenamesOf(context, plan);
  const scope = { step: context.step, changed: plan.paths ?? [] };
  if (context.step === "fix") await fixJudgedOnce(context, () => requirePassingTests(context.root, context.path, context.ledger, scope));
  else if (stepTests(context.step) === "suite") await requireFullSuite(context);
  else await requirePassingTests(context.root, context.path, context.ledger, scope);
  const done = commitPlan(context, plan, head, Object.keys(renamed).length === 0 ? undefined : () => withTestRenames(renamed));
  // The whole checks the step ran before its commit (tests.checkpoint: a step that ran the full suite left its record in
  // tests.full, which already moved them) passed on the tree it committed.
  if (context.step === "fix" || stepTests(context.step) !== "suite") updateLedger(context.path, (ledger) => withGreenAt(ledger, ledger.tests?.checkpoint?.runs ?? [], done.sha, false));
  if (writesDiff(context.step)) writeFileSync(fixDiffPathOf(context.root), diffOfCommit(context.root, done.sha));
  return done;
}

// A refactoring step that changed nothing. With a reason nothing was left to change it is done. One that asked instead
// declined its item, and a declined item is never dropped: the step is left undone with the question as its blocker, so
// the task's end takes it up as rework (G:task-end), whatever the answer to the question as a doubt.
function refactorNoChange(context) {
  let said = {};
  try {
    said = readReturnOf(context.root, context.key);
  } catch {
    return noChange(context);
  }
  const blocker = saidText(said.ambiguity);
  if (blocker === "" || saidText(said.no_change_reason) !== "") return noChange(context);
  const head = headOf(context.root);
  const done = noChange({ ...context, record: { leftAsIs: { declined: true, blocker, ...(head === null ? {} : { head }) } } });
  return { ...done, leftAsIs: true, blocker };
}

// ---------- a test a step renamed (shared-node/test-renames.mjs) ----------

// The steps that may rename a test: a review fix and a refactoring step. pb selects each test of the build by the name its
// list records, so such a step declares the rename in its return's `renamed` and the list follows it.
const RENAMING_STEPS = new Set(["fix", "refactor-step"]);
const UNDECLARED_RENAME = "If this step renamed a test, declare it in `renamed` in your return: the test_file, the name it had (from) and its new name (to), so pb selects it by its new name.";

function declaredRenamesOf(root, key) {
  let said;
  try {
    said = readReturnOf(root, key).renamed;
  } catch {
    return [];
  }
  return Array.isArray(said) ? said.filter((entry) => typeof entry?.test_file === "string" && typeof entry.from === "string" && typeof entry.to === "string") : [];
}

const textOfFile = (root, file) => {
  try {
    return readFileSync(join(root, file), "utf8");
  } catch {
    return "";
  }
};

// The renames a step's change makes, by test id of the build's list ({} when it renames no listed test). Each declared
// rename must be in a file the step changed, with the new name declared and the old one gone. A listed test the change took
// out of its file with no rename declared would select nothing from then on, so that is refused with what to declare.
function testRenamesOf({ step, key, root, ledger }, plan) {
  if (!RENAMING_STEPS.has(step)) return {};
  const changed = plan.paths ?? [];
  const declared = declaredRenamesOf(root, key);
  for (const { test_file: file, from, to } of declared) {
    if (!changed.includes(file)) throw new Refusal(`the step declares test "${from}" renamed in ${file}, a file it did not change, so nothing was committed. List ${file} in files_changed, or leave the rename out`);
    const now = textOfFile(root, file);
    const spelled = caseOnlySpelling(now, to);
    if (!declaresTest(now, to)) throw new Refusal(`the step declares test "${from}" renamed to "${to}", but ${file} declares no test "${to}"${spelled === null ? "" : ` (it spells it "${spelled}")`}, so nothing was committed. Declare the name exactly as the file has it`);
    if (declaresTest(now, from)) throw new Refusal(`the step declares test "${from}" renamed to "${to}", but ${file} still declares "${from}", so nothing was committed. Rename the test in its file, or leave the rename out`);
  }
  const rows = edgeGapRows(root, ledger);
  const renamed = {};
  for (const { test_file: file, from, to } of declared) {
    const row = rows.find(({ test_file: rowFile, test_function: name }) => rowFile === file && name === from);
    if (row !== undefined) renamed[row.test_id] = [{ test_function: to, test_file: file }];
  }
  const gone = rows.filter(({ test_id: id, test_file: file, test_function: name }) => renamed[id] === undefined && changed.includes(file) && declaresTest(fileAtCommit(root, "HEAD", file) ?? "", name) && !declaresTest(textOfFile(root, file), name));
  if (gone.length > 0) throw new Refusal(`the step took ${gone.map(({ test_file: file, test_function: name }) => `test "${name}" out of ${file}`).join(", ")}, and pb selects the build's tests by name, so nothing was committed. ${UNDECLARED_RENAME}`);
  return renamed;
}

// The ledger once a step's renames hold: each renamed test keeps its id and evidence, under its new selector.
function withTestRenames(renamed) {
  return (ledger) => {
    const perTest = { ...ledger.tests?.perTest };
    for (const [id, [to]] of Object.entries(renamed)) if (perTest[id]?.selector !== undefined) perTest[id] = { ...perTest[id], selector: { ...perTest[id].selector, ...to } };
    return { ...ledger, tests: { ...ledger.tests, perTest, renamed: { ...ledger.tests?.renamed, ...renamed } } };
  };
}

const selectorOf = (row) => Object.fromEntries(SELECTOR_FIELDS.map((field) => [field, row[field]]));

// Test rows read by read(config), each under the runner that takes its file (withFileRunner). For a file no runner takes,
// pb works out the runner (ready.mjs runnerFor), applies it at once and reads again; the end review lists the change. A
// runner pb cannot work out throws Cannot. added: the runners applied for this read, so none is applied twice.
function withRunners(root, ledger, read, Cannot = CheckpointStopped, added = []) {
  const config = readTestConfig(root, ledger.configHash);
  try {
    return { config, rows: read(config) };
  } catch (e) {
    if (!(e instanceof NoRunnerTakes)) throw e;
    // A file in a runner's folder that it does not take is a helper, not a place for tests: pb names the file it takes.
    if (e.instead !== null) throw new Refusal(`${e.file} is not a test file: the runner whose folder holds it does not take it. Put its tests in ${e.instead}, and leave ${e.file} as it was`);
    const proposed = runnerFor(root, config, e.file);
    if (proposed === null || added.includes(proposed.id)) throw new Cannot(`${e.message}, and pb could not work out a runner for it from the file and its package manifest`);
    applyConfigChange(root, "test-config.json", `runners.${proposed.id}`, proposed.runner, `no runner took the test file ${e.file}, so its tests could never run`);
    return withRunners(root, ledger, read, Cannot, [...added, proposed.id]);
  }
}

// A runner of the task's tests with no selector whose command pb knows gets one from pb, applied at once as a runner is
// (withRunners), and the end review lists the change. Only a runner pb cannot work out a selector for is left as it is.
function withSelectors(root, ledger, { config, rows }) {
  const missing = [...new Set(rows.filter((row) => !hasSelector(config, row)).map(({ runner_id: id }) => id))].filter((id) => exampleFor(config.runners[id]?.command) !== null);
  if (missing.length === 0) return { config, rows };
  for (const id of missing) applyConfigChange(root, "test-config.json", `runners.${id}.selector_template`, exampleFor(config.runners[id].command), `runner ${id} had no selector_template, so RED could not run one test on its own`);
  return { config: readTestConfig(root, ledger.configHash), rows };
}

// pb never starts work it already knows will fail. The test list is where pb first learns the task's test paths, and a
// test no runner takes, or one its runner cannot select, could never pass RED. Only a runner pb cannot work out, or one
// with no selector, stops the build here, before any RED, for every task alike.
function configRuns(root, ledger) {
  const { config, rows } = withSelectors(root, ledger, withRunners(root, ledger, (read) => taskTestRows(read, artifactsDirOf(root), ledger, ledger.stage)));
  const row = rows.find((candidate) => !hasSelector(config, candidate));
  if (row !== undefined) throw new CheckpointStopped(`runner ${row.runner_id} has no selector_template in test-config.json, so RED cannot speak for one test, and the unit is set aside. pb stage fail clears this`);
  return rows;
}

// Every runner's test folder: a test step may change any of them. A repo's list of test files (tests/js_suite.py names the
// JS files pytest runs) can sit in another runner's folder than the test it lists, and refusing it there left it
// uncommitted (Task 115d, 2026-12-01).
// Each row's runner is checked first, so a row naming no runner of the config is refused as before.
function allTestDirectories(config, rows = []) {
  for (const row of rows) testDirectoryOf(config, row);
  return [...new Set(Object.values(config.runners).map(({ test_directory: directory }) => directory))];
}

function checkedRows({ step, key, root, path, ledger }) {
  const rows = orStop(path, { step, key }, CONFIG_CANNOT_RUN, () => configRuns(root, ledger));
  return { rows, testDirectories: allTestDirectories(readTestConfig(root, ledger.configHash), rows) };
}

// Each row's name as its file spells it, letter case included: one that differs in case only selects nothing.
function assertNamesAsDeclared(context, rows) {
  const { root } = context;
  for (const row of rows) {
    let text;
    try {
      text = readFileSync(join(root, row.test_file), "utf8");
    } catch {
      continue;
    }
    const spelled = caseOnlySpelling(text, row.test_function);
    if (spelled !== null) return advise(context, caseMismatchText(row, spelled));
  }
}

// A row that says existing names an older test the task changes: it has no placeholder.
const isExistingRow = (row) => row?.existing === true;

// ---------- older tests a task changes ----------

// The scenarios' test cases, from the standing scenarios return, or none when there is none to read.
function scenarioCases(root, ledger, dir = artifactsDirOf(root), key = scenariosKey(dir, ledger)) {
  if (key === null) return [];
  try {
    const read = JSON.parse(readFileSync(join(dir, `${key}.json`), "utf8"));
    return (Array.isArray(read?.scenarios) ? read.scenarios : []).flatMap(({ test_cases: cases }) => (Array.isArray(cases) ? cases : []));
  } catch {
    return [];
  }
}

const SCENARIOS_STAGE = "code-scenarios";
const SAFETY_NET_STAGE = "code-safety-net";

// The scenarios the scenarios stage hands on as it finishes: the return that stands after its fix loop, and its file's
// hash. G:scenarios passes on these, and the build writes tests from them (tddState). Null when none stands.
function scenariosHandedOn(artifactsDir, ledger) {
  const key = scenariosKey(artifactsDir, ledger);
  if (key === null) return null;
  try {
    return { key, sha256: sha256(readFileSync(join(artifactsDir, `${key}.json`))) };
  } catch {
    return null;
  }
}

// Where a check reads the task's artifacts: the run's own, or a parked unit's.
const dirOf = (context) => context.artifactsDir ?? artifactsDirOf(context.root);

// What the one resolver (resolveTestName) reads of a row beyond its file: the names the task's test lists gave its id, and
// its test case's existing_test.
function taskNamesOf(context, row) {
  const dir = dirOf(context);
  const earlierNames = plannedRows(context.root, dir).filter(({ test_id: id }) => id === row.test_id).map(({ test_function: name }) => name).filter((name) => typeof name === "string");
  const caseId = row.test_case_id ?? plannedRows(context.root, dir).find(({ test_id: id }) => id === row.test_id)?.test_case_id;
  const caseTest = scenarioCases(context.root, context.ledger, dir).find(({ test_case_id: id }) => id === caseId)?.existing_test ?? null;
  return { earlierNames: [...new Set(earlierNames)], caseTest };
}

// The tests the human cut whose code is still in the working tree: a placeholder left behind fails the full suite later,
// where the fix that meets it is refused for a failure it did not cause. pb finds each by name in its file, as it does a
// test already there (isDefinedIn): a file or name that is gone selects nothing.
function cutTestsPresent(root, ledger) {
  const cuts = Array.isArray(ledger.tests?.cut) ? ledger.tests.cut : [];
  return cuts.filter(({ id, selector, existing, kept }) => {
    if (typeof selector?.test_file !== "string" || typeof selector?.test_function !== "string") return false;
    // A test pb saw skipped at its RED stays in its file whatever cut it (kept: why): it is a doubt, never deleted.
    if (typeof kept === "string") return false;
    // An older test the task was to change stays: it is "still there" only while it differs from before the task.
    if (existing === true) return existingTestChanged(root, ledger, { ...selector, test_id: id, existing: true });
    try {
      return isDefinedIn(readFileSync(join(root, selector.test_file), "utf8"), selector.test_function);
    } catch {
      return false;
    }
  });
}

// What a stage hands the agent that takes a cut test out: the test and where it is. An older test the task was to change
// is put back as it was before the task (restore), not taken out.
const cutTestRows = (root, ledger) => cutTestsPresent(root, ledger).map(({ id, selector, existing }) => ({ id, test_file: selector.test_file, test_function: selector.test_function, ...(existing === true ? { restore: true } : {}) }));

const cutTestsText = (present) => present.map(({ id, selector, existing }) => (existing === true ? `test ${id} (${selector.test_function}) in ${selector.test_file} is changed from before the task: put it back as it was` : `test ${id} (${selector.test_function}) is still in ${selector.test_file}`)).join("; ");

function assertCutTestsGone(context, refuse = (text) => { throw new Refusal(text); }) {
  const present = cutTestsPresent(context.root, context.ledger);
  if (present.length > 0) refuse(`the human cut ${present.length === 1 ? "a test" : "tests"} whose code is still there: ${cutTestsText(present)}. Remove ${present.length === 1 ? "its" : "their"} code from the file, and nothing else, and list the file as changed: a placeholder left there fails the full suite later`);
}

// Every cut whose code is gone carries the commit that took it out, or null when it was never in the tree.
const withCutsRemoved = (root, sha) => (ledger) => {
  const present = new Set(cutTestsPresent(root, ledger).map(({ id }) => id));
  const at = new Date().toISOString();
  const cut = (ledger.tests?.cut ?? []).map((entry) => (present.has(entry.id) || entry.removed ? entry : { ...entry, removed: { sha: sha ?? null, at } }));
  return { ...ledger, tests: { ...ledger.tests, cut } };
};

// A cut test left in its file, taken out by a tests fixer: no test runs, since the full suite after it proves the rest.
// No check of the task's closed tests here: a red the build left would refuse the removal for a failure it did not
// cause. The safety net's full suite right after (suiteRed) catches a test the removal broke, and reruns the build.
async function cutCheckpoint(context) {
  assertCutTestsGone(context);
  const config = readTestConfig(context.root, context.ledger.configHash);
  const plan = planFor(context, { testDirectories: allTestDirectories(config) });
  if (plan === null) return noChange(context, withCutsRemoved(context.root, null));
  return commitPlan(context, plan, headOf(context.root), (sha) => withCutsRemoved(context.root, sha));
}

// No check of the closed tests here: a build sent back to mend a red one starts with placeholders, and the check would
// refuse them for that red. The build's finish runs every closed test again (pb tdd recheck) and catches a break here.
// The checks a test list must pass to stand, whether an agent wrote it or pb carried it from an earlier pass.
function assertListStands(context) {
  const scope = checkedRows(context);
  const base = placeholdersBase(context);
  assertNamesAsDeclared(context, scope.rows);
  // Every edge gap handed at this attempt gets a test case of its own, whose RED writes a test or names existing ones.
  const noCase = gapsWithNoTestCase({ ...edgeGapFacts(context.root, context.ledger), rows: scope.rows, stage: context.ledger.stage });
  if (noCase.length > 0) advise(context, noTestCaseText(noCase));
  return { scope, base };
}

async function placeholdersCheckpoint(context) {
  // The build's outer acceptance check, once per task, on the code as it stands before any test of it is written: the
  // placeholders step is the build's first commit, and it commits tests alone.
  await acceptanceAtStart(context.root, context.path);
  putBackFinishedTests(context);
  assertCutTestsGone(context, (text) => advise(context, text));
  const nothing = emptyListOf(context);
  if (nothing !== null) return allCoveredCheckpoint(context, nothing);
  const { scope, base } = assertListStands(context);
  const recorded = { ...context, record: { base } };
  const plan = planFor(context, scope);
  const done = plan === null ? noChange(recorded) : commitPlan(recorded, plan, headOf(context.root));
  // A row this step moved (a new file for its test) no longer carries the records made on its old one: pb drops them
  // here and names them, so the build cycles the test again.
  const healed = healStaleRecords(context.root, context.path, scope.rows.filter(({ test_id: id }) => cutTestOf(context.ledger, id) === undefined));
  return healed.length === 0 ? done : { ...done, healed };
}

// ---------- a task with nothing to write ----------
// A task whose every case existing tests already check has nothing for the build to write (live: a verification task whose
// behaviours earlier tasks had tested, and a Mend whose resolution needed no test). The placeholders step returned an empty
// list, pb refused it as selecting no tests on every try, and the run stopped with "a step came back with nothing usable",
// the same on every retry. An empty list that names those tests in already_covered goes through on pb's own run of them:
// each becomes a row of the list, recorded covered by itself (guard "existing"), so the build cycles nothing, and its end,
// the coverage check and the safety net judge the task as usual.

// The claim of an empty list ({ existing_tests, reason }, or {} with none), or null when the return lists tests or with
// no finished test of this task to carry: a pass with finished tests keeps them (testRows puts them back).
function emptyListOf({ root, key, ledger }) {
  let artifact;
  try {
    artifact = readArtifact(root, key);
  } catch {
    return null;
  }
  if (!Array.isArray(artifact?.tests) || artifact.tests.length > 0) return null;
  if (Object.values(ledger.tests?.perTest ?? {}).some((entry) => isClosedCycle(entry))) return null;
  // A gap handed to the build gets a test case of its own: it is never settled by saying existing tests check it.
  if (gapsWithNoTestCase({ ...edgeGapFacts(root, ledger), rows: [], stage: ledger.stage }).length > 0) return null;
  return artifact.already_covered !== null && typeof artifact.already_covered === "object" ? artifact.already_covered : {};
}

const NOTHING_NAMED = "the tests artifact selects no tests, and names no existing test in already_covered. When every test case is already checked by tests in the repo that pass, name each in already_covered (test_file and test_function) with the reason; else list the tests the task needs. Nothing was committed";

async function allCoveredCheckpoint(context, claim) {
  const { root, ledger, key } = context;
  const existing = (Array.isArray(claim.existing_tests) ? claim.existing_tests : []).filter((t) => typeof t?.test_file === "string" && typeof t?.test_function === "string");
  if (existing.length === 0 || typeof claim.reason !== "string" || claim.reason.trim() === "") throw new Refusal(NOTHING_NAMED);
  const { config, rows } = withRunners(root, ledger, (read) => existing.map((t, i) => withFileRunner(read, { test_id: `covered-${i + 1}`, test_case_id: "already-covered", scenario_id: "already-covered", runner_id: read.default_runner ?? Object.keys(read.runners)[0], test_file: t.test_file, test_function: t.test_function, existing: true })), Refusal);
  for (const row of rows) checkRowOrRefuse(row);
  assertNamesAsDeclared(context, rows);
  const plans = rows.map((row) => testPlan(config, row));
  const first = await suiteRecord(plans, root, ledger.stage);
  // A test its runner skips covers nothing: it runs again where test-config gives it its environment (skippedRerun).
  const runs = [];
  for (const [i, run] of first.runs.entries()) {
    const where = skippedRerun(config, rows[i], plans[i], run);
    if (where !== null) startFullServices(root, config, rows[i].runner_id, { once: true });
    runs.push(where === null ? run : await runPlan(where, root));
  }
  const ran = runRecord(plans, runs, ledger.stage);
  const none = ran.runs.map((run, i) => ranNoTest(plans[i], run, rows[i])).map((why, i) => (why === null ? null : `${rows[i].test_function} in ${rows[i].test_file} ran no test: ${why}`)).filter(Boolean);
  if (!ran.passed || none.length > 0) throw new Refusal(`the tests artifact selects no tests, and says existing tests cover every case, but the tests it names do not pass or did not run, so nothing was committed. ${[failedRunsText(ran.runs, rows), ...none].filter(Boolean).join("\n\n")}`);
  // The list pb reads from now on is these rows (taskTestRows), written into the step's own return.
  writeFileSync(join(artifactsDirOf(root), `${key}.json`), `${JSON.stringify({ ...readArtifact(root, key), tests: rows.map(({ test_id, test_case_id, scenario_id, runner_id, test_file, test_function }) => ({ test_id, test_case_id, scenario_id, runner_id, test_file, test_function, existing: true })) }, null, 2)}\n`);
  const head = headOf(root);
  const evidence = (current) => rows.reduce((ledgerNow, row, i) => {
    const record = { exitCodes: [ran.runs[i].exitCode], timedOut: ran.runs[i].timedOut === true, excerpt: String(ran.runs[i].excerpt ?? "").slice(-EXCERPT_TAIL), head };
    const selector = { runner_id: row.runner_id, test_file: row.test_file, test_function: row.test_function };
    const withSelector = withPerTest(ledgerNow, row.test_id, { ...perTestOf(ledgerNow, row.test_id), selector });
    const withIt = withCovered(row.test_id, record, null, "existing")(head)(withSelector);
    const entry = perTestOf(withIt, row.test_id);
    const doubt = "a test that was in the repo before the task: pb proves the tests a task writes, not the ones it finds";
    return withPerTest(withIt, row.test_id, { ...entry, covered: { ...entry.covered, existing: [{ test_file: row.test_file, test_function: row.test_function }], reason: claim.reason, proofs: [{ test_file: row.test_file, test_function: row.test_function, doubt }] } });
  }, current);
  const done = noChange({ ...context, record: { base: placeholdersBase(context), allCovered: rows.map(({ test_id: id }) => id) } }, evidence);
  return { ...done, allCovered: rows.map(({ test_id: id }) => id) };
}

// A row pb built from a return's already_covered is checked as a list row is (checkRow).
function checkRowOrRefuse(row) {
  if (typeof row.test_file !== "string" || row.test_file === "" || /^[-@]/.test(row.test_file) || row.test_file.includes("::")) throw new Refusal(`already_covered names a test_file that is more than a file name: ${JSON.stringify(row.test_file)}. Nothing was committed`);
  if (typeof row.test_function !== "string" || row.test_function === "" || /^[-@]/.test(row.test_function)) throw new Refusal(`already_covered names a test_function that is more than a test name: ${JSON.stringify(row.test_function)}. Nothing was committed`);
}

// A placeholders step never changes a finished test. pb's own build, Rework 3 in T11w (2026-12-14): asked for placeholders
// on a pass sent back to mend, an agent stubbed 29 finished tests and pb committed it. pb puts each finished test the step
// changed back as it was at HEAD before anything is committed, and the step goes through with them put back: pb fixed it
// itself, so a refusal would only spend a try. The ledger's advice names them. Live (2026-12-26): each pass of a build
// spent a try on this refusal, and on the pass where the gaps took the other tries the step ran out of them.
function putBackFinishedTests(context) {
  const { root, ledger } = context;
  const finished = Object.entries(ledger.tests?.perTest ?? {})
    .filter(([id, entry]) => isClosedCycle(entry) && entry.selector !== undefined && cutTestOf(ledger, id) === undefined)
    .map(([id, { selector }]) => ({ test_id: id, test_file: selector.test_file, test_function: selector.test_function }));
  if (finished.length === 0) return;
  const head = headOf(root);
  const now = (file) => {
    try {
      return readFileSync(join(root, file), "utf8");
    } catch {
      return null;
    }
  };
  const put = closedTestsPutBack({ closed: finished, before: (file) => fileAtCommit(root, head, file), now });
  if (put.restored.length === 0) return;
  for (const [file, text] of Object.entries(put.files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  note(context, `the placeholders step changed finished tests, so pb put them back as they were: ${put.restored.join(", ")}. A finished test keeps its body: keep its row as it is and write placeholders only for tests not yet written`);
}

// The route and this gate read the same rule (shared-node/cycle-route.mjs), so no state routes a test to a refusal here.
function assertCycleOrder(step, id, entry) {
  const refused = cycleRefusal(step, id, entry);
  if (refused !== null) throw new Refusal(refused);
}

const cutIdsOf = (ledger) => (Array.isArray(ledger.tests?.cut) ? ledger.tests.cut.map(({ id }) => id) : []);

// A test the human cut is off the list for good: the stage skips it, so a step that names it is pb's own bug.
const cutTestOf = (ledger, id) => (Array.isArray(ledger.tests?.cut) ? ledger.tests.cut.find((cut) => cut.id === id) : undefined);

function assertNotCut(ledger, id) {
  const cut = cutTestOf(ledger, id);
  if (cut !== undefined) throw new Refusal(`test ${id} was cut by ${cut.by === "pb" ? "pb" : "the human"} (${cut.reason}), so it gets no step. The stage should have skipped it: this is a pb bug, so report it, and do not ask the human to cut it again`);
}

function selectedRow({ root, ledger }, config, id) {
  assertNotCut(ledger, id);
  const row = taskTestRows(config, artifactsDirOf(root), ledger).find(({ test_id: rowId }) => rowId === id);
  if (row === undefined) throw new Refusal(`test ${id} is not in the tests artifact, so there is nothing to select`);
  return row;
}

const withPerTest = (ledger, id, entry) => {
  const { [id]: _replaced, ...others } = ledger.tests.perTest ?? {};
  return { ...ledger, tests: { ...ledger.tests, perTest: { ...others, [id]: entry } } };
};

// A failed run is evidence, so it lands before the refusal. A repeat keeps what an earlier run of this step proved.
function recordCycleRun({ step, key, path }, row, record) {
  const id = row.test_id;
  updateLedger(path, (ledger) => {
    assertCurrentKey(step, key, ledger);
    const entry = perTestOf(ledger, id);
    const earlier = entry[step];
    return withPerTest(ledger, id, { ...entry, selector: selectorOf(row), [step]: { stage: ledger.stage.name, attempt: ledger.stage.attempt, done: earlier?.done ?? false, sha: earlier?.sha ?? null, ...record } });
  });
}

const withCycleDone = (step, id, sha) => (ledger) => {
  const entry = perTestOf(ledger, id);
  return withPerTest(ledger, id, { ...entry, [step]: { ...entry[step], done: true, sha: sha ?? entry[step].sha } });
};

// How much of a run's output a refusal or a rollback note keeps: the tail, where the failure is.
const EXCERPT_TAIL = 300;
const excerptTail = (excerpt, chars = EXCERPT_TAIL) => excerpt.slice(-chars);

// What a run that ran no test asks for: a skipped test is written so it runs here (no skip marker, no guard on an
// environment test-config does not give); any other is a selector that names no test as written.
const notRunAdvice = (why) => (why.includes("skipped")
  ? "A skipped test is no RED, no GREEN and covers nothing: write the planned test so it runs here, with no skip marker or guard on an environment this run lacks (pb runs a skipped test again under its runner's full_env when test-config.json names one)"
  : "Check its test_function and test_file in the tests artifact against the test as written");

const noTestCollected = (run) => (collectedNoTest(run) ? ", which is pytest collecting no test: its selector names none" : "");
const stepNotMet = (step, id, run) => `test ${id} is not ${step.toUpperCase()}: exit ${run.exitCode}${noTestCollected(run)}, so nothing was committed. Its output:\n${excerptTail(run.excerpt)}`;

// guard: "existing" when existing tests stand for it (existingCoveredCheckpoint). taken: how pb's proof took it, { proof }
// or { doubt } (takenByProofs).
const withCovered = (id, { exitCodes, timedOut, excerpt, head }, after, guard = null, taken = {}) => (sha) => (ledger) => {
  const entry = perTestOf(ledger, id);
  const covered = { stage: ledger.stage.name, attempt: ledger.stage.attempt, done: true, exitCodes, timedOut, excerpt, head, sha: sha ?? entry.covered?.sha ?? null, after, ...(guard === null ? {} : { guard }), ...taken };
  return withPerTest(ledger, id, { ...entry, covered });
};

// Nothing was written: existing tests already check the case, and pb ran them.
const guardReason = (covered) => {
  const names = (Array.isArray(covered.existing) ? covered.existing : []).map(({ test_function: name, test_file: file }) => `${name} in ${file}`).join(", ");
  return `nothing to write: existing tests already cover it (${names}), and pb ran them`;
};

// Kept and committed as a test, with its GREEN skipped: the human sees it in the report and pb status.
// A covered test commits its test file too, so the tests closed before it must still pass, as at any RED.
async function coveredCheckpoint(context, config, plan, head, id, record, after, taken) {
  await requireEarlierTestsPass(context, config, id, "red");
  const evidence = withCovered(id, record, after, null, taken);
  // Nothing to commit: the commit it passed on stands as its record, so a covered test always names one.
  const done = plan === null ? noChange(context, evidence(head)) : commitPlan(context, plan, head, evidence);
  return { ...done, outcome: "covered", after };
}

// RED's agent may find nothing to write: the behaviour is already there and existing tests check it (a rebase, a test an
// earlier change wrote). Its return names those tests in already_covered. Only a return that says so takes that path.
function alreadyCoveredClaim(root, key) {
  try {
    const claim = JSON.parse(readFileSync(join(artifactsDirOf(root), `${key}.json`), "utf8"))?.already_covered;
    return claim === undefined || claim === null ? null : claim;
  } catch {
    return null;
  }
}

// The placeholder is still in its file while the file names its test function.
function placeholderStillIn(root, row) {
  try {
    return new RegExp(`\\b${row.test_function.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(readFileSync(join(root, row.test_file), "utf8"));
  } catch {
    return false;
  }
}

// The claim stands only on pb's own run: every existing test it names runs and passes, and the placeholder is out of its
// file. Then the test is covered by them (guard "existing"), its GREEN is skipped, and the placeholder's removal commits.
async function existingCoveredCheckpoint(context, row, claim) {
  const { root, ledger } = context;
  const id = row.test_id;
  const existing = Array.isArray(claim.existing_tests) ? claim.existing_tests.filter((t) => typeof t?.test_file === "string" && typeof t?.test_function === "string") : [];
  if (existing.length === 0 || typeof claim.reason !== "string" || claim.reason.trim() === "") {
    throw new Refusal(`test ${id} says it is already covered, but already_covered names no existing test (test_file and test_function) or gives no reason, so nothing was committed`);
  }
  if (placeholderStillIn(root, row)) throw new Refusal(`test ${id} says it is already covered, but its placeholder ${row.test_function} is still in ${row.test_file}. Take the placeholder out and list the file, so nothing was committed`);
  const { config, rows } = withRunners(root, ledger, (read) => existing.map((t, i) => withFileRunner(read, { ...row, test_id: `${id}~existing${i + 1}`, test_file: t.test_file, test_function: t.test_function })), Refusal);
  assertNamesAsDeclared(context, rows);
  const plans = rows.map((r) => testPlan(config, r));
  const head = headOf(root);
  // An existing test runs in the environment its file needs (inTestTier): a skipped one covers nothing, and one still
  // skipped in its full tier leaves the planned test to be written.
  refuseSuiteOnMarkedConflicts(root);
  const pass = passBudget(plans, root);
  const runs = [];
  const ranPlans = [];
  for (const [i, plan] of plans.entries()) {
    const { run, where } = await inTestTier(root, config, rows[i], plan, pass);
    ranPlans.push(where ?? plan);
    runs.push(run);
  }
  const ran = runRecord(plans, runs, ledger.stage);
  const none = ran.runs.map((run, i) => ranNoTest(plans[i], run, rows[i])).map((why, i) => (why === null ? null : `${existing[i].test_function} in ${existing[i].test_file} ran no test: ${why}`)).filter(Boolean);
  const record = { exitCodes: ran.runs.map(({ exitCode }) => exitCode), timedOut: ran.runs.some(({ timedOut }) => timedOut), excerpt: ran.runs.map(({ excerpt }) => excerpt).join("\n").slice(-EXCERPT_TAIL), head };
  if (!ran.passed || none.length > 0) {
    recordCycleRun(context, row, { ...record, passed: false });
    const skipped = none.some((why) => why.includes("skipped")) ? "\n\nA skipped test covers nothing: write the planned test so it runs here, and list its file." : "";
    throw new Refusal(`test ${id} says it is already covered, but the existing tests it names do not pass or did not run, so nothing was committed. ${[failedRunsText(ran.runs, rows), ...none].filter(Boolean).join("\n\n")}${skipped}`);
  }
  recordCycleRun(context, row, { ...record, passed: true });
  // Each existing test that stands for it passed at once too, so each needs pb's proof that it can fail.
  const found = [];
  for (const [i, one] of existing.entries()) found.push({ name: `${one.test_function} in ${one.test_file}`, proof: await provedByMutation(context, { config, plan: ranPlans[i], testFiles: existing.map((t) => t.test_file) }) });
  const proofs = takenByProofs(context, id, found).map((taken, i) => ({ test_file: existing[i].test_file, test_function: existing[i].test_function, ...taken }));
  await requireEarlierTestsPass(context, config, id, "red");
  const plan = planFor(context, { testDirectories: allTestDirectories(config, [row]), testFile: row.test_file });
  const evidence = (sha) => (current) => {
    const withIt = withCovered(id, record, null, "existing")(sha)(current);
    const entry = perTestOf(withIt, id);
    return withPerTest(withIt, id, { ...entry, covered: { ...entry.covered, existing, reason: claim.reason, proofs } });
  };
  const done = plan === null ? noChange(context, evidence(head)) : commitPlan(context, plan, head, evidence);
  return { ...done, outcome: "covered", after: null };
}

// A test that runs the project's own suite or a lint check from inside a test (a final check pb runs itself) is refused
// before it runs: only the lines this RED adds to the test's file are read (suiteSpawnProblem).
function assertNoSuiteRun(root, config, row) {
  let now;
  try {
    now = readFileSync(join(root, row.test_file), "utf8");
  } catch {
    return;
  }
  const problem = suiteSpawnProblem(addedLines(fileAtCommit(root, "HEAD", row.test_file), now).join("\n"), config);
  if (problem !== null) throw new Refusal(`test ${row.test_id}: ${problem}. Nothing ran and nothing was committed`);
}

// ---------- a test that passes at once must be proven to fail (shared-node/mutation-proof.mjs) ----------

// The tree as the proof reads and writes it: each file's bytes and mode, written directly (no git stash).
const treeIo = (root) => ({
  read: (path) => {
    try {
      return readFileSync(join(root, path));
    } catch {
      return null;
    }
  },
  mode: (path) => {
    try {
      return statSync(join(root, path)).mode & 0o7777;
    } catch {
      return null;
    }
  },
  write: (path, bytes, mode) => {
    writeFileSync(join(root, path), bytes);
    if (mode !== null && mode !== undefined) chmodSync(join(root, path), mode);
  },
});

// A file's bytes at a commit, or null when it has none there.
const bytesAt = (root) => (sha, path) => {
  const { status, stdout } = spawnSync("git", ["show", `${sha}:${path}`], { cwd: unitGitCwd(root), stdio: ["ignore", "pipe", "ignore"], maxBuffer: OUTPUT_MAX_BUFFER });
  return status === 0 ? stdout : null;
};

// The tracked files' state: the proof must leave it as it found it.
const trackedStatus = (root) => tryGit(root, ["status", "--porcelain=v1", "--untracked-files=no"]);

// What the proof left changed is pb's own to put back: it restores those tracked files from git itself, never the human.
// True when the tracked files are as the proof found them again.
function putBackAfterProof(root, before) {
  const paths = leftChanged(before, trackedStatus(root));
  if (paths.length > 0) tryGit(root, ["checkout", "--", ...paths]);
  return trackedStatus(root) === before;
}

// The proof left the tree changed and git could not put it back: pb's own failure, never the step's. The run stops with
// the files named, and its route runs the stage again.
function proofBroke(path, text) {
  const why = "pb's proof that a passing test can fail left the tree changed, and pb could not put it back";
  if (path !== null) updateLedger(path, (ledger) => ({ ...ledger, stop: ledger.stop ?? { reason: `${CHECK_FAILED}: ${why}`, seq: ledger.seq + 1, code: CHECK_FAILED, why, detail: text, options: ["Report it with /pb-report. pb stage fail runs the stage again once the files named are as they were."] } }));
  throw new Refusal(`the run stopped: ${why}. ${text}`);
}

// The commit the branch left its base at: its merge-base with the unit's base branch (else the configured or default
// base), the remote's ref first; else the unit's own recorded base. null when none is known (a branch with no base).
function branchBaseOf(root) {
  const unit = unitForSuite(root);
  let gitConfig = null;
  try {
    gitConfig = readGitConfig(root);
  } catch {
    gitConfig = null;
  }
  const remote = gitConfig?.remote ?? "origin";
  const fallback = gitConfig === null ? defaultBranchOf(root, remote) : baseBranch(gitConfig, defaultBranchOf(root, remote));
  for (const name of [unit?.base, fallback].filter((one) => typeof one === "string" && one !== "")) {
    for (const ref of [`refs/remotes/${remote}/${name}`, `refs/heads/${name}`]) {
      const sha = tryGit(root, ["merge-base", "HEAD", ref]);
      if (sha) return sha;
    }
  }
  const recorded = [unit?.fixBase, unit?.baseSha].find((sha) => typeof sha === "string" && tryGit(root, ["merge-base", "--is-ancestor", sha, "HEAD"]) !== null);
  return recorded === undefined ? null : tryGit(root, ["rev-parse", "--verify", "--quiet", `${recorded}^{commit}`]) || null;
}

// pb's own proof that a test that passed can fail (shared-node/mutation-proof.mjs): the mutation the return names is
// ({ file, diff }) applied to its production file while just that test runs (plan, or run), then the file is put back byte for byte,
// checked, and checked against git's view of the tracked files. No agent can claim it: pb runs it. A production file is a
// code file, not generated, outside the test directories and none of testFiles. path: the ledger to stop on when the tree
// is left changed (null: refuse only). Returns { proven: true, record }, { proven: false, survived, file }, or
// { proven: false, missing }.
async function provedByMutation({ root, key, path = null }, { config, plan, run = () => runPlan(plan, root), testFiles }) {
  const isGenerated = isGeneratedOf(declaredGenerators(root));
  const testDirs = allTestDirectories(config).map((dir) => String(dir).replace(/\/+$/, "")).filter((dir) => dir !== "" && dir !== ".");
  const isProduction = (file) => codeFilesOf([file]).length === 1 && !isGenerated(file) && !testFiles.includes(file) && !testDirs.some((dir) => file.startsWith(`${dir}/`));
  const tracked = trackedStatus(root);
  let proof;
  try {
    proof = await proveByMutation({ mutation: readReturnOf(root, key).mutation, io: treeIo(root), run, isProduction });
  } catch (e) {
    if (e instanceof RestoreFailed && !putBackAfterProof(root, tracked)) proofBroke(path, e.message);
    proof = { proven: false, missing: e instanceof RestoreFailed ? `pb's proof could not put the file back itself, so pb restored it from git: ${e.message}` : `its run under the mutation failed to start: ${e.message}` };
  }
  if (trackedStatus(root) !== tracked && !putBackAfterProof(root, tracked)) proofBroke(path, `git's view of the tracked files differs after the proof: it was\n${tracked}\nand is now\n${trackedStatus(root)}`);
  return proof;
}

// What pb's proofs of one step's tests ([{ name, proof }]) make of it. Each proven test keeps its proof. Any other sends
// RED back once, with why (the test does not check the code, or no mutation pb could apply); once that send-back is spent,
// each is taken with a doubt that waits on the unit's questions at G:publish. pb never blocks on its own proof.
function takenByProofs({ root, ledger, path }, id, proofs) {
  const unproven = proofs.filter(({ proof }) => !proof.proven);
  if (unproven.length > 0 && perTestOf(ledger, id).proofSentBack !== true) {
    updateLedger(path, (current) => withPerTest(current, id, { ...perTestOf(current, id), proofSentBack: true }));
    throw new Refusal(`${unproven.map(({ name, proof }) => sendBackText(name, proof)).join("\n\n")}. Nothing was committed`);
  }
  const doubts = unproven.map(({ name, proof }) => ({ step: "pb's proof", ambiguity: proofDoubtText(name, proof) }));
  if (doubts.length > 0 && unitIsOpen(root)) deferQuestionsInUnit(root, { gate: PUBLISH_GATE, task: ledger.task, doubts });
  return proofs.map(({ name, proof }) => (proof.proven ? { proof: proof.record } : { doubt: proofDoubtText(name, proof) }));
}

// A run of the test's whole file, read for this test as judgedCycleRun reads it: failing (exit 1) only when the runner
// names it failing, or names it and lists no failures in a failing run.
async function fileRunOfTest(config, row, root, env) {
  const again = await tolerantRun(withEnv(ownFilePlan(config, row, root), env), root);
  const listed = again.failures ?? [];
  const failing = typeof again.cannotRun !== "string" && namesTest(again, row) && failedRun(again) && (listed.length === 0 || listed.some((line) => namesIn(line, row.test_function)));
  return { exitCode: failing ? 1 : 0, timedOut: again.timedOut === true, excerpt: String(again.excerpt ?? again.cannotRun ?? "") };
}

// A file's text at the tree, or null when it cannot be read.
function fileTextOrNull(root, file) {
  try {
    return readFileSync(join(root, file), "utf8");
  } catch {
    return null;
  }
}

// A runner's full_setup_commands start what its full tier needs (a service, a database): pb runs them before it runs a
// skipped test again under the runner's full_env, and before every full suite, so each must be safe to run again
// (docker compose up -d --wait, say). Null when they ran or there are none; else the setup's error, naming the command.
// Each run is kept in run/ready.json (fullSetup, per runner: the run, the dependency stamp, any error), so a single test
// (once) starts them once in a run: a later test reuses what the first started, and a setup that failed fails again at
// once, never run in a loop. reused: true when they did not run because this run already ran them.
function startFullServices(root, config, runnerId, { once = false } = {}) {
  const commands = config.runners?.[runnerId]?.full_setup_commands;
  if (!Array.isArray(commands) || commands.length === 0) return { error: null, reused: false };
  const runId = runKeyOf(root);
  const deps = readyStamp(unitGitCwd(root))?.deps ?? null;
  const done = readReady(root)?.fullSetup?.[runnerId];
  if (once && runId !== null && done?.runId === runId && done.deps === deps) return { error: done.error ?? null, reused: true };
  const error = runSetup(root, { setup_env: config.setup_env, setup_commands: commands })?.error ?? null;
  if (runId !== null) {
    const ready = readReady(root) ?? {};
    writeReady(root, { ...ready, fullSetup: { ...(ready.fullSetup ?? {}), [runnerId]: { runId, deps, at: new Date().toISOString(), ...(error === null ? {} : { error }) } } });
  }
  return { error, reused: false };
}

// The run a full setup is kept for: the run's id, else its stage's; null with no run.
function runKeyOf(root) {
  try {
    const ledger = readLedger(ledgerPathOf(root));
    return ledger.runId ?? ledger.stage?.runId ?? null;
  } catch {
    return null;
  }
}

// The one environment choice for every run of a single test pb makes (RED, GREEN, a recheck of a closed test, an existing
// test a RED names; a step's narrow run of files makes the same choice, narrowRecordInTiers): a test whose file its
// runner's full_test_files names runs in the full tier from its first run (fullTierRun); any other its runner skipped runs
// again there (skippedRerun). Either way the runner's full_setup_commands start what it needs first, once in the run
// (inFullTier). first: how the pass runs the plan first. Returns { run, where: the full-tier plan or null, setup }.
async function inTestTier(root, config, row, plan, pass, first = (one) => pass.first(one)) {
  const tier = fullTierRun(config, row, plan);
  let run = tier === null ? await first(plan) : null;
  const where = tier ?? skippedRerun(config, row, plan, run);
  let setup = null;
  if (where !== null) ({ run, setup } = await inFullTier(root, config, row, pass, where));
  return { run, where, setup };
}

// A single test that needs its runner's full tier, run there (cause first): the full setup once in the run, then the
// test under full_env. A test still skipped after a setup the run reused gets the setup once more (what it started may
// have stopped since). Returns { run, setup: the setup's error or null }.
async function inFullTier(root, config, row, pass, where) {
  let setup = startFullServices(root, config, row.runner_id, { once: true });
  let run = await pass.again(where);
  if (setup.reused && setup.error === null && ranNoTest(where, run, row)?.includes("skipped")) {
    setup = startFullServices(root, config, row.runner_id);
    run = await pass.again(where);
  }
  return { run, setup: setup.error };
}

// What keeps a skipped test from running here (shared-node/env-guard.mjs): the variables its file's skip guards read, set
// against its runner's full_env, and its setup's error. Null when pb cannot tell.
// reran: it was run again in its runner's full tier, and still skipped.
function envBlockerOf(root, config, row, setupError, reran = false) {
  const runner = config.runners?.[row.runner_id] ?? {};
  return envBlocker({ vars: skipGuardVars(fileTextOrNull(root, row.test_file)), fullEnv: runner.full_env, runner: row.runner_id, setupError, reran });
}

// The RED principle: a test for this behaviour exists and fails for the right reason (on the missing behaviour, not a
// syntax, import or setup error). Who wrote it and when does not matter: new, older, shared or parameterised; one that
// already fails rightly is RED with no edit. A test that passes at once is the proof's (provedByMutation): it fails under
// the tiny mutation its return names, proven; else back to RED once, then a doubt at publish.
// RED refuses only what breaks the principle: a test that does not run, a failure for the wrong reason (a placeholder
// checks no behaviour), and pb's guards (a test that starts the suite, a test over max_test_seconds).
// The run decides, and the key decides what runs. Nothing a caller says reaches the selection.
async function cycleCheckpoint(context) {
  const { step, key, root, ledger } = context;
  const id = parseKey(key).item;
  const config = readTestConfig(root, ledger.configHash);
  const row = selectedRow(context, config, id);
  assertCycleOrder(step, id, perTestOf(ledger, id));
  const claim = step === "red" ? alreadyCoveredClaim(root, key) : null;
  // An older test the task names is its own test: other tests never stand for it.
  if (claim !== null && !isExistingRow(row)) return existingCoveredCheckpoint(context, row, claim);
  const test = testPlan(config, row);
  const plan = cyclePlan(context, config, row);
  if (step === "red" && stillPlaceholder(root, ledger, row)) throw new Refusal(`test ${id} fails for the wrong reason: it is still the placeholder in ${row.test_file}, which checks no behaviour. Write the real test and list the file. Nothing ran and nothing was committed`);
  const placeholder = step === "red" && !isExistingRow(row) ? placeholderReason(fileTextOrNull(root, row.test_file), row.test_function) : null;
  if (placeholder !== null) throw new Refusal(`test ${id} fails for the wrong reason: it is still a placeholder in ${row.test_file}: ${placeholder}. Write the real test and list the file. Nothing ran and nothing was committed`);
  if (step === "red" && plan !== null) assertNoSuiteRun(root, config, row);
  const head = headOf(root);
  // The test's run, its own file's and its runner's whole run when pb must read them, share its runner's limit (passBudget).
  const pass = passBudget([test], root);
  // The test runs in the environment its file needs (inTestTier).
  let { run, where, setup } = await inTestTier(root, config, row, test, pass);
  const none = ranNoTest(test, run, row);
  if (none !== null) {
    const skipped = none.includes("skipped");
    const blocked = skipped ? envBlockerOf(root, config, row, setup, where !== null) : null;
    recordCycleRun(context, row, { ...cycleRun(run, false), head, ...(skipped ? { skipped: none } : {}), ...(blocked === null ? {} : { blocked }) });
    if (blocked !== null) throw new EnvBlocked(`test ${id} ran no test: ${none}, so nothing was committed. It needs an environment this run does not give: ${blocked.why}. No new try can change that, so pb leaves it for the build's end, which takes it as a doubt pb decided and builds the rest; ${blocked.how}`);
    throw new Refusal(`test ${id} ran no test: ${none}, so nothing was committed. ${notRunAdvice(none)}`);
  }
  const judged = await judgedCycleRun(context, config, row, step, test, run, head, pass, where?.env);
  run = judged.run ?? run;
  const met = judged.passed ?? meetsStep(step, test, run);
  // A RED over its runner's max_test_seconds is no RED: it goes back to be a fast unit test.
  const heavy = step === "red" && met ? heavyTestProblem(run, maxTestSecondsOf(config, row), row) : null;
  const passed = met && heavy === null;
  const said = step === "green" ? saidText(readReturnOf(root, key).ambiguity) : "";
  const record = { ...cycleRun(run, passed), head, ...(said === "" ? {} : { ambiguity: said }), ...(judged.fileRun === undefined ? {} : { fileRun: judged.fileRun }) };
  recordCycleRun(context, row, record);
  if (heavy !== null) throw new Refusal(heavy);
  // A test that passes at RED is fine: it is covered (its GREEN skipped), with what pb's proof found on its record.
  if (step === "red" && !passed && run.exitCode === 0 && run.timedOut !== true) {
    // When the run of the test alone did not speak for it (its file's run did, judgedCycleRun), it fails whatever the
    // code, so the proof reads the file's run as the RED did: failing only when it names this test failing.
    const proofRun = judged.run === undefined ? undefined : () => fileRunOfTest(config, row, root, where?.env);
    const proof = await provedByMutation(context, { config, plan: where ?? test, run: proofRun, testFiles: [row.test_file] });
    const [taken] = takenByProofs(context, id, [{ name: `test ${id}`, proof }]);
    return coveredCheckpoint(context, config, plan, head, id, record, coveredBy(step, run, ledger), taken);
  }
  if (!passed) throw new Refusal(stepNotMet(step, id, run));
  await requireEarlierTestsPass(context, config, id, step);
  const done = plan === null ? noChange(context, withCycleDone(step, id)) : commitPlan(context, plan, head, (sha) => withCycleDone(step, id, sha));
  return step === "green" ? withEarlySuite(context, config, done) : done;
}

// A break outside the task is caught early (live: a migration's first GREEN dropped tables much of the app still reads, and
// 33 commits went in before the end's full suite found 253 failing tests). The full suite runs right after the task's first
// GREEN, judged against the baseline as at the end, and the failing tests outside the task go back with the checkpoint
// (outside), which the build hands to its next GREEN. It runs again after each GREEN while those failures get fewer
// (earlySuiteDue, the one stall rule); the end's full suite judges the rest as it always did. tests.early: { counts, outside }.
async function withEarlySuite(context, config, done) {
  const { root, path } = context;
  const ledger = readLedger(path);
  const early = ledger.tests?.early;
  if (ledger.stage.name !== TDD_STAGE || !earlySuiteDue(early)) return done;
  const record = await fullSuiteNow(root, path, ledger, undefined, () => "earlyFull");
  const failing = suiteGreen(record) ? [] : countedFailures(record);
  const outside = outsideFailures(failingTestIds(failing), taskTestRows(config, artifactsDirOf(root), ledger));
  updateLedger(path, (current) => ({ ...current, tests: { ...current.tests, early: { counts: [...(early?.counts ?? []), outside.length], outside } } }));
  return outside.length === 0 ? done : { ...done, outside: { failing: outside, evidence: failedRunsText(failing) } };
}

// ---------- a test run that fails for the wrong reason ----------

// A RED counts only when the runner names the test as failing: a run that fails without naming it (its file does not
// load, a syntax error, a call the runner does not take) fails for another reason than the missing behaviour, and GREEN
// would chase it. The same run naming no test with an exit code outside the runner's failure codes, at RED or GREEN, may
// be pb's call gone wrong. Either way the test's own file runs, in a form its runner takes, and decides:
// - it names the test: that run judges the step (the test failing is RED; passing is GREEN). pb's own call of the test
//   alone never stops the run (live, 2026-12-05).
// - it does not name the test: RED is refused as failing for the wrong reason, with the error, and the step mends its
//   test; GREEN is refused as not GREEN. A runner that never names its tests cannot say that: its failing exit stands
//   as RED, and the advice says to set its reporter.
// - its runner cannot start at all: pb cannot judge any test, so the run stops (check-failed). A timeout is the test's.
// Returns { run } to judge the step by in place of the first run, or { passed } to override meetsStep, with fileRun; {}
// when the first run speaks for the test.
// pass: the test's run's passBudget, so each further run draws from what it left of the runner's limit. env: the full
// tier's, when the test ran there, so its file runs there too.
const withEnv = (plan, env) => (env === undefined ? plan : { ...plan, env });
async function judgedCycleRun(context, config, row, step, test, run, head, pass, env) {
  const odd = run.exitCode !== 0 && !run.timedOut && !test.failureCodes.includes(run.exitCode) && (run.failures ?? []).length === 0 && !collectedNoTest(run);
  const unnamed = step === "red" && test.failureCodes.includes(run.exitCode) && !run.timedOut && !namesTest(run, row);
  if (!odd && !unnamed) return {};
  const again = await pass.again(withEnv(ownFilePlan(config, row, context.root), env), tolerantRun);
  const fileRun = { argv: again.argv, exitCode: again.exitCode, timedOut: again.timedOut, excerpt: String(again.excerpt ?? again.cannotRun ?? "").slice(-1500) };
  if (typeof again.cannotRun === "string") {
    recordCycleRun(context, row, { ...cycleRun(run, false), head, fileRun });
    stopCheckFailed(context, [{ why: faultOf(again), run: again }], `${step.toUpperCase()} for test ${row.test_id}`, "pb's own call of the test's runner");
  }
  if (again.timedOut) return { passed: false, fileRun };
  if (namesTest(again, row)) {
    // A runner that lists its failing tests and leaves this one out ran it and passed it.
    const listed = again.failures ?? [];
    const failing = failedRun(again) && (listed.length === 0 || listed.some((line) => namesIn(line, row.test_function)));
    return { run: { ...run, exitCode: failing ? (test.failureCodes[0] ?? 1) : 0, failures: failing ? [row.test_function] : [], excerpt: `pb's run of ${row.test_function} alone exited ${run.exitCode} naming no test; a run of its file (\`${again.argv.join(" ")}\`) names it ${failing ? "failing" : "passing"}.\n${String(again.excerpt ?? "").slice(-1200)}` }, fileRun };
  }
  if (step === "green") return { fileRun };
  recordCycleRun(context, row, { ...cycleRun(run, false), head, fileRun });
  // Only a runner that names its tests can say this test fails for the wrong reason: one that names none is taken at its
  // failing exit, and the advice says to set its reporter.
  if (unnamed && !odd && !(await runnerNamesItsTests(context, config, row, [run, again], pass))) {
    note(context, `runner ${row.runner_id} never names its tests, so pb took RED for test ${row.test_id} on its failing exit (${run.exitCode}) without telling a broken test from a failing one. Set the runner's reporter in .pairingbuddy/test-config.json so a failing run names its tests (pb config propose).`);
    return { passed: true, fileRun };
  }
  throw new Refusal(wrongReason(row, run, again));
}

// Whether the row's runner names its tests: from these runs, else as kept for this config, else from its whole run once.
async function runnerNamesItsTests({ root, ledger }, config, row, runs, pass) {
  const id = row.runner_id;
  const said = runs.map(runNamesTests);
  if (said.includes(true)) {
    keepRunnerNames(root, ledger.configHash, id, true, "a failing run named its tests");
    return true;
  }
  const kept = runnerNames(root, ledger.configHash, id);
  if (kept !== null) return kept;
  const whole = await pass.again(wholeRunnerPlan(config, id, root), tolerantRun);
  const named = runNamesTests(whole);
  if (named === null) return true;
  keepRunnerNames(root, ledger.configHash, id, named, `its whole run (\`${whole.argv.join(" ")}\`) failed ${named ? "naming tests" : "naming none"}`);
  return named;
}

// Each runner's naming, read off a full or baseline run: kept, with a reporter proposed for a runner that names none.
// Returns the runners that name none, each with its proposal if pb knows one.
function keptRunnerNamings(root, configHash, runs) {
  const config = readTestConfig(root, configHash);
  const unnamed = [];
  for (const run of runs) {
    const said = runNamesTests(run);
    if (said === null || !Object.hasOwn(config.runners, run.runner)) continue;
    keepRunnerNames(root, configHash, run.runner, said, `a ${said ? "failing run named its tests" : "failing run named none"}`);
    if (!said) unnamed.push({ runner: run.runner, ...proposalFor(root, config, run.runner, run.argv) });
  }
  return unnamed;
}

// A reporter that names failing tests, applied by pb at once when pb knows the runner (the end review lists it). {} when not.
function proposalFor(root, config, id, argv) {
  const args = namingRunArgs(argv, config.runners[id].run_args ?? []);
  if (args === null) return {};
  try {
    return { proposal: applyConfigChange(root, "test-config.json", `runners.${id}.run_args`, args, `runner ${id} names no failing test, so pb cannot tell a test that fails for the wrong reason from one that fails on its assertion`) };
  } catch (e) {
    if (e instanceof Refusal) return {};
    throw e;
  }
}

// The refusal for a test that fails for another reason than its assertion: the error, so the next try mends the test.
function wrongReason(row, run, again) {
  const tail = (one) => String(one.excerpt ?? "").trim().slice(-1200);
  return `test ${row.test_id} is not RED: it fails for the wrong reason. Its run (exit ${run.exitCode}) does not name ${row.test_function} as failing, and neither does a run of its file ${row.test_file} (exit ${again.exitCode}), so it fails before or apart from its assertion: a file that does not load, a syntax error, a missing import or fixture. Make ${row.test_function} run and fail on an assertion about the missing behaviour. Nothing was committed. Its output:\n${tail(run)}${tail(again) === tail(run) ? "" : `\n\nThe run of its file:\n${tail(again)}`}\n\nIf the runner never prints the names of failing tests (a quiet reporter, pytest -rN), its config in .pairingbuddy/test-config.json needs to: tell the human.`;
}

// A GREEN that changed its test's own file, which only RED writes: the file goes back as RED committed it, so the next try
// is not refused for it again. A test that cannot pass as RED wrote it runs out of GREEN's tries, and the build's end
// sends it back to its RED with what GREEN said (testsToRebuild).
function cyclePlan(context, config, row) {
  try {
    return planFor(context, { testDirectories: allTestDirectories(config, [row]), testFile: row.test_file });
  } catch (e) {
    if (e instanceof OwnTestFileChanged) e.message += undoneText(putAwayTries(context, [posix.normalize(row.test_file)]));
    throw e;
  }
}

const saidText = (text) => (typeof text === "string" ? text.trim() : "");

// A refused try's changes, put away before another step starts on the tree: every dirty path but the untracked files the
// stage found as it started, kept under the next rollback ref (git diff HEAD <ref> shows them), so nothing is lost and
// the next step starts from the last commit. Returns null when nothing was dirty.
function putAwayTries({ root, key, ledger, branch }, only = null) {
  const { kept } = untrackedSinceStart(root, ledger, ledger.stage);
  const dirty = remainingFiles(root).filter((p) => !kept.includes(p) && (only === null || only.includes(p)));
  if (dirty.length === 0) return null;
  const { ref } = rollbackUncommitted(root, { key, prefix: rollbackPrefix(branch ?? currentBranch(root), ledger.stage.name), paths: dirty });
  return { ref, paths: dirty };
}

const undoneRecord = (undone) => (undone === null ? {} : { undone });
const undoneText = (undone) => (undone === null ? "" : ` The refused tries' changes were put back to the last commit and kept at ${undone.ref} (git diff HEAD ${undone.ref} shows them): ${undone.paths.join(", ")}.`);

// A test covered by existing tests has no test of its own left: those existing tests are what checks it.
function checkedRowsOf(ledger, row) {
  const existing = perTestOf(ledger, row.test_id).covered?.existing;
  if (!Array.isArray(existing) || existing.length === 0) return [row];
  return existing.map((t, i) => ({ ...row, test_id: `${row.test_id}~existing${i + 1}`, test_file: t.test_file, test_function: t.test_function }));
}

// What a cycle closed: RED and GREEN both done, or a covered pass. A row still at its placeholder fails by design.

// ---------- cycle records that no longer hold ----------

// Why one row's records no longer hold (staleRecord in shared-node/cycle-rules.mjs), reading its file for the placeholder.
const staleRecordAt = (root, entry, row) => staleRecord(entry, row, () => placeholderStillIn(root, row));

// Drops every record of the rows that no longer holds, and keeps why in tests.healed. Returns [{ id, why }].
function healStaleRecords(root, path, rows) {
  const ledger = readLedger(path);
  const stale = rows.map((row) => ({ id: row.test_id, found: staleRecordAt(root, perTestOf(ledger, row.test_id), row) })).filter(({ found }) => found !== null);
  if (stale.length === 0) return [];
  updateLedger(path, (current) => {
    const seq = current.seq + 1;
    let next = current;
    for (const { id, found } of stale) {
      const kept = Object.fromEntries(Object.entries(perTestOf(next, id)).filter(([step]) => !found.drop.includes(step) && !(found.drop.includes("red") && step === "reopened")));
      next = withPerTest(next, id, kept);
    }
    const healed = [...(current.tests?.healed ?? []), ...stale.map(({ id, found }) => ({ id, why: found.why, dropped: found.drop, stage: current.stage.name, attempt: current.stage.attempt, seq }))];
    return { ...next, tests: { ...next.tests, healed } };
  });
  return stale.map(({ id, found }) => ({ id, why: found.why }));
}

// The same, for the build's newest test list; with none yet there is nothing to check.
function healBuildRecords(root, path) {
  const ledger = readLedger(path);
  let rows;
  try {
    rows = taskTestRows(readTestConfig(root, ledger.configHash), artifactsDirOf(root), ledger);
  } catch (e) {
    if (e instanceof TestRunRefused || e instanceof ConfigHashChanged) return [];
    throw e;
  }
  return healStaleRecords(root, path, rows.filter(({ test_id: id }) => cutTestOf(ledger, id) === undefined));
}

// Every test of the task a cycle closed, each by its own selector: the full suite would run the placeholders still
// waiting for their RED, which fail by design. A failed run is evidence, so it lands in the ledger before the refusal.
// The run lands in ledger.tests.closed: a GREEN's check of the earlier tests.
async function requireClosedTestsPass(context, config, rows) {
  const checked = await runClosedTests(context, config, rows, "closed");
  if (checked.failing.length > 0) throw new Refusal(`the tests failed, so nothing was committed. ${checked.text}`);
}

// Runs the closed tests and records the run under key. Returns the ids of the tests that failed (a test covered by
// existing tests under its own id) and the text that names each failure.
// A test run alone that exits outside its runner's failure codes naming no test may be pb's call gone wrong, not the
// test: the test's own file runs, and when it names the test, that run says whether it passes (live, 2026-12-05). Any
// other run stands as it was.
async function judgedAlone(config, row, plan, run, root, pass, env) {
  const odd = run.exitCode !== 0 && run.exitCode !== null && !run.timedOut && !plan.failureCodes.includes(run.exitCode) && !namesTest(run, row) && !collectedNoTest(run);
  if (!odd) return run;
  const again = await pass.again(withEnv(ownFilePlan(config, row, root), env));
  if (typeof again.cannotRun === "string" || again.timedOut || !namesTest(again, row)) return run;
  const listed = again.failures ?? [];
  const failing = failedRun(again) && (listed.length === 0 || listed.some((line) => namesIn(line, row.test_function)));
  return { ...run, exitCode: failing ? plan.failureCodes[0] ?? 1 : 0, excerpt: `pb's run of ${row.test_function} alone exited ${run.exitCode} naming no test; a run of its file (\`${again.argv.join(" ")}\`) names it ${failing ? "failing" : "passing"}.\n${String(again.excerpt ?? "").slice(-1200)}` };
}

async function runClosedTests(context, config, rows, key) {
  const { root, path, ledger } = context;
  const closedRows = rows.filter(({ test_id: id }) => isClosedCycle(perTestOf(ledger, id))).flatMap((row) => checkedRowsOf(ledger, row));
  if (closedRows.length === 0) return { failing: [], text: "" };
  const { plans, runs, checkedRows } = await closedRuns(config, closedRows, root);
  const head = headOf(root);
  const ran = { ...runRecord(plans, runs, ledger.stage), head };
  // A runner pb cannot start says nothing of the step. A closed test that times out does: it runs alone, under what its
  // runner's runs in this pass left of their shared timeout (runPlans), so a hang there is the code's.
  const cannot = runs.filter((run) => typeof run.cannotRun === "string");
  if (cannot.length > 0) {
    updateLedger(path, (current) => ({ ...current, tests: { ...current.tests, [key]: { ...ran, passed: false } } }));
    stopCheckFailed(context, cannot.map((run) => ({ why: faultOf(run), run })), "the step");
  }
  // A run that passed without running its test proves nothing: it counts as failed, and the refusal says why.
  // A batch run stands only when it spoke for every test it ran (batchSpeaksForAll), so only a test's own run is judged here.
  const empty = ran.runs.map((run, i) => (checkedRows[i] === null ? null : ranNoTest(plans[i], run, checkedRows[i])));
  const record = empty.some((why) => why !== null) ? { ...ran, passed: false } : ran;
  updateLedger(path, (current) => ({ ...current, tests: { ...current.tests, [key]: record } }));
  const none = empty.map((why, i) => (why === null ? null : `test ${checkedRows[i].test_id} (${checkedRows[i].test_function} in ${checkedRows[i].test_file}) ran no test: ${why}`)).filter(Boolean);
  const failed = checkedRows.filter((row, i) => row !== null && (ran.runs[i].exitCode !== 0 || ran.runs[i].timedOut || empty[i] !== null));
  const failing = [...new Set(failed.map(({ test_id: id }) => id.replace(/~existing\d+$/, "")))];
  return { failing, text: [failedRunsText(record.runs, checkedRows), ...none].filter(Boolean).join("\n\n") };
}

// The closed tests' runs, in one pass whose runs of a runner share its limit: each runner that takes a list runs them as
// one batch (closedCheckGroups), and only a batch that does not speak for every test (batchSpeaksForAll) runs them again
// one by one, from what the pass left, so its failure is named by the test. Returns plans, runs and checkedRows in step:
// a batch that stood has no row (null), a test's own run its row.
// A group with a test whose file needs the full tier runs test by test, each in its own tier (inTestTier).
async function closedRuns(config, closedRows, root) {
  const groups = closedCheckGroups(config, closedRows).map((group) => (group.rows.some((row) => fullTierEnv(config, row.runner_id, row.test_file) !== null) ? { ...group, batch: null } : group));
  const pass = passBudget(groups.flatMap(({ batch, plans }) => (batch === null ? plans : [batch])), root, tolerantRun);
  const checked = [];
  for (const { batch, plans, rows } of groups) {
    const batchRun = batch === null ? null : await pass.first(batch);
    if (batchRun !== null && batchSpeaksForAll(batch, batchRun, rows)) {
      checked.push({ plan: batch, run: batchRun, row: null });
      continue;
    }
    for (const [i, plan] of plans.entries()) {
      // A closed test runs in the environment its file needs (inTestTier), and so does its file's run.
      const { run, where } = await inTestTier(root, config, rows[i], plan, pass, (one) => (batchRun === null ? pass.first(one) : pass.again(one)));
      checked.push({ plan, run: await judgedAlone(config, rows[i], plan, run, root, pass, where?.env), row: rows[i] });
    }
  }
  return { plans: checked.map(({ plan }) => plan), runs: checked.map(({ run }) => run), checkedRows: checked.map(({ row }) => row) };
}

// A GREEN must not break a test an earlier cycle closed: its own test passing says nothing of theirs. They run as a
// refactor's do, each by its own selector, and a failure names the test, so implement-code fixes it in its next try.
const TDD_STAGE = "code-tdd";

// RED is checked the same way: a test file it rewrites (a shared fixture, say) can break a closed test just as code can.
async function requireEarlierTestsPass(context, config, id, step) {
  const rows = taskTestRows(config, artifactsDirOf(context.root), context.ledger).filter(({ test_id: rowId }) => rowId !== id);
  try {
    await requireClosedTestsPass(context, config, rows);
  } catch (e) {
    if (!(e instanceof Refusal) || /^the run stopped/.test(e.message)) throw e;
    advise(context, `${earlierBrokenLead(id, step)} broke an earlier test of this task. ${e.message.replace(/^the tests failed, so /, "So ")}`);
  }
}

const earlierBrokenLead = (id, step) => (step === "green" ? `test ${id} passes, but its GREEN` : step === "red" ? `test ${id}'s RED` : `test ${id}'s ${step}`);

// ---------- pb's own check, told apart from the step's work ----------

const failedRun = ({ exitCode, timedOut }) => exitCode !== 0 || timedOut === true;

// Why a run of pb's check says nothing of the step's work, or null when it does: a runner pb could not start. A run past
// its timeout is the step's own red run, feedback to its next try.
function faultOf(run) {
  if (typeof run.cannotRun === "string") return `pb's own check could not run runner ${run.runner}: ${run.cannotRun}`;
  return null;
}

// A run that cannot start is a record that says so, not a refusal: pb's check, not the step, is at fault.
async function tolerantRun(plan, root) {
  try {
    return await runPlan(plan, root);
  } catch (e) {
    if (!(e instanceof TestRunRefused)) throw e;
    return { runner: plan.runner, argv: plan.argv, exitCode: null, signal: null, timedOut: false, durationMs: 0, excerpt: "", excerptTruncated: false, cannotRun: e.message };
  }
}

// pb's own check failed: no try of the step can mend it, so the run stops at once with what happened and the ways on. A
// key that is no longer current is refused, as in orStop.
function stopCheckFailed(context, faults, lead, what = "pb's own check of the tests that use the change") {
  const { path, root, step, key } = context;
  const why = `pb's own check failed, not the work: ${faults[0].why}`;
  const detail = `${lead} was not judged: ${faults.map(({ why: one }) => one).join("; ")}. This is ${what}, not the step's work, so no retry of the step can mend it, and none was spent. Report it.`;
  const options = [
    "Report it to whoever looks after Pairing Buddy, with the full text from /pb-report.",
    `If a runner in .pairingbuddy/test-config.json is wrong (its command, its timeout_seconds, how it takes files: files_form), fix it or ask the session to run pb config propose, then pick ${humanCommand(root, "accept")}.`,
    "Then tell the session to run pb stage fail, then pb status --action. The stage runs again and keeps every test already done.",
  ];
  const output = faults.map(({ run }) => `$ ${run.argv.join(" ")}\n${String(run.excerpt ?? run.cannotRun ?? "").slice(-1500)}`).join("\n\n");
  updateLedger(path, (ledger) => {
    if (step !== undefined && key !== undefined) assertCurrentKey(step, key, ledger);
    return { ...ledger, stop: ledger.stop ?? { reason: `${CHECK_FAILED}: ${why}`, seq: ledger.seq + 1, code: CHECK_FAILED, why, detail, options, output } };
  });
  throw new Refusal(`the run stopped: ${why}. ${detail}`);
}

// A step's own return, which planCommit has already read and checked.
const readReturnOf = (root, key) => JSON.parse(readFileSync(join(artifactsDirOf(root), `${key}.json`), "utf8"));

// The spike setup of the open run; it is missing until pb spike setup has run (after G:type passes).
function readSpikeSetup(root) {
  let setup;
  try {
    setup = readStateJson(join(taskDirOf(root), SPIKE_SETUP_FILE));
  } catch {
    throw new Refusal(`${SPIKE_SETUP_PATH} is not valid JSON, so this spike run cannot go on`);
  }
  if (setup === null || !Array.isArray(setup.units)) throw new Refusal(`this spike run has no usable ${SPIKE_SETUP_PATH}; run pb spike setup first (after G:type passes)`);
  return setup;
}

// A spike unit proves nothing by tests: its exploratory code is committed as it stands.
function spikeUnitCheckpoint(context) {
  const id = parseKey(context.key).item;
  const unit = readSpikeSetup(context.root).units.find((candidate) => candidate.id === id);
  if (unit === undefined) throw new Refusal(`unit ${id} is not in spike.json`);
  // The spike document is written from each unit's finding, so a unit that says nothing is explored again.
  const summary = readReturn(artifactsDirOf(context.root), context.key)?.summary;
  if (typeof summary !== "string" || summary.trim() === "") throw new Refusal(`the unit's finding (summary) is empty: say what exploring unit ${id} found, even if the answer is that it does not work`);
  const plan = planFor(context, { workingDirectory: unit.execution?.working_directory });
  return plan === null ? noChange(context) : commitPlan(context, plan, headOf(context.root));
}

const SPIKE_DOCUMENT_STAGE = "code-spike-document";
const SPIKE_DOC_STEP = "spike-doc";

// The document-spike return that stands for the active attempt; later tests extend what stands.
function standingSpikeDocument(ledger, artifactsDir) {
  const { attempt } = ledger.stage;
  const found = newestDraftKey(artifactsDir, { name: SPIKE_DOCUMENT_STAGE, attempt }, null, stepRoles(SPIKE_DOC_STEP));
  if (found === null) throw new Refusal("no document-spike return stands for this attempt, so there is no document to write");
  return found.pbKey;
}

// The ledger of a spike run, for the spike verbs that need one.
function spikeLedger(verb) {
  const { root, path } = runLedgerPath();
  const ledger = readLedger(path);
  if (ledger.taskType !== "spike") throw new Refusal(`pb spike ${verb} runs for spike tasks only, and this task is ${ledger.taskType}`);
  return { root, ledger };
}

// Validates spike-config.json and spike-questions.json and records the trimmed setup at run/task/spike.json, once, after G:type.
function spikeSetup(args) {
  assertNoArgs(args, "spike setup");
  const { root, ledger } = spikeLedger("setup");
  if (!isPassed(ledger, "G:type")) throw new Refusal("G:type has not passed, so pb spike setup cannot run yet");
  const target = join(taskDirOf(root), SPIKE_SETUP_FILE);
  if (existsSync(target)) throw new Refusal(`the run already has its spike setup (${SPIKE_SETUP_PATH}); nothing was touched`);
  writeJsonAtomic(target, spikeSetupOf(root));
  return { ok: true, spike: SPIKE_SETUP_PATH };
}

// Writes the standing document to the spike's doc_path and commits exactly that path.
function spikeWrite(args) {
  assertNoArgs(args, "spike write");
  const { root, path } = runLedgerPath();
  const ledger = readLedger(path);
  const key = standingSpikeDocument(ledger, artifactsDirOf(root));
  const branch = assertMayCommit(SPIKE_DOC_STEP, key, ledger, root);
  const docPath = checkedPath(root, readSpikeSetup(root).doc_path);
  const standing = readReturn(artifactsDirOf(root), key);
  if (standing === null) throw new Refusal(`the standing document-spike return ${key} cannot be read`);
  // The fix loop keeps no fix this check refuses (handoffs.mjs fixKeepProblem), so a review's fix never ends the stage here.
  const unwritable = spikeDocumentProblem(standing);
  if (unwritable !== null) throw new Refusal(`the standing return ${key} cannot be written: ${unwritable}`);
  const { document } = standing;
  // A dirty doc_path is refused unless it already holds this document (pb's own leftover write of an earlier attempt).
  if (remainingFiles(root).includes(docPath) && readFileSync(join(root, docPath), "utf8") !== document) {
    throw new Refusal(`${docPath} has uncommitted changes; commit or move them before pb spike write overwrites the file`);
  }
  mkdirSync(dirname(join(root, docPath)), { recursive: true });
  writeFileSync(join(root, docPath), document);
  const context = { step: SPIKE_DOC_STEP, key, root, path, branch, record: {} };
  if (!remainingFiles(root).includes(docPath)) return noChange(context);
  const plan = { paths: [docPath], message: `${stepCommitType(SPIKE_DOC_STEP)}: record the spike findings in ${docPath}` };
  return commitPlan(context, plan, headOf(root));
}

// ---------- no new behaviour without a test, at the edge (shared-node/edge-behaviour.mjs) ----------

// The steps that may write production code outside RED and GREEN.
const EDGE_STEPS = new Set(["fix", "mend", "docs", "config", "refactor-step"]);

// The files a step's commit would carry, as they stand at HEAD and in the tree (null: not there).
const changedFilesOf = (root, paths) => paths.map((path) => ({ path, before: fileAtCommit(root, "HEAD", path), after: textOrNull(join(root, path)) }));

// What a refused step tried to add, in its own return's words: each behaviour it named in new_behaviour, else its approach
// or subject. Live (2026-12-26): a refused fix named eight behaviours, pb kept its approach ("tighten types and wording,
// ..., leaving new behaviour to the build"), and the build got three gaps that named no behaviour to test.
function attemptedBehaviour(root, key, step) {
  let artifact = null;
  try {
    artifact = readReturnOf(root, key);
  } catch {
    artifact = null;
  }
  const named = newBehaviourOf(artifact);
  if (named.length > 0) return named;
  const said = [artifact?.approach, artifact?.commit_subject].find((text) => typeof text === "string" && text.trim() !== "");
  return [said === undefined ? `the behaviour ${step} ${key} tried to add` : said.trim()];
}

// Keeps behaviour for the build as edge gaps, each from this key's step. A refused step's own try is kept once per step and
// item of the attempt, so its retries add no copy of it. files: the code files the step changed, where the behaviour
// lives (a gap whose files are all docs is no behaviour: edgeGapStates).
function recordEdgeGaps(path, { step, key }, texts, { refused = false, files = [], kind = null } = {}) {
  const { stage, attempt, role, item } = parseKey(key);
  const source = `${stage}.${role}.${item ?? "-"}.a${attempt}`;
  updateLedger(path, (ledger) => {
    if (refused && (ledger.tests?.edgeGaps ?? []).some(({ from }) => from?.source === source && from.refused === true)) return ledger;
    return { ...ledger, tests: withEdgeGaps(ledger.tests, texts, { stage, attempt, key, step, source, ...(refused ? { refused: true } : {}), ...(files.length > 0 ? { files } : {}) }, "edge", { kind }) };
  });
}

// A change outside RED and GREEN that writes new behaviour (or a docs step that changes code, or a code refactor that
// changes what its tests check) is refused before any test runs. New behaviour is kept as an edge gap: the build writes it
// as a new test case, RED first. failingFirst: tests that failed before the change are its RED (a mend of a red suite).
function assertNoEdgeBehaviour(context, plan, { failingFirst = false } = {}) {
  const { step, key, root, path } = context;
  if (!EDGE_STEPS.has(step)) return;
  const problem = edgeBehaviourProblem({ step, role: parseKey(key).role, files: changedFilesOf(root, plan.paths), failingFirst });
  if (problem === null) return;
  if (problem.kind === "new-behaviour") recordEdgeGaps(path, context, attemptedBehaviour(root, key, step), { refused: true, files: codeFilesOf(plan.paths) });
  throw new Refusal(problem.text);
}

// The behaviour a step's return names in new_behaviour, kept as edge gaps for the build, and the structure it names in
// new_structure, kept as gaps of kind structure for the refactor route. Returns how many behaviours it named.
function handNewBehaviour(context) {
  if (!EDGE_STEPS.has(context.step)) return 0;
  let artifact = null;
  try {
    artifact = readReturnOf(context.root, context.key);
  } catch {
    return 0;
  }
  const [texts, structure] = [newBehaviourOf(artifact), newStructureOf(artifact)];
  const files = texts.length + structure.length > 0 ? codeFilesOf(pathsOfArtifact(context.root, context.key)) : [];
  if (texts.length > 0) recordEdgeGaps(context.path, context, texts, { files });
  if (structure.length > 0) recordEdgeGaps(context.path, context, structure, { files, kind: "structure" });
  return texts.length;
}

// What an acceptance run's record keeps of its output.
const ACCEPTANCE_EXCERPT = 2000;

// The project's acceptance checks (test-config.json acceptance_commands), each run once: [{ command, passed, excerpt }].
async function acceptanceRuns(root, config) {
  const runs = [];
  for (const plan of acceptancePlans(config)) {
    const run = await runPlan(plan, root);
    runs.push({ command: plan.command, passed: run.exitCode === 0 && run.timedOut !== true, excerpt: String(run.excerpt ?? "").slice(-ACCEPTANCE_EXCERPT) });
  }
  return runs;
}

// The build's outer acceptance check at its start (its placeholders checkpoint): the project's acceptance checks, run once
// per task before any test is written. One that fails here is the outer RED the build is to turn GREEN.
async function acceptanceAtStart(root, path) {
  const ledger = readLedger(path);
  if (ledger.tests?.acceptance?.start !== undefined) return;
  const config = readTestConfig(root, ledger.configHash);
  if (acceptancePlans(config).length === 0) return;
  const start = await acceptanceRuns(root, config);
  updateLedger(path, (current) => ({ ...current, tests: { ...current.tests, acceptance: { ...current.tests?.acceptance, start, startHead: headOf(root) } } }));
}

// Where the build's finish leaves the gaps it hands to the placeholders step, under the run folder.
const EDGE_GAPS_FILE = "edge-gaps.json";

// The build's outer acceptance check at its end, and the behaviour handed back to it: each acceptance check still failing
// (acceptanceGaps) and each edge gap no pass was handed yet go to the placeholders step as a coverage report, and each is
// marked handed, so it goes once. An acceptance check is handed once per build attempt; still failing after that, the
// safety net's done-conditions lens sees it. Returns { report, ids } or null.
async function edgeGapsToBuild(root, path) {
  const ledger = readLedger(path);
  const config = readTestConfig(root, ledger.configHash);
  const { name, attempt } = ledger.stage;
  if (acceptancePlans(config).length > 0) {
    const end = await acceptanceRuns(root, config);
    updateLedger(path, (current) => {
      const tests = { ...current.tests, acceptance: { ...current.tests?.acceptance, end, endHead: headOf(root) } };
      const handedHere = new Set((tests.edgeGaps ?? []).filter(({ from }) => from?.step === "acceptance" && from.stage === name && from.attempt === attempt).map(({ from }) => from.command));
      const failing = acceptanceGaps({ start: tests.acceptance.start, end, task: current.task }).filter(({ command }) => !handedHere.has(command));
      return { ...current, tests: failing.reduce((now, { command, text }) => withEdgeGaps(now, [text], { stage: name, attempt, step: "acceptance", command }, "acceptance"), tests) };
    });
  }
  const now = readLedger(path);
  const pending = edgeGapsToHand({ ...edgeGapFacts(root, now), stage: now.stage });
  if (pending.length === 0) return null;
  const report = `.pairingbuddy/run/${EDGE_GAPS_FILE}`;
  writeFileSync(join(root, report), jsonText(edgeGapsReport(pending)));
  const ids = pending.map(({ id }) => id);
  updateLedger(path, (current) => ({ ...current, tests: withGapsHanded(current.tests, ids, { name, attempt }) }));
  return { report, ids };
}

// The build's latest test rows, which say which test was written for which gap: none on a route with no build, or before
// its first test list.
function edgeGapRows(root, ledger) {
  const attempts = (ledger.stages ?? []).filter(({ name }) => name === TDD_STAGE).map(({ attempt }) => attempt ?? 0);
  const attempt = Math.max(0, ...attempts, ledger.stage?.name === TDD_STAGE ? ledger.stage.attempt : 0);
  if (attempt === 0) return [];
  try {
    return taskTestRows(readTestConfig(root, ledger.configHash), artifactsDirOf(root), ledger, { name: TDD_STAGE, attempt });
  } catch (e) {
    if (e instanceof TestRunRefused || e?.code === "ENOENT") return [];
    throw e;
  }
}

// What the one rule for a built gap reads (edgeGapStates): the ledger's tests, the build's test rows, and whether a row's
// test only reads source text, from its body in its file now, and the review findings a kept fix answered (a gap making
// one's claim is built by that fix). The build's hand-off, pb status and the task's end all read it, so none of them
// calls a gap built that another calls open.
function edgeGapFacts(root, ledger) {
  const textOnly = (row) => {
    try {
      return sourceTextOnly(testBodyOf(readFileSync(join(root, row.test_file), "utf8"), row.test_function));
    } catch {
      return null;
    }
  };
  const gaps = Array.isArray(ledger.tests?.edgeGaps) && ledger.tests.edgeGaps.length > 0;
  return { tests: ledger.tests, rows: edgeGapRows(root, ledger), textOnly, docs: inRepoDocs(root), fixed: gaps ? fixedReviewFindings(artifactsDirOf(root), ledger) : [] };
}

// Each edge gap with whether it is built, for pb status; none on a run with no gaps.
function edgeGapsShown(root, ledger) {
  if (!Array.isArray(ledger.tests?.edgeGaps) || ledger.tests.edgeGaps.length === 0) return {};
  return { edgeGaps: edgeGapStates(edgeGapFacts(root, ledger)).map(({ id, text, built, by, doubt, duplicateOf, route }) => ({ id, text, built, ...(by === undefined ? {} : { by }), ...(duplicateOf === undefined ? {} : { duplicateOf }), ...(doubt === undefined ? {} : { doubt }), ...(route === undefined ? {} : { route }) })) };
}

const EDGE_SENDER = "task end: edge gaps";

// No task ends on behaviour pb handed back to the build that no finished test was written for (edgeGapStates): the
// safety net's send-back may have been refused, or the route has no build. The run goes back to the build within the
// send-back cap, whose finish hands each gap to its placeholders step; past it, or with no build on the route, each gap
// is left to the human (a review converges, edge-behaviour.mjs): a doubt G:publish asks, and the task ends. Returns the
// gaps as the task record keeps them.
function assertEdgeGapsBuilt(root, path, ledger) {
  const gaps = Array.isArray(ledger.tests?.edgeGaps) ? ledger.tests.edgeGaps : [];
  if (gaps.length === 0) return [];
  const facts = edgeGapFacts(root, ledger);
  const unbuilt = unbuiltEdgeGaps(facts);
  const contract = loadStages(PLUGIN_ROOT);
  const hasBuild = graphFor(contract, ledger.taskType).stages.includes(TDD_STAGE);
  const named = unbuilt.map(({ id, text }) => `${id}: ${text}`).join("; ");
  if (unbuilt.length > 0 && hasBuild && sendBackMayGo(ledger.sentBack, unbuilt.length)) {
    const gates = gatesFor(contract, ledger.taskType);
    const net = gates.find(({ stage }) => stage === SAFETY_NET_STAGE);
    updateLedger(path, (current) => {
      const reopened = net === undefined ? current : reopenStage(current, net.name, gates);
      return { ...withStageStatus(reopened, TDD_STAGE, REDO_STATUS), sentBack: [...(current.sentBack ?? []), { from: EDGE_SENDER, to: TDD_STAGE, seq: current.seq + 1, open: unbuilt.length }] };
    });
    throw new Refusal(`behaviour pb handed back to the build has no test that went RED, then GREEN, or passed at once and then failed under a tiny change to its code: ${named}. So the task cannot end yet. The run was sent back to the build, which writes a failing test for each first, then the ${plainName(SAFETY_NET_STAGE)} runs again: run ${pbCommand("status --action")} and start the stage it names, then run ${pbCommand("task end")} again`);
  }
  const left = withGapsLeft(ledger.tests, unbuilt.map(({ id }) => id), hasBuild ? GAPS_SPENT : GAPS_NO_BUILD);
  if (unbuilt.length > 0) updateLedger(path, (current) => ({ ...current, tests: { ...current.tests, edgeGaps: left.edgeGaps } }));
  return edgeGapStates({ ...facts, tests: left }).map(({ id, text, from, built, doubt, duplicateOf, route }) => ({ id, text, from, built, ...(duplicateOf === undefined ? {} : { duplicateOf }), ...(doubt === undefined || built ? {} : { doubt }), ...(route === undefined ? {} : { route }) }));
}

// pb's own limit is never a stop or a question (docs/design/strict-at-the-edges.md): what pb could not settle itself goes
// to the human as a doubt G:publish lists, and the work goes on.
function doubtAtPublish(root, task, step, ambiguity) {
  if (unitIsOpen(root)) deferQuestionsInUnit(root, { gate: PUBLISH_GATE, task, doubts: [{ step, ambiguity }] });
}

// The gaps a task ended with left to the human, each a doubt on the unit's questions that G:publish asks. After the task's
// own questions are marked probably settled: the work these doubt is not done.
function queueGapDoubts(root, ledger, edgeGaps) {
  const doubts = edgeGaps.filter(({ doubt }) => doubt !== undefined).map((gap) => ({ step: "a review finding pb did not have built", ambiguity: gapDoubtText(gap) }));
  if (doubts.length > 0 && unitIsOpen(root)) deferQuestionsInUnit(root, { gate: PUBLISH_GATE, task: ledger.task, doubts });
}

const CHECKPOINT_FLOWS = {
  config: suiteCheckpoint,
  docs: suiteCheckpoint,
  fix: suiteCheckpoint,
  mend: mendCheckpoint,
  "refactor-step": suiteCheckpoint,
  placeholders: placeholdersCheckpoint,
  cut: cutCheckpoint,
  red: cycleCheckpoint,
  green: cycleCheckpoint,
  "spike-unit": spikeUnitCheckpoint,
};

// The checks every commit shares, none of which costs a test run. Returns the branch the commit would land on.
function assertMayCommit(step, key, ledger, root) {
  assertCommitAllowed(step, key, ledger);
  if (!stepRunsFor(step, ledger.taskType)) throw new Refusal(`step ${step} runs for ${taskTypesOfStep(step).join(", ")} only, and this task is ${ledger.taskType}`);
  const branch = currentBranch(root);
  assertBranchNotProtected(loadGitConfigOrRefuse(root), root, branch, "commit");
  return branch;
}

// Every check that costs no test run comes first.
async function checkpoint(args) {
  const { step, key } = parseCheckpoint(args);
  const { root, path } = runLedgerPath();
  assertMayCommit(step, key, readLedger(path), root);
  const ledger = readLedger(path);
  const branch = currentBranch(root);
  const dropped = statePathsOfArtifact(root, key);
  try {
    if (PARSE_CHECKED_STEPS.has(step)) await assertTestFilesParse({ root, ledger, key });
    const done = withDropped(await CHECKPOINT_FLOWS[step]({ step, key, root, path, ledger, branch, lastTry: isLastTry(path, ledger, step, key) }), dropped);
    noteRefusal({ step, key, root, path }, null);
    const handed = handNewBehaviour({ step, key, root, path });
    return handed > 0 ? { ...done, handedToBuild: handed } : done;
  } catch (e) {
    if (!(e instanceof Refusal || e instanceof CheckpointRefused)) throw e;
    if (dropped.length > 0) e.message += `. ${droppedNote(dropped)}`;
    if (e instanceof OutsideStepScope && SCOPED_STEPS.has(step)) e.message += undoneText(putAwayTries({ step, key, root, path, ledger, branch }, e.paths));
    if (PUT_AWAY_WHEN_REFUSED.has(step)) e.message += undoneText(putAwayTries({ step, key, root, path, ledger, branch }, pathsOfArtifact(root, key)));
    noteRefusal({ step, key, root, path }, e.message, returnAmbiguity(root, key), e instanceof EnvBlocked);
    const noted = readLastRefusal(path, ledger.stage);
    const route = refusalRoute({ step, refused: noted?.count ?? 0, maxTries: STALL_AFTER });
    if (route === "leave-refused") return leaveRefusedRefactor({ step, key, root, path, branch, ledger }, e.message, noted?.ambiguity);
    if (noted?.key === key) e.message += progressLine(noted);
    throw e;
  }
}

// The paths of pb's own state a return listed as changed: pb drops them (checkpoint.mjs isStatePath) and says so.
function statePathsOfArtifact(root, key) {
  try {
    return statePathsListed(readArtifact(root, key)?.files_changed);
  } catch {
    return [];
  }
}

const withDropped = (done, dropped) => (dropped.length === 0 ? done : { ...done, dropped, note: [done.note, droppedNote(dropped)].filter(Boolean).join(". ") });

// The steps that write tests: every test file such a step lists as changed must parse before pb commits it, by its
// runner's parse_command, else by pb's own check (shared-node/parse-check.mjs). A file that does not parse refuses the
// try with its error and line, and the step tries again under its normal tries.
const PARSE_CHECKED_STEPS = new Set(["placeholders", "red", "green", "refactor-step"]);

async function assertTestFilesParse({ root, ledger, key }) {
  const config = readTestConfig(root, ledger.configHash);
  const isTest = isTestFileOf(config);
  const files = pathsOfArtifact(root, key).filter((file) => isTest(file) && existsSync(join(root, file)));
  if (files.length === 0) return;
  const { plans, own } = parsePlans(config, files);
  const problems = [];
  for (const plan of plans) {
    const run = await runPlan(plan, root);
    if (run.exitCode !== 0 || run.timedOut) problems.push({ file: plan.files.join(", "), message: run.timedOut ? `its parse_command ran past ${plan.timeoutMs / 1000}s` : `its parse_command (${plan.argv.slice(0, plan.argv.length - plan.files.length).join(" ")}) failed: ${run.excerpt.trim().slice(-400)}` });
  }
  const head = headOf(root);
  for (const file of own) {
    const problem = parseProblem({ path: file, before: fileAtCommit(root, head, file), now: readFileSync(join(root, file), "utf8") });
    if (problem !== null) problems.push({ file, ...problem });
  }
  if (problems.length > 0) throw new Refusal(parseRefusalText(problems));
}

// Steps with a place of their own (the test directory, a spike unit's working_directory): a file they list outside it can
// never be theirs to commit, so a refused try's such files are put away before the retry, which would stumble on them
// again. A refactor fixer is left out: its group has pb rollback.
const SCOPED_STEPS = new Set(["placeholders", "red", "spike-unit"]);

// Steps no retry of the stage builds on: the docs step runs once, at the stage's end. Its refused edits are put away (kept
// under a rollback ref) at once, so they never sit in the tree of the build a red suite sends the run back to, or of the
// stage's next attempt, where every commit would trip on them (live safety net, 2026-12-04).
const PUT_AWAY_WHEN_REFUSED = new Set(["docs"]);

// A refactoring step whose tries ended (the cap, or a repeat) is a tidy that did not work out, not a stop: its tries are put
// away (kept under a rollback ref), the step left as is with any blocker a doubt at the gate, and the run goes on.
function leaveRefusedRefactor(context, refusal, blocker = "") {
  const undone = putAwayTries(context);
  noteRefusal(context, null);
  const reason = `the refactor was refused with no progress, last: ${refusal}`.slice(0, REFUSAL_TEXT);
  const said = blocker === "" ? {} : { blocker };
  // The HEAD it was left at: the task's end judges the step again against HEAD (shared-node/stale-findings.mjs).
  const head = headOf(context.root);
  const done = noChange({ ...context, record: { leftAsIs: { refused: reason, ...said, ...undoneRecord(undone), ...(head === null ? {} : { head }) } } });
  return { ...done, leftAsIs: true, refused: reason, ...said, ...undoneRecord(undone) };
}

// A blocker a step names rides with its refusal, the doubt the human sees; named again, the step's tries end (repeatsLast).

// What a step's return says blocks it, or "" when it says nothing or cannot be read.
function returnAmbiguity(root, key) {
  try {
    return saidText(readReturnOf(root, key).ambiguity);
  } catch {
    return "";
  }
}

// How much of a refusal the stop keeps: enough to say what failed, bounded because the main context reads it.
const REFUSAL_TEXT = 600;

// ---------- advice: a check inside a step is feedback, never a stop ----------
// pb is strict at the edges (the build's end, the task's end, publish) and forgiving inside a step
// (docs/design/strict-at-the-edges.md). A check inside a step whose ground the end checks cover anyway (a test of the task
// broken by another step, a row named another way than its file spells it, a RED that also changed another test of the
// task) refuses the step's tries as feedback, so the next try fixes what it names; on the step's last try it is recorded
// in the ledger's advice and lets the step through. The full suite and the build's recheck at its end decide.

// Whether this checkpoint is its step's last try: the tries before it, of the same step and item, were refused.
function isLastTry(path, ledger, step, key) {
  const last = readLastRefusal(path, ledger.stage);
  return last?.step === step && last?.item === parseKey(key).item && last.count >= STALL_AFTER - 1;
}

// Feedback lets the step through on its last try, or on a try that would repeat it: a retry must bring something new.
function advise(context, text) {
  if (!context.lastTry && !repeatsLast(context, readLastRefusal(context.path, context.ledger.stage), text, "").repeat) throw new Refusal(text);
  note(context, text);
}

// What a step's check says without refusing it: kept in the ledger's advice, which the report shows.
function note({ path, step, key }, text) {
  updateLedger(path, (ledger) => ({ ...ledger, advice: [...(ledger.advice ?? []), { stage: ledger.stage.name, attempt: ledger.stage.attempt, step, item: parseKey(key).item, text: String(text).slice(0, REFUSAL_TEXT), seq: ledger.seq + 1 }] }));
}
// The stage's newest checkpoint refusal, beside the ledger so a refusal still leaves the ledger alone.
const lastRefusalPath = (ledgerPath) => join(dirname(ledgerPath), "last-refusal.json");

function readLastRefusal(ledgerPath, { name, attempt }) {
  try {
    const last = JSON.parse(readFileSync(lastRefusalPath(ledgerPath), "utf8"));
    return last?.stage === name && last?.attempt === attempt ? last : undefined;
  } catch {
    return undefined;
  }
}

// The futility rule, for every step (limits.mjs stallAfter): a refused try of the same step and item that names a blocker
// again, or is refused the same way while nothing that feeds the step changed (futile-rerun's inputs), brought nothing new.
// pb fixes its own seeing (runner, covering file, escaped name) before it refuses, so what reaches here is the step's own.
function repeatsLast({ step, key, root, ledger }, last, text, said) {
  const seen = JSON.stringify(readStageInputs(root, ledger.task));
  const same = last?.step === step && last?.item === parseKey(key).item;
  const blockedAgain = said !== "" && typeof last?.ambiguity === "string" && last.ambiguity !== "";
  return { same, seen, repeat: same && (blockedAgain || (last.summary === refusalSummary(text) && last.seen === seen)) };
}

// Counted per step and item, or cleared by an accepted step. A key no longer current, or a run already stopped, notes
// nothing: the stop it would explain is someone else's. said is the blocker the refused return named in ambiguity, or "".
// blocked: no new try can change the refusal (EnvBlocked), so it ends the step's tries as a repeat does.
function noteRefusal({ step, key, root, path }, text, said = "", blocked = false) {
  const ledger = readLedger(path);
  if (ledger.stop !== null || !isStageActive(ledger)) return;
  try {
    assertCurrentKey(step, key, ledger);
  } catch {
    return;
  }
  if (text === null) return rmSync(lastRefusalPath(path), { force: true });
  const last = readLastRefusal(path, ledger.stage);
  const { same, seen, repeat } = repeatsLast({ step, key, root, ledger }, last, text, said);
  // count: the step's tries in a row that made no progress; best: the fewest failing tests a try of it left. A try that
  // left fewer starts the count over, and one that repeats the last ends it; each says so to the stage (progressLine).
  const stall = stallAfter(same ? { stalled: last.count, best: last.best } : undefined, blocked ? null : failingCount(text), repeat || blocked);
  // The summary reads the whole text, since a run's failing tests come at the end of its output, past what text keeps.
  const record = { stage: ledger.stage.name, attempt: ledger.stage.attempt, step, item: parseKey(key).item, key, count: stall.stalled, best: stall.best, progressed: stall.progressed, ...(stall.repeated ? { repeated: true } : {}), ...(blocked ? { blocked: true } : {}), seen, text: text.slice(0, REFUSAL_TEXT), summary: refusalSummary(text), ...(said === "" ? {} : { ambiguity: said }) };
  writeFileSync(lastRefusalPath(path), `${JSON.stringify(record, null, 2)}\n`);
}

function assertNoArgs(args, verb) {
  if (args.length > 0) throw usageError(verb);
}

function assertStageActive(ledger, verb) {
  if (!isStageActive(ledger)) throw new Refusal(`no stage is active, so there is nothing to ${verb}`);
}

// Takes the stage from the ledger, because a model must not name what it is proving. A call on no active stage changes
// nothing, so that a runner orphaned by stage fail cannot halt the run. Missing evidence stops it, and stage fail clears that.
// The build stage first runs every test it closed again (tddRecheck): a failing one opens for its GREEN and the stage
// does not finish yet, so the workflow builds it and finishes again.
async function stageFinish(args) {
  assertNoArgs(args, "stage finish");
  const { root, path } = runLedgerPath();
  const active = readLedger(path);
  // A second finish of the stage that just finished says so and changes nothing: a stage whose runner relay came back
  // unreadable asks again rather than guess, and a stage that ended is not stopped for it.
  if (active.stage.status === "done" && active.stop === null) return { ok: true, finished: true, stage: active.stage.name, attempt: active.stage.attempt, already: true, report: reportPathOf(root) };
  if (isStageActive(active) && active.stop === null && active.stage.name === TDD_STAGE) {
    const rechecked = await recheckForFinish();
    if (rechecked.reopened.length > 0) return { ok: true, finished: false, stage: TDD_STAGE, reopened: rechecked.reopened, evidence: rechecked.evidence };
    const rebuild = testsToRebuild(root, path);
    if (rebuild.length > 0) return { ok: true, finished: false, stage: TDD_STAGE, rebuild };
    const mend = await redSuiteToMend(root, path);
    if (mend !== null) return { ok: true, finished: false, stage: TDD_STAGE, mend };
    const unmet = doneConditionsToMend(root, path);
    if (unmet !== null) return { ok: true, finished: false, stage: TDD_STAGE, mend: unmet };
    const gaps = await edgeGapsToBuild(root, path);
    if (gaps !== null) return { ok: true, finished: false, stage: TDD_STAGE, gaps: gaps.report, handed: gaps.ids };
  }
  const contract = loadStages(PLUGIN_ROOT);
  const artifactsDir = artifactsDirOf(root);
  if (isStageActive(active) && active.stop === null && active.stage.name === SCENARIOS_STAGE) setAsideUnfinishableFixes(root, path);
  const head = headOf(root);
  const headTree = treeOfCommit(root, head);
  let missing = null;
  let suiteRed = null;
  let finished;
  updateLedger(path, (ledger) => {
    assertStageActive(ledger, "finish");
    if (ledger.stop !== null) throw new Refusal(`the run has stopped: ${ledger.stop.reason}`);
    const { name, attempt } = ledger.stage;
    const problems = finishProblems(contract, ledger, artifactsDir, head, headTree);
    // A full suite that failed is no missing evidence: the stage's workflow sends the run back (pb stage back), or goes on
    // with it, the stage finishing on it (goesOn). No stop is set here, or the send-back would be refused.
    const suiteOnly = problems.length > 0 && problems.every((problem) => problem.startsWith("tests:full failed"));
    if (suiteOnly && !backOf(root, contract, artifactsDir, ledger).goesOn) {
      suiteRed = `the tests failed, so the stage cannot finish: ${problems.join("; ")}`;
      return ledger;
    }
    if (problems.length > 0 && !suiteOnly) {
      missing = `stage ${name} cannot finish at attempt ${attempt}: ${problems.join("; ")}`;
      return { ...ledger, stop: { reason: missing, seq: ledger.seq + 1, code: MISSING_ARTIFACT } };
    }
    const report = buildReport(ledger, artifactsDir);
    writeReport(reportPathOf(root), report);
    finished = { stage: name, attempt, agents: report.spend.agents };
    const retype = configRetype(artifactsDir, ledger.stage);
    const handedOn = name === SCENARIOS_STAGE ? scenariosHandedOn(artifactsDir, ledger) : null;
    const closed = closeStage(ledger, "done", report.spend, { ...(retype === null ? {} : { retypedTo: retype }), ...(handedOn === null ? {} : { handedOn }) });
    if (retype !== null) return { ...closed, taskType: retype };
    const resume = name === TDD_STAGE ? resumeOf(ledger) : null;
    if (resume !== null) return { ...closed, ...resume };
    // A task that states its type ran no classifier, whose return the tap would type the run from: intake types it here.
    const stated = name === "intake" ? statedTypeOf(contract, ledger) : null;
    if (stated !== null) return { ...closed, taskType: stated };
    if (!safetyNetStages(contract).includes(name)) return closed;
    return { ...closed, lenses: { ...closed.lenses, "safety-net": lensRecordOf(ledger, report) } };
  });
  if (missing !== null) throw new Refusal(`${missing}. The run stopped: pb stage fail clears it`);
  if (suiteRed !== null) throw new Refusal(suiteRed);
  return { ok: true, finished: true, ...finished, report: reportPathOf(root) };
}

// A scenarios fix the stage could not finish with is never what the stage ends on: the fix loop keeps none its own check
// refuses, and this catches a loop that kept one anyway. Each fix of this attempt
// above the newest version that can finish is set aside as pb rollback --artifact would, with a note, and that version is
// what the finish hands on. When no version can finish, nothing moves and the finish refuses as it would have.
function setAsideUnfinishableFixes(root, path) {
  const ledger = readLedger(path);
  const dir = artifactsDirOf(root);
  const problemOf = (key) => scenariosProblem(readReturn(dir, key), ledger.taskType);
  const versions = scenariosVersions(existsSync(dir) ? readdirSync(dir) : [], ledger);
  for (const key of fixesToSetAside(versions, ledger.stage.attempt, problemOf)) {
    const account = `pb set this fix aside as the stage finished, because the stage could not finish with it: ${problemOf(key)}. The version before it stands.`;
    appendRollbackNote(root, ledger.stage.name, noteNumberOf(readLedger(path), ledger.stage.name), key, account);
    rollbackArtifact(root, key);
    recordRollback(path, { key, kind: "artifact", ref: null, sha: null, base: null }, {});
  }
}

// A stage never ends with a change made during the run still uncommitted: pb task end would refuse the dirty tree, and
// the session would commit it by hand (Task 115d, 2026-12-01; a safety net's review fix, live). At a finish, one a step of
// this attempt listed is that step's work, which its own commit missed (a retry that dropped it from its list): pb commits
// it here. One no step listed, or any left by a stage that did not finish (a stop, a send-back), never lands in a commit:
// pb puts it away, kept under a rollback ref. The human's changes from before the run are never touched (tree.at). The
// full suite at the safety net's start judges what was committed.
async function settleUncommitted(root, path, { finished = true } = {}) {
  const { stage } = readLedger(path);
  const branch = currentBranch(root);
  const key = `${stage.name} attempt ${stage.attempt} ${finished ? "finish" : "end"}`;
  putAwayUnlisted({ root, path, key, branch });
  const claimed = [...uncommittedChanges(root, path, stage).claimed, ...currentOutputsLeft({ root, path, key, branch })];
  if (claimed.length === 0) return;
  try {
    if (!finished) throw new Refusal(`${plainName(stage.name) ?? stage.name} ended without finishing`);
    assertBranchNotProtected(loadGitConfigOrRefuse(root), root, branch, "commit");
    const head = headOf(root);
    const shown = claimed.length > 3 ? `${claimed.slice(0, 3).join(", ")} and ${claimed.length - 3} more` : claimed.join(", ");
    const { sha } = commitPaths(root, { paths: claimed, message: `chore: commit ${shown}, which ${plainName(stage.name)} left uncommitted`, branch, head });
    // A full suite on exactly the tree committed still stands for the new HEAD (fullRunStanding reads its tree).
    updateLedger(path, (current) => ({ ...current, commits: [...current.commits, sha] }));
  } catch (e) {
    if (!(e instanceof Refusal || e instanceof CheckpointRefused || e instanceof CheckpointStopped || e instanceof CommitHookRefused)) throw e;
    // A commit that could not land (a hook refused it): the change is put away like any other, so the stage still ends
    // clean, and the report shows where it is.
    const { ref } = rollbackUncommitted(root, { key, prefix: rollbackPrefix(branch, stage.name), paths: claimed });
    updateLedger(path, (current) => ({ ...current, leftovers: [...(current.leftovers ?? []), { stage: current.stage.name, attempt: current.stage.attempt, ref, paths: claimed, seq: current.seq + 1 }], advice: [...(current.advice ?? []), { stage: current.stage.name, attempt: current.stage.attempt, step: "finish", item: null, text: `pb could not commit ${claimed.join(", ")} as the stage ended, so it put ${claimed.length === 1 ? "it" : "them"} away at ${ref}: ${e.message}`.slice(0, REFUSAL_TEXT), seq: current.seq + 1 }] }));
  }
}

// One rule for every step's end, whatever ended it (a commit, a rollback, a skip, a finish, a stop, a send-back): the tree is
// left committed or restored, and the generated files rebuilt. Once the verb answered, a stage that no longer runs settles what
// its attempt left (settleUncommitted), and the generators rebuild what their checks find stale (rebuildStale), so the next
// step never trips on what this one left. pb's runner-return hook judges a build step through these same verbs. Never fails
// the verb: at worst the next attempt's start puts the tree away.
const STEP_END_VERBS = new Set(["checkpoint", "rollback", "tdd skip", "stage finish", "stage stop", "stage back"]);
async function endStep() {
  try {
    const root = findRunRoot(process.cwd());
    if (root === null || !inCodeRun(root)) return;
    const path = ledgerPathOf(root);
    const ledger = readLedger(path);
    if (!isStageActive(ledger) || ledger.stop !== null) await settleUncommitted(root, path, { finished: ledger.stage.status === "done" });
    rebuildStale(root);
  } catch {
    // The verb's own answer stands.
  }
}

// The generated files rebuilt from what is committed when their checks find them stale, and the rebuild recorded: before
// every full suite (fullSuiteFresh) and at every step's end (endStep).
const rebuildStale = (root) => recordRebuild(root, rebuildAfterTakeIn(root, unitForSuite(root), { settling: true }));

// A generator's outputs left alone in the tree at a stage's finish (putAwayUnlisted never puts them away on their own):
// they go into the stage's commit when every generator that writes them says, through its check, that they are current
// (its rebuild of what is committed); otherwise they are put away as any unlisted change. Returns the paths to commit.
function currentOutputsLeft({ root, path, key, branch }) {
  const left = unlistedChanges(root, path);
  if (left.length === 0) return [];
  if (outputsCurrent(root, left)) return left;
  const { stage } = readLedger(path);
  const { ref } = rollbackUncommitted(root, { key, prefix: rollbackPrefix(branch ?? currentBranch(root), stage.name), paths: left });
  updateLedger(path, (ledger) => ({ ...ledger, leftovers: [...(ledger.leftovers ?? []), { stage: ledger.stage.name, attempt: ledger.stage.attempt, ref, paths: left, seq: ledger.seq + 1 }] }));
  return [];
}

// Whether paths are a generator's outputs alone (git-config.json "generated") that every generator writing them says are
// current, by its check: its rebuild of what is committed. A generator with no check cannot say so.
function outputsCurrent(root, paths) {
  const generators = declaredGenerators(root);
  if (paths.length === 0 || !paths.every(isGeneratedOf(generators))) return false;
  const writers = generators.filter(({ outputs }) => paths.some(isGeneratedOf([{ outputs }])));
  return writers.every(({ check }) => check !== null && spawnSync(check[0], check.slice(1), { cwd: unitGitCwd(root), stdio: "ignore", timeout: GENERATOR_TIMEOUT_MS }).status === 0);
}

// What a run that ends or is parked left uncommitted, less a generator's current outputs, which pb commits instead of
// putting away (outputsCurrent): parked or ended, the branch keeps outputs that match its sources. The repo's hooks and
// signing run; a commit they refuse leaves the outputs with the rest, to be put away. { left, sha }: what is still to put
// away, and the commit, recorded as the run's (sha null with none).
function withCurrentOutputsCommitted(root, leftovers) {
  const none = { left: leftovers, sha: null };
  if (!outputsCurrent(root, leftovers)) return none;
  const shown = leftovers.length > 3 ? `${leftovers.slice(0, 3).join(", ")} and ${leftovers.length - 3} more` : leftovers.join(", ");
  try {
    stageToCommit(root, leftovers, "");
  } catch {
    return none;
  }
  if (spawnSync("git", ["commit", "-q", "-m", `chore: rebuild ${shown}`, "--", ...leftovers], { cwd: unitGitCwd(root), stdio: "ignore" }).status !== 0) {
    spawnSync("git", ["reset", "-q", "--", ...leftovers], { cwd: unitGitCwd(root), stdio: "ignore" });
    return none;
  }
  const sha = headOf(root);
  if (existsSync(ledgerPathOf(root))) updateLedger(ledgerPathOf(root), (ledger) => ({ ...ledger, commits: [...ledger.commits, sha] }));
  return { left: [], sha };
}

// The type a code-config return re-routed its task to, or null: a config step that found the task is no config change
// names the type it is, and the run goes on as that type.
function configRetype(artifactsDir, { name, attempt }) {
  if (name !== "code-config") return null;
  const type = readReturn(artifactsDir, buildKey({ stage: name, role: "apply-config-change", item: null, round: 1, attempt }))?.retype;
  return isRetype(type) ? type : null;
}

// A stage's script stops a run this way, because it has no shell of its own. The first stop stands: it says why.
function stageStop(args) {
  if (args.length !== 1 || !Object.hasOwn(STAGE_STOP_REASONS, args[0])) throw usageError("stage stop");
  const code = args[0];
  const reason = STAGE_STOP_REASONS[code];
  let stop;
  const { root, path } = runLedgerPath();
  updateLedger(path, (ledger) => {
    assertStageActive(ledger, "stop");
    stop = ledger.stop ?? { reason, seq: ledger.seq + 1, code, ...(code === "step-failed" ? stepFailedWhy(readLastRefusal(path, ledger.stage)) : {}), ...(code === "tests-red" ? testsRedWhy(root, ledger) : {}) };
    return { ...ledger, stop };
  });
  return { ok: true, stop };
}

// A stage handed what its upstream stage should never have passed (scenarios with no test case, say) sends the run back
// to rerun that stage: the stage's own attempt is void, the upstream stage runs again past its last attempt, and its gate
// comes due again. Once the send-backs stall (limits.mjs), a red suite the build left is the human's (tests-red); anything
// else goes on, with the problem a doubt at G:publish. A red suite no build before this stage left (a base take-in, say)
// is a bug to mend first (mendFirst), and once those mends stall the stage goes on with it, a doubt at G:publish.
function stageBack(args) {
  assertNoArgs(args, "stage back");
  const { root, path } = runLedgerPath();
  const mended = ownRedAtStart(root, path);
  if (mended !== null) return mended;
  const redWords = redCheckWords(root, readLedger(path));
  const contract = loadStages(PLUGIN_ROOT);
  const artifactsDir = artifactsDirOf(root);
  let back;
  updateLedger(path, (ledger) => {
    assertStageActive(ledger, "send back");
    if (ledger.stop !== null) throw new Refusal(`the run has stopped: ${ledger.stop.reason}`);
    const { upstream, problem, red, goesOn, edgeFacts } = backOf(root, contract, artifactsDir, ledger);
    const from = ledger.stage.name;
    if (problem === null) {
      if (red === null) throw new Refusal(`what ${from} was handed is usable, so there is nothing to send back`);
      const named = `the full suite fails at the ${plainName(from) ?? from}, and no build before it left it red`;
      const ids = failingTestIds(countedFailures(ledger.tests.full));
      // A Mend's red that names no failing test (a type check, a lint) has nothing a build could write a failing test for:
      // its fixer had its turn (ownRedAtStart), so the stage goes on with it, as with mends that stalled.
      const untestable = isMendRun(ledger) && ids.length === 0;
      const after = untestable ? "after pb's fixer could not turn it green, and no failing test names it for a build to write" : "after pb's mends of it stopped making progress";
      const failing = ids.join(", ") || redChecks(countedFailures(ledger.tests.full)).map(({ command }) => `\`${command}\``).join(", ") || "a runner fails";
      back = goesOn || untestable ? { from, goOn: true, problem: `${named}: ${failing}, ${after}` } : { from, to: "intake", problem: named };
      return goesOn || untestable ? ledger : mendFirst(contract, artifactsDir, ledger, red);
    }
    // Behaviour handed back to the build, with the suite green: gaps go to it while its send-backs make progress; once they
    // stall, the send-back is refused and the stage goes on, and the task's end leaves each gap to the human at G:publish
    // (assertEdgeGapsBuilt). Never a stop.
    const gaps = upstream === TDD_STAGE && suiteRedProblem({ ledger }) === null ? pendingEdgeGaps(edgeFacts) : [];
    // What the send-back leaves open, so a stage that made progress since its last send-back gets another (limits.mjs).
    const open = gaps.length > 0 ? gaps.length : failingOf(ledger, from);
    if (!sendBackMayGo(sentBackSeries(ledger), open)) {
      if (gaps.length > 0) throw new Refusal(`${GAPS_SPENT}, so nothing goes back to it: pb task end leaves ${gaps.map(({ id }) => id).join(", ")} to the human, a doubt G:publish asks. Go on with the stage`);
      // A suite the build left red with its send-backs stalled is the human's to judge at the edge (tests-red). Anything
      // else pb cannot use is pb's own limit: the stage goes on, and the human sees the problem at G:publish.
      if (!Object.hasOwn(SUITE_SENT_BACK_OPTIONS, upstream)) {
        back = { from, goOn: true, problem: `what ${plainName(upstream) ?? upstream} handed on still had a problem after its send-backs stopped making progress: ${problem}` };
        return ledger;
      }
      // The stop and the send-back it stalled on keep the inputs: a rerun on them is futile, and a run on changed inputs
      // starts a fresh series of send-backs (sentBackSeries).
      const words = sentBackWords(upstream, problem, redWords);
      const inputs = readStageInputs(root, ledger.task);
      const stop = { reason: `tests-red: ${words.why}`, seq: ledger.seq + 1, code: "tests-red", ...words, inputs };
      back = { from, to: upstream, problem, stop };
      const sentBack = (ledger.sentBack ?? []).map((entry, i, all) => (i === all.length - 1 ? { ...entry, stalledOn: inputs } : entry));
      return { ...ledger, stop, ...(sentBack.length === 0 ? {} : { sentBack }) };
    }
    const closed = closeStage(ledger, FAILED_STATUS, unknownSpend(returnsAt(artifactsDir, ledger.stage).length));
    const gates = gatesFor(contract, ledger.taskType).filter(({ stage }) => stage === upstream).map(({ name }) => name);
    const kept = Object.fromEntries(Object.entries(closed.gates).filter(([name]) => !gates.includes(name)));
    const sent = withStageStatus({ ...closed, gates: kept, sentBack: [...(ledger.sentBack ?? []), { from, to: upstream, seq: ledger.seq + 1, ...(open === null ? {} : { open }) }] }, upstream, REDO_STATUS);
    back = { from, to: upstream, problem, nextAttempt: nextAttempt(sent, upstream) };
    return sent;
  });
  // pb's own limit is never a stop: the stage goes on, the problem a doubt at G:publish.
  if (back.goOn === true) doubtAtPublish(root, readLedger(path).task, plainName(back.from) ?? back.from, `${back.problem}. pb went on with the task. Ship it as it is?`);
  return { ok: true, ...back };
}

// What pb stage back reads: the stage before this one and the problem it handed on, else this attempt's red run (red: how
// many fail, null when green) and whether its mends stalled, so the stage goes on and finishes on it (goesOn).
function backOf(root, contract, artifactsDir, ledger) {
  const { stages } = graphFor(contract, ledger.taskType);
  const upstream = stages[stages.indexOf(ledger.stage.name) - 1];
  const edgeFacts = edgeGapFacts(root, ledger);
  const problem = upstream === undefined ? null : handoffProblem(upstream, artifactsDir, ledger, edgeFacts);
  const red = problem === null ? failingOf(ledger, ledger.stage.name) : null;
  return { upstream, problem, red, goesOn: red !== null && !sendBackMayGo(sentBackSeries(ledger), red), edgeFacts };
}

// The send-backs that count toward the stall now: all of them, or only those after the last one the series stalled on
// (stalledOn) when this stage started on other inputs (futile-rerun.mjs inputsChanged). A run a human answer or new
// guidance fed is never stopped at once by the old count.
function sentBackSeries(ledger) {
  const all = ledger.sentBack ?? [];
  const at = all.findLastIndex((entry) => entry.stalledOn !== undefined);
  return at >= 0 && inputsChanged(all[at].stalledOn, ledger.stage?.inputs) ? all.slice(at + 1) : all;
}

// The run sent to intake as a bug fix (stated, so intake classifies nothing) naming the failing tests by id, this stage's
// attempt void, the bug-fix route's stages and gates due again, and the task to resume (resumeOf) kept on the send-back.
const MEND_TYPE = "bug_fix";
function mendFirst(contract, artifactsDir, ledger, open) {
  const from = ledger.stage.name;
  const closed = closeStage(ledger, FAILED_STATUS, unknownSpend(returnsAt(artifactsDir, ledger.stage).length));
  const redone = graphFor(contract, MEND_TYPE).stages.filter((name) => name !== from && closed.stages.some((entry) => entry.name === name)).reduce((current, name) => withStageStatus(current, name, REDO_STATUS), closed);
  const due = gatesFor(contract, MEND_TYPE).map(({ name }) => name);
  const handed = failingBlock(failingTestIds(countedFailures(ledger.tests.full)));
  const task = `${String(ledger.task ?? "").trimEnd()}\n\n${pbTypeLine(MEND_TYPE, `the full suite fails at the ${plainName(from) ?? from}: make it pass, and the task goes on from there`)}${handed === "" ? "" : `\n\n${handed}`}`;
  return { ...redone, gates: Object.fromEntries(Object.entries(redone.gates).filter(([name]) => !due.includes(name))), task, taskType: null, sentBack: [...(ledger.sentBack ?? []), { from, to: "intake", seq: ledger.seq + 1, open, resume: { taskType: ledger.taskType, task: String(ledger.task ?? "") } }] };
}

// ---------- a check red at a stage's start (shared-node/check-red.mjs) ----------
// pb's own commit that leaves a check red (the tests, a type check, a lint, a format or a build check) is never the
// human's problem first. Live: a review fix broke a test fixture's types; the next safety-net start stopped on it, ran
// three times the same way, and asked the human "the build left a test failing".

// The checks this attempt's full run found red at the safety net's start (what the baseline excused left out), or null:
// no red full run of this attempt, or one that only shrank.
function startRedChecks(ledger) {
  if (ledger.stop !== null || !isStageActive(ledger) || ledger.stage.name !== SAFETY_NET_STAGE || suiteRedProblem({ ledger }) === null) return null;
  const checks = redChecks(countedFailures(ledger.tests.full));
  return checks.length === 0 ? null : checks;
}

// The commits since every red check last passed (checkRed.greenAt), oldest first, or null when pb has no record of one
// passing on HEAD's line.
function commitsSinceGreen(root, ledger, checks) {
  const greenAt = ledger.checkRed?.greenAt ?? {};
  const heads = [...new Set(checks.map(({ key }) => greenAt[key]))];
  if (heads.some((head) => typeof head !== "string")) return null;
  let widest = null;
  for (const head of heads) {
    if (tryGit(root, ["merge-base", "--is-ancestor", head, "HEAD"]) === null) return null;
    const log = tryGit(root, ["log", "--reverse", "--format=%H%x09%s", `${head}..HEAD`]);
    if (log === null) return null;
    const commits = log.split("\n").filter(Boolean).map((line) => ({ sha: line.slice(0, line.indexOf("\t")), subject: line.slice(line.indexOf("\t") + 1) }));
    if (widest === null || commits.length > widest.length) widest = commits;
  }
  return widest;
}

const causeOf = (root, ledger, checks) => redCause({ since: commitsSinceGreen(root, ledger, checks), pbCommits: ledger.commits ?? [], checkpoints: ledger.checkpoints ?? [] });

// What a park on the checks red at the start says of them (checkRedText), or null with none.
function redCheckWords(root, ledger) {
  const checks = startRedChecks(ledger);
  return checks === null ? null : checkRedText({ checks, cause: causeOf(root, ledger, checks) });
}

const withRedStart = (ledger, start) => ({ ...ledger, checkRed: { ...ledger.checkRed, starts: [...(ledger.checkRed?.starts ?? []), start] } });
// Where each check last passed, from a run that passed it at head (whole: a full or baseline run; else a step's narrow run).
const withGreenAt = (ledger, runs, head, whole) => (typeof head === "string" ? { ...ledger, checkRed: { ...ledger.checkRed, greenAt: withGreenChecks(ledger.checkRed?.greenAt, runs, head, { whole }) } } : ledger);

// What a park on red runs says of them (checkRedText), as a sentence to add: "" with none.
function redRunsWords(root, ledger, runs) {
  const checks = redChecks(runs);
  return checks.length === 0 ? "" : ` ${checkRedText({ checks, cause: causeOf(root, ledger, checks) })}`;
}

// A stage's own tests-red stop names what is red: this attempt's red full run, else the red run of its last step.
function testsRedWhy(root, ledger) {
  const { name, attempt } = ledger.stage;
  const full = ledger.tests?.full;
  const record = suiteRed(full) && full.stage === name && full.attempt === attempt ? full : suiteRed(ledger.tests?.checkpoint) ? ledger.tests.checkpoint : null;
  const words = record === null ? "" : redRunsWords(root, ledger, countedFailures(record)).trim();
  return words === "" ? {} : { why: `${plainName(name) ?? name}: the tests were not green`, detail: words, output: failedRunsText(countedFailures(record)).slice(-4000) };
}

// A check red at the safety net's start, before pb sends the run back to the build: pb's own commit is mended first
// (mendChoice: a revert of a lone review fix at HEAD, else a fixer handed the error, as the stage's first work). The same
// red at the same HEAD as an earlier start is not mended the same way again (futile-rerun), and a commit that is not pb's
// own, or one pb cannot name, goes on as before: the build is sent back to mend it, never a stop. A Mend has no build to
// send back to and no behaviour to test first, so its red goes to the fixer whatever commit caused it (isMendRun).
// Returns what pb stage back prints, or null to go on as before.
function ownRedAtStart(root, path) {
  const ledger = readLedger(path);
  const checks = startRedChecks(ledger);
  if (checks === null) return null;
  const { name, attempt } = ledger.stage;
  const head = headOf(root);
  const start = { stage: name, attempt, head, signature: redSignature(checks) };
  const cause = causeOf(root, ledger, checks);
  const text = checkRedText({ checks, cause });
  const output = failedRunsText(countedFailures(ledger.tests.full)).slice(-4000);
  const choice = sameRedStart(ledger.checkRed?.starts, start) ? "build" : mendChoice({ cause, head, mend: isMendRun(ledger) });
  updateLedger(path, (current) => withRedStart(current, start));
  if (choice === "build") return null;
  if (choice === "revert") {
    const reverted = revertOwnCommit(root, path, { cause, start, text });
    if (reverted !== null) return reverted;
  }
  return { ok: true, route: "fix-first", checks: checks.map(({ command }) => command), why: text, output };
}

// Reverts pb's own review fix (a new commit, so the repo's hooks and signing run), recorded as rolled back. Returns null
// when git cannot revert it cleanly: the fixer takes it instead.
function revertOwnCommit(root, path, { cause, start, text }) {
  const { sha, key } = cause.commit;
  assertBranchNotProtected(loadGitConfigOrRefuse(root), root, currentBranch(root), "roll back");
  if (spawnSync("git", ["revert", "--no-edit", sha], { cwd: unitGitCwd(root), stdio: "ignore" }).status !== 0) {
    spawnSync("git", ["revert", "--abort"], { cwd: unitGitCwd(root), stdio: "ignore" });
    return null;
  }
  const base = headOf(root);
  updateLedger(path, (ledger) => {
    const rollbacks = [...(ledger.fixes?.rollbacks ?? []), { key, kind: "check-red", ref: null, sha, base }];
    return { ...ledger, commits: [...ledger.commits, base], fixes: { ...ledger.fixes, rollbacks } };
  });
  return { ok: true, route: "reverted", commit: sha, revert: base, why: text };
}

// What the stop says when a stage sent back already ran again and still made nothing the next stage can use: it names that stage.
// redWords: what checkRedText says of the checks red at the start (the check, its error, the commit), or null.
function sentBackWords(stage, problem, redWords = null) {
  const why = `${plainName(stage)}: ${problem}`;
  if (Object.hasOwn(SUITE_SENT_BACK_OPTIONS, stage)) {
    const detail = `The ${plainName(stage)} step was sent back until that stopped making progress, ran again and ended on a green full suite, and ${problem} again: something after it broke the suite, or a test passes only some of the time.${redWords === null ? "" : ` ${redWords}`}`;
    return { why, detail, options: SUITE_SENT_BACK_OPTIONS[stage] };
  }
  const detail = `The ${plainName(stage)} step was sent back until that stopped making progress, and ${problem.replace(/^the /, "its ")} again.`;
  const options = ["Tell the session what the task needs (a case to test, or that it needs no new test), and it reruns the stage. pb stage fail clears the stop."];
  return { why, detail, options };
}

// The one way on every red-suite stop names (the stage's own, a stalled send-back, the end-of-build recheck, the same failures
// after a mend): in auto mode the route reruns it while that makes progress, then sets the unit aside with its green part
// kept, and the plan goes on (principle 4); a human reads the runs.
const SUITE_RED_OPTION = "Read the failing runs in /pb-report and tell the session what to change, or which test is wrong. pb stage fail clears the stop and the stage runs again, keeping every test that passes.";
const SUITE_SENT_BACK_OPTIONS = { "code-tdd": [SUITE_RED_OPTION] };

const TEST_MAY_BE_WRONG = /^test \S+ is not GREEN, and the test may be wrong/;

const STEP_NAMES = { red: "RED", green: "GREEN", placeholders: "the test list", fix: "the fix", cut: "taking out a cut test" };
const timesText = (count) => (count === 1 ? "once" : `${count} times`);

// What a step-failed stop can say from the CLI's own record: the step whose tries ran out and its last refusal. With no
// refusal recorded, the step's agent or runner never came back with anything the CLI could judge.
function stepFailedWhy(last) {
  const options = [
    "Read the refusal: it names what the step got wrong. Tell the session what to change, or that the step cannot be done as asked, and it reruns the stage, which keeps every test already done.",
  ];
  if (last === undefined) {
    return { why: "a step came back with nothing usable", detail: "An agent or a test runner of the stage came back with nothing the CLI could judge, on every try. Its transcript is in /pb-report.", options };
  }
  const stepName = STEP_NAMES[last.step] ?? last.step;
  const subject = last.item === null ? stepName : `${stepName} for ${last.item}`;
  const summary = typeof last.summary === "string" ? last.summary : refusalSummary(last.text);
  // The stage the step belongs to leads, so the stop names where the run failed, not only the step.
  const where = typeof last.stage === "string" ? `${plainName(last.stage)}: ` : "";
  if (last.step === "green" && TEST_MAY_BE_WRONG.test(last.text ?? "")) {
    const mayBeWrong = [
      "Read the test and the output: the test likely fails before the code it checks runs (its setup, a place pb refuses, a fixture). Tell the session how the test should set up its case, or cut the test, and it reruns the stage, which keeps every test already done.",
    ];
    return { why: `${where}${subject}: the test may be wrong`, detail: `${subject} was sent back to RED once, rewritten, and still cannot pass at GREEN, so the stage stopped. The last refusal: ${summary}`, options: mayBeWrong, output: last.text };
  }
  return { why: `${where}${subject} was refused ${timesText(last.count)}`, detail: `${subject} was refused ${timesText(last.count)}, so the stage stopped. The last refusal: ${summary}`, options, output: last.text };
}

const artifactPath = (pbKey) => (pbKey === null ? null : `.pairingbuddy/run/task/artifacts/${pbKey}.json`);

const doneAt = ({ perTest = {} }, step) => Object.keys(perTest).filter((id) => perTest[id][step]?.done);

// What the tdd stage cannot see for itself: its inputs and how far tests{} got. A wrong relay of this costs a refusal
// or a stop, since RED, GREEN and stage finish each read the ledger again. It reads the pinned test config, so a changed
// config hash refuses here just as RED and GREEN do.
function tddState(args) {
  if (args.length > 0) throw usageError("tdd state");
  const { root, path } = runLedgerPath();
  let ledger = readLedger(path);
  assertStageActive(ledger, "report on");
  const artifactsDir = artifactsDirOf(root);
  // The scenarios the build writes tests from are the ones the scenarios stage handed on, which G:scenarios passed.
  const scenarios = scenariosKey(artifactsDir, ledger);
  if (scenarios === null) throw new Refusal("no scenarios return stands, so there is nothing to write tests from");
  const healed = ledger.stop === null ? healBuildRecords(root, path) : [];
  if (healed.length > 0) ledger = readLedger(path);
  ledger = cutOffTaskTests(root, path, ledger);
  // Scenarios the tests step cannot start from send the run back to the scenarios stage (pb stage back), once.
  const problem = handoffProblem("code-scenarios", artifactsDir, ledger);
  // A cut test whose code is still in its file needs the placeholders step to take it out, so no list is carried past it.
  const cutPresent = cutTestRows(root, ledger);
  const carry = cutPresent.length > 0 ? null : carriedList(root, ledger);
  const failing = handedFailing(root, ledger);
  readTestConfig(root, ledger.configHash);
  // The task's final checks with their newest results: the coverage check names one for a case a full-env test covers.
  const finalChecks = finalCheckResults(ledger).map(({ id, result }) => ({ id, result }));
  return { ok: true, ...(problem === null ? {} : { sendBack: problem }), ...(finalChecks.length === 0 ? {} : { finalChecks }), ...(carry === null ? {} : { carry }), ...(recheckFirst(ledger, carry) ? { recheckFirst: true } : {}), ...(healed.length === 0 ? {} : { healed }), ...(failing.length === 0 ? {} : { failing }), scenarios: artifactPath(scenarios), tests: artifactPath(newestReturn(artifactsDir, TESTS_ROLE)), red: doneAt(ledger.tests, "red"), green: doneAt(ledger.tests, "green"), covered: doneAt(ledger.tests, "covered"), cut: cutIdsOf(ledger), cutPresent };
}

// The build's returns of one role from earlier passes, newest first.
function earlierReturns(root, ledger, role) {
  const dir = artifactsDirOf(root);
  return readdirSync(dir)
    .map((file) => ({ file: join(dir, file), key: returnFileKey(file) }))
    .filter(({ key }) => key?.stage === TDD_STAGE && key.role === role && key.item === null && key.attempt < ledger.stage.attempt)
    .sort((a, b) => b.key.attempt - a.key.attempt || b.key.round - a.key.round);
}

// The newest test list an earlier pass of this build had accepted, when this pass has none of its own yet: { file, stage },
// or null. An earlier attempt's list stands as the build's list, as taskTestRows reads it: its records are what carried over.
function earlierTestsList(root, ledger) {
  if (ledger.stage.name !== TDD_STAGE) return null;
  if (readdirSync(artifactsDirOf(root)).some((file) => { const key = returnFileKey(file); return key?.stage === TDD_STAGE && key.role === TESTS_ROLE && key.item === null && key.attempt === ledger.stage.attempt; })) return null;
  const accepted = new Set((ledger.checkpoints ?? []).filter(({ step }) => step === "placeholders").map(({ key }) => key));
  const earlier = earlierReturns(root, ledger, TESTS_ROLE).find(({ file }) => accepted.has(basename(file, ".json")));
  return earlier === undefined ? null : { file: earlier.file, stage: { name: TDD_STAGE, attempt: earlier.key.attempt } };
}

// The coverage check runs once per task: an earlier pass's newest check that found no gap stands for the list it carries,
// copied under this pass's key as the evidence its finish reads. Returns whether it was carried.
// A pass a later stage sent back carries it even with gaps left: the earlier pass already worked them until its rounds
// stalled, and the send-back names what this pass builds (its failing tests, its edge gaps). Live (2026-12-25): a re-run
// for one missing test ran the whole coverage loop again and planted the first pass's unbuilt cases once more.
function carryCoverage(root, ledger) {
  const [newest] = earlierReturns(root, ledger, COVERAGE_ROLE);
  const pbKey = `${TDD_STAGE}.${COVERAGE_ROLE}.-.r1.a${ledger.stage.attempt}`;
  const target = join(artifactsDirOf(root), `${pbKey}.json`);
  const sentBack = (ledger.sentBack ?? []).some(({ to }) => to === TDD_STAGE);
  try {
    const check = newest === undefined ? null : JSON.parse(readFileSync(newest.file, "utf8"));
    if (!Array.isArray(check?.gaps) || (check.gaps.length > 0 && !sentBack) || existsSync(target)) return false;
    writeJsonAtomic(target, { ...check, pb_key: pbKey });
    return true;
  } catch {
    return false;
  }
}

// The ids pb tdd carry would carry over: the list an earlier pass accepted (shared-node/build-pass.mjs), so a pass that
// starts again on the same branch asks no agent to write its tests again and builds only the tests not yet built. pb's own
// build, Rework 3 in T11w (2026-12-14): asked for placeholders again, an agent stubbed 29 finished tests; a 3.5-hour task
// restarted 7 times walked 15 built tests RED to GREEN again.
function carriedList(root, ledger) {
  const earlier = earlierTestsList(root, ledger);
  if (earlier === null) return null;
  let rows;
  try {
    rows = taskTestRows(readTestConfig(root, ledger.configHash), artifactsDirOf(root), ledger, earlier.stage);
  } catch (e) {
    if (e instanceof TestRunRefused || e instanceof ConfigHashChanged) return null;
    throw e;
  }
  return carriedTests({ rows, cut: cutIdsOf(ledger) });
}

// pb tdd carry <key>: the earlier pass's accepted test list becomes this pass's, under the key the stage gives, as the
// placeholders step's return would. Refused when this pass already has a list, or no earlier one was accepted.
function tddCarry(args) {
  if (args.length !== 1 || !isKey(args[0])) throw usageError("tdd carry");
  const [pbKey] = args;
  const { root, path } = runLedgerPath();
  const ledger = readLedger(path);
  assertStageActive(ledger, "carry the tests of");
  if (ledger.stop !== null) throw new Refusal(`the run has stopped: ${ledger.stop.reason}`);
  const key = parseKey(pbKey);
  if (key.stage !== ledger.stage.name || key.attempt !== ledger.stage.attempt || key.role !== TESTS_ROLE || key.item !== null) throw new Refusal(`${pbKey} is not a test list key of ${ledger.stage.name} attempt ${ledger.stage.attempt}`);
  const ids = carriedList(root, ledger);
  if (ids === null) throw new Refusal("there is no earlier test list pb accepted, or this pass already has one, so nothing was carried: write the test list with the placeholders step");
  const earlier = earlierTestsList(root, ledger);
  const target = join(artifactsDirOf(root), `${pbKey}.json`);
  if (existsSync(target)) throw new Refusal(`${pbKey} already exists`);
  const source = JSON.parse(readFileSync(earlier.file, "utf8"));
  const from = basename(earlier.file, ".json");
  writeJsonAtomic(target, { ...source, pb_key: pbKey, ambiguity: "", files_changed: [], carried_from: from });
  // A carried list passes the checks any list passes, or it is not carried and the placeholders step writes one.
  try {
    assertListStands({ step: "placeholders", key: pbKey, root, path, ledger, lastTry: false });
  } catch (e) {
    rmSync(target, { force: true });
    throw e;
  }
  // The pass's placeholders step, done with no change: the evidence the build's finish reads.
  noChange({ step: "placeholders", key: pbKey, path, record: { carriedFrom: from } });
  return { ok: true, carried: ids, from, ...(carryCoverage(root, ledger) ? { coverageCarried: true } : {}) };
}

// Before the build stage ends, every test it closed runs again: a step after a test's GREEN (a RED that rewrote a shared
// fixture, say) can have broken it, and the build must not end red. A failing test opens again for its GREEN, keeping
// its RED (a covered test stands on its passed run as its RED), while the rechecks make progress (limits.mjs): once they
// stall the run stops, as reopening did not help, and pb has nothing else to try.
async function tddRecheck(args) {
  assertNoArgs(args, "tdd recheck");
  const { root, path } = runLedgerPath();
  const before = readLedger(path);
  assertStageActive(before, "recheck");
  if (before.stop !== null) throw new Refusal(`the run has stopped: ${before.stop.reason}`);
  // The tests already done run again only on a tree with nothing in it no step of this attempt listed: such a change is
  // put away first, so no test passes on it.
  putAwayUnlisted({ root, path, key: `${before.stage.name} attempt ${before.stage.attempt} recheck`, branch: currentBranch(root) });
  const dropped = healBuildRecords(root, path);
  const ledger = readLedger(path);
  const config = readTestConfig(root, ledger.configHash);
  const rows = taskTestRows(config, artifactsDirOf(root), ledger);
  const run = await runClosedTests({ root, path, ledger }, config, rows, "recheck");
  const { text } = run;
  // A failing test that is a placeholder again cannot be mended by its GREEN: it goes back to its RED.
  const stubs = backToRed(root, path, rows, recheckRoutes({ failing: run.failing, isStub: (id) => isStubAgain(root, ledger, rows, id) }).rebuild);
  const failing = run.failing.filter((id) => !stubs.some((stub) => stub.id === id));
  if (stubs.length > 0) dropped.push(...stubs);
  if (failing.length === 0) {
    // With no closed test there was no run: the attempt still counts as checked, so pb tdd state stops asking.
    updateLedger(path, (current) => (current.tests?.recheck?.attempt === current.stage.attempt && current.tests.recheck.stage === current.stage.name ? current : { ...current, tests: { ...current.tests, recheck: { stage: current.stage.name, attempt: current.stage.attempt, passed: true, runs: [] } } }));
    return { ok: true, reopened: [], ...(dropped.length === 0 ? {} : { rebuild: dropped }) };
  }
  const { name, attempt } = ledger.stage;
  const rechecks = withTry(ledger.tests?.rechecks, failing.length);
  if (stalled(rechecks)) {
    const words = recheckWords(failing, text, "opening them again stopped making progress");
    updateLedger(path, (current) => ({ ...current, stop: { reason: `tests-red: ${words.detail}`, seq: current.seq + 1, code: "tests-red", ...words } }));
    throw new Refusal(`the run stopped: ${words.detail}`);
  }
  updateLedger(path, (current) => {
    const seq = current.seq + 1;
    const perTest = Object.fromEntries(failing.map((id) => [id, reopenedRecord(perTestOf(current, id), { stage: name, attempt, seq })]));
    return { ...current, tests: { ...current.tests, perTest: { ...current.tests.perTest, ...perTest }, rechecks } };
  });
  return { ok: true, reopened: failing, evidence: text, ...(dropped.length === 0 ? {} : { rebuild: dropped }) };
}

// Whether a closed test's row is back at its placeholder: its file last changed by a placeholders step.
function isStubAgain(root, ledger, rows, id) {
  const row = rows.find(({ test_id: rowId }) => rowId === id);
  return row !== undefined && !isExistingRow(row) && (stillPlaceholder(root, ledger, row) || placeholderReason(fileTextOrNull(root, row.test_file), row.test_function) !== null);
}

// Drops the cycle records of tests that are placeholders again, so each goes back to its RED, and names them as
// tests.healed does. Returns [{ id, why }].
function backToRed(root, path, rows, ids) {
  if (ids.length === 0) return [];
  const why = "its test is a placeholder again, so it goes back to its RED: GREEN cannot write a test";
  updateLedger(path, (current) => {
    const seq = current.seq + 1;
    let next = current;
    for (const id of ids) next = withPerTest(next, id, backToRedRecord(perTestOf(next, id)));
    return { ...next, tests: { ...next.tests, healed: [...(current.tests?.healed ?? []), ...ids.map((id) => ({ id, why, dropped: CYCLE_STEPS, stage: current.stage.name, attempt: current.stage.attempt, seq }))] } };
  });
  return ids.map((id) => ({ id, why }));
}

// A test whose RED or GREEN ran out of tries is left for the build's end, not stopped on: a check inside a step is never
// a stop (docs/design/strict-at-the-edges.md). Its tries' changes are put away (kept under a rollback ref), the last
// refusal is kept as advice, and the build goes on to its next test. Its finish sends every test not closed back to its
// RED and GREEN once more (testsToRebuild); still not closed there, the human decides (tests-not-built).
function tddSkip(args) {
  if (args.length !== 1 || !KEY_TOKEN.test(args[0])) throw usageError("tdd skip");
  const [id] = args;
  const { root, path } = runLedgerPath();
  const ledger = readLedger(path);
  assertStageActive(ledger, "skip a test of");
  if (ledger.stage.name !== TDD_STAGE) throw new Refusal(`pb tdd skip is for the build's tests, and the active stage is ${ledger.stage.name}`);
  if (ledger.stop !== null) throw new Refusal(`the run has stopped: ${ledger.stop.reason}`);
  const last = readLastRefusal(path, ledger.stage);
  const undone = putAwayTries({ root, key: `${TDD_STAGE} skip ${id}`, ledger, branch: currentBranch(root) });
  rmSync(lastRefusalPath(path), { force: true });
  const said = last?.item === id ? `${STEP_NAMES[last.step] ?? last.step} for ${id} was refused ${timesText(last.count)}, last: ${last.summary ?? last.text}` : `the steps for ${id} came back with nothing pb could judge`;
  updateLedger(path, (current) => ({ ...current, advice: [...(current.advice ?? []), { stage: current.stage.name, attempt: current.stage.attempt, step: "skip", item: id, text: `${said}. Left for the build's end.${undoneText(undone)}`.slice(0, REFUSAL_TEXT), seq: current.seq + 1 }] }));
  return { ok: true, skipped: id, ...undoneRecord(undone) };
}

// A build with no test list or config to read has nothing to run again: stage finish names what is missing itself.
async function recheckForFinish() {
  try {
    return await tddRecheck([]);
  } catch (e) {
    if (e instanceof TestRunRefused || e instanceof ConfigHashChanged) return { reopened: [] };
    throw e;
  }
}

// The stop when the tests already done fail at the end of the build and opening them again did not help. pb's own
// steps had their chance: the route sets the unit aside with its green part kept, and a human reads the runs.
function recheckWords(failing, text, why) {
  const detail = `The tests already done fail at the end of the build (${failing.join(", ")}), and ${why}.`;
  return { why: `${plainName("code-tdd")}: tests already done fail`, detail, options: [SUITE_RED_OPTION], output: text };
}

// The tests of this build whose cycle is not closed as it would finish: a record that no longer held was dropped (pb tdd
// recheck), or a run ended before them. Each goes back to its RED and GREEN while the rebuilds make progress (limits.mjs):
// once they stall the run stops, as building them did not close them. Returns [{ id, why }].
function testsToRebuild(root, path) {
  const ledger = readLedger(path);
  let rows;
  try {
    rows = taskTestRows(readTestConfig(root, ledger.configHash), artifactsDirOf(root), ledger);
  } catch (e) {
    if (e instanceof TestRunRefused || e instanceof ConfigHashChanged) return [];
    throw e;
  }
  const open = rows.filter(({ test_id: id }) => cutTestOf(ledger, id) === undefined && !isClosedCycle(perTestOf(ledger, id)));
  if (open.length === 0) return [];
  const { name, attempt } = ledger.stage;
  // A test that needs an environment the run does not give is never rebuilt: no try can change that (env-guard.mjs). The
  // rest are rebuilt first; it is settled once nothing else is open.
  const blocked = open.filter(({ test_id: id }) => blockerOf(ledger, id) !== null);
  const ids = open.filter((row) => !blocked.includes(row)).map(({ test_id: id }) => id);
  if (ids.length === 0) return settleBlocked(root, path, ledger, blocked, rows);
  const rebuilds = withTry(ledger.tests?.rebuilds, ids.length);
  // A rebuild must bring something new: the same tests open on the same commit as at the last rebuild, none of them with a
  // step taken since, means it landed nothing, and another would only repeat it (live, 2026-12-25: two more rounds of six
  // tests, 24 RED agents, no commit).
  const head = headOf(root);
  const last = ledger.tests?.rebuildAt;
  const stepTaken = (id) => CYCLE_STEPS.some((step) => perTestOf(ledger, id)[step]?.done === true);
  const repeat = last?.head === head && Array.isArray(last.ids) && last.ids.length === ids.length && ids.every((id) => last.ids.includes(id) && !stepTaken(id));
  if (stalled(rebuilds) || repeat) {
    const { why, detail } = rebuildStop(ids, ledger.tests?.perTest);
    // In auto mode no human answers: pb cuts the tests itself, as the human's cut would, and the build goes on. The report
    // lists each cut as a check a person still runs, and the human can bring a test back at the end review.
    if (autoRun(ledger)) {
      const cuts = cutEntries(ledger.tests?.perTest ?? {}, plannedRows(root), ids, { reason: `pb cut it in auto mode: ${detail}`, by: "pb" });
      updateLedger(path, withTestsCut(cuts));
      // A test pb saw skipped stays in its file, a doubt that says so: never deleted silently.
      commitKeptTests(root, path, cuts, rows);
      for (const { id, selector, kept } of cuts.filter((cut) => typeof cut.kept === "string")) doubtAtPublish(root, ledger.task, "a test pb could not run", `Test ${id} (${selector?.test_function} in ${selector?.test_file}) was skipped where pb runs single tests: ${kept}. pb cut it from the task and kept it in its file, and built the rest. Make it run here (its runner's full_env and full_setup_commands in .pairingbuddy/test-config.json, or full_test_files for its file) and bring it back, or keep the work as it is`);
      return blocked.length === 0 ? [] : settleBlocked(root, path, readLedger(path), blocked, rows);
    }
    const options = ["Read the runs of those tests in /pb-report and tell the session what to change, or cut the test. pb stage fail clears the stop and the build runs again, keeping every test that passes."];
    updateLedger(path, (current) => ({ ...current, stop: { reason: `${TESTS_NOT_BUILT}: ${detail}`, seq: current.seq + 1, code: TESTS_NOT_BUILT, why: `${plainName(TDD_STAGE)}: ${why}`, detail, options, failing: ids, tried: "each was sent back to its RED and GREEN until that stopped making progress, after its own tries" } }));
    throw new Refusal(`the run stopped: ${detail}`);
  }
  const healed = new Map([...(ledger.advice ?? []).filter((entry) => entry.step === "skip" && entry.stage === name && entry.attempt === attempt).map(({ item, text }) => [item, text]), ...(ledger.tests?.healed ?? []).map(({ id, why }) => [id, why])]);
  // Its RED opens too, told why and what GREEN last said: a GREEN alone would meet the test that already blocked it.
  const said = (id) => saidText(perTestOf(ledger, id).green?.ambiguity);
  updateLedger(path, (current) => {
    const reopened = ids.reduce((next, id) => withPerTest(next, id, backToRedRecord(perTestOf(next, id))), current);
    return { ...reopened, tests: { ...reopened.tests, rebuilds, rebuildAt: { ids, head } } };
  });
  return ids.map((id) => ({ id, why: `${healed.get(id) ?? "its cycle never closed"}${said(id) === "" ? "" : ` GREEN said: ${said(id)}`}` }));
}

// What keeps a test of this build from running here, as its RED or GREEN recorded it (shared-node/env-guard.mjs), or null.
function blockerOf(ledger, id) {
  const entry = perTestOf(ledger, id);
  return entry.red?.blocked ?? entry.green?.blocked ?? null;
}

// The tests that need an environment the run does not give, once nothing else of the build is open. In auto mode pb cuts
// them itself, each a doubt pb decided that names what it lacks and how test-config.json gives it (principle 4), leaves any
// gap they were written for to the human, and the build goes on. Outside auto the run stops on them, naming the same.
function settleBlocked(root, path, ledger, rows, allRows) {
  const said = rows.map(({ test_id: id, test_function: fn, test_file: file }) => ({ id, fn, file, ...blockerOf(ledger, id) }));
  const detail = `The build was about to finish with tests of this task that never ran here (${said.map(({ id }) => id).join(", ")}), and no try can change that: ${said.map(({ id, why }) => `${id}: ${why}`).join("; ")}.`;
  if (autoRun(ledger)) {
    const cuts = said.flatMap(({ id, why }) => cutEntries(ledger.tests?.perTest ?? {}, plannedRows(root), [id], { reason: `pb cut it in auto mode: it needs an environment this run does not give: ${why}`, by: "pb" }).map((cut) => ({ ...cut, blocked: why })));
    updateLedger(path, (current) => {
      const next = withTestsCut(cuts)(current);
      return { ...next, tests: withBlockedGapsLeft(next.tests, allRows) };
    });
    commitKeptTests(root, path, cuts, allRows);
    for (const { id, fn, file, why, how } of said) doubtAtPublish(root, ledger.task, "a test pb could not run", `Test ${id} (${fn} in ${file}) never ran here: ${why}. pb cut it from the task and kept it in ${file}, and built the rest; ${how}. Bring it back once it can run, or keep the work as it is`);
    return [];
  }
  const options = [`Give the tests what they need and run pb stage fail, which builds them again: ${said[0].how}. Or cut them.`];
  updateLedger(path, (current) => ({ ...current, stop: { reason: `${TESTS_NOT_BUILT}: ${detail}`, seq: current.seq + 1, code: TESTS_NOT_BUILT, why: `${plainName(TDD_STAGE)}: tests that never ran here`, detail, options, failing: said.map(({ id }) => id), tried: "each RED named what its test lacks, on its first try" } }));
  throw new Refusal(`the run stopped: ${detail}`);
}

// A build sent back for a red suite ends only on a green full suite: the failing tests may lie outside the task (a shared
// fixture its RED rewrote), where pb tdd recheck, which runs the task's own tests, cannot see them. pb runs the full suite
// here, or keeps the red one already run on this very tree. A red suite hands the build its failing tests to mend (stage
// finish says finished: false and mend); a green one recorded on this tree lets the build finish. The mends are one series
// per task (limits.mjs): once they stall the run stops, as mending did not move them, and the human decides.

async function redSuiteToMend(root, path) {
  const ledger = readLedger(path);
  if (!(ledger.sentBack ?? []).some(({ to }) => to === TDD_STAGE)) return null;
  // The last mend's given-up tries are put away first (kept under a rollback ref): the next way, or the stop, starts from
  // the last commit.
  const asked = ledger.tests?.mends?.tries ?? [];
  if (asked.length > 0) putAwayTries({ root, key: `${ledger.stage.name} attempt ${ledger.stage.attempt} mend ${asked.length}`, ledger, branch: currentBranch(root) });
  const tree = workingTreeOf(root);
  const known = ledger.tests?.full;
  const thisTree = known?.tree === tree && (known.stage === TDD_STAGE ? known.attempt === ledger.stage.attempt : suiteRed(known));
  if (thisTree && suiteGreen(known)) return null;
  const record = thisTree ? known : await fullSuiteNow(root, path, ledger);
  if (suiteGreen(record)) return null;
  const failing = countedFailures(record);
  // A series that stalled on other inputs than this run started on starts over: the run a new answer, guidance, task text,
  // base or HEAD fed has its own tries (futile-rerun.mjs inputsChanged). On the same inputs the stall stands.
  const kept = ledger.tests?.mends;
  const before = kept === undefined || inputsChanged(kept.stalledOn, ledger.stage.inputs) ? { tries: [], role: null } : kept;
  const tries = withTry(before.tries, redCount(failing, record));
  if (stalled(tries)) stopSameFailures(root, path, failing, `the build's ${tries.length} tries to mend them, in its code and in its tests, stopped making progress`, shrinkNote(record), { ...before, tries });
  // Each way to mend keeps its turn while it makes progress: the code first, then the test side (a suite list, a fixture,
  // a registration), which a code mend may not touch. A suite that only shrank is the test side's first: a test file out of
  // reach, or one deleted.
  const roles = failing.length === 0 && Array.isArray(record.shrink) ? [...MEND_ROLES].reverse() : MEND_ROLES;
  const role = before.role === null ? roles[0] : stalledTries(tries) === 0 ? before.role : roles.find((one) => one !== before.role);
  updateLedger(path, (current) => ({ ...current, tests: { ...current.tests, mends: { tries, role } } }));
  return { failing: failing.map(failingRow), evidence: `${shrinkNote(record).trim()}${shrinkNote(record) === "" ? "" : "\n"}${failedRunsText(failing)}${fixProposal(failing, readTestConfig(root, ledger.configHash))}`, role, ...(Array.isArray(record.shrink) ? { shrink: record.shrink.map(({ text }) => text) } : {}) };
}

// What a red full suite leaves failing, for the mends' series: each failing test, or a run that names none, and each way
// the suite shrank.
const redCount = (failing, record) => failing.reduce((n, run) => n + Math.max(1, (run.failures ?? []).length), 0) + (Array.isArray(record?.shrink) ? record.shrink.length : 0);

// ---------- the task's done conditions (shared-node/done-conditions.mjs) ----------

// The largest file a done condition's search reads.
const DONE_TEXT_MAX_BYTES = 1024 * 1024;

function textOrNull(file) {
  try {
    if (statSync(file).size > DONE_TEXT_MAX_BYTES) return null;
    const text = readFileSync(file, "utf8");
    return text.includes("\0") ? null : text;
  } catch {
    return null;
  }
}

// Each done condition the task states, judged against the tree as it stands.
const doneConditionRows = (root, ledger) => judgedConditions(ledger.task, { files: repoFiles(root), readText: (file) => textOrNull(join(root, file)) });

const shownRow = ({ condition, met, evidence }) => ({ condition, met, evidence });

// The project's acceptance checks as the build's end ran them, for the review's done-conditions lens: none when none ran.
function acceptanceRowsOf(ledger) {
  const end = ledger.tests?.acceptance?.end;
  if (!Array.isArray(end)) return {};
  return { acceptance: end.map(({ command, passed, excerpt }) => ({ condition: `\`${command}\` passes`, met: passed, evidence: passed ? "it exited 0 at the build's end" : `it failed at the build's end: ${String(excerpt ?? "").trim().split("\n").slice(-5).join(" / ")}` })) };
}

// A build whose task states done conditions pb can check in code, and some unmet, is not done: its finish hands them to a
// mend, as a red suite is handed, while those mends make
// progress (limits.mjs); once they stall the finish goes on, and pb task end lists the unmet ones for the human.
function doneConditionsToMend(root, path) {
  const ledger = readLedger(path);
  const unmet = unmetConditions(doneConditionRows(root, ledger));
  if (unmet.length === 0) return null;
  const doneMends = withTry(ledger.tests?.doneMends, unmet.length);
  if (stalled(doneMends)) return null;
  updateLedger(path, (current) => ({ ...current, tests: { ...current.tests, doneMends } }));
  return { failing: [], evidence: unmetText(unmet), role: MEND_ROLES[0], conditions: unmet.map(shownRow) };
}

// The ways a red suite is mended, in turn: the code, then the test side.
const MEND_ROLES = ["implement-code", "implement-tests"];

// The full suite now, judged against the task's baseline and recorded as the stage's full run, with the tree and config it
// ran on. keyOf: where the record lands, by how it went (docs keeps a red one out of tests.full: requireFullSuite).
async function fullSuiteNow(root, path, ledger, treeGiven, keyOf = () => "full") {
  const config = readTestConfig(root, ledger.configHash);
  const plans = fullSuiteFresh(config, root);
  const tree = treeGiven ?? workingTreeOf(root);
  const run = { ...(await settledSuiteRecord(plans, root, ledger.stage, notInBaseline(root, ledger.tests?.baseline))), ...lintNote(config, root), head: headOf(root), tree, ...(tree === null ? {} : { configHash: ledger.configHash }) };
  const record = judgedFull(run, ledger.tests?.baseline, { root, config, ledger });
  updateLedger(path, (current) => withGreenAt({ ...current, tests: { ...current.tests, [keyOf(record)]: record } }, record.runs, record.head, true));
  return record;
}

// The failing runs of a full record that count: a run the baseline excused (listed in preexisting) does not.
function countedFailures(record) {
  const excused = new Set((record.preexisting ?? []).map(({ runner }) => runner));
  return (record.runs ?? []).filter((run) => failed(run) && !excused.has(runKey(run)));
}

// What the build is handed for each failing run: its runner, the failing tests it named, and how it ended.
const failingRow = (run) => ({ runner: runKey(run), tests: run.failures ?? [], ...((run.nested ?? []).length > 0 ? { ids: failingTestIds([run]) } : {}), exitCode: run.exitCode, timedOut: run.timedOut === true });


// mends: the series that stalled, kept with the inputs it stalled on (stalledOn), as the stop keeps them: a rerun on the
// same inputs is futile, and one on changed inputs starts a fresh series (redSuiteToMend).
function stopSameFailures(root, path, failing, why, shrink = "", mends = null) {
  const names = failing.flatMap((run) => ((run.failures ?? []).length > 0 ? failingTestIds([run]) : [`runner ${runKey(run)} (exit ${run.exitCode})`]));
  const shown = names.slice(0, 10).join(", ") + (names.length > 10 ? `, and ${names.length - 10} more` : "");
  const ledger = readLedger(path);
  const detail = `The build was sent back because the full suite fails, and ${why}${shown === "" ? "." : `: ${shown}.`}${shrink}${redRunsWords(root, ledger, failing)}`;
  const inputs = readStageInputs(root, ledger.task);
  // The failing tests and what was tried are kept on their own too, so every ask about the stop names them (ask-evidence.mjs).
  updateLedger(path, (current) => ({ ...current, ...(mends === null ? {} : { tests: { ...current.tests, mends: { ...mends, stalledOn: inputs } } }), stop: { reason: `tests-red: ${detail}`, seq: current.seq + 1, code: "tests-red", why: `${plainName(TDD_STAGE)}: the same tests still fail`, detail, options: [SUITE_RED_OPTION], output: failedRunsText(failing).slice(-4000), failing: names, tried: why, inputs } }));
  throw new Refusal(`the run stopped: ${detail}`);
}

// One try to mend the tests a red full suite names. Any change, proved by the full suite: it commits only on a green one
// (judged against the task's baseline), recorded as the stage's full run on that tree. A red one is the try's refusal,
// counted as every step's tries are (limits.mjs).
async function mendCheckpoint(context) {
  const { root, path, ledger } = context;
  const plan = planFor(context);
  if (plan === null) return noChange(context);
  // A mend of a red suite writes what its failing tests need: they failed first. A mend of done conditions has none.
  assertNoEdgeBehaviour(context, plan, { failingFirst: suiteRed(ledger.tests?.full) });
  const head = headOf(root);
  const record = await fullSuiteNow(root, path, ledger);
  if (!suiteGreen(record)) {
    const failing = countedFailures(record);
    throw new Refusal(`the full suite still fails, so nothing was committed.${shrinkNote(record)} Make these tests pass, and keep every other test passing:\n${failedRunsText(failing)}`);
  }
  return commitPlan(context, plan, head);
}

// The closed tests run first (pb tdd recheck), once per attempt, in one batched run: in a build the safety net sent back
// for a red suite, so the failing ones open before any other step there (a RED's own check of the closed tests would
// otherwise refuse it for that red), and in a pass that carries an earlier list with tests built, which stand on that
// proof instead of being built again.
function recheckFirst(ledger, carry = null) {
  const sentBack = (ledger.sentBack ?? []).some(({ to }) => to === TDD_STAGE);
  const recheck = ledger.tests?.recheck;
  const built = (carry ?? []).some((id) => isClosedCycle(perTestOf(ledger, id)));
  return (sentBack || built) && !(recheck?.stage === ledger.stage.name && recheck.attempt === ledger.stage.attempt);
}

// What the refactor-apply stage cannot see for itself: the scope's issues as numbered steps, code issues first.
function refactorState(args) {
  if (args.length > 0) throw usageError("refactor state");
  const { root, path } = runLedgerPath();
  const ledger = readLedger(path);
  assertStageActive(ledger, "report on");
  if (!stepRunsFor("refactor-step", ledger.taskType)) throw new Refusal(`pb refactor state runs for refactoring tasks only, and this task is ${ledger.taskType}`);
  const artifactsDir = artifactsDirOf(root);
  const scope = standingScope(artifactsDir, ledger);
  if (scope === null) throw new Refusal("no scope return stands, so there is nothing to refactor");
  return { ok: true, taskType: ledger.taskType, scope: artifactPath(scope.key), steps: refactorSteps(artifactsDir, ledger) };
}

// The artifact path of the newest spike-unit checkpoint for each unit that has one.
function spikeFindings(ledger, units) {
  const exploreReturns = (ledger.checkpoints ?? []).map(({ key }) => ({ key, ...parseKey(key) }));
  const newestOf = (id) => exploreReturns.filter(({ item }) => item === id).reduce((newest, found) => (newest === null || found.attempt > newest.attempt ? found : newest), null);
  return units.map(({ id }) => newestOf(id)).filter((found) => found !== null).map(({ key }) => artifactPath(key));
}

// What the spike unit stage cannot see for itself: the unit ids, which are explored, and the first unexplored unit.
function spikeState(args) {
  if (args.length > 0) throw usageError("spike state");
  const { root, ledger } = spikeLedger("state");
  assertStageActive(ledger, "report on");
  const { units } = readSpikeSetup(root);
  const explored = ledger.stages.find(({ name }) => name === SPIKE_UNIT_STAGE)?.explored ?? [];
  const next = units.find(({ id }) => !explored.includes(id));
  if (next === undefined && ledger.stage.name === SPIKE_UNIT_STAGE) throw new Refusal("every unit is explored");
  const findings = spikeFindings(ledger, units);
  return { ok: true, taskType: ledger.taskType, spike: SPIKE_SETUP_PATH, units: units.map(({ id }) => id), explored, next: next ?? null, findings };
}

// A human's stop is the human's to lift. Only a stop the run itself raised clears here.
function assertNotHumanStop(ledger, root) {
  const answered = answeredGate(gatesFor(loadStages(PLUGIN_ROOT), ledger.taskType), ledger);
  if (answered?.answer !== "stop") return;
  throw new Refusal(`the human answered stop at ${answered.name}. Only the human can go on: ask them to pick ${approveCommand(root, answered.name)}`);
}

// The inputs a stop kept from when pb raised it stay with its code, so a rerun is judged against them (futile-rerun.mjs).
const clearedInputsOf = (stop) => (stop?.inputs === undefined ? {} : { clearedInputs: stop.inputs });

// With no attempt to fail, only the stop goes, whatever state the stage is in, so a stop always has a way out.
function withStopCleared(ledger) {
  const { name } = ledger.stage;
  const { reason: clearedStop, code: clearedCode } = ledger.stop;
  return { ...ledger, stop: null, stages: ledger.stages.map((entry) => (entry.name === name ? { ...entry, clearedStop, clearedCode, ...clearedInputsOf(ledger.stop) } : entry)) };
}

// Closes the active stage as failed, clears any stop unless keepStop, and says which attempt failed and what the next one is.
function failActiveStage(root, ledger, { keepStop = false } = {}) {
  const { name, attempt } = ledger.stage;
  assertStageActive(ledger, "fail");
  const clearedStop = keepStop ? null : (ledger.stop?.reason ?? null);
  // The cleared stop's code stays on the stage's record, so a rerun on the same inputs is known futile (next-action.mjs futileOf).
  const closed = closeStage(ledger, FAILED_STATUS, unknownSpend(returnsAt(artifactsDirOf(root), ledger.stage).length), clearedStop === null ? {} : { clearedStop, clearedCode: ledger.stop.code, ...clearedInputsOf(ledger.stop) });
  return { ledger: keepStop ? closed : { ...closed, stop: null }, failed: { stage: name, attempt, nextAttempt: nextAttempt(closed, name), clearedStop } };
}

// Each run of a stage pb stage fail closes (a stop, a crash, a dead workflow, or a stage failed on its own) counts against
// that stage's tries (shared-node/auto-route.mjs STALL_AFTER) unless it left fewer failing tests than any run before it, so
// a stage that keeps failing the same way is set aside once they are spent, never started again past them.
const withClearCounted = (ledger, name) => withStageTry(ledger, name || "-", failingOf(ledger, name));

// How many tests the stage's own red full run of this attempt left failing, or null when it has none on record.
function failingOf(ledger, name) {
  const full = ledger.tests?.full;
  if (!suiteRed(full) || full.stage !== name || full.attempt !== ledger.stage?.attempt) return null;
  return countedFailures(full).reduce((n, run) => n + Math.max(1, (run.failures ?? []).length), 0);
}

// The ledger with pb publish's tries given afresh: only the human's go-on (or pb's own take-up on a new build) does this.
const withoutPublishTries = (ledger) => {
  const { publish: _publish, ...retries } = ledger.retries ?? {};
  return { ...ledger, retries };
};

// What a verb that put away a stopped stage's leftovers says of it: { putAway: { ref, paths } }, or {} when none.
const putAwayField = (after, before) => ((after.leftovers ?? []).length > (before.leftovers ?? []).length ? { putAway: { ref: after.leftovers.at(-1).ref, paths: after.leftovers.at(-1).paths } } : {});

function stageFail(args) {
  assertNoArgs(args, "stage fail");
  const { root, path } = runLedgerPath();
  const crash = join(dirname(path), CRASH_FILE);
  const crashed = existsSync(crash);
  let failed;
  let hold = null;
  updateLedger(path, (current) => {
    assertNotHumanStop(current, root);
    // A try a usage or rate limit cut short is nobody's failure: it is not counted, and the run holds until the reset. A
    // stage that spent its agents ended at a checkpoint of pb's own cost limit: not counted either, and the rerun goes on.
    const limit = stageLimit(current);
    hold = limit === null ? null : limitHold(limit);
    const counted = (ledger, name) => (limit === null ? withClearCounted(ledger, name) : ledger);
    const ledger = current.stop === null ? current : withHumanCommits(root, current);
    const { name, attempt } = ledger.stage;
    // A crash with no stage active and no stop: clearing it is all there is, and the verb that crashed runs again.
    if (!isStageActive(ledger) && ledger.stop === null && crashed) {
      failed = { stage: name, attempt, nextAttempt: null, clearedCrash: true };
      return counted(ledger, name);
    }
    if (!isStageActive(ledger) && ledger.stop !== null) {
      failed = { stage: name, attempt, nextAttempt: null, clearedStop: ledger.stop.reason };
      return counted(withStopCleared(ledger), name);
    }
    // A dead stage (its workflow ended without finishing or stopping) is cleared like a stop; every failed run counts.
    // What the stopped stage left uncommitted is pb's own: put away at once, under a rollback ref (putAwayStopped).
    const result = failActiveStage(root, putAwayStopped(root, ledger, { stage: name, attempt }));
    failed = { ...result.failed, ...putAwayField(result.ledger, ledger) };
    return counted(result.ledger, name);
  });
  // A crash is cleared as a stop is: the step that crashed runs again, and crashes again only if pb still has the bug.
  if (crashed) rmSync(crash, { force: true });
  if (hold !== null) writePause(root, undefined, hold);
  // The next attempt starts from the last commit: what the stopped stage left uncommitted is already put away, and the
  // attempt's start puts away anything left since (shared-node/attempt-start.mjs).
  return { ok: true, ...failed, ...(hold === null ? {} : { held: hold.why }) };
}

// A human may commit while the run is stopped, say to clear what stopped it. When the stop is cleared, those commits
// join the run's commits, marked as the human's, so the unit records them at task end. They are the commits on HEAD past
// the run's last commit, else past where the unit stood; with neither known nothing is adopted.
function withHumanCommits(root, ledger) {
  const start = ledger.commits.at(-1) ?? (unitIsOpen(root) ? (readUnit(root).tasks.at(-1)?.headSha ?? readUnit(root).baseSha) : null);
  if (!start) return ledger;
  const since = tryGit(root, ["rev-list", "--reverse", `${start}..HEAD`]);
  const adopted = (since ?? "").split("\n").filter((sha) => sha && !ledger.commits.includes(sha));
  if (adopted.length === 0) return ledger;
  return { ...ledger, commits: [...ledger.commits, ...adopted], humanCommits: [...(ledger.humanCommits ?? []), ...adopted] };
}

// A start the gate marked but no run took up: the human declined the Workflow prompt, or the call failed before it began.
// Its lease guards a run that may still be starting, and once the call has returned the tap would have recorded that
// run, so a start with no run is free to go at once. The stage stays active at its attempt, so it restarts there.
function stageRelease(args) {
  assertNoArgs(args, "stage release");
  const { path } = runLedgerPath();
  let released;
  updateLedger(path, (ledger) => {
    assertStageActive(ledger, "release");
    const { name, attempt, runId } = ledger.stage;
    if (!isStageUnstarted(ledger)) throw new Refusal(`stage ${name} has the recorded run ${runId}, so its start is no longer free to release`);
    released = { stage: name, attempt };
    return { ...ledger, stage: { ...ledger.stage, startedAt: null } };
  });
  return { ok: true, ...released };
}

function stageReport(args) {
  assertNoArgs(args, "stage report");
  const { root, path } = runLedgerPath();
  const { stage, gates } = readLedger(path);
  const report = readReportOf(reportPathOf(root), stage);
  if (report === null) throw new Refusal(`no report for ${stage.name || "(no stage)"} at attempt ${stage.attempt}: the stage is ${stage.status || "not started"}`);
  return { ok: true, report, gates };
}

function parseArtifactKey(args) {
  if (args.length !== 1 || !isKey(args[0])) throw usageError("artifact check");
  return args[0];
}

function artifactCheck(args) {
  const key = parseArtifactKey(args);
  const { root, path } = runLedgerPath();
  const { stage, attempt } = parseKey(key);
  if (isVoidedAttempt(readLedger(path), stage, attempt)) throw new Refusal(`the return ${key} is void: its attempt failed or a later one replaced it`);
  const artifactsDir = artifactsDirOf(root);
  const file = join(artifactsDir, `${key}.json`);
  if (!existsSync(file)) throw new Refusal(`no return for ${key}`);
  const artifact = readReturn(artifactsDir, key);
  if (artifact === null) throw new Refusal(`the return ${file} cannot be read`);
  return { ok: true, key, path: file, artifact };
}

// The action stays behind a flag: plain status is what a stage's session reads, and an action there sends it past where
// its prompt stopped.
// A human at a terminal reads plain lines (statusText); a pipe, as a model's Bash call is, and --json get the JSON.
const NO_RUN_ACTION = "No run is open: no run here, so go on to the workflow.";

// Whether every plan pb keeps reads and none holds the draft's unit, by its heading or a PR line naming its branch (the
// rule park-route.mjs isOrphaned keeps for a parked unit). No plan, or one that does not read, tells nothing: false.
function draftPlanLost(root, draft) {
  const plans = listPlans(root);
  if (plans.length === 0) return false;
  return plans.every(({ plan }) => isOrphaned(root, { plan, unit: draft.unit, branch: draft.branch }));
}

// The open unit's way on while conflict markers, a merge that dropped the base's work, or a held unit's base take-in hold
// publish; null with no unit or none.
function unitConflictAction(root) {
  try {
    const unit = readUnitJson(root, "the unit cannot be read", "Nothing was written");
    return unit === null ? null : (conflictMendAction(root, unit) ?? droppedMergeRoute(root, unit, null) ?? heldBaseRoute(unit));
  } catch {
    return null;
  }
}

// A unit with a finished task and no run open is waiting for its publish run.
// A unit with a finished task, that its plan says is done: one whose plan still has a task in it, a [HUMAN] one included, is
// not ready to publish.
function unitHasFinishedTask(root) {
  try {
    const unit = readUnitJson(root, "the plan cannot be read", "Nothing was written");
    return unit?.tasks.length > 0 && unitReadyToPublish(root, unit);
  } catch {
    return false;
  }
}

// pb unit open refuses a dirty tree, and the session asks the human about guidance before it gets there. So with no unit
// open, the dirty files come first: the human is asked nothing only to be stopped after.
function noRunAnswer() {
  const root = pauseRoot();
  const answer = { ...noRunAnswerAsIs(), ...settledOf(root) };
  // A session on another pb build than this one (the marker its hooks left) is told the restart and nothing else.
  const drift = root === null ? null : readDriftMarker(root);
  if (drift !== null) {
    const { running: _running, ...held } = driftOver({ running: false }, drift);
    if (held.pbChanged === true) return { ...answer, ...held };
  }
  const pause = root === null ? null : readPause(root);
  if (pause === null) return answer;
  const { ok, run, ...rest } = answer;
  const { running: _running, ...shown } = pausedOver({ ...rest, running: unitStatusRunning(root) }, pause);
  return { ok, run, ...shown };
}

// The units pb settled in auto mode with no green work to publish, as { settled: [{ unit, branch, doubt }] } for pb status
// and the end review, or nothing when there are none (parked.mjs settledEntries).
function settledOf(root) {
  const settled = root === null ? [] : settledEntries(root).map(({ unit, branch, settled: { doubt } }) => ({ unit, branch, doubt }));
  return settled.length === 0 ? {} : { settled };
}

// Where the human's pause lives: the run's root seen from here, else the repo's top. pb status reads it from the same place.
function pauseRoot() {
  const found = findRunRoot(process.cwd());
  if (found !== null) return found;
  try {
    return toplevel();
  } catch {
    return null;
  }
}

function noRunAnswerAsIs() {
  let root;
  try {
    root = toplevel();
  } catch {
    return { ok: true, run: null, action: NO_RUN_ACTION };
  }
  // The parked units are judged on the session's record (session-mode.mjs autoNow): with no run open no ledger carries
  // the auto verdict, and an env var set on this call is no one's word, so it takes no unit up.
  const parked = unitStatusRunning(root) ? null : parkingAction(root, null, null, { auto: autoNow(root, null) });
  // Under auto a wait on the human with no run open is where nothing can go on, as readRun says it with a run open: the
  // night watch then ends on it, instead of resuming a session that can only stall (the cap's wait, every unit waiting).
  const auto = autoHere(root);
  if (parked !== null) return { ok: true, run: null, action: parked.action, ...(parked.holds ? { humanHolds: true, ...(auto ? { nothingCanGoOn: true } : {}) } : {}) };
  const conflicts = unitConflictAction(root);
  if (conflicts !== null) {
    // A verb that refused on this very state is never named again (refused-verb.mjs): its refusal, and under auto the way around.
    const told = unlessRefusedNoRun(conflicts, root, auto);
    return { ok: true, run: null, action: told.action, ...(told.humanHolds ? { humanHolds: true } : {}) };
  }
  // A draft rework on a unit no plan holds any more does not hold the plan's next unit up (draftPlanLost).
  const rework = existsSync(unitPathOf(root)) ? undefined : readDrafts(root).find((draft) => typeof draft.rework === "string" && !draftPlanLost(root, draft));
  if (rework !== undefined) return { ok: true, run: null, action: `The human asked to rework the draft ${rework.url} of ${rework.unit} before it is marked ready: ${rework.rework}. Run git switch ${rework.branch}, then ${pbCommand("unit fix")}, then run that rework as a task (${pbCommand("run open --kind task")}), end it and publish: the fix goes to the same draft` };
  if (unitHasFinishedTask(root)) return { ok: true, run: null, action: `No run is open, but the unit's finished task is not published yet: open the publish run with ${pbCommand("run open --kind publish")}` };
  // A dirty file with no run open is the human's: pb never touches it, and it holds nothing up.
  return { ok: true, run: null, action: NO_RUN_ACTION };
}

// The open unit's questions for the human, as { questions: { open, likelySettled } } while any is open, else nothing.
function unitQuestionsOf(root) {
  try {
    const unit = JSON.parse(readFileSync(unitPathOf(root), "utf8"));
    const { open, settled } = questionCounts(unit);
    return open > 0 ? { questions: { open, likelySettled: settled } } : {};
  } catch {
    return {};
  }
}

function hasRun() {
  const root = findRunRoot(process.cwd());
  return root !== null && existsSync(ledgerPathOf(root));
}

// A task that ended (its run kept under reports/runs/) while its review's real problems had no fix that stuck, and no human
// approved G:task-end on them, carries them into the open unit's questions, once per kept run, so they are not lost: the
// human reworks them or leaves them. Tasks ended before G:task-end asked about them (live, 2026-12-08: Task 115d2) heal so.
const CARRIED_REVIEWS = "reviewsCarried";
function carryUnfixedReviews(root) {
  const unitPath = unitPathOf(root);
  const runsDir = join(root, ".pairingbuddy", ...KEPT_RUNS);
  if (!existsSync(unitPath) || !existsSync(runsDir)) return;
  const unit = jsonOrNull(unitPath);
  if (typeof unit?.branch !== "string") return;
  const key = `${unit.branch} ${unit.baseSha}`;
  const carried = new Set(Array.isArray(unit[CARRIED_REVIEWS]) ? unit[CARRIED_REVIEWS] : []);
  const looked = [];
  const contract = loadStages(PLUGIN_ROOT);
  let next = unit;
  for (const runId of readdirSync(runsDir).sort()) {
    if (carried.has(runId) || jsonOrNull(join(runsDir, runId, "kept.json"))?.unit !== key) continue;
    const ledger = jsonOrNull(join(runsDir, runId, "ledger.json"));
    if (ledger?.stage === undefined || ledger.stage === null || typeof ledger.gates !== "object") continue;
    looked.push(runId);
    if (isHumanApproved(ledger, "G:task-end") || reviewQueuedAtTaskEnd(ledger)) continue;
    const left = triageUnfixed(join(runsDir, runId, "artifacts"), ledger, contract, runLaterFixJudge(root, ledger)).queued;
    if (left.length === 0) continue;
    next = addQuestions(next, { gate: "G:task-end", task: ledger.task, doubts: [carriedReviewDoubt(ledger, left)] });
  }
  if (looked.length === 0) return;
  writeJsonAtomic(unitPath, { ...next, [CARRIED_REVIEWS]: [...carried, ...looked] });
}

function jsonOrNull(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

// ---------- a stop the human answered ----------
// Live (2026-12-18): a task stopped as tests-not-built, the human answered every question about it in /pb-questions, and the
// run still stood stopped: the session had to work out on its own what to do with the answers. Once every question the stop
// raised is answered (shared-node/needs-you.mjs stopStanding), the next pb status --action clears the stop (each answer is
// already in the task's text) as pb stage fail does; the action then names the next step (pb task end sends the task back to the
// build, once more for the answer). Returns { stop, answers } when it cleared one, else null. The open run's only: a parked
// unit's stop is answered from /pb-questions (pb human parked) and cleared as it is taken up.
// An answered stop cleared as pb stage fail clears it, the human's own commits recorded first.
function answeredCleared(root, ledger) {
  const held = withHumanCommits(root, ledger);
  return isStageActive(held) ? failActiveStage(root, held).ledger : withStopCleared(held);
}

function clearAnsweredStop(root) {
  const path = ledgerPathOf(root);
  if (!existsSync(path)) return null;
  const ledger = readLedger(path);
  const questions = openUnitQuestions(root);
  if (stopStanding(ledger.stop, questions) !== ANSWERED) return null;
  const { stop } = ledger;
  const linked = linkedToStop(stop, questions);
  const name = plainName(stop.code) ?? stop.code;
  // Each answer is already in the task's text (pb human answer wrote it there), so clearing the stop is all that is left.
  updateLedger(path, (current) => {
    if (current.stop?.seq !== stop.seq) return current;
    return withClearCounted(answeredCleared(root, current), current.stage.name);
  });
  return { cleared: name, answers: linked.length };
}

// A stop on a red check is no one's once the code changed since the checks ran red, the session's own commit included: pb
// clears it, and the stage runs again and judges every check on the new code. No human is needed, and nothing reruns
// unchanged code (futile-rerun.mjs).
const RED_CHECK_STOPS = ["tests-red"];
function clearChangedRedStop(root) {
  const path = ledgerPathOf(root);
  const ledger = existsSync(path) ? readLedger(path) : null;
  const red = [ledger?.tests?.full, ledger?.tests?.checkpoint].find(suiteRed);
  if (!RED_CHECK_STOPS.includes(ledger?.stop?.code) || typeof red?.tree !== "string" || red.tree === workingTreeOf(root)) return null;
  const { seq, code } = ledger.stop;
  updateLedger(path, (current) => (current.stop?.seq === seq ? withClearCounted(answeredCleared(root, current), current.stage.name) : current));
  return { cleared: plainName(code) ?? code };
}

// The action after a stop cleared says so first, so the session knows why the run goes on.
function withAnsweredAction(answer, cleared) {
  if (cleared === null || typeof answer.action !== "string") return answer;
  const why = cleared.stale !== undefined ? `Under auto pb cleared a stop whose cause is gone: ${staleWords(cleared.judged)}. The clearing is recorded on the stage, and the stage runs again.` : cleared.answers === undefined ? `The code changed since its checks ran red, so pb cleared the stop "${cleared.cleared}": the stage runs again and judges every check on it.` : `The human answered every question the stop "${cleared.cleared}" raised (${cleared.answers}), so pb cleared the stop and passed their answers on as guidance.`;
  const { judged: _judged, ...said } = cleared;
  return { ...answer, answeredStop: said, action: `${why} ${answer.action}` };
}

// With a human present, a stop whose cause is gone is no question: the action names the one command that clears it.
function withStaleAction(answer, standing) {
  if (standing?.standing !== true || typeof answer.action !== "string") return answer;
  return { ...answer, staleStop: standing.judged, action: `${sentenceCase(staleWords(standing.judged))}, so it is not a question for the human. Run ${pbCommand("stage fail")}: it clears the stop and the stage runs again. Then run ${pbCommand("status --action")} and go on.` };
}
const sentenceCase = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

// pb status says a stop the human answered is answered (stopAnswered), never that it waits on them (shared-node/needs-you.mjs).
function withStopStanding(state, root) {
  if (!state.stop) return state;
  return stopStanding(state.stop, openUnitQuestions(root)) === ANSWERED ? { ...state, stopAnswered: true } : state;
}

// The open unit's questions, none when no unit is open or its record does not read (pb status never fails on it).
function openUnitQuestions(root) {
  try {
    return unitIsOpen(root) ? (readUnit(root).questions ?? []) : [];
  } catch {
    return [];
  }
}

function status(args) {
  const skipAt = args.indexOf("--skip");
  if (skipAt !== -1) return statusSkip([...args.slice(0, skipAt), ...args.slice(skipAt + 2)], args[skipAt + 1]);
  if (args.some((arg) => arg !== "--action" && arg !== "--json") || new Set(args).size !== args.length) throw usageError("status");
  const unitRoot = findRunRoot(process.cwd());
  if (unitRoot !== null) carryUnfixedReviews(unitRoot);
  const withAction = args.includes("--action");
  // A run pinned before a config change made through pb, open or parked, re-pins, and its asks on that change clear.
  // A parked G:type question the current rules answer on their own is answered by pb, not left for the human.
  if (withAction && unitRoot !== null) settleParkedTypeAsks(unitRoot);
  // A parked unit's stop whose cause is gone at its HEAD is pb's, never the human's: under auto pb clears it here.
  if (withAction && unitRoot !== null) clearStaleParkedStops(unitRoot);
  // A stop whose every question the human answered: its answers go on as guidance and it clears, as pb stage fail does.
  // A stop whose cause is gone at HEAD clears too (under auto; with a human the action names the command).
  const staleStanding = withAction && unitRoot !== null ? clearStaleOpenStop(unitRoot) : null;
  const answeredStop = withAction && unitRoot !== null ? (clearAnsweredStop(unitRoot) ?? (staleStanding?.cleared === undefined ? null : staleStanding) ?? clearChangedRedStop(unitRoot)) : null;
  // No run yet is a normal answer for the one asking what to do next, so it is no refusal, which a session shows as an error.
  if (withAction && !hasRun()) return noRunAnswer();
  const { root, path } = runLedgerPath();
  const contract = loadStages(PLUGIN_ROOT);
  const ledger = seenRun(readLedger(path), dirname(path));
  const putAway = putAwayAtStart(ledger);
  const state = { ...withStopStanding(runStatus(contract, ledger, artifactsDirOf(root)), root), ...edgeGapsShown(root, ledger), ...(putAway === null ? {} : { putAway }), ...unitQuestionsOf(root), ...settledOf(root) };
  const result = withAction ? { ok: true, ...state, ...withStaleAction(withAnsweredAction(actionOf(contract, ledger, root), answeredStop), staleStanding) } : { ok: true, ...state };
  if (args.includes("--json") || !process.stdout.isTTY) return result;
  return new PlainText(statusText(state, { owner: ledger.owner.sessionId, lastSeen: ledger.owner.lastSeen, action: result.action }));
}

// pb status --action --skip '<why>': the session finds the step pb names wrong (shared-node/route-skip.mjs). pb records
// the doubt for the human, sets aside what the step named (a parked unit is held, the open unit is parked with a hold, the
// plan's next unit is set aside while the plan reads as it does), and answers with the next step. It never pushes,
// publishes, deletes, rewrites history or approves a gate. Where only the human moves the run on (their own hold or stop,
// a safety refusal, every unit waiting on them) nothing is skipped: the answer is that dead end as it stands.
const ORPHAN_ROUTE = /^Parked unit "[^"]*" names a unit its plan no longer has/;
function statusSkip(rest, given) {
  const why = typeof given === "string" ? given.trim() : "";
  if (why === "" || why.startsWith("--") || !rest.includes("--action") || rest.some((arg) => arg !== "--action" && arg !== "--json") || new Set(rest).size !== rest.length) throw usageError("status");
  const root = findRunRoot(process.cwd()) ?? toplevel();
  const named = status(["--action", "--json"]);
  if (named.humanHolds === true || named.nothingCanGoOn === true) return { ...named, skipped: null, note: "Only the human moves the run on from here, so nothing was skipped and nothing was touched." };
  const action = String(named.action ?? "");
  const ledger = existsSync(ledgerPathOf(root)) ? readLedger(ledgerPathOf(root)) : null;
  if (ledger !== null && isStageActive(ledger) && ledger.stop === null && !stageDead(ledger, root)) throw new Refusal("a stage is running in the open unit, so nothing was skipped. Nothing was touched: wait for its workflow");
  const set = skipTarget(root, action);
  if (set === null) throw new Refusal(`pb's step names no unit or plan task to set aside, so nothing was skipped. Nothing was touched: run ${pbCommand("status --action")} and do what it says`);
  const key = [set.kind, set.id ?? set.unit, stateFingerprint(root)].join(":");
  // The doubt goes where the human reads it now (the open unit's questions, else the plan's), before anything moves.
  try {
    questionAdd(["--text", `pb named a step the session judged wrong, so the session skipped it: ${why}. Set aside: ${set.words}. The step was: ${action.replace(/\s+/g, " ").slice(0, 300)} Keep it set aside, or reverse it.`]);
  } catch {
    // the skip is still recorded below and shown with the unit's hold
  }
  if (set.kind === "parked-unit") holdParkedUnit(root, readEntry(root, set.id), `${SKIP_HOLD}${why}`);
  if (set.kind === "open-unit") parkOpenUnit(root, { hold: `${SKIP_HOLD}${why}`, skip: true });
  const { words: _words, ...kept } = set;
  writeJsonAtomic(skipsPathOf(root), [...readSkips(root), { at: new Date().toISOString(), why, key, route: action.slice(0, 500), set: kept }]);
  return { ...status(["--action", "--json"]), skipped: { why, set: kept } };
}

// What the step names, to set aside: { kind, id?, unit, plan?, planSha?, words }, or null.
function skipTarget(root, action) {
  const id = action.match(/unit switch ([^\s:;,]+)/)?.[1] ?? (ORPHAN_ROUTE.test(action) ? action.match(/unit drop ([^\s:;,]+)/)?.[1] : undefined);
  const entry = id === undefined ? null : readEntry(root, id);
  if (entry !== null) return { kind: "parked-unit", id: entry.id, unit: entry.unit ?? entry.branch ?? entry.id, words: `parked unit "${entry.unit ?? entry.id}", held` };
  if (existsSync(unitPathOf(root))) {
    const unit = readUnitOrRefuse(root);
    const name = unit.unit ?? unit.branch;
    return { kind: "open-unit", unit: name, words: `the open unit "${name}", parked with a hold` };
  }
  const plan = action.match(/plan next (\S+?)[,.]?(\s|$)/)?.[1];
  const next = plan === undefined ? null : planStepFor(root, plan, null)?.next;
  if (next == null) return null;
  return { kind: "plan-unit", unit: next.unit, plan, planSha: planShaOf(root, plan), words: `the plan's unit "${next.unit}", while the plan reads as it does` };
}

// Under auto (the run's policy, or the policy set in the environment) the action is the hold's automatic route and the
// answer says whether anything can go on (shared-node/auto-route.mjs); otherwise the action as the human's session reads it.
const autoRun = autoRunOf;
function actionOf(contract, ledger, root) {
  if (!autoRun(ledger)) return readPause(root) === null && readDriftMarker(root) === null ? { action: actionFor(contract, ledger, root, PLUGIN_ROOT) } : pauseFields(readRun(PLUGIN_ROOT, root));
  const run = readRun(PLUGIN_ROOT, root, { auto: true });
  // Each reading counts toward the loop guard, so a step the session takes over and over inside one turn, with nothing
  // moving, is caught as a loop too, not only at the turn's end (shared-node/auto-loop.mjs).
  if (run.nothingCanGoOn !== true && run.running !== true && typeof run.action === "string") noteTold(root, run.action, "status");
  return { action: run.action, humanHolds: run.humanHolds, nothingCanGoOn: run.nothingCanGoOn, ...(run.paused === true ? { paused: true } : {}), ...(run.pbChanged === true ? { pbChanged: true } : {}) };
}

// The answer's fields of a run the human paused (pb human pause; shared-node/auto-route.mjs pausedOver lays it over).
const pauseFields = (run) => ({ action: run.action, ...(run.humanHolds === undefined ? {} : { humanHolds: run.humanHolds }), ...(run.nothingCanGoOn === undefined ? {} : { nothingCanGoOn: run.nothingCanGoOn }), ...(run.paused === true ? { paused: true } : {}), ...(run.pbChanged === true ? { pbChanged: true } : {}) });

// A verb's answer printed as it stands, not as JSON.
class PlainText {
  constructor(text) {
    this.text = text;
  }
}

// The units list leaves out task bodies: only `next` carries one.
const unitSummary = ({ unit, tracer, pr, legacy, dependsOn, tasks }, state) => ({ unit, tracer, pr, legacy, dependsOn, state, tasks: tasks.map(({ body, ...task }) => task) });

// The open unit from run/unit.json, or null when none is open. A corrupt file or one without a tasks list refuses,
// saying what could not be done (the consequence) and that nothing was changed (the outcome).
function readUnitJson(root, consequence, outcome) {
  const path = unitPathOf(root);
  if (!existsSync(path)) return null;
  let unit;
  try {
    unit = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Refusal(`run/unit.json is unreadable, so ${consequence}. ${outcome}: ${e.message}`);
  }
  if (!Array.isArray(unit?.tasks)) throw new Refusal(`run/unit.json has no tasks list, so ${consequence}. ${outcome}`);
  return unit;
}

const readOpenUnit = (root) => readUnitJson(root, "the plan cannot be read", "Nothing was written");

// An older plan's [HUMAN] task that asks for git branch work never waits on the human for it: pb does that work once the
// plan names its base, and the human only approves each push. What only a person can do stays theirs.
function branchWorkNote(root, plan, title) {
  const skip = humanCommand(root, `task skip ${shellWord(TASK_NUMBER.exec(title)?.[1] ?? title)} ${shellWord("pb does the branch work")} --plan ${shellWord(plan)}`);
  return `\nGit branch work is pb's, not the human's. Write the line Base branch: <name> under the plan's title, and pb creates that branch from the trunk, merges the trunk into it and opens its pull request into the trunk, each once the human approves it in /pb-questions, which shows what it pushes and why. Units then open their pull requests into it. If the task also holds a step only a person can do (an outside system, access, a check), the human does that part; then the human picks ${skip}`;
}

function planStopMessage(root, plan, { reason, unit, tasks, title, body, humanLeft }) {
  const acceptCommand = humanCommand(root, `accept --legacy ${shellWord(unit)} --plan ${shellWord(plan)}`);
  if (reason === "human") return `unit "${unit}"'s next task "${title}" is a human task: only a person does it, then picks ${taskDoneCommand(root, plan, title)} to tick its box. Nothing was written. Its steps:\n${body}${isBranchWork(title, body) ? branchWorkNote(root, plan, title) : ""}`;
  if (reason === "legacy") return `unit "${unit}" is fully checked with no PR: line. Nothing was written: ask the human to pick ${acceptCommand}`;
  if (reason === "hand-ticked") {
    const doneCommands = tasks.map((title) => taskDoneCommand(root, plan, title)).join(", then ");
    const ticked = `unit "${unit}" has ticked tasks with no task record: ${tasks.join(", ")}. A box ticked by hand earns nothing. Nothing was written. If the human did the work by hand, or a run did it without the plan, the human records it by picking ${doneCommands}`;
    // A spike that closed its unit early left these ticks: pb kept its runs, so the human can rebuild the unit from them.
    const message = reopenable(root, plan, tasks) ? `${ticked}. A spike pb ran closed this unit before its other tasks, and its runs are kept: the human picks ${humanCommand(root, `reopen --plan ${shellWord(plan)}`)}` : ticked;
    if (humanLeft === undefined) return message;
    return `${message}. The only unticked tasks are human tasks (${humanLeft.join(", ")}): either do them and pick ${humanLeft.map((title) => taskDoneCommand(root, plan, title)).join(", then ")}, then ${acceptCommand}; or untick ${tasks.join(", ")} so they run again`;
  }
  return `unit "${unit}" is done but not published. Nothing was written: publish it with ${pbCommand("run open --kind publish")}`;
}

// The run open in this repo, if any: its kind and the path and task title of the plan it works on; null when no run is open.
function openRunOf(root) {
  const path = ledgerPathOf(root);
  if (!existsSync(path)) return null;
  const ledger = readLedger(path);
  return { kind: ledger.kind, title: ledger.plan?.title ?? "", planPath: ledger.plan?.path ?? "" };
}

// The open run that pins the unit's branch where it is. A publish run with no stage running pins nothing: pb publish asks
// for a moved base to be brought in, and a new HEAD voids its approval, so refusing here would leave no way on.
function branchHoldingRun(root) {
  const open = openRunOf(root);
  return open?.kind === "publish" && !isStageActive(readLedger(ledgerPathOf(root))) ? null : open;
}

// Refuses when a code run of this plan is open on a task other than the plan's next one.
function assertOpenRunTakes(open, next, planPath) {
  if (open?.kind === "code" && open.planPath === planPath && open.title !== next?.title) {
    throw new Refusal(`a code run of this plan is open for "${open.title}", but ${next ? `the plan's next task is "${next.title}"` : "the plan has no task left"}. Nothing was written: the open run must be finished, or the human abandons it`);
  }
}

// Reads the plan under the repo toplevel and reports its units, next task and format problems. Writes nothing.
const SETTLE_WORDS = "The human answered questions set aside for them. Before the next task, settle each answer: run pb question settle <n> --rework when the answer means work already done must change (pb adds a rework task that runs next), else pb question settle <n> --keep (the answer already guides the steps from now on). An answer that names its settle asks pb to act: settle it with that line. Then run pb plan next again.";

// The one judge at the end (shared-node/stale-findings.mjs): before pb settles answers (pb plan next), weighs a gate (pb gate
// eval) or drafts the pull request (a publish run's snapshot), each question about review findings is judged again
// against HEAD. One whose every finding a later commit fixed (its place changed since it was judged, the full suite green
// on HEAD) is answered by pb as fixed and kept: no rework, no question at G:publish, no doubt in the pull request.
// Returns how many it closed.
function rejudgeUnitAtHead(root) {
  if (!unitIsOpen(root)) return 0;
  const path = unitPathOf(root);
  const unit = JSON.parse(readFileSync(path, "utf8"));
  if (!(unit.questions ?? []).some((question) => Array.isArray(question?.places))) return 0;
  const head = headOf(root);
  if (head === null) return 0;
  const ledger = existsSync(ledgerPathOf(root)) ? readLedger(ledgerPathOf(root)) : null;
  const tree = treeOfCommit(root, head);
  const green = (ledger !== null && suiteGreenAtHead(root, ledger)) || fullRunStanding(suiteAtHead(unitSuites(unit), head, tree), head, tree) === "green";
  const judge = laterFixJudge(root, green);
  const { unit: next, closed } = rejudgeQuestions(unit, ({ where, since }) => judge(where, since), { head });
  if (closed > 0) writeJsonAtomic(path, next);
  return closed;
}

// The human's answers the session has not settled yet, at a task boundary with a unit open: what pb plan next asks it to
// settle before the next task.
function answersToSettle(root) {
  if (!unitIsOpen(root)) return [];
  rejudgeUnitAtHead(root);
  // An answer that asks pb to act names the one settle that carries it out, never a choice of --keep.
  return answeredQuestions(readUnit(root)).map((q) => ({ n: q.n, task: q.task, question: q.ambiguity, answer: q.answer, ...(settleVerb(q) === null ? {} : { settle: `pb question settle ${q.n} --${settleVerb(q)}` }) }));
}

// A Depends on line the plan gained after the open unit opened, naming a unit built on its own branch that is not under
// this one: pb raises a restack onto it once (stack.mjs restackAct), decided by pb, which pb plan next then hands on to
// settle like any answer that asks pb to act (in auto mode it moves the unit; else the human is asked).
function askDependsOnRestack(root, units) {
  const unit = readOpenUnit(root);
  const dependsOn = unit === null ? null : units.find(({ unit: name }) => name === unit.unit)?.dependsOn;
  if (typeof dependsOn !== "string" || unit.stackedOn?.unit === dependsOn || (unit.under ?? []).some(({ unit: name }) => name === dependsOn)) return;
  if ((unit.questions ?? []).some((q) => q.act?.does === "restack" && q.act.onto === dependsOn)) return;
  const built = (unit.otherUnits ?? []).some((entry) => entry.unit === dependsOn && entry.built === true) || parkedEntries(root).some((entry) => entry.unit === dependsOn && typeof entry.branch === "string");
  if (!built) return;
  const act = restackAct(dependsOn);
  const doubt = { step: "reading the plan", ambiguity: `The plan now says this unit Depends on ${dependsOn}, but the unit was opened on ${unit.base}, without ${dependsOn}'s work, which is built on its own branch. Move the unit onto that branch?`, options: [act.answer, "Leave it on this branch"], act, autoAnswer: `${act.answer}: the plan's Depends on line says this unit builds on its work` };
  writeJsonAtomic(unitPathOf(root), decideInUnit(root, unit, { gate: "G:next-unit", task: "between tasks", doubts: [doubt] }));
}

// { later: "waits for … before its human step" } when the unit's human step waits for units not done yet, else {}.
function laterWords(units, unit, parked) {
  const waitsFor = unitsBeforeHumanStep(units, unit, { parked });
  return waitsFor.length === 0 ? {} : { later: humanStepWaitWords(waitsFor) };
}

// The answers waiting to be settled, as a stop lists them after itself; empty when there are none.
function answeredAtStop(answered) {
  if (answered.length === 0) return "";
  const each = answered.map(({ n, question, answer, settle }) => `${n}. ${question} Answer: ${answer}${settle ? ` Settle it with ${settle}.` : ""}`).join("; ");
  return `\nThe human also answered questions set aside for them: ${each}. Settle each that names no settle with pb question settle <n> --keep, or --rework when the answer means work already done must change (that adds a task which runs before the human task), then run pb plan next again.`;
}

function planNext(args) {
  const paths = args.filter((a) => !a.startsWith("-"));
  const dryRun = args.includes("--dry-run");
  if (paths.length > 1 || args.some((a) => a.startsWith("-") && a !== "--dry-run")) throw usageError("plan next");
  const plan = chosenPlan(paths[0] ?? null, "plan next");
  if (!dryRun) {
    // A repeat pb left is renumbered first, so the Mend it rewrites by its title is the one still to do.
    renumberPlanRepeats(plan);
    // A Mend still to do names what is open now before the plan names it as the next task.
    freshenMendTasks(toplevel());
    let { root, context, next, stop } = planStepOf(plan);
    let open = openRunOf(root);
    // Between units, a plan base waits for the human's approval of what it needs: created, the trunk taken in, or landed.
    if (open === null && context.openUnit === null) assertPlanBase(root, plan);
    // A publish run nothing runs in holds no task: the unit waits there, and gives way when it needs one.
    const idlePublish = open?.kind === "publish" && branchHoldingRun(root) === null;
    // A problem the unit inherited from the unit it stacks on (markers committed there, a suite red there) is mended in that
    // unit: its Mend goes there, and this unit waits on it (repairInBase).
    const repaired = open === null || idlePublish ? repairInBase(root) : null;
    if (repaired !== null) return { ok: true, plan, next: null, repairInBase: repaired, action: `The open unit's problem is its base unit's: ${repaired.reason}. pb added "${repaired.task}" to "${repaired.unit}" and set the open unit aside waiting on it. Run ${pbCommand("status --action")}: it takes "${repaired.unit}" up for that Mend.` };
    // Conflicts a base merge left marked get the unit's next task, before anything else the unit has to do.
    if ((open === null || idlePublish) && addConflictMendTask(root)) ({ context, next, stop } = planStepOf(plan));
    // So does a merge that dropped the base's work and must not be rewritten: the task that brings that work back.
    if ((open === null || idlePublish) && addDroppedRestoreTask(root)) ({ context, next, stop } = planStepOf(plan));
    if (open === null || idlePublish) askDependsOnRestack(root, planStepOf(plan).units);
    const answered = open === null || idlePublish ? answersToSettle(root) : [];
    // A unit nobody opened yet whose first task is a [HUMAN] task waits in the human's queue while a later unit that does
    // not depend on it is built: waiting on the human never stops the work.
    const past = open === null && answered.length === 0 ? stepPastHumans(planStepOf(plan).units, context, stop) : { next: null, humans: [] };
    if (past.next !== null) {
      // Every unit stepped past waits in the queue for its [HUMAN] task, however many there were in a row.
      // One whose step waits for units not done (human-step.mjs) says so: nobody is asked for it yet.
      const stepUnits = planStepOf(plan).units;
      const queued = past.humans.map(({ unit, title }) => ({ unit, title, parked: queueHumanTask(root, { unit, plan: context.plan, title }), ...laterWords(stepUnits, unit, parkedUnitNames(root)) }));
      return { ok: true, plan, next: past.next, waitingOnHuman: { ...queued[0], ...(queued.length > 1 ? { also: queued.slice(1) } : {}) } };
    }
    // A [HUMAN] task whose step waits for units not done yet (human-step.mjs, the one rule: earlier units, its Depends on
    // chain, or every unit for one that promotes to main) is asked of nobody: it waits quietly in the queue, and the work
    // goes on with the other units.
    const later = open === null && answered.length === 0 && stop?.reason === "human" && context.openUnit?.unit !== stop.unit ? laterWords(planStepOf(plan).units, stop.unit, parkedUnitNames(root)) : {};
    if (later.later !== undefined) {
      const parked = queueHumanTask(root, { unit: stop.unit, plan: context.plan, title: stop.title });
      return { ok: true, plan, next: null, later: { unit: stop.unit, title: stop.title, parked, says: later.later } };
    }
    // A [HUMAN] task next is a stop the plan owns: it is named first, and answers waiting to be settled ride along, never
    // hiding it. Settling one with --rework adds a task that runs before it.
    if (stop?.reason === "human") throw new Refusal(`${planStopMessage(root, plan, stop)}${answeredAtStop(answered)}`);
    if (answered.length > 0) return { ok: true, plan, next: null, answered, settle: SETTLE_WORDS };
    // A unit whose tasks are done but whose full suite fails at HEAD gets a task that makes it pass.
    if (stop?.reason === "unpublished" && open?.kind !== "code" && addMendTask(root, open)) ({ context, next, stop } = planStepOf(plan));
    // So does one whose base merges hold files resolved by hand pb never reviewed, under auto or at the human's pick: the
    // task that reviews them.
    if (stop?.reason === "unpublished" && open?.kind !== "code" && addMergeReviewTask(root, open)) ({ context, next, stop } = planStepOf(plan));
    let ended = null;
    if (next && idlePublish) {
      ended = endIdlePublishRun(root);
      open = null;
    }
    const openRun = open && { kind: open.kind, title: open.title };
    // An open publish run on a unit that is done but unpublished is what to resume: the stop is data, not a refusal.
    if (stop?.reason === "unpublished" && open?.kind === "publish") return { ok: true, plan, next: null, stop, openRun };
    if (stop) throw new Refusal(planStopMessage(root, plan, stop));
    assertOpenRunTakes(open, next, context.plan);
    return { ok: true, plan, next, ...mergeTaskRoute(next), ...(openRun && { openRun }), ...(ended && { endedPublishRun: ended }) };
  }
  const { root, units, problems, context } = readPlanContext(plan);
  const { next, stop } = planStep(units, context);
  const states = unitStates(units, context);
  const summaries = units.map((u, i) => unitSummary(u, states[i]));
  const reportedStop = stop && { ...stop, says: planStopMessage(root, plan, stop) };
  // The plan check also names a [HUMAN] task before the plan's last: a plan is written so pb runs it with no human. And a
  // task before the final verification that reaches main or a shared environment: main is never broken.
  const parity = mainBeforeParityProblems(units, { mainBranches: mainBranchesOf(root) });
  return { ok: true, dryRun: true, plan, units: summaries, stop: reportedStop, next, problems: [...problems, ...humanTaskProblems(units), ...parity] };
}

// The branches main stands for: git-config's protected branches and the remote's default. The plan check only reads:
// with no git-config.json yet, or one it cannot read, the defaults stand.
function mainBranchesOf(root) {
  let gitConfig = GIT_DEFAULTS;
  try {
    if (existsSync(gitConfigPath(root))) gitConfig = readGitConfig(root);
  } catch {
    gitConfig = GIT_DEFAULTS;
  }
  return [...protectedBranches(gitConfig, defaultBranchOf(root, gitConfig.remote))];
}

// The task that makes a red full suite at HEAD pass, put into the unit's plan once for that HEAD, until the Mends done stall
// one after another (shared-node/auto-route.mjs). True when a task was added.
function addMendTask(root, open) {
  const unit = readOpenUnit(root);
  if (unit === null || typeof unit.plan !== "string" || unit.plan === "") return false;
  const runSuite = open?.kind === "publish" ? readLedger(ledgerPathOf(root)).tests?.full : undefined;
  const failed = failedSuiteNeedingTask(unit, runSuite, headOf(root), treeOfCommit(root, headOf(root)));
  if (failed === null) return false;
  const planPath = planFileOf(root, unit.plan);
  const text = readFileSync(planPath, "utf8");
  const titles = parsePlan(text).units.find((u) => u.unit === unit.unit)?.tasks.map(({ title }) => title) ?? [];
  if (titles.some((t) => t.endsWith(`fails at HEAD ${failed.head.slice(0, 7)}`))) return false;
  // Past its cap of Mend tasks the suite that stays red is the human's decision (pb status --action sets the unit aside).
  if (stalled(suiteMendsDone(parsePlan(text).units.find((u) => u.unit === unit.unit)?.tasks ?? []))) return false;
  const { text: taskText } = mendTask(unit.unit, nextMendNumber(root, unit, titles), failed);
  writePlanText(planPath, insertTaskInUnit(text, unit.unit, taskText));
  return true;
}

// The one task that reviews the files resolved by hand in every base merge waiting on a review (unit-end.mjs
// mergeReviewTask), put into the unit's plan once per merge, under auto or once the human picked the review at G:publish
// (mergeReviewDue). True when added.
function addMergeReviewTask(root, open) {
  const unit = readOpenUnit(root);
  if (unit === null) return false;
  const ledger = open?.kind === "publish" && existsSync(ledgerPathOf(root)) ? readLedger(ledgerPathOf(root)) : null;
  const merges = mergeReviewDue(root, unit, ledger, autoNow(root, ledger));
  if (merges === null) return false;
  const planPath = planFileOf(root, unit.plan);
  const text = readFileSync(planPath, "utf8");
  const titles = parsePlan(text).units.find((u) => u.unit === unit.unit)?.tasks.map(({ title }) => title) ?? [];
  const { text: taskText } = mergeReviewTask(unit.unit, nextMendNumber(root, unit, titles), merges);
  writePlanText(planPath, insertTaskInUnit(text, unit.unit, taskText));
  return true;
}

// The task that resolves conflicts a base merge left marked, put first among the unit's tasks still to do, once per merge
// until the tasks that tried stall. True when a task was added.
// ---------- a problem in the base unit is mended there ----------
// A unit stacked on another unit's branch can find a problem that is the base unit's, not its own: conflict markers the base
// committed when it took its own base in (live: a follow-up found ten such files on the unit under it, rightly said they
// must be mended there first, and nothing routed there), or a full suite the base itself leaves red. Mended here, the base
// stays broken and the fix is made twice. So pb adds the Mend to the base unit's plan section, frees the base (a hold on
// it waited for exactly that work), and sets the open unit aside waiting on the base's branch: once that branch moves past
// the tip the wait was set on, the unit is taken up to take the fixed base in (parked.mjs heldBaseLift).

// The problem the base unit holds that the open unit inherited, { entry, merge?, failed?, files }, or null: the base is a
// parked unit of the plan, and every marker in the tree is marked at the base's tip too (or, with no marker, the base's
// own recorded full suite fails at its tip).
function baseProblemOf(root, unit) {
  if (typeof unit?.stackedOn?.unit !== "string" || typeof unit.base !== "string" || typeof unit.plan !== "string" || unit.plan === "") return null;
  const entry = parkedEntries(root).find((other) => other.unit === unit.stackedOn.unit && typeof other.branch === "string");
  if (entry === undefined) return null;
  const ref = unit.stackedOn.local === true ? `refs/heads/${unit.base}` : `refs/remotes/${remoteOf(root)}/${unit.base}`;
  const tip = tryGit(root, ["rev-parse", "--verify", "--quiet", ref]);
  if (tip === null || tip === "") return null;
  const baseUnit = existsSync(parkedUnitPath(root, entry.id)) ? JSON.parse(readFileSync(parkedUnitPath(root, entry.id), "utf8")) : null;
  const marked = conflictFilesLeft(root, unit).length > 0 ? [] : markedFilesAt(root);
  if (marked.length > 0) {
    const atBase = new Set(markedFilesAt(root, tip));
    if (!marked.every((file) => atBase.has(file))) return null;
    // The merge the base recorded for them, else the base's tip itself.
    const recorded = [...(Array.isArray(baseUnit?.mergeConflicts) ? baseUnit.mergeConflicts : [])].reverse().find(({ sha }) => typeof sha === "string" && tryGit(root, ["merge-base", "--is-ancestor", sha, tip]) !== null);
    return { entry, baseUnit, tip, files: marked, merge: { ...(recorded ?? { sha: tip, target: entry.base ?? "its base" }), files: marked } };
  }
  // A red suite is the base's when the open unit's own suite fails at its HEAD and the base's recorded suite fails at its tip.
  const head = headOf(root);
  if (baseUnit === null || failedSuiteNeedingTask(unit, undefined, head, treeOfCommit(root, head)) === null) return null;
  const failed = failedSuiteNeedingTask(baseUnit, undefined, tip, treeOfCommit(root, tip));
  return failed === null ? null : { entry, baseUnit, tip, files: [], failed };
}

// Routes the open unit's inherited problem to its base unit, or returns null when there is none: the Mend goes into the
// base's plan section once, the base's hold goes, and the open unit is parked waiting on the base.
function repairInBase(root) {
  const unit = existsSync(unitPathOf(root)) ? readOpenUnit(root) : null;
  const found = unit === null ? null : baseProblemOf(root, unit);
  if (found === null) return null;
  const { entry, baseUnit, files, merge, failed } = found;
  const planPath = planFileOf(root, entry.plan ?? unit.plan);
  const text = readFileSync(planPath, "utf8");
  const tasks = parsePlan(text).units.find((u) => u.unit === entry.unit)?.tasks ?? [];
  if (tasks.length === 0 && !parsePlan(text).units.some((u) => u.unit === entry.unit)) return null;
  const done = [...tasks, ...(baseUnit?.tasks ?? []).map(({ title }) => ({ title: String(title ?? "").split("\n\n")[0], checked: true }))];
  const k = nextMendNumber(root, baseUnit ?? { unit: entry.unit }, tasks.map(({ title }) => title));
  const mend = merge !== undefined ? conflictMendTask(entry.unit, k, merge) : mendTask(entry.unit, k, failed);
  // One Mend per merge, or per tip the suite fails at, ever: its number may differ, what it mends does not.
  const sameMend = (title) => (merge !== undefined ? isConflictMendTitle(title) && title.endsWith(` left at ${String(merge.sha).slice(0, 7)}`) : isSuiteMendTitle(title) && title.endsWith(`fails at HEAD ${String(failed.head).slice(0, 7)}`));
  const titled = done.find(({ title }) => title === mend.title || sameMend(title));
  if (titled === undefined) writePlanText(planPath, insertTaskInUnit(text, entry.unit, mend.text));
  // pb added the work the base waited for: a hold on it goes, as pb unit rework's does.
  if (isHeld(entry)) writeEntry(root, entry.id, () => ({ hold: undefined, why: entry.hold?.why ?? null }));
  const what = merge !== undefined ? `conflict markers committed on it in ${files.join(", ")}` : `a full suite that fails at its own tip`;
  const reason = `it waits for "${entry.unit}", the unit it stacks on, to mend ${what}; it takes the fixed base in once that lands`;
  const parked = parkOpenUnit(root, { hold: reason });
  return { unit: entry.unit, task: titled?.title ?? mend.title, files, parked: parked.parked, reason };
}

function addConflictMendTask(root) {
  const unit = readOpenUnit(root);
  if (unit === null || typeof unit.plan !== "string" || unit.plan === "") return false;
  const planPath = planFileOf(root, unit.plan);
  const text = readFileSync(planPath, "utf8");
  const tasks = parsePlan(text).units.find((u) => u.unit === unit.unit)?.tasks ?? [];
  // One Mend per merge, ever: the unit's done tasks count with the plan's (task-once.mjs).
  const merge = conflictNeedingTask(root, unit, [...tasks, ...(unit.tasks ?? []).map(({ title }) => ({ title: String(title ?? "").split("\n\n")[0], checked: true }))]);
  if (merge === null) return false;
  const { text: taskText } = conflictMendTask(unit.unit, nextMendNumber(root, unit, tasks.map(({ title }) => title)), merge);
  writePlanText(planPath, insertTaskInUnit(text, unit.unit, taskText));
  return true;
}

// A Mend task always names the merge whose conflicts are open now (unit-end.mjs pendingMendMerge), never an earlier one
// that a newer merge replaced (live, 2026-12-16: the plan's Mend named the task end's merge while pb run open had merged
// again). Each Mend still to do that names another merge is rewritten for this one: in the unit's plan, and as the open
// run's task in its ledger and its stamped task.json. The same holds for the Mend of a red full suite and the HEAD it
// fails at now. Run where a merge may have moved on: at pb run open before the task is read, at pb plan next, after every
// conflict merge pb makes, and at pb unit status.
function freshenMendTasks(root) {
  retireDetectorWork(root);
  const unit = existsSync(unitPathOf(root)) ? readOpenUnit(root) : null;
  if (unit === null) return;
  const merge = pendingMendMerge(root, unit);
  const open = conflictsLeft(root, unit);
  const failed = failedSuiteNeedingTask(unit, undefined, headOf(root), treeOfCommit(root, headOf(root)));
  const path = ledgerPathOf(root);
  const ledger = existsSync(path) ? readLedger(path) : null;
  const running = ledger?.kind === "code" ? String(ledger.task ?? "").split("\n\n")[0] : null;
  const freshOf = (title) => (merge === null ? null : freshMendTask(title, merge, { open })) ?? (failed === null ? null : freshSuiteMendTask(title, failed));
  const planPath = typeof unit.plan === "string" && unit.plan !== "" ? planFileOf(root, unit.plan) : null;
  let planText = planPath !== null && existsSync(planPath) ? readFileSync(planPath, "utf8") : null;
  let runFresh = null;
  if (planText !== null) {
    const before = planText;
    const tasks = parsePlan(planText).units.find((u) => u.unit === unit.unit)?.tasks ?? [];
    // Each conflict Mend still to do lists what is marked now, or goes when nothing it could mend is left (mendTaskEdits).
    for (const { title, text } of mendTaskEdits(tasks, open, { running })) {
      planText = text === null ? removeTask(planText, title) : replaceTask(planText, title, text);
      if (title === running && text !== null) runFresh = { title: text.split("\n")[0].replace(/^- \[ \] \*\*|\*\*$/g, ""), text };
    }
    for (const task of tasks) {
      const fresh = taskDone(task) || failed === null ? null : freshSuiteMendTask(task.title, failed);
      if (fresh !== null) planText = replaceTask(planText, task.title, fresh.text);
    }
    if (planText !== before) writePlanText(planPath, planText);
  }
  if (ledger === null) return;
  const fresh = running === null ? null : (runFresh ?? (planText === null || isSuiteMendTitle(running) ? freshOf(running) : null));
  if (fresh !== null) freshenRunTask(root, path, ledger, fresh, planText, unit);
  if (merge !== null || failed !== null) pinMendRoute(root);
}

// What a detector raised that no longer fires at HEAD is retired with a note before anything runs it (detector-born.mjs,
// pb gap 17): its questions on the unit's record, a rework settled from one that no task ran yet, and with it that
// rework's task in the unit's plan, beside a plan's restore task whose merge drops nothing now. Never the task a run is
// running. Run wherever freshenMendTasks runs (pb run open, pb plan next, a take-in) and before an answer is settled.
// Returns what was retired ([{ n, rework? }]).
function retireDetectorWork(root) {
  const unit = existsSync(unitPathOf(root)) ? readOpenUnit(root) : null;
  if (unit === null) return [];
  const path = ledgerPathOf(root);
  const ledger = existsSync(path) ? readLedger(path) : null;
  const running = ledger?.kind === "code" ? String(ledger.task ?? "").split("\n\n")[0] : null;
  const fires = firesFor(root, unit);
  const { unit: next, retired } = retireStale(unit, { fires, running });
  if (retired.length > 0) writeJsonAtomic(unitPathOf(root), next);
  const planPath = typeof unit.plan === "string" && unit.plan !== "" ? planFileOf(root, unit.plan) : null;
  if (planPath === null || !existsSync(planPath)) return retired;
  const planText = readFileSync(planPath, "utf8");
  const tasks = parsePlan(planText).units.find((u) => u.unit === unit.unit)?.tasks ?? [];
  const drop = new Set([...retired.flatMap(({ rework }) => (typeof rework === "string" ? [rework] : [])), ...staleRestoreTasks(tasks, { fires, running })]);
  const left = tasks.filter((task) => !taskDone(task) && task.title !== running && drop.has(task.title)).reduce((text, task) => removeTask(text, task.title), planText);
  if (left !== planText) writePlanText(planPath, left);
  return retired;
}

// The open code run's task, rewritten for the Mend that names the merge open now (freshenMendTasks).
function freshenRunTask(root, path, ledger, fresh, planText, unit) {
  // A plan task's body is the plan's; a unit with no plan runs its Mend with the context pb gives it (conflictMendStep).
  const body = planText === null ? null : parsePlan(planText).units.find((u) => u.unit === unit.unit)?.tasks.find(({ title }) => title === fresh.title)?.body;
  const task = { description: fresh.title, context: body ?? MEND_CONTEXT };
  // A run no stage has started yet takes the route of the merge it mends now (lightMendTypeOf); one under way keeps its own.
  const unstarted = (current) => current.stage.name === "" && current.stages.length === 0;
  const route = unstarted(ledger) ? lightMendTypeOf(root, task, ledger.configHash) : undefined;
  updateLedger(path, (current) => ({
    ...current, task: taskText(task),
    ...(current.plan?.title ? { plan: { ...current.plan, title: fresh.title } } : {}),
    ...(route !== undefined && unstarted(current) ? { taskType: route } : {}),
  }));
  if (readStateJson(taskJsonPathOf(root))?.run_id === ledger.runId) writeJsonAtomic(taskJsonPathOf(root), stampedTask(task, ledger.runId));
}

// A code run whose task is the Mend of the merge pending now goes on along that Mend's route while only intake and G:type
// judged it (unit-end.mjs pinnedRoute): a run opened before pb pinned a Mend's type, classified and waiting at G:type, is
// never left for the human to type (live, 2026-12-17). A type the human stated stands, and a run sent back keeps its own.
function pinMendRoute(root) {
  const path = ledgerPathOf(root);
  const unit = existsSync(unitPathOf(root)) ? readOpenUnit(root) : null;
  if (!existsSync(path) || unit === null) return;
  const ledger = readLedger(path);
  const type = pinnedMendType(root, ledger, unit, null);
  if (type !== null) updateLedger(path, (current) => pinnedRoute(current, type) ?? current);
}

// The type pb pins for a code run whose task is a conflict Mend (unit-end.mjs mendRouteFor), or null. ref: the branch of a
// parked unit, read without checking it out; null for the open unit, read in its tree.
function pinnedMendType(root, ledger, unit, ref) {
  const merge = pendingMendMerge(root, unit, ref === null ? {} : { ref });
  // A conflict Mend with nothing left to resolve goes on along the light route, whatever merge it names: it only verifies.
  const nothingLeft = isConflictMendTitle(String(ledger.task ?? "").split("\n\n")[0]) && (ref === null ? nothingToMendIn(root) : nothingToMendAt(root, ref));
  if (merge === null && !nothingLeft) return null;
  // A test config pb cannot read as pinned (its config wait shows that) reads every file as a test: the code mend route.
  let isTestFile = () => true;
  try {
    isTestFile = isTestFileOf(readTestConfig(root, ledger.configHash));
  } catch {
    // read as above
  }
  return mendRouteFor({ ledger, merge, isTestFile, stated: statedTypeOf(loadStages(PLUGIN_ROOT), ledger), nothingLeft });
}

// A parked unit's G:type question the current rules answer on their own (a Mend whose type pb pins, a task that states its
// type) is pb's, not the human's: at each task boundary pb answers it in the parked copy (parked-view.mjs settledTypeAsk),
// so a question asked before the rule existed never waits for the human (live, 2026-12-17: a Mend parked at G:type before
// Mend types were pinned). Never fails the status it runs in: a run it cannot read is left as it is.
function settleParkedTypeAsks(root) {
  const types = loadStages(PLUGIN_ROOT).migratedTypes;
  for (const entry of parkedEntries(root)) {
    if (entry.kind !== "decision") continue;
    try {
      const path = parkedLedgerPath(root, entry.id);
      if (!existsSync(path)) continue;
      const ledger = readLedger(path);
      if (ledger.needsHuman?.gate !== TYPE_GATE) continue;
      const unit = existsSync(parkedUnitPath(root, entry.id)) ? JSON.parse(readFileSync(parkedUnitPath(root, entry.id), "utf8")) : null;
      const type = (unit !== null && typeof entry.branch === "string" ? pinnedMendType(root, ledger, unit, entry.branch) : null) ?? statedType(ledger.task, types);
      if (settledTypeAsk(ledger, type) !== null) updateLedger(path, (current) => settledTypeAsk(current, type) ?? current);
    } catch {
      // Left as it stands: the question still asks.
    }
  }
}

// ---------- a stop whose cause is gone ----------
//
// A stop is stale when the condition it records no longer holds at the unit's HEAD (shared-node/stale-stop.mjs). It is
// not a question for the human: pb clears it, records the clearing on the stage it stopped (clearedStale: what, at which
// sha, which run proved it) and goes on. Clearing spends no try: the stop's cause is gone, so nothing failed.

// The ledger with its stale stop cleared and the clearing recorded: an active stage is closed as failed (as pb stage fail
// closes it, so its next attempt starts afresh), else only the stop goes. root: the run's own root (a parked copy's too).
function withStaleCleared(root, ledger, record) {
  const name = ledger.stage?.name;
  const cleared = ledger.stop === null ? ledger : isStageActive(ledger) ? failActiveStage(root, ledger).ledger : withStopCleared(ledger);
  const at = (cleared.stages ?? []).findLastIndex((stage) => stage.name === name);
  return at === -1 ? cleared : { ...cleared, stages: cleared.stages.map((stage, i) => (i === at ? { ...stage, clearedStale: record } : stage)) };
}

// Clears a parked unit's stale stop in its parked copy and records it there and on its entry, which releases it at the
// switch (movable.mjs releasedBySwitch). Returns the record.
function clearStaleParkedStop(root, entry, judged) {
  const record = staleClearing(judged, new Date().toISOString());
  const path = parkedLedgerPath(root, entry.id);
  if (existsSync(path)) updateLedger(path, (ledger) => withStaleCleared(parkedRootOf(root, entry.id), ledger, record));
  writeEntry(root, entry.id, () => ({ stopRecord: undefined, staleCleared: record }));
  return record;
}

// Under auto, status --action clears every parked unit's stale stop itself, before the parking rule reads them.
function clearStaleParkedStops(root) {
  for (const entry of parkedEntries(root)) {
    if (entry.kind !== "decision" || isHeld(entry) || entry.staleCleared !== undefined) continue;
    try {
      const path = parkedLedgerPath(root, entry.id);
      const ledger = existsSync(path) ? readLedger(path) : null;
      if (!autoNow(root, ledger)) continue;
      const context = parkedContext(root, entry);
      if (parkedRoute(entry, ledger, context)?.route === "stale-stop" && context.stale?.stale === true) clearStaleParkedStop(root, entry, context.stale);
    } catch {
      // Left as it stands: the parking rule still routes it.
    }
  }
}

// The open run's stop judged at HEAD, or null with none to judge.
function staleOpenStop(root, ledger) {
  if (ledger?.stop === null || ledger?.stop === undefined) return null;
  const unit = unitIsOpen(root) ? readUnitJson(root, "the stop cannot be judged", "Nothing was written") : null;
  const head = headOf(root);
  return staleStop({
    held: ledger.stop, stopHead: ledger.stop.inputs?.head ?? ledger.stage?.inputs?.head ?? null, head, headTree: treeOfCommit(root, head),
    suites: unitSuites(unit, ledger.tests?.full), clean: remainingFiles(root).length === 0, marked: unit === null ? [] : conflictFilesLeft(root, unit),
  });
}

// The open run's stale stop: under auto pb clears it and records it ({ cleared, record }); with a human present it stays,
// and status --action names the one command that clears it ({ standing, judged }). Null when it still holds.
function clearStaleOpenStop(root) {
  try {
    const path = ledgerPathOf(root);
    const ledger = existsSync(path) ? readLedger(path) : null;
    const judged = staleOpenStop(root, ledger);
    if (judged?.stale !== true) return null;
    if (!autoRunOf(ledger)) return { standing: true, judged };
    const record = staleClearing(judged, new Date().toISOString());
    updateLedger(path, (current) => (current.stop?.seq === ledger.stop.seq ? withStaleCleared(root, current, record) : current));
    return { cleared: plainName(judged.code) ?? judged.code, stale: record, judged };
  } catch {
    return null;
  }
}

// Ends a publish run nothing runs in because the unit needs another task: the run is kept for the report, its draft and
// question go with it, and the unit stays open. A new publish run drafts and asks again once the unit is done.
function endIdlePublishRun(root) {
  const runDir = join(root, ".pairingbuddy", "run");
  keepRun(runDir, { endedBecause: "the unit needed another task" });
  rmSync(taskDirOf(root), { recursive: true, force: true });
  for (const name of PUBLISH_RUN_FILES) rmSync(join(runDir, name), { force: true });
  return { kept: true, reason: "the unit needed another task, so the publish run ended; a new one drafts the pull request once the unit is done" };
}

function assertTaskFinished(ledger) {
  const contract = loadStages(PLUGIN_ROOT);
  const unfinished = isStageActive(ledger) ? ledger.stage.name : nextStage(graphFor(contract, ledger.taskType), ledger);
  if (unfinished !== undefined) throw new Refusal(`stage ${unfinished} is not finished, so the task cannot end`);
  if (ledger.stop !== null) throw new Refusal(`the run has stopped: ${ledger.stop.reason}`);
  const gate = blockingGate(gatesFor(contract, ledger.taskType), ledger);
  if (gate !== undefined) throw new Refusal(`gate ${gate.name} has not passed, so the task cannot end. Run pb gate eval.`);
}

function assertCommitsOnHead(root, { commits }) {
  const missing = commits.filter((sha) => !isOnHead(root, sha));
  if (missing.length > 0) throw new Refusal(`these commits of this run are no longer on HEAD, so the task cannot end. Restore them, nothing was touched: ${missing.join(", ")}`);
}

const TASK_END_SENDER = "task end";

// A later commit undoes what the green run proved, unless it holds exactly the tree the run tested. The stage that ran
// the suite is sent back while the task's send-backs make progress (sendBackMayGo), so the workflow proves HEAD again with
// no human (and reviews the change it never saw). A red run goes back the same way, to be mended. Once they stall, the
// task ends with the suite a doubt G:publish lists: never one more round.
// No full suite on record is no proof (H3): the stage of the task type that runs it is sent back the same way. A type
// whose graph runs no full suite (a spike) has none to read (shared-node/full-suite.mjs).
function assertGreenRunStands(root, path, ledger) {
  const full = ledger.tests.full;
  const stages = loadStages(PLUGIN_ROOT);
  const suiteStage = fullSuiteStage(stages.taskTypes?.[ledger.taskType]);
  if (full === undefined && suiteStage === null) return;
  const head = headOf(root);
  const standing = fullRunStanding(full, head, treeOfCommit(root, head));
  if (standing === "green") return;
  const why = { failed: `the last full suite run failed${shrinkNote(full)}`, missing: "no full suite is on record for this task", moved: `the full suite ran at ${full?.head}, and HEAD is now ${head}` }[standing];
  const stage = full?.stage ?? suiteStage;
  const gates = gatesFor(stages, ledger.taskType);
  const gate = gates.find((g) => g.stage === stage);
  // pb runs its own suite, every time: the stage that runs it goes again (and on a red one, its mend). A route with no such
  // stage runs it here, by the session's pb test --full.
  if (gate === undefined) throw new Refusal(`${why}, so the task cannot end yet. Nothing was touched: run ${pbCommand("test --full")}, then ${pbCommand("task end")} again`);
  if (!sendBackMayGo(ledger.sentBack)) return doubtAtPublish(root, ledger.task, "the suite", `${why}, after the task's send-backs stopped making progress. Ship it as it is?`);
  updateLedger(path, (current) => ({ ...reopenStage(current, gate.name, gates), sentBack: [...(current.sentBack ?? []), { from: TASK_END_SENDER, to: stage, seq: current.seq + 1 }] }));
  throw new Refusal(`${why}, so the task cannot end yet. The run was sent back to the ${plainName(stage)}, which runs the full suite again on HEAD: run ${pbCommand("status --action")} and start the stage it names, then run ${pbCommand("task end")} again`);
}

// Whose dirty file, one rule for every verb: what pb's own test runs wrote (tree.written) is pb's, put away under a rollback
// ref (chaos soak, 2026-12-13: coverage.xml refused pb task end); every other dirty file is the human's, never touched and
// never a reason to refuse. Only git itself refuses a branch change their files would be lost in.
function putAwayWritten(root, ledger, key) {
  const written = new Set(ledger.tree?.written ?? []);
  const dirty = remainingFiles(root).filter((file) => written.has(file));
  if (dirty.length > 0) rollbackUncommitted(root, { key, prefix: rollbackPrefix(currentBranch(root), "written"), paths: dirty });
}

function tickedPlan(root, { path, title }) {
  return path === "" ? null : { path, title, ticked: tickPlanBox(root, { path, title }) };
}

const unitPathOf = (root) => join(root, ".pairingbuddy", "run", "unit.json");

// Writes a JSON file atomically: a temp file renamed into place. With exclusive, the temp file is linked into place
// instead, which fails when the file already exists, so of two openers only one claims it.
function writeJsonAtomic(path, value, { exclusive = false } = {}) {
  const text = JSON.stringify(value, null, 2) + "\n";
  if (!exclusive) return replaceFile(path, text);
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, text);
  try {
    linkSync(temp, path);
  } catch (e) {
    if (e.code === "EEXIST") throw new Refusal("a unit is already open (run/unit.json exists); nothing was touched");
    throw e;
  } finally {
    rmSync(temp, { force: true });
  }
}

// The task's lessons: each stage's rollback notes, files by name, entries in file order.
function taskLessons(root) {
  const notesDir = notesDirOf(root);
  if (!existsSync(notesDir)) return [];
  return readdirSync(notesDir)
    .filter((file) => file.endsWith(".md"))
    .sort((a, b) => a.localeCompare(b))
    .flatMap((file) => parseFixNotes(readFileSync(join(notesDir, file), "utf8")).map((entry) => ({ stage: basename(file, ".md"), ...entry })));
}

// What taskEnd needs to record the task, read with the other refusals: the open unit and HEAD, or null with no unit.
// A corrupt unit.json, one without a tasks list, or no commit refuses here, before anything changes.
function readUnitForRecord(root, ledger) {
  const unit = readUnitJson(root, "the task cannot end", "Nothing was touched");
  if (unit === null) return null;
  const path = unitPathOf(root);
  const headSha = headOf(root);
  if (headSha === null) throw new Refusal("there is no commit yet, so the task cannot end. Nothing was touched");
  const lessons = taskLessons(root);
  // The merges a merge review was given (its snapshot's manifest): the ones its title names and the ones that joined it.
  const reviewedMerges = isMergeReviewTitle(ledger.task) ? mergesInReviewManifest(root) : [];
  return { path, unit, record: newTaskRecord({ ledger, headSha, lessons, ...taskScenarios(root, ledger), fromReview: unit.openedFromReview === true }), commits: ledger.commits, humanCommits: ledger.humanCommits ?? [], reviewedMerges, mendSeen: mendSeenMerges(root, ledger, unit, headSha) };
}

// What a Mend's own safety net saw of the base merges waiting on a review (unit-end.mjs withMendReviewedMerges): the
// merges whose commit is in the task's own commits (HEAD holds it, the task's start does not), and the files of the
// task's own diff, the subject its review read. Nothing for any other task.
function mendSeenMerges(root, ledger, unit, headSha) {
  const waiting = (unit.baseMerges ?? []).filter((merge) => merge.reviewed === undefined && (merge.resolved ?? []).length > 0);
  const none = { inTask: [], files: [] };
  if (!/^Mend \d+ in /.test(String(ledger.task ?? "")) || isMergeReviewTitle(ledger.task) || waiting.length === 0) return none;
  const start = commitsStart(root, ledger, { unit });
  if (typeof start !== "string") return none;
  const inTask = waiting.map(({ sha }) => sha).filter((sha) => isAncestor(root, sha, headSha) && !isAncestor(root, sha, start));
  return { inTask, files: inTask.length === 0 ? [] : taskDiffFiles(root, ledger, { unit }) };
}

// From the task's standing scenarios: a bug fix's family, so the pull request can say where else the bug was tested (null
// when the return names none), and the final checks the publish run runs or lists for a person.
// The plan task's own verification and smoke steps join them whatever the task type (a refactoring has no scenarios), so
// none is dropped (plan-checks.mjs): one the scenarios already hold, by its id or its words, is not listed twice.
function taskScenarios(root, ledger) {
  const dir = artifactsDirOf(root);
  const key = scenariosKey(dir, ledger);
  const standing = key === null ? undefined : readReturn(dir, key);
  const finalChecks = taskFinalChecks(finalCheckRows(standing?.final_checks) ?? [], String(ledger.task ?? ""), configuredCommands(root, ledger));
  return { family: familyRows(standing) ?? null, finalChecks };
}

// The commands the project's test config names: the acceptance commands, which pb runs unattended when a plan step runs
// one (configured), and the runners, lint and fix commands its own task end already runs (covered). None when the config
// cannot be read.
function configuredCommands(root, ledger) {
  const strings = (list) => (Array.isArray(list) ? list.filter((command) => typeof command === "string") : []);
  try {
    const config = readTestConfig(root, ledger.configHash);
    return { configured: strings(config?.acceptance_commands), covered: [...strings(Object.values(config?.runners ?? {}).map(({ command }) => command)), ...strings(config?.lint_commands), ...strings(config?.fix_commands)] };
  } catch {
    return {};
  }
}

// A retry after a crash finds its own record last, and appends nothing more.
function appendTaskRecord(opened) {
  if (opened === null) return;
  const { path, unit, record, commits, humanCommits, reviewedMerges = [], mendSeen = { inTask: [], files: [] } } = opened;
  const last = unit.tasks.at(-1);
  if (last?.title === record.title && last?.headSha === record.headSha) return;
  unit.tasks.push(record);
  // The review of base merges' files resolved by hand ended: every merge it was given is reviewed at the task's head,
  // findings fixed or left as doubts by the rework limits, so G:publish no longer holds the unit for them (unit-end.mjs
  // withMergeReviewed). A review whose lenses could not see the files reviewed nothing: the merges stay unreviewed.
  if (isMergeReviewTitle(record.title)) unit.baseMerges = withMergeReviewed(unit, record.title, record.headSha, record.lenses?.["safety-net"]?.unreviewed ?? [], reviewedMerges).baseMerges;
  // A Mend that resolved a merge's conflicts by hand, whose own safety net saw that resolution, reviewed that merge too.
  else if (unit.baseMerges !== undefined) unit.baseMerges = withMendReviewedMerges(unit, { title: record.title, head: record.headSha, ...mendSeen, safetyNet: record.lenses?.["safety-net"] }).baseMerges;
  // The run's mark (pb run open) is now its task's record.
  delete unit.openedFromReview;
  unit.commits = [...new Set([...unit.commits, ...commits])];
  if (humanCommits.length > 0) unit.humanCommits = [...new Set([...(unit.humanCommits ?? []), ...humanCommits])];
  writeJsonAtomic(path, unit);
}

// A task that ends with its full suite passing probably settled its own open questions: they are marked so, for the human
// to close at once. Nothing is answered for them.
function markTaskQuestions(opened, ledger) {
  if (opened === null || !suiteGreen(ledger.tests?.full)) return;
  const unit = JSON.parse(readFileSync(opened.path, "utf8"));
  if (!Array.isArray(unit.questions)) return;
  writeJsonAtomic(opened.path, markLikelySettled(unit, opened.record.title));
}

// The task's own change since from (taskOwnStart): what a base merge brought in is never the task's, its resolution is.
const ownStart = (root, from) => taskOwnStart(from, branchBaseOf(root), (sha, of) => isAncestor(root, sha, of), (a, b) => mergeTreeOf(root, a, b));
const taskStart = (root, ledger, opened) => ownStart(root, commitsStart(root, ledger, opened));
// git merge-tree exits 1 on a conflict and still writes the tree, conflicts marked.
function mergeTreeOf(root, a, b) {
  const out = spawnSync("git", ["merge-tree", "--write-tree", "--no-messages", a, b], { cwd: unitGitCwd(root), encoding: "utf8" });
  return out.status === 0 || out.status === 1 ? out.stdout.split("\n")[0] || null : null;
}
// Where the task's commits start: the unit's last task, else the unit's base. With no unit, the parent of the run's
// first commit (the ledger records no start commit), or null when the run committed nothing.
function commitsStart(root, { commits }, opened) {
  if (opened !== null) return opened.unit.tasks.at(-1)?.headSha ?? opened.unit.baseSha;
  if (commits.length === 0) return null;
  const parent = `${commits[0]}^`;
  // A root commit has no parent: diff against the empty tree instead.
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", parent], { cwd: unitGitCwd(root), stdio: "ignore" });
    return parent;
  } catch {
    return runGit(root, ["hash-object", "-t", "tree", "/dev/null"]);
  }
}

function taskDiffFiles(root, ledger, opened) {
  const start = taskStart(root, ledger, opened);
  if (start === null) return [];
  const out = runGit(root, ["diff", "--name-only", "--no-renames", start, "HEAD"]);
  return out === "" ? [] : out.split("\n");
}

// The task's own diff (git diff -U0 from taskStart), "" with no start.
const taskOwnDiff = (root, start) => (start === null ? "" : (tryGit(root, ["diff", "-U0", "--no-color", "--no-renames", start, "HEAD"]) ?? ""));

// A config_change may only touch config_globs. An empty list asks nothing: the change's diff goes to G:publish, where the
// human sees it with the rest. A change that only resolves conflicts a base merge left is pb's own to check.
function assertConfigChangeInGlobs(root, path, ledger, opened) {
  if (ledger.taskType !== "config_change" || onlyResolvesConflicts(taskOwnDiff(root, taskStart(root, ledger, opened)))) return;
  const globs = loadGitConfigOrRefuse(root).config_globs;
  if (globs.length === 0) return;
  const outside = outsideGlobs(globs, taskDiffFiles(root, ledger, opened));
  if (outside.length > 0) throw new Refusal(`this config_change touches files outside config_globs (${globs.join(", ")}). Nothing was touched: ${outside.join(", ")}`);
}

// A test may be disabled for a while inside a task, only to unblock it; never for good. A skip, only or xfail marker the
// task added and left in its commits keeps the task from ending (shared-node/skip-markers.mjs).
function assertNoSkipMarkersAdded(root, ledger, opened) {
  const start = taskStart(root, ledger, opened);
  if (start === null) return;
  const found = addedSkipMarkers(taskOwnDiff(root, start), (file) => bytesAt(root)("HEAD", file)?.toString("utf8") ?? null);
  if (found.length === 0) return;
  const shown = found.slice(0, 5).map(({ file, line, text }) => `${file}:${line} ${text}`).join("; ") + (found.length > 5 ? `; … and ${found.length - 5} more` : "");
  throw new Refusal(`the task added a marker that skips or narrows tests, and pb never ends a task with a test disabled: ${shown}. Nothing was touched. A test may be disabled only for a while inside the task: take the marker out (make the test pass, or have the human cut it with a reason), commit, then end the task`);
}

// H3: no task ends with a placeholder among its tests (shared-node/placeholder-test.mjs). A placeholder under a skip guard
// leaves the suite green, so only its own lines tell: each test of the build's latest list that is not cut is read, and a
// placeholder body, a todo or skip, an empty body or an always-true assertion refuses the end, naming each.
function assertNoPlaceholderTests(root, ledger) {
  const cut = new Set(cutIdsOf(ledger));
  const found = edgeGapRows(root, ledger)
    .filter((row) => !cut.has(row.test_id) && !isExistingRow(row))
    .map((row) => ({ row, why: placeholderReason(fileTextOrNull(root, row.test_file), row.test_function) }))
    .filter(({ why }) => why !== null);
  if (found.length === 0) return;
  const shown = found.map(({ row, why }) => `${row.test_id} (${row.test_function} in ${row.test_file}): ${why}`).join("; ");
  throw new Refusal(`the task's tests still hold a placeholder, and pb never ends a task on one: ${shown}. Nothing was touched: write each real test, or have the human cut it with a reason, then end the task`);
}

// The coverage gaps, each that names no full-env test given the one its words name (edge-behaviour.mjs namedFullEnvTest).
function withNamedFullEnvTests(root, ledger, gaps) {
  const finalChecks = finalCheckResults(ledger);
  const definedIn = (file, name) => {
    const text = fileTextOrNull(root, file);
    return text !== null && isDefinedIn(text, name);
  };
  return gaps.map((gap) => {
    const named = namedFullEnvTest(gap, { finalChecks, definedIn });
    return named === null || named === gap.full_env_test ? gap : { ...gap, full_env_test: named };
  });
}

// Whether the plan unit holding this task still has unticked tasks after it was ticked: a spike there is one task of the
// unit, whose commits ride the unit's PR, so it does not close the unit. With no plan, or a plan with no unit around the
// task, the spike is a unit of its own.
function unitHasTasksLeft(root, { path, title }) {
  if (path === "") return false;
  const { units } = parsePlan(readFileSync(planFileOf(root, path), "utf8"));
  const unit = units.find(({ tasks }) => tasks.some((task) => task.title === title));
  return unit !== undefined && !unit.tasks.every(taskDone);
}

// Appends the unit's task record, then removes run/task. The refusals all come first, including reading the unit and HEAD, so a refused call changes nothing.
function taskEnd(args) {
  assertNoArgs(args, "task end");
  const { root, path } = runLedgerPath();
  const ledger = readLedger(path);
  if (isPublishRun(ledger)) throw new Refusal(`this is a publish run, which has no task to end. Nothing was touched: run ${pbCommand("publish")} once G:publish is approved`);
  if (isRefreshRun(ledger)) throw new Refusal(`a refresh run has no task to end. Nothing was touched: run ${pbCommand("pr refresh")} once G:publish is approved`);
  if (ledger.plan?.title && isHumanTitle(ledger.plan.title)) throw new Refusal(`the task "${ledger.plan.title}" is a human task: only a person does it, then picks ${taskDoneCommand(root, ledger.plan.path, ledger.plan.title)}, so the task cannot end. Nothing was touched`);
  if (typeof ledger.plan?.path === "string" && ledger.plan.path !== "") planFile(root, ledger.plan.path);
  // A branch whose line holds a merge that dropped the base's work never gets a task ticked on it (a Mend's included),
  // save the run that repairs that merge: it is never refused naming itself (live, 2026-12-26, pb gap 16: a finished
  // restore run with nothing to restore was refused, naming that run). Its verdict is recorded once its stages pass.
  const repairVerdict = endingRestoreVerdict(root, ledger);
  assertTaskFinished(ledger);
  assertCommitsOnHead(root, ledger);
  assertGreenRunStands(root, path, ledger);
  putAwayWritten(root, ledger, "task end");
  const opened = readUnitForRecord(root, ledger);
  if (opened !== null && repairVerdict !== null) opened.record.repairVerdict = repairVerdict;
  assertConfigChangeInGlobs(root, path, ledger, opened);
  assertNoSkipMarkersAdded(root, ledger, opened);
  assertNoPlaceholderTests(root, ledger);
  // Behaviour with no test is one list (edge-behaviour.mjs): the scenarios the coverage check and the review left join it.
  // A case whose test pb cut for a missing environment is the human's already, never one more send-back. A case a full-env
  // test covers (full_env_test) is built by it once the final check that ran it passed, else the human's: no build can run
  // that test. pb names that test itself when the gap's words name one in the tree and a final check that ran it green
  // (namedFullEnvTest): the coverage agent does not always fill full_env_test.
  const untested = withNamedFullEnvTests(root, ledger, untestedScenarios(root, ledger, loadStages(PLUGIN_ROOT)));
  if (untested.length > 0) updateLedger(path, (current) => ({ ...current, tests: withFullEnvCover(withBlockedGapsLeft(withUntestedGaps(current.tests, untested, { step: "coverage", stage: current.stage.name, attempt: current.stage.attempt }), edgeGapRows(root, current)), finalCheckResults(current)) }));
  const edgeGaps = assertEdgeGapsBuilt(root, path, readLedger(path));
  if (opened !== null && edgeGaps.length > 0) opened.record.edgeGaps = edgeGaps;
  const doneConditions = assertDoneConditionsMet(root, path, ledger);
  const plan = tickedPlan(root, ledger.plan);
  const branch = opened?.unit.branch ?? branchOf(root);
  // Tests the human cut are left to a person: the end names them, with the human's reasons.
  const cut = (Array.isArray(ledger.tests?.cut) ? ledger.tests.cut : []).map(({ id, reason }) => ({ id, reason }));
  // So are the ones existing tests stand for.
  const guards = Object.entries(ledger.tests?.perTest ?? {}).filter(([, record]) => record?.covered?.guard === "existing").map(([id, record]) => ({ id, reason: guardReason(record.covered) }));
  appendTaskRecord(opened);
  markTaskQuestions(opened, ledger);
  queueGapDoubts(root, ledger, edgeGaps);
  for (const { step, ambiguity } of reviewDoubts(root, ledger, loadStages(PLUGIN_ROOT))) doubtAtPublish(root, ledger.task, step, ambiguity);
  for (const { doubt } of doneConditions.filter(({ doubt }) => doubt !== undefined)) doubtAtPublish(root, ledger.task, "done conditions", doubt);
  // A smaller suite is no red one: the human's G:publish answer says whether the task meant to remove those tests.
  const shrank = Array.isArray(ledger.tests?.full?.shrank) && ledger.tests.full.shrank.length > 0 ? shrankDoubt(ledger.tests.full.shrank) : null;
  if (shrank !== null) doubtAtPublish(root, ledger.task, "the suite", shrank);
  const dir = taskDirOf(root);
  keepRun(join(root, ".pairingbuddy", "run"));
  rmSync(dir, { recursive: true });
  if (ledger.taskType === "spike" && !unitHasTasksLeft(root, ledger.plan)) {
    closeUnit(join(root, ".pairingbuddy", "run"));
    // In a plan the close is expected: the loop goes on, and the next unit opens from its own base, never from the spike's.
    return { ok: true, removed: dir, plan, closed: "kept-local", reason: `a spike publishes nothing: the unit is closed and its commits stay on ${branch}`, ...(plan ? { continue: true } : {}) };
  }
  return { ok: true, removed: dir, plan, ...(repairVerdict === null ? {} : { repairVerdict }), ...(doneConditions.length > 0 ? { doneConditions } : {}), ...(cut.length > 0 ? { cut } : {}), ...(guards.length > 0 ? { guards } : {}), ...(shrank === null ? {} : { suiteShrank: shrank }) };
}

const DONE_SENDER = "task end: done conditions";

// Each condition the task states is listed with its evidence (met, unmet, or the review's to judge), and one pb's own
// check finds unmet sends the run back to the safety net, whose done-conditions lens has pb's judgments and whose fixes
// make them true, while those send-backs make progress (limits.mjs). Once they stall, or on a route with no safety net,
// each unmet condition is a doubt G:publish lists with its evidence, and the task ends: never a stop. Returns the rows, for
// the end's own report.
function assertDoneConditionsMet(root, path, ledger) {
  const rows = doneConditionRows(root, ledger);
  const unmet = unmetConditions(rows);
  if (unmet.length === 0) return rows.map(shownRow);
  const gates = gatesFor(loadStages(PLUGIN_ROOT), ledger.taskType);
  const gate = gates.find((g) => g.stage === SAFETY_NET_STAGE);
  if (gate === undefined || !sendBackMayGo(ledger.sentBack, unmet.length)) {
    const after = gate === undefined ? "a route with no safety-net review" : "the safety-net review's fixes stopped making progress";
    return rows.map((row) => (row.met === false ? { ...shownRow(row), doubt: `The task's done condition "${row.condition}" is not met (${row.evidence}), after ${after}. Ship it as it is?` } : shownRow(row)));
  }
  updateLedger(path, (current) => ({ ...reopenStage(current, gate.name, gates), sentBack: [...(current.sentBack ?? []), { from: DONE_SENDER, to: SAFETY_NET_STAGE, seq: current.seq + 1, open: unmet.length }] }));
  throw new Refusal(`${unmetText(unmet)} So the task cannot end yet. The run was sent back to the ${plainName(SAFETY_NET_STAGE)}, which checks them again and fixes them: run ${pbCommand("status --action")} and start the stage it names, then run ${pbCommand("task end")} again`);
}

// The commits past the unit's base, oldest first. One rule for "nothing to publish", in gate eval and in pb publish.
const unitCommits = (root, unit) => runGit(root, ["rev-list", "--reverse", ...ownRange(unit.baseSha, unit.fixBase, unit.refMerges)]).split("\n").filter(Boolean);

// The unit's own commits past baseSha. A fix unit that took its PR's base in by a merge has the base's commits past its
// PR head too, so its base tip (fixBase) is left out; after a rebase fixBase is under baseSha and leaves nothing out.
// The unit's own range: past its base, and past what each ref pb unit merge brought in (refMerges), so that ref's commits
// are never read as the unit's own or a human's.
const ownRange = (baseSha, fixBase, refMerges = []) => [`${baseSha}..HEAD`, ...(typeof fixBase === "string" ? [`^${fixBase}`] : []), ...refShas(refMerges).map((sha) => `^${sha}^2`)];
const refShas = (refMerges) => (Array.isArray(refMerges) ? refMerges : []).map(({ sha }) => sha).filter((sha) => typeof sha === "string" && sha !== "");

// The labels of the plan boxes under the unit's heading, and planUnticked, the unticked [HUMAN] ones (pb task end ticks
// an agent box, a person ticks a human one). Both are null with no plan, no heading to go by, or no such heading;
// planProblem says when the plan cannot be read. planHandDone names the tasks the human recorded with pb human task done.
function unitPlan(root, unit) {
  if (typeof unit.plan !== "string" || unit.plan === "" || typeof unit.unit !== "string" || unit.unit === "") return { planBoxes: null, planUnticked: null, planProblem: null };
  try {
    const tasks = readUnitPlanTasks(root, unit);
    // A task the human skipped is no part of the unit: it needs no record and no tick.
    // Nor does a merge task pb ran itself (pb unit merge): it needs no record.
    const skipped = new Set(tasks.filter((task) => task.skipped === true || (task.mergedByPb === true && task.checked === true)).map(({ title }) => title));
    const boxes = boxesUnder(readFileSync(planFileOf(root, unit.plan), "utf8"), unit.unit)?.filter(({ label }) => !skipped.has(label));
    return { planBoxes: boxes?.map(({ label }) => label) ?? null, planUnticked: boxes ? humanTasksLeft(boxes) : null, planHandDone: handDoneTitles(tasks), planProblem: null };
  } catch (e) {
    return { planBoxes: null, planUnticked: null, planProblem: `the plan ${unit.plan} cannot be read: ${e.code ?? e.message}` };
  }
}

// Null where git says no (or the remote is unreachable): the caller treats that as "nothing there".
function tryGit(cwd, args) {
  try {
    return execFileSync("git", args, { cwd: unitGitCwd(cwd), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: OUTPUT_MAX_BUFFER }).trim();
  } catch {
    return null;
  }
}

// Why the unit branch cannot be pushed as a name: its shape in the argv, then git's own rules for a branch ref.
function branchProblemOf(root, branch) {
  return branchShapeProblem(branch) ?? (tryGit(root, ["check-ref-format", `refs/heads/${branch}`]) === null ? `git does not accept ${JSON.stringify(branch)} as a branch name` : null);
}

// What only a real publish needs: the evidence, and where the branch and the remote stand.
function publishingFacts(root, unit, gitConfig, head) {
  const branchProblem = branchProblemOf(root, unit.branch);
  const usable = branchProblem === null;
  const remoteSha = usable ? (tryGit(root, ["ls-remote", "--", gitConfig.remote, `refs/heads/${unit.branch}`])?.split(/\s/)[0] || null) : null;
  return {
    safetyNets: safetyNetStages(loadStages(PLUGIN_ROOT)), ...unitPlan(root, unit), head, branchProblem,
    branchIsProtected: usable && isProtected(gitConfig, root, unit.branch), currentBranch: branchOf(root),
    branchTip: usable ? tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${unit.branch}`]) : null,
    remoteSha, remoteRebased: remoteSha !== null && remoteIsRebasedCopy(root, unit, remoteSha, head),
  };
}

// HEAD's tree, so a suite on a reworded commit still counts (fullRunStanding).
const suiteTreeFacts = (root, head) => (head === undefined ? {} : { headTree: tryGit(root, ["rev-parse", "--verify", "--quiet", `${head}^{tree}`]) });

// The remote branch holds an earlier copy of the unit from before a rebase: it is not behind HEAD, yet every commit only
// it has makes a change some unit commit makes. Then the push may replace it, leased on that tip. Work only the remote
// has, or a tip whose objects were never fetched, keeps the plain push, which git rejects.
function remoteIsRebasedCopy(root, unit, remoteSha, head) {
  if (tryGit(root, ["merge-base", "--is-ancestor", remoteSha, head]) !== null) return false;
  const onlyRemote = tryGit(root, ["rev-list", `${head}..${remoteSha}`]);
  if (onlyRemote === null) return false;
  const ours = new Set(unitCommits(root, unit).map((sha) => patchIdOf(root, sha)));
  return onlyRemote.split("\n").filter(Boolean).every((sha) => {
    const id = patchIdOf(root, sha);
    return id !== "" && ours.has(id);
  });
}

// Pushes the approved SHA, opens (or adopts) the PR, writes the plan line, deletes the unit's refs and closes the unit.
// The policy is only what the gate hook recorded in the ledger. Facts are read once, steps come from publishSteps.
async function publish(args) {
  assertNoArgs(args, "publish");
  const { root, path } = runLedgerPath();
  const ledger = readLedger(path);
  if (!isPublishRun(ledger)) throw new Refusal(`pb publish needs a publish run, and the open run is a ${ledger.kind} run. Nothing was touched: end the task with ${pbCommand("task end")}, then open the publish run with ${pbCommand("run open --kind publish")}`);
  if (publishApproval(ledger) === "keep-local") return finishKeptLocal(root, ledger);
  const unit = readUnitOrRefuse(root);
  // What goes out is the unit's commits: pb's own test runs' files are put away, and the human's are never a reason to refuse.
  putAwayWritten(root, ledger, "publish");
  // pb publish's tries are spent (its stop cleared since, as a run from before the cap held may have it): it tries nothing
  // more, and stops the run again, so the unit is set aside for the human, never published past its cap. A pull request
  // the human opened by hand is no try: pb adopts it.
  const used = ledger.retries?.publish?.used ?? 0;
  if (ledger.stop === null && stalled(used) && !openPrOnBranch(root, unit.branch, targetBranch(loadGitConfigOrRefuse(root), unit))) {
    updateLedger(path, (current) => (current.stop === null ? { ...current, stop: { reason: publishCapReason(used), seq: current.seq + 1, code: ATTEMPT_CAP } } : current));
    throw new Refusal(`not published: pb publish failed ${used} times in a row with no progress, so it tried nothing more and the run stopped. Nothing was pushed or opened: run ${pbCommand("status --action")}, which sets the unit aside for the human`);
  }
  // The one reading of conflict markers left (unit-end.mjs conflictHold), as the publish run's open reads it.
  const hold = conflictHold(root, unit);
  if (hold !== null) throw new Refusal(`not published: ${hold.reason}. Nothing was pushed or opened: run ${pbCommand("status --action")}, which names the task that resolves them`);
  // Nor while the branch holds a merge that dropped the base's work: pushed, it would revert that work.
  refuseDroppedMerge(root, unit, "not published, nothing was pushed or opened");
  if (unit.stackedOn?.local === true) throw new Refusal(`not published: ${unit.branch} stacks on ${unit.stackedOn.unit}'s branch ${unit.stackedOn.branch}, and ${unit.stackedOn.unit} is not published yet: pb publishes it first, so a unit never goes out before the one it stacks on. Nothing was pushed or opened: run ${pbCommand("status --action")}`);
  // Its PR: line is written once the PR is open, so a plan pb cannot write is refused before anything is pushed.
  if (typeof unit.plan === "string" && unit.plan !== "") planFile(root, unit.plan);
  const gitConfig = loadGitConfigOrRefuse(root);
  const commits = unitCommits(root, unit);
  const mode = gitConfig.pr?.publish;
  // The body bytes and the draft are read once: what the approval is checked against is what gh gets.
  const bound = commits.length === 0 ? null : readBound(root, ledger);
  // A fix unit only rebased onto its moved base has no draft to bind: what goes out is HEAD, its rewritten branch.
  const rebaseOnly = commits.length === 0 && isPureRebase(unit);
  const voidReason = bound === null ? null : refusing(() => publishVoidReason(ledger, root, bound.current));
  const facts = {
    unit, runStop: ledger.stop, publishMode: mode, coordination: bound?.draft.coordination ?? null, commits, approval: publishApproval(ledger), voidReason, lint: bound === null ? null : publishLint(root, bound.current.bodyHash),
    taskRunOpen: !isPublishRun(ledger), runSuite: suiteSummary(ledger.tests?.full),
    ...(rebaseOnly ? { approvalMoved: changeMoveReason(ledger.gates[PUBLISH_GATE] ?? {}, refusing(() => publishFacts(root))) } : {}),
    ...(mode === "none" ? { head: headOf(root) } : bound !== null ? publishingFacts(root, unit, gitConfig, bound.current.headSha) : rebaseOnly ? publishingFacts(root, unit, gitConfig, headOf(root)) : {}),
  };
  Object.assign(facts, suiteTreeFacts(root, facts.head));
  if (voidReason !== null) updateLedger(path, (current) => voidPublish(current, voidReason));
  if (voidReason !== null) reopenApprovedDoubts(root, ledger.gates?.[PUBLISH_GATE]);
  // Commits outside the unit record may be a rebase: pb unit status reconciles that (and runs the suite on it) without
  // sending the approved draft back, so it is named before a missing suite would void the approval.
  if (voidReason === null && facts.head !== undefined && commitsOutsideTasks(facts).length > 0 && baseToReconcile(root, unit, gitConfig)) return reconcileThenPublish(root, unit, args);
  // A suite missing on HEAD is sent back to the draft stage, which runs it, whenever it is all that stands in the way:
  // pb runs its own suite, every time. Another refusal means the unit is not ready, and fixing it may run the suite itself.
  const candidate = facts.head !== undefined && suiteMissingOnHead(facts);
  facts.suiteSendBack = candidate && publishSteps(facts).refusals.length === 1;
  const plan = publishSteps(facts);
  if (plan.refusals.length > 0) {
    if (facts.suiteSendBack) sendBackForSuite(path);
    throw new Refusal(`not published: ${plan.refusals.join("; ")}`);
  }
  // publishSteps only emits a push in a plan that also has open-pr, so open-pr alone marks a publishing plan.
  if ((plan.steps.some((step) => step.do === "open-pr") || rebaseOnly) && baseToReconcile(root, unit, gitConfig)) return reconcileThenPublish(root, unit, args);
  const missing = missingDraftLabels(root, unit, gitConfig, plan.steps, bound);
  if (missing.length > 0) redraftForLabels(path, missing, "nothing was pushed or opened");
  if (plan.steps.some((step) => ["push", "open-pr", "comment"].includes(step.do))) {
    refuseForeignRemote(root, gitConfig.remote);
    refuseLeaks(root, unit, bound, gitConfig);
  }
  try {
    return executePublish(plan.steps, { root, unit, gitConfig, ledger, bound, outsideTasks: commitsOutsideTasks(facts) });
  } catch (e) {
    if (e instanceof PushRejected) stopForRejectedPush(path, e);
    if (e instanceof LabelRefused) redraftForLabels(path, missingLabels([e.label], listRepoLabels(root) ?? []), `${unit.branch} is pushed to ${gitConfig.remote}, but no PR was opened; the push will not repeat`);
    if (e instanceof Refusal) updateLedger(path, recordPublishFailure);
    throw e;
  }
}

// The remote refused the push because its copy of the unit branch has commits this unit does not: someone else pushed
// there. A retry cannot change that, and whose commits stand is the human's call, so the run stops at once, with no
// publish attempt used and the options in plain words.
const REJECTED_PUSH = /\[rejected\]|non-fast-forward|fetch first/;
class PushRejected extends Error {
  constructor(branch, remote) {
    super(`${remote} refused the push of ${branch}`);
    this.branch = branch;
    this.remote = remote;
  }
}

function stopForRejectedPush(path, { branch, remote }) {
  const why = `${branch} on ${remote} has commits this unit does not`;
  const detail = `${remote}'s copy of ${branch} has commits this unit does not have, so ${remote} refused the push: someone else pushed there. Nothing was pushed or opened, and the unit is intact. A retry cannot change that.`;
  const options = [
    `Look at what is on ${remote}/${branch} (git fetch ${remote}, then git log HEAD..${remote}/${branch}).`,
    "If those commits belong in the unit, bring them in, then tell the session to go on: pb stage fail clears the stop.",
    "If they do not, decide with whoever pushed them before anything is overwritten: pb never force-pushes.",
  ];
  updateLedger(path, (ledger) => ({ ...ledger, stop: { reason: detail, seq: ledger.seq + 1, code: BLOCKED, why, detail, options } }));
  throw new Refusal(`not published: ${detail} The run has stopped: tell the human what happened and what they can do: ${options.map((option, i) => `${i + 1}. ${option}`).join(" ")}`);
}

const PUBLISH_SENDER = "publish";
const LABELS_SENDER = "publish-labels";
// No full suite ran on HEAD: the draft stage, which runs it when it is missing, goes again. Its G:publish approval is
// voided, so the draft it writes is approved again.
function sendBackForSuite(path) {
  updateLedger(path, (current) => ({
    ...redoDraft(current, gatesFor(loadStages(PLUGIN_ROOT), current.taskType), "no full suite ran on HEAD"),
    sentBack: [...(current.sentBack ?? []), { from: PUBLISH_SENDER, to: SUITE_STAGE, seq: current.seq + 1 }],
  }));
}

// Refuses a push whose remote is not the unit's home repo (shared-node/repo-boundary.mjs): origin can be repointed after
// unit open, the recorded home cannot.
function refuseForeignRemote(root, remote) {
  const home = homeRepoOf(root);
  const url = tryGit(root, ["remote", "get-url", "--push", remote]);
  const target = url === null ? `remote ${remote}, which has no URL` : identityOf(url, root);
  if (home.slug !== null && target !== home.slug) throw new Refusal(`not published: ${crossRepo(`pb publish's push to ${remote}`, target, home)} Nothing was pushed or opened`);
}

// True only when gh says the repo is private: git-config.json's leak_denylist holds for a public repo and for one gh
// cannot tell.
function repoIsPrivate(root) {
  try {
    return JSON.parse(execFileSync("gh", ["repo", "view", "--json", "isPrivate"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })).isPrivate === true;
  } catch {
    return false;
  }
}

// Refuses, before anything leaves the machine, a secret or personal data in what would go out (shared-node/leak-check.mjs).
// No attempt is used: the human allows a false alarm with pb human leak allow, or the session takes the hit out.
function refuseLeaks(root, unit, bound, gitConfig) {
  const head = bound?.current.headSha ?? "HEAD";
  const messages = unitCommits(root, unit).map((sha) => ({ sha, text: tryGit(root, ["log", "-1", "--format=%B", sha]) ?? "" }));
  const diff = tryGit(root, ["diff", "--no-color", "--no-ext-diff", unit.baseSha, head]) ?? "";
  refuseTextLeaks(root, { ...draftTexts(bound), messages, diff }, gitConfig, "not published");
}

const draftTexts = (bound) => ({ title: bound?.draft.title ?? "", body: bound?.body?.toString("utf8") ?? "", comment: bound?.draft.coordination ?? "" });

function refuseTextLeaks(root, texts, gitConfig, outcome) {
  const denylist = Array.isArray(gitConfig.leak_denylist) && !repoIsPrivate(root) ? gitConfig.leak_denylist.filter((word) => typeof word === "string") : [];
  const pending = pendingLeaks(join(root, ".pairingbuddy", "run"), outgoingFindings(texts, { allowedEmails: authorEmails(root), denylist }));
  if (pending.length > 0) throw new Refusal(leakRefusalText(pending, (verb) => humanCommand(root, verb)).replace(/^not published/, outcome));
}

// Refuses, before the push, a draft label the repo does not have: gh would refuse to open the PR after the push, and
// every retry with the same approved draft would fail the same way. Skipped when the PR is already recorded, when the
// draft has no labels, or when the repo's labels cannot be listed. An open PR on the branch (opened by hand) is adopted
// by the open-pr step whatever its labels, so it is not refused here either.
function missingDraftLabels(root, unit, gitConfig, steps, bound) {
  const open = steps.find((step) => step.do === "open-pr");
  const labels = bound?.draft.labels ?? [];
  if (open === undefined || open.recordedUrl !== null || labels.length === 0) return [];
  const missing = missingLabels(labels, listRepoLabels(root));
  if (missing.length === 0 || openPrOnBranch(root, unit.branch, targetBranch(gitConfig, unit))) return [];
  return missing;
}

// A missing label is no stop and uses no publish attempt: the draft goes back to be written with the repo's labels (the
// draft's lint checks them) and approved again, every time, since the human sees the new draft at G:publish anyway.
function redraftForLabels(path, missing, reached) {
  const named = missing.map(missingLabelText).join("; ");
  updateLedger(path, (current) => ({
    ...redoDraft(current, gatesFor(loadStages(PLUGIN_ROOT), current.taskType), `the draft's labels are not all in the repo: ${named}`),
    sentBack: [...(current.sentBack ?? []), { from: LABELS_SENDER, to: SUITE_STAGE, seq: current.seq + 1 }],
  }));
  throw new Refusal(`not published: the approved pull request draft asks for labels the repo does not have: ${named}. gh refuses to open a PR with them, so ${reached}. The draft goes back to be written with labels the repo has and approved again: run pb status --action and start the step it names.`);
}

// Whether gh knows a PR from the unit branch into the target.
function openPrOnBranch(root, branch, target) {
  try {
    verifiedPr(viewPr(root, branch), branch, target);
    return true;
  } catch {
    return false;
  }
}

// The ledger with one more failed publish counted against the attempts.
function recordPublishFailure(ledger) {
  const used = (ledger.retries?.publish?.used ?? 0) + 1;
  const recorded = { ...ledger, retries: { ...ledger.retries, publish: { used } } };
  if (!stalled(used)) return recorded;
  return { ...recorded, stop: { reason: publishCapReason(used), seq: ledger.seq + 1, code: ATTEMPT_CAP } };
}

const publishCapReason = (used) => `${ATTEMPT_CAP}: pb publish failed ${used} times in a row with no progress`;

// The human answered keep local at G:publish: nothing is pushed or opened, no unit or git state is read, and whatever the
// hook's own cleanup left (unit files, the publish run) goes. Idempotent, so a repeat after a failure finishes the job.
function finishKeptLocal(root, ledger) {
  if (ledger.stop !== null) throw new Refusal(`not published: the run stopped: ${ledger.stop.reason}`);
  const runDir = join(root, ".pairingbuddy", "run");
  if (isPublishRun(ledger)) keepRun(runDir);
  closeUnit(runDir);
  if (isPublishRun(ledger)) endRun(runDir);
  return { ok: true, result: "kept-local", reason: KEPT_LOCAL_REASON };
}

// The draft artifact and the body bytes as they stand, with the binding they make.
function readBound(root, ledger) {
  const draft = readDraft(root, ledger.stage);
  const body = existsSync(prBodyPath(root)) ? readFileSync(prBodyPath(root)) : null;
  return { draft, body, current: refusing(() => currentBinding(root, draft, body)) };
}

function executePublish(steps, ctx) {
  const { root, unit, gitConfig } = ctx;
  const runDir = join(root, ".pairingbuddy", "run");
  const remote = gitConfig.remote;
  let url = null;
  let warnings = [];
  let pendingComment;
  let heldComment;
  let posted;
  for (const step of steps) {
    if (step.do === "push") {
      try {
        runGit(root, pushArgv(remote, step.sha, step.branch, step.leaseFrom), { context: "nothing was pushed or opened; the unit is intact" });
      } catch (e) {
        if (REJECTED_PUSH.test(e.message ?? "")) throw new PushRejected(step.branch, remote);
        throw e;
      }
    } else if (step.do === "set-upstream") {
      runGit(root, upstreamArgv(remote, step.branch), { context: `${step.branch} is on ${remote} but its upstream is not set; run pb publish again, the push will not repeat` });
    } else if (step.do === "open-pr") {
      url = openPr(ctx, step.recordedUrl);
      // Under auto the pull request is a draft, kept for the one approval at the end that marks them all ready.
      if (autoRun(ctx.ledger)) recordDraft(root, { unit: unit.unit ?? unit.branch, url, branch: unit.branch });
    } else if (step.do === "comment") {
      const sent = postComment(ctx, url, step.text);
      warnings = [...warnings, ...sent.warnings, ...(sent.posted ? recordCommented(root, unit, url) : [])];
      pendingComment = sent.pendingComment ?? pendingComment;
      if (sent.posted) posted = postedLine(step.text);
    } else if (step.do === "hold-comment") {
      heldComment = holdComment(root, url, step.text);
      warnings = [...warnings, ...heldComment.warnings];
      heldComment = heldComment.held;
    } else if (step.do === "plan-line") {
      warnings = [...warnings, ...recordPrLine(root, unit, url)];
    } else if (step.do === "delete-refs") {
      deleteUnitRefs(root, step.prefix, url);
    } else {
      const outside = ctx.outsideTasks ?? [];
      const listed = outside.length === 0 ? {} : { outsideTasks: outside };
      if (isPublishRun(ctx.ledger)) keepRun(runDir, { ...(url === null ? {} : { prUrl: url }), ...listed });
      closeUnit(runDir);
      if (isPublishRun(ctx.ledger)) endRun(runDir);
      if (url !== null && typeof unit.unit === "string") retargetChildren(root, unit.unit, url);
      return step.result === "published" ? { ok: true, result: "published", url, warnings, ...listed, ...(posted === undefined ? {} : { posted }), ...(pendingComment === undefined ? {} : { pendingComment }), ...(heldComment === undefined ? {} : { heldComment }) } : { ok: true, result: step.result, reason: step.reason };
    }
  }
}

// After an auto pass nobody saw the comment, so pb does not post it as the human: it keeps the text in the per-PR file and
// records it on the run's ledger (kept with the run), so the report's NEEDS YOU gives the text and the line to post it.
function holdComment(root, url, text) {
  const file = join(root, ".pairingbuddy", "pr-comments", `${url.match(/(\d+)$/)[1]}.md`);
  const command = `gh pr comment ${url} --body-file ${file}`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  } catch (e) {
    return { warnings: [`the comment was not posted on ${url}, and it could not be kept (${e.message}); its text: ${text}`] };
  }
  const held = { url, text, file, command };
  try {
    updateLedger(join(root, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, heldComment: held }));
  } catch (e) {
    return { warnings: [`the comment was not posted on ${url}; it is kept in ${file}, but recording it failed (${e.message}); post it with: ${command}`], held };
  }
  return { warnings: [], held };
}

// Posts the coordination text on the PR from a kept per-PR file outside run/, deleted once it posts. A failure after the
// PR is open never stops the caller: the file stays, and the warning has gh's reason and the one command to post it by
// hand. A failed post is not retried.
function postComment({ root }, url, text) {
  const kept = join(root, ".pairingbuddy", "pr-comments", `${url.match(/(\d+)$/)[1]}.md`);
  try {
    mkdirSync(dirname(kept), { recursive: true });
    writeFileSync(kept, text);
  } catch (e) {
    return { warnings: [`the coordination comment was not posted on ${url} (it could not be saved: ${e.message}); post it by hand`] };
  }
  try {
    execFileSync("gh", ["pr", "comment", url, "--body-file", kept], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    const why = String(e.stderr ?? "").trim() || e.message;
    return {
      warnings: [`the coordination comment was not posted on ${url} (${why}); post it by hand with: gh pr comment ${url} --body-file ${kept}`],
      pendingComment: kept,
    };
  }
  const warnings = [];
  try {
    rmSync(kept, { force: true });
  } catch (e) {
    warnings.push(`the coordination comment was posted, but ${kept} could not be removed: ${e.message}`);
  }
  return { warnings, posted: true };
}

function recordCommented(root, unit, url) {
  try {
    writeJsonAtomic(unitPathOf(root), { ...unit, pr: { ...unit.pr, url, commented: true } });
    return [];
  } catch (e) {
    return [`the coordination comment was posted on ${url}, but recording it failed (${e.message}); do not post it again`];
  }
}

// The PR gh knows for the unit branch, which must be from that branch into the target. Refuses a mismatch.
function verifiedPr(view, branch, target) {
  const wrong = foreignPrReason(view, { branch, target });
  if (wrong !== null) throw new Refusal(`not published: ${wrong}`);
  return view.url;
}

function viewPr(root, branch, context = "", argv = prViewArgv(branch)) {
  const text = run(root, "gh", argv, { context });
  try {
    return JSON.parse(text);
  } catch {
    throw new Refusal(`gh pr view gave output that is not JSON: ${text.slice(0, 200)}`);
  }
}

// Opens the PR for the approved body, title and labels, or adopts the unit's own PR when one exists already (a retry
// after a crash). Records the url in unit.json before anything else is done with it.
function openPr({ root, unit, gitConfig, ledger, bound }, recordedUrl) {
  const target = targetBranch(gitConfig, unit);
  const opened = `${unit.branch} is pushed to ${gitConfig.remote}`;
  let url;
  if (recordedUrl !== null) {
    url = verifiedPr(viewPr(root, unit.branch, `${opened}; the recorded PR ${recordedUrl} could not be checked, run pb publish again`), unit.branch, target);
    if (url !== recordedUrl) throw new Refusal(`not published: unit.json records the PR ${recordedUrl}, but the PR for ${unit.branch} is ${url}`);
    return url;
  }
  url = withBodySnapshot(root, bound.body, (snapshot) => createdPr(root, unit, target, snapshot, bound.draft, ledger.policy?.mode, opened));
  writeJsonAtomic(unitPathOf(root), { ...unit, pr: { url } });
  return url;
}

// gh's refusal of a label the repo does not have: no retry with the same draft can open the PR.
class LabelRefused extends Refusal {
  constructor(message, label) {
    super(message);
    this.label = label;
  }
}

const REFUSED_LABEL = /could not add label: '([^']+)' not found/;

function createdPr(root, unit, target, bodyFile, draft, policyMode, opened) {
  const argv = prCreateArgv({ title: draft.title, bodyFile, base: target, branch: unit.branch, labels: draft.labels, policyMode });
  let printed;
  try {
    printed = run(root, "gh", argv, { context: `${opened}, but the PR was not opened; run pb publish again, the push will not repeat` });
  } catch (failure) {
    let view;
    try {
      view = viewPr(root, unit.branch);
    } catch {
      const label = REFUSED_LABEL.exec(failure.message)?.[1];
      throw label === undefined ? failure : new LabelRefused(failure.message, label);
    }
    return verifiedPr(view, unit.branch, target);
  }
  const url = printed.split("\n").at(-1).trim();
  if (!PR_URL.test(url)) throw new Refusal(`gh printed ${JSON.stringify(url)}, which is not a pull request URL; the PR may be open, run pb publish again and it will be looked up`);
  return url;
}

// The refs under the unit's own prefix, deleted in one transaction. Other units' refs are not touched.
function deleteUnitRefs(root, prefix, url) {
  const refs = runGit(root, ["for-each-ref", "--format=%(refname)", prefix]).split("\n").filter(Boolean);
  if (refs.length === 0) return;
  runGit(root, ["update-ref", "--stdin"], { input: refs.map((ref) => `delete ${ref}\n`).join(""), context: `the PR is open at ${url}; run pb publish again` });
}

// Writes "PR: <url> branch: <branch>" under the unit's heading in its plan. Warnings for what is only worth reporting.
function recordPrLine(root, unit, url) {
  if (typeof unit.plan !== "string" || unit.plan === "") return [];
  try {
    const found = writePrLine(root, unit.plan, unit.unit, `PR: ${url} branch: ${unit.branch}`);
    return found ? [] : [`the plan ${unit.plan} has no heading for the unit ${JSON.stringify(unit.unit)}, so no PR: line was written`];
  } catch (e) {
    throw new Refusal(`the PR was opened (${url}) but the plan ${unit.plan} could not be written: ${e.message}; run pb publish again`);
  }
}

function flagValue(args, flag) {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
}

// One runner for git and gh. `context` says what was reached and what to do next, and is appended to the failure.
function run(cwd, command, args, { context = "", input, trim = true, env, maxBuffer = OUTPUT_MAX_BUFFER } = {}) {
  try {
    const out = execFileSync(command, args, { cwd, encoding: "utf8", input, env: env === undefined ? process.env : { ...process.env, ...env }, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], maxBuffer });
    return trim ? out.trim() : out;
  } catch (e) {
    const why = String(e.stderr ?? "").trim() || e.message;
    throw new Refusal(`${command} ${args.join(" ")} failed: ${why}${context === "" ? "" : `; ${context}`}`);
  }
}

const runGit = (cwd, args, options) => run(unitGitCwd(cwd), "git", args, options);

// Stages paths pb is about to commit (shared-node/stage-paths.mjs), a failure refused with context appended.
const stageToCommit = (root, paths, context) => stagePaths((args) => runGit(root, args, { context, trim: false }), paths);

// --branch <name> names the branch instead of the template. A missing value, or one that looks like a flag, is a usage error.
function chosenBranch(args) {
  if (!args.includes("--branch")) return undefined;
  const name = flagValue(args, "--branch");
  if (name === undefined || name.startsWith("-")) throw new UsageError("--branch needs a branch name that does not start with '-'");
  return name;
}

// Refuses a name that breaks the repo's branch convention (git-config branch_convention.pattern), saying what it expects.
function assertFollowsConvention(gitConfig, branch) {
  const convention = gitConfig.branch_convention;
  if (typeof convention?.pattern !== "string") return;
  let pattern;
  try {
    pattern = new RegExp(convention.pattern);
  } catch {
    throw new Refusal(`branch_convention.pattern is not a valid regular expression: ${convention.pattern}. Nothing was touched: fix it in .pairingbuddy/git-config.json`);
  }
  if (pattern.test(branch)) return;
  const expects = typeof convention.description === "string" ? `: ${convention.description}` : "";
  const examples = Array.isArray(convention.examples) && convention.examples.length ? ` (for example ${convention.examples.join(", ")})` : "";
  throw new Refusal(`branch ${branch} does not follow this repo's branch convention${expects}${examples}. Nothing was touched: name the branch by the convention and pass it with --branch <name>`);
}

// Refuses a protected branch name, one that breaks the repo's convention, and one git itself rejects, before anything changes.
function assertUsableBranch(root, gitConfig, branch) {
  if (isProtected(gitConfig, root, branch)) throw new Refusal(`branch ${branch} is protected; choose another name`);
  assertFollowsConvention(gitConfig, branch);
  try {
    execFileSync("git", ["check-ref-format", "--branch", branch], { cwd: unitGitCwd(root), stdio: "ignore" });
  } catch {
    throw new Refusal(`invalid branch name: ${branch}`);
  }
}

function branchExists(root, branch) {
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: unitGitCwd(root), stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// A UnitRefused from the template (an unknown placeholder) is a refusal; nothing else in the open throws it.
function renderBranchOrRefuse(template, values) {
  try {
    return renderBranch(template, values);
  } catch (e) {
    if (e instanceof UnitRefused) throw new Refusal(e.message);
    throw e;
  }
}

// Fetches the remote, then applies the pure D18 rule to the unit's base. A failed fetch or a base gone from the remote is a refusal.
// A moved or merged base is a refusal carrying the recipe the human types. A reconciled status first remaps the unit's
// commit and task head shas onto the rebased range (refusing when that cannot be done, before anything runs), then runs
// the full suite at HEAD when the unit has tasks, and writes run/unit.json once, with the rebaseSuite record.
// A failed suite is recorded in that write and then refused.
// The mark keeps the hooks from pushing the next stage while the full suite runs (shared-node/unit-status-mark.mjs).
async function unitStatus() {
  const root = toplevel();
  // A take-in named for a held unit taken up (heldBaseRoute) is answered by this call, whatever it finds.
  const unit = withoutHeldBase(root, readUnitOrRefuse(root));
  return withUnitStatusMark(root, () => reconcileUnit(root, unit));
}

async function reconcileUnit(root, unitBefore) {
  const step = reconcileBeforeSuite(root, unitBefore);
  if (step.done !== undefined) {
    // Base first: inside a code run the task's own suites judge the new base, so the full suite runs only to record the
    // task's baseline again when intake recorded one already (and the run goes on), and never refuses.
    // After pb human take-base, also once its conflicts are mended: never on marked code, which no check can judge against.
    const baseline = baselineDue(root, step.done.status) ? await baselineAgain(root) : null;
    return baseline === null ? step.done : { ...step.done, baseline: suiteSummary(baseline) };
  }
  const { unit, result, unitAfterRemap, adopted, marked, left, undone, rebuilt } = step;
  // A rebased fix unit has new commits for its whole PR, so the full suite runs even with no task of its own. Never on
  // conflict-marked code: no suite judges it (live, 2026-12-16: 23 minutes hung on one), and the task that mends the
  // conflicts runs the suite on the mended code.
  // A generator that failed recorded its failed suite already (rebuildAfterTakeIn): no suite runs on outputs it left stale.
  const suite = marked.length === 0 && rebuilt.suite === undefined && (unit.tasks.length > 0 || result.fixRebased) ? await rebaseSuiteOf(root, unit) : null;
  const rebaseSuite = suite === null ? {} : { rebaseSuite: suite.rebaseSuite };
  writeJsonAtomic(unitPathOf(root), { ...reconciledUnit(unitAfterRemap, result), ...rebaseSuite });
  // The failed run is evidence, so it lands in the unit before the refusal.
  if (suite !== null && !suiteGreen(suite.rebaseSuite)) {
    throw new Refusal(`the full suite failed at HEAD ${suite.rebaseSuite.head.slice(0, 7)} after the rebase. pb publish refuses until a full suite passes at HEAD; ${pbCommand("status --action")} names the way on. ${suite.text}`);
  }
  return { ok: true, status: "reconciled", base: result.base, baseSha: result.baseSha, unstack: result.unstack, ...rebaseSuite, ...(adopted.length > 0 && { adopted }), ...undone, ...rebuilt.notes, ...left() };
}

// Everything pb unit status does before a full suite: the base taken in when nothing stands in the way, the unit's commits
// remapped, conflicts handed on, then the generated outputs rebuilt (rebuildAfterTakeIn). { done } when no suite follows
// (the base current, or taken in inside a code run, with inCodeRun set), else what the suite step needs, with rebuilt: the
// rebuild's notes, and the failed suite it recorded in unitAfterRemap, if any.
function reconcileBeforeSuite(root, unitBefore) {
  const { tookIn, ...step } = takeBaseIn(root, unitBefore);
  if (step.done !== undefined) {
    const rebuilt = rebuildAfterTakeIn(root, readUnitOrRefuse(root), { tookIn });
    recordRebuild(root, rebuilt);
    return { ...step, done: { ...step.done, ...rebuilt.notes } };
  }
  const rebuilt = rebuildAfterTakeIn(root, step.unit, { tookIn });
  return { ...step, unitAfterRemap: withRebuild(step.unitAfterRemap, rebuilt), rebuilt };
}

// The unit with its held-base take-in request answered, written when it had one.
function withoutHeldBase(root, unit) {
  if (unit.heldBase === undefined) return unit;
  const { heldBase: _answered, ...rest } = unit;
  writeJsonAtomic(unitPathOf(root), rest);
  return rest;
}

// ---------- a merge that dropped the base's work ----------
// A merge that names the base as its second parent but kept none of its changes in files the unit never touched
// (dropped-base-work.mjs) is never recorded as a take-in, never ticked and never published (live, 2026-12-24: such a merge
// was recorded as done, and later stages built on it). One unpushed and at HEAD is rolled back to its first parent and the
// base taken in again: by pb itself under auto (it fixes the cause at its own level and goes on), by the human otherwise.
// One that is pushed, or has later commits on it, is never rewritten: the unit's next task brings the base's work back in
// a commit on top, never a force-push.

// The first merge on the unit's line that dropped base work still dropped at HEAD, or null: { merge, pushed, rollback,
// reason }. rollback: unpushed, and HEAD itself, so nothing stands on it.
function droppedHoldOf(root, unit, gitConfig = null) {
  // The generators are read without writing git-config.json: most calls find nothing, and a read writes nothing.
  const isGenerated = isGeneratedOf(gitConfig === null ? declaredGenerators(root) : generatorsOf(gitConfig));
  const hold = droppedHold(root, unit, { remote: gitConfig?.remote ?? remoteOf(root), isGenerated });
  return hold === null ? null : { ...hold, reason: droppedText(hold.merge) };
}

// What fixes the hold, in plain words. A unit with no plan runs the task from its own record (unit-end.mjs restoreStep),
// as its Mends run; once that task ran and the work is still dropped, the human brings it back.
function droppedRemedy(unit, hold) {
  const { merge, pushed, rollback } = hold;
  const parent = merge.firstParent.slice(0, 12);
  if (rollback) return `The merge is not pushed and nothing stands on it, so the remedy is to roll the branch back to its first parent ${parent} and take the base in again: pb does that itself in auto mode; here the human decides, with \`git reset --keep ${parent}\` and then ${pbCommand("unit status")}`;
  const why = pushed ? "The merge is pushed" : "Later commits stand on the merge";
  const task = `"${restoreTitle(merge)}"`;
  if (restoreRan(unit, hold)) return `${why}, so pb never rewrites or force-pushes it, and the unit's own task ${task} already ran with the work still dropped: the human brings it back in a commit on top (each file listed takes the base's version at ${merge.base.slice(0, 12)}), or settles that nothing is to restore`;
  if (typeof unit?.plan === "string" && unit.plan !== "") return `${why}, so pb never rewrites or force-pushes it: the unit's next task, ${task}, brings the base's work back in a commit on top. Run ${pbCommand(`plan next ${unit.plan}`)}`;
  if (restoreStepOf(unit, hold) !== null) return `${why}, so pb never rewrites or force-pushes it: the unit has no plan, so its own next task, ${task}, brings the base's work back in a commit on top. ${restoreNext(task)}`;
  return `${why}, so pb never rewrites or force-pushes it, and the unit has no plan to hold the task ${task}: the human brings the work back in a commit on top (each file listed takes the base's version at ${merge.base.slice(0, 12)})`;
}

const restoreNext = (task) => `Open its code run with ${pbCommand("run open --kind code")}: pb takes that task from the unit's record (${task}), so write no task.json for it.`;

// pb task end's reading of the detector, run again at HEAD: any run but the restore run of the held merge is refused; that
// run ends with its verdict (unit-end.mjs restoreVerdict), never refused naming itself. Null when nothing holds the unit.
function endingRestoreVerdict(root, ledger) {
  const unit = openUnitOrNull(root);
  const hold = unit === null ? null : droppedHoldOf(root, unit);
  if (hold === null) return null;
  const verdict = restoreVerdict(ledger, hold);
  if (verdict === null) throw new Refusal(`the task cannot end, and nothing was ticked: ${hold.reason}. ${droppedRemedy(unit, hold)}`);
  return verdict;
}

// Refuses while the unit's line holds a merge that dropped base work; lead says what did not happen.
function refuseDroppedMerge(root, unit, lead, gitConfig) {
  const hold = droppedHoldOf(root, unit, gitConfig);
  if (hold !== null) throw new Refusal(`${lead}: ${hold.reason}. ${droppedRemedy(unit, hold)}`);
}

// The open unit's record when there is one, else null.
const openUnitOrNull = (root) => (existsSync(unitPathOf(root)) ? readUnitOrRefuse(root) : null);

// Whether this session runs in auto mode (auto-mode.mjs): pb's own env (claude -p, a Solo run), else the one reader
// (session-mode.mjs autoNow): the policy the gate hook recorded on the open run, or with no run open the session's record.
const autoHere = (root) => isAutoMode(undefined) || autoNow(root, null);

// The task that brings back the base's work a merge dropped, put first among the unit's tasks still to do, once per
// merge. { title, added }, or null when the unit has no plan to hold it.
function addRestoreTask(root, unit, merge) {
  if (typeof unit?.plan !== "string" || unit.plan === "" || typeof unit.unit !== "string" || unit.unit === "") return null;
  const planPath = planFileOf(root, unit.plan);
  const text = readFileSync(planPath, "utf8");
  const { title, text: taskText } = restoreTask(merge);
  const tasks = parsePlan(text).units.find((u) => u.unit === unit.unit)?.tasks ?? [];
  // One restore task per merge, ever (task-once.mjs): once it ran, a merge still dropped is the human's.
  if (restoreRan(unit, { merge })) return { title, added: false, ran: true };
  const added = !tasks.some((task) => task.title === title && !taskDone(task));
  if (added) writePlanText(planPath, insertTaskInUnit(text, unit.unit, taskText));
  return { title, added };
}

// pb plan next's share: the open unit's task that brings back the base's work a merge it must not rewrite dropped. True
// when a task was added.
function addDroppedRestoreTask(root) {
  const unit = openUnitOrNull(root);
  const hold = unit === null ? null : droppedHoldOf(root, unit);
  return hold !== null && !hold.rollback && addRestoreTask(root, unit, hold.merge)?.added === true;
}

// The unit's line rolled back past the merge that dropped base work (an unpushed merge at HEAD): git reset --keep to its
// first parent, and the merge gone from every record that named it. The base the unit took in last is the fork again
// when the record had moved it to the merge's base. The unit as written.
function rollBackDroppedMerge(root, unit, { merge }) {
  runGit(root, ["reset", "-q", "--keep", merge.firstParent], { context: "the branch is left as it was" });
  const other = (sha) => sha !== merge.sha;
  const without = (field, keep) => (Array.isArray(unit[field]) ? { [field]: unit[field].filter(keep) } : {});
  const key = unit.fixOf ? "fixBase" : "baseSha";
  const fork = typeof unit[key] === "string" && !isAncestor(root, unit[key], "HEAD") ? tryGit(root, ["merge-base", "HEAD", merge.base]) : null;
  const record = {
    ...unit,
    ...(fork ? { [key]: fork } : {}),
    ...without("commits", other),
    ...without("humanCommits", other),
    ...without("baseMerges", ({ sha }) => other(sha)),
    ...without("mergeConflicts", ({ sha }) => other(sha)),
  };
  writeJsonAtomic(unitPathOf(root), record);
  if (existsSync(ledgerPathOf(root))) updateLedger(ledgerPathOf(root), (ledger) => ({ ...ledger, commits: (ledger.commits ?? []).filter((sha) => sha !== merge.sha) }));
  return record;
}

// A take-in's first step: a merge that dropped base work is settled before anything is recorded. {} when there is none;
// { undone, unit } when pb rolled it back (auto, unpushed, at HEAD, clean tree on the unit's branch), so the take-in goes
// on and merges the base again; { held, next, merge } when the unit's next task brings the base's work back. Outside
// auto, a merge pb could roll back is a stop for the human, as is one with no plan to hold the task.
function settleDroppedMerge(root, unit, gitConfig) {
  const hold = droppedHoldOf(root, unit, gitConfig);
  if (hold === null) return {};
  const { sha, base, files, count } = hold.merge;
  const shown = { sha, base, files, count };
  if (hold.rollback && autoHere(root) && remainingFiles(root).length === 0 && branchOf(root) === unit.branch) return { undone: shown, unit: rollBackDroppedMerge(root, unit, hold) };
  const lead = "the base was not taken in, and nothing was recorded";
  if (hold.rollback) throw new Refusal(`${lead}: ${hold.reason}. ${droppedRemedy(unit, hold)}`);
  // The restore run itself is open: its stages bring the work back, and the base waits for its commit.
  if (isRestoreRun(existsSync(ledgerPathOf(root)) ? readLedger(ledgerPathOf(root)) : null, hold)) return { held: `${hold.reason}. The restore run is open and brings the base's work back; the base comes in after its commit lands`, next: `The restore run is open: go on with it, and run ${pbCommand("status --action")} for its next stage.`, merge: shown };
  const held = `${hold.reason}. ${droppedRemedy(unit, hold)}`;
  if (restoreRan(unit, hold)) throw new Refusal(`${lead}: ${held}`);
  if (addRestoreTask(root, unit, hold.merge) !== null) return { held, next: `Run ${pbCommand(`plan next ${unit.plan}`)}: the unit's next task brings the base's work back.`, merge: shown };
  // A unit with no plan: the task is its own next step, from its record. pb's own idle publish run ends first, so the
  // code run can open (nothing was pushed in it).
  const step = restoreStepOf(unit, hold);
  if (step === null) throw new Refusal(`${lead}: ${held}`);
  const ended = idlePublishRunOpen(root) ? endIdlePublishRun(root) : null;
  return { held, next: restoreNext(`"${step.description}"`), merge: shown, ...(ended === null ? {} : { publishRunEnded: true }) };
}

// pb's own publish run, open with no stage running and no pb publish tried: nothing of it was pushed, so it may end.
function idlePublishRunOpen(root) {
  if (openRunOf(root)?.kind !== "publish" || !existsSync(ledgerPathOf(root))) return false;
  const ledger = readLedger(ledgerPathOf(root));
  return !isStageActive(ledger) && (ledger.retries?.publish?.used ?? 0) === 0;
}

// pb's own merge (a take-in, a restack) is checked as any: git's settings can choose a merge that keeps only the unit's
// side (a strategy in branch.<name>.mergeoptions). One that dropped base work is undone at once, back to before, and
// nothing is recorded.
function undoOwnDroppedMerge(root, unit, before) {
  const head = headOf(root);
  if (head === before) return;
  const dropped = droppedBaseWork(root, head, { isGenerated: isGeneratedOf(generatorsOf(loadGitConfigOrRefuse(root))) });
  if (dropped === null) return;
  runGit(root, ["reset", "-q", "--keep", before], { context: "the merge is left on the branch" });
  throw new Refusal(`pb's merge into ${unit.branch} was undone, and nothing was recorded: ${droppedText(dropped)}. git's settings for the repo chose that merge (a strategy in branch.${unit.branch}.mergeoptions, or a merge driver): remove that setting, then run ${pbCommand("unit status")}`);
}

// The base taken in when nothing stands in the way, the unit's commits remapped, conflicts handed on; tookIn says whether
// a take-in came in (made now, or found in HEAD and not recorded yet).
function takeBaseIn(root, unitIn) {
  const gitConfig = loadGitConfigOrRefuse(root);
  freshenMendTasks(root);
  // The mend first (auto-route.mjs mendStep): its resolution committed, then recorded as the run's, before the base is read.
  const mended = commitMend(root, unitIn).notes ?? {};
  recordMendCommits(root, unitIn);
  // A merge that dropped the base's work is never recorded: rolled back and taken in again, or held for the task that
  // brings the work back (settleDroppedMerge).
  const dropped = settleDroppedMerge(root, unitIn, gitConfig);
  if (dropped.held !== undefined) return { tookIn: false, done: { ok: true, status: "held", base: unitIn.base, baseSha: unitIn.baseSha, held: dropped.held, next: dropped.next, droppedBaseWork: dropped.merge, ...mended } };
  const unitBefore = dropped.unit ?? unitIn;
  const mendNotes = { ...mended, ...(dropped.undone === undefined ? {} : { droppedMergeUndone: dropped.undone }) };
  // Conflicts an earlier merge left marked are mended before any base comes in on top of them (auto-route.mjs conflictsFirst).
  const before = conflictFilesLeft(root, unitBefore);
  const status0 = baseStatusFor(root, unitBefore, gitConfig);
  // In a publish run a moved base comes in only when publish must take it (unit-end.mjs publishTakeInOf): else the
  // tested tree goes out as it is, and the pull request's own merge check judges the merge.
  // In any run, a take-in that would leave conflicts for one more Mend from base movement alone is capped the same way, so
  // a Mend never opens on a merge of a base that moved again since the last one (unit-end.mjs baseTakeInDue).
  const inPublish = openRunOf(root)?.kind === "publish";
  const read = status0.status === "moved" && before.length === 0 ? publishTakeInOf(root, unitBefore) : null;
  const leftOut = read !== null && (inPublish || read.why === "capped") ? read : null;
  if (leftOut !== null && !leftOut.take) return { tookIn: false, done: { ok: true, status: "current", base: unitBefore.base, baseSha: unitBefore.baseSha, baseLeftOut: leftOut.text, ...mendNotes } };
  // The one take-in rule (auto-route.mjs takeInStep): a base that cannot come in now is held, never a refusal naming a verb
  // that refuses in turn.
  const step0 = takeInStepOf(root, unitBefore, gitConfig, status0, before);
  if (step0.do === "take-in") rebaseOntoBase(root, unitBefore, gitConfig, status0);
  const result0 = step0.do === "take-in" ? baseStatusFor(root, unitBefore, gitConfig) : status0;
  // A rebase that left a recorded commit unmatched is undone and the base merged in instead, before anything reads HEAD.
  const rebaseUndone = result0.status === "reconciled" && unitBefore.tasks.length > 0 && undoUnmatchedRebase(root, unitBefore, result0.fixRebased ? { ...result0, baseSha: rebasedPrHead(root, unitBefore, result0.fixBase) } : result0, gitConfig);
  const tookIn = step0.do === "take-in" || result0.status === "reconciled";
  const undone = rebaseUndone ? { rebaseUndone: "a recorded commit had no match after the rebase, so pb undid it (git reset --keep to the head before it) and merged the base in instead" } : {};
  // A merge that left conflicts marked recorded them in unit.json: carry that record on.
  const unit = { ...unitBefore, ...(readUnitOrRefuse(root).mergeConflicts ? { mergeConflicts: readUnitOrRefuse(root).mergeConflicts } : {}) };
  const marked = conflictFilesLeft(root, unit);
  // Conflicts pb cannot resolve hand off to the task that does (auto-route.mjs conflictRoute). pb's own idle publish run
  // ends first; a code run ends only when this very take-in left them and its task has nothing of its own yet, and any
  // other mends them inside itself (auto-route.mjs conflictRunStep). Read after the run ends.
  const left = () => {
    if (marked.length === 0) return mendNotes;
    const ended = endRunForConflicts(root, marked, before.length === 0);
    return { ...mendNotes, conflictsLeft: marked, next: conflictMendAction(root, readUnitOrRefuse(root)), ...(ended === "publish" ? { publishRunEnded: true } : ended === "code" ? { codeRunEnded: true } : {}) };
  };
  if (step0.do === "held") {
    return { tookIn, done: { ok: true, status: "held", base: unit.base, baseSha: unit.baseSha, held: step0.why, next: step0.next, ...left() } };
  }
  refuseRebaseNeeded(unit, result0);
  if (result0.status === "current") {
    const adopted = adoptHumanCommits(root, unit);
    return { tookIn, done: { ok: true, status: "current", base: unit.base, baseSha: unit.baseSha, ...(adopted.length > 0 && { adopted }), ...left() } };
  }
  const result = result0.fixRebased ? { ...result0, baseSha: rebasedPrHead(root, unit, result0.fixBase) } : result0;
  const { unit: unitAfterRemap, adopted } = unit.tasks.length > 0 ? remappedUnit(root, unit, result, gitConfig) : { unit, adopted: [] };
  if (inCodeRun(root)) {
    writeJsonAtomic(unitPathOf(root), reconciledUnit(unitAfterRemap, result));
    return { tookIn, inCodeRun: true, done: { ok: true, status: "reconciled", base: result.base, baseSha: result.baseSha, unstack: result.unstack, ...(adopted.length > 0 && { adopted }), ...undone, ...left() } };
  }
  return { tookIn, unit, result, unitAfterRemap, adopted, marked, left, undone };
}

// Ends the open run when conflicts need their own task first: pb's own idle publish run (no stage running and no pb publish
// tried, so nothing was pushed), or a code run conflictRunStep ends (the take-in that just left them, and no commit of its
// task's own: nothing of it is lost; it comes back after the task that resolves them). The kind of run it ended, or null.
function endRunForConflicts(root, marked, madeNow) {
  const kind = openRunOf(root)?.kind;
  if (kind !== "publish" && kind !== "code") return null;
  const ledger = readLedger(ledgerPathOf(root));
  if (isStageActive(ledger)) return null;
  if (kind === "publish") {
    if ((ledger.retries?.publish?.used ?? 0) > 0) return null;
    endIdlePublishRun(root);
    return kind;
  }
  if (conflictRunStep({ run: runForBase(ledger), marked, madeNow }) !== "end") return null;
  keepRun(join(root, ".pairingbuddy", "run"), { endedBecause: "the base's conflicts need the task that resolves them first" });
  rmSync(taskDirOf(root), { recursive: true, force: true });
  return kind;
}

// The commits a code run made outside its stages to mend a base merge's conflicts join its ledger, so its task records
// them at task end, never as a human's (unit-end.mjs mendCommitsOf).
function recordMendCommits(root, unit) {
  if (!inCodeRun(root) || !existsSync(ledgerPathOf(root))) return;
  const path = ledgerPathOf(root);
  const mend = mendCommitsOf(root, readLedger(path), unit);
  if (mend.length > 0) updateLedger(path, (ledger) => ({ ...ledger, commits: [...ledger.commits, ...mend] }));
}

// A base merge's resolution, committed by pb inside a code run with no stage running (auto-route.mjs mendStep "commit"): the
// run's agents cannot commit, so no route asks anyone else to. While the merge's marked files are resolved and not
// committed, the repo's generators (git-config.json "generated") rebuild their outputs first, and every change since the
// merge goes in: the tracked files the resolution touched besides the marked ones, and the outputs (live, 2026-12-16: a
// regenerate after the merge refreshed three bundles no marker was in, and the commit left them in the tree). Once it is
// committed, only outputs still changed go in. Never an untracked file no generator writes, pb's state or the unit's plan:
// those are named in mendLeft instead of being left silently. The repo's hooks and signing run as on any commit.
// { sha, notes }: sha when it committed; notes carry mendLeft and the generator failures (mendGenerator), if any.
function commitMend(root, unit) {
  if (!inCodeRun(root) || isStageActive(readLedger(ledgerPathOf(root))) || conflictFilesLeft(root, unit).length > 0) return {};
  const merge = pendingMendMerge(root, unit);
  if (merge === null) return {};
  const generators = generatorsOf(loadGitConfigOrRefuse(root));
  const resolving = mendResolvedUncommitted(root, unit).length > 0;
  const failed = resolving ? rebuildGenerated(root, generators).failed : [];
  const exclude = typeof unit.plan === "string" && unit.plan !== "" ? [unit.plan] : [];
  const { commit, left } = mendSweep({ entries: statusEntries(root), isGenerated: isGeneratedOf(generators), resolving, exclude });
  const notes = {
    ...(left.length > 0 && { mendLeft: { files: left, note: `pb's commit of the base merge's resolution leaves these out: untracked files no generator writes, or changes made after the resolution was committed. Commit or remove them; if a generator writes them, declare it in .pairingbuddy/git-config.json "generated" (${pbCommand("config propose")} while a run has it pinned)` } }),
    ...(failed.length > 0 && { mendGenerator: { failed: failed.map(failedLine), note: "a generator failed on the resolved sources, so its outputs may be stale: the full suite at the task's end judges the code" } }),
  };
  if (commit.length === 0) return { notes };
  const context = "the resolution is left uncommitted";
  stageToCommit(root, commit, context);
  runGit(root, ["commit", "-q", "-m", `fix: Resolve the conflicts the base merge left at ${merge.sha.slice(0, 7)}`, "--", ...commit], { context });
  return { sha: headOf(root), notes };
}

// Runs each generator whose check says its outputs are stale (every one with no check), then stages each output git sees
// changed. { staged, failed }: the outputs staged, and each generator that failed ({ command, exitCode, excerpt }).
function rebuildGenerated(root, generators) {
  const failed = [];
  for (const { command, check } of generators) {
    if (check !== null && spawnSync(check[0], check.slice(1), { cwd: unitGitCwd(root), stdio: "ignore", timeout: GENERATOR_TIMEOUT_MS }).status === 0) continue;
    const done = spawnSync(command[0], command.slice(1), { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: GENERATOR_TIMEOUT_MS });
    if (done.status !== 0) failed.push({ command: command.join(" "), exitCode: done.status, excerpt: (done.stderr || done.stdout || done.error?.message || `exit ${done.status}`).trim().slice(-1500) });
  }
  const staged = generators.length === 0 ? [] : [...new Set(statusEntries(root).map(({ path }) => path).filter(isGeneratedOf(generators)))];
  stageToCommit(root, staged, "the generated files are left unstaged");
  return { staged, failed };
}

// A failed generator in one line: its command and the last line it printed.
const failedLine = ({ command, excerpt }) => `${command}: ${excerpt.split("\n").at(-1)}`;

// The one step every take-in of the base goes through (a merge or a rebase, clean or with conflicts pb settled, from pb unit
// status, pb unit rebase, pb human take-base, a code run's base first, a publish run's take-in, a fix unit's, a restack),
// and every full suite (fullSuiteFresh): git merges generated files as text and runs no generator, so a take-in that comes
// in clean can leave them stale, as can a task's own commit. When generated-files.mjs rebuildDue says so, the repo's generators (git-config.json "generated") rebuild what their
// checks find stale, and the rebuilt outputs go in as one commit of their own, recorded as the unit's (the run's, in a code
// run), so nothing adopts it as a human's. Always that one commit, never an amend of the merge: it works the same after a
// merge, after a rebase, and for a unit whose merge is already under later commits (an amend could only touch a merge still
// at HEAD); it rewrites no sha pb or a remote may hold; and the merge stays git's own, so its remerge-diff shows no file
// written by hand. A generator that fails, or a commit the repo's hooks refuse, puts the outputs back as HEAD has them and
// records a failed suite at HEAD that names it (generatorFailedSuite): the unit's next step is the Mend, never a silent red.
// tookIn: a take-in came in now; settling: a full suite runs next, or a step ended (rebuildStale).
// { notes, sha, suite }: notes for the caller's output; the commit made, or the failed suite to record, if any.
function rebuildAfterTakeIn(root, unit, { tookIn = false, settling = false }) {
  const generators = declaredGenerators(root);
  if (generators.length === 0) return { notes: {} };
  const due = rebuildDue({ generators, marked: unit === null ? 0 : conflictFilesLeft(root, unit).length, clean: remainingFiles(root).length === 0, onBranch: unit === null || currentBranch(root) === unit.branch, tookIn, settling });
  if (!due) return { notes: {} };
  const { staged, failed } = rebuildGenerated(root, generators);
  if (staged.length === 0 && failed.length === 0) return { notes: {} };
  const commit = failed.length === 0 ? spawnSync("git", ["commit", "-q", "-m", REBUILD_SUBJECT, "--", ...staged], { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) : null;
  if (commit?.status === 0) return { sha: headOf(root), notes: { rebuilt: { files: staged, note: `a take-in of the base left these generated files stale; pb rebuilt them with their generators in one commit of their own (${REBUILD_SUBJECT})` } } };
  putOutputsBack(root, staged);
  const failures = commit === null ? failed : [{ command: "git commit", exitCode: commit.status, excerpt: `the repo's hooks refused the commit of the rebuilt outputs: ${(commit.stderr || commit.stdout).trim()}` }];
  return {
    suite: generatorFailedSuite({ failed: failures, head: headOf(root) }),
    notes: { generatorFailed: { failed: failures.map(failedLine), note: "the generated files could not be rebuilt after the take-in, so they stay as git merged them and the suite counts as failed at HEAD: the unit's next step is the Mend that makes the generator run" } },
  };
}

// What rebuildAfterTakeIn made, recorded where it belongs: the commit in the code run's ledger (in the unit's commits with
// no code run open), the failed suite in the unit. A caller that writes the unit itself afterwards uses withRebuild.
function recordRebuild(root, { sha, suite }) {
  const inRun = sha !== undefined && inCodeRun(root);
  if (inRun) updateLedger(ledgerPathOf(root), (ledger) => ({ ...ledger, commits: [...ledger.commits, sha] }));
  if ((suite !== undefined || (sha !== undefined && !inRun)) && existsSync(unitPathOf(root))) writeJsonAtomic(unitPathOf(root), withRebuild(readUnitOrRefuse(root), { sha: inRun ? undefined : sha, suite }));
}

const withRebuild = (unit, { sha, suite }) => ({ ...unit, ...(sha !== undefined && { commits: [...unit.commits, sha] }), ...(suite !== undefined && { rebaseSuite: suite }) });

// The staged outputs put back as HEAD has them; one HEAD lacks is removed.
function putOutputsBack(root, staged) {
  if (staged.length === 0) return;
  runGit(root, ["reset", "-q", "--", ...staged], { context: "the rebuilt outputs are left in the tree" });
  const inHead = staged.filter((file) => tryGit(root, ["cat-file", "-e", `HEAD:${file}`]) !== null);
  if (inHead.length > 0) runGit(root, ["checkout", "-q", "--", ...inHead], { context: "the rebuilt outputs are left in the tree" });
  for (const file of staged.filter((each) => !inHead.includes(each))) rmSync(join(root, file), { force: true });
}

// A code run (not a publish or refresh run) is open.
const inCodeRun = (root) => openRunOf(root)?.kind === "code";

// How a moved base comes into the unit's branch (auto-route.mjs takeInWay): by a merge once the branch was pushed (it has a
// pull request, is a fix of one, or its remote branch exists), holds a base merge, or has a commit of its own (recorded,
// or past its base in git); only a branch with nothing of its own is rebased.
function takeInWayOf(root, unit, gitConfig) {
  const pushed = Boolean(unit.pr) || Boolean(unit.fixOf) || (typeof unit.branch === "string" && tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${gitConfig.remote}/${unit.branch}`]) !== null);
  const from = unit.fixOf ? unit.fixBase : unit.baseSha;
  const merged = (unit.baseMerges ?? []).length > 0 || (unit.mergeConflicts ?? []).length > 0 || (tryGit(root, ["rev-list", "--merges", "--first-parent", `${from}..HEAD`]) ?? "") !== "";
  const own = (unit.commits ?? []).length + Number(tryGit(root, ["rev-list", "--count", `${from}..HEAD`]) ?? 0);
  return takeInWay({ pushed, merged, own });
}

// Whether the open code run's baseline is recorded again: after a take-in, or behind a base merge HEAD holds, with no
// conflict marker left.
function baselineDue(root, status) {
  if (!inCodeRun(root) || !existsSync(ledgerPathOf(root))) return false;
  const unit = readUnitOrRefuse(root);
  if (conflictFilesLeft(root, unit).length > 0) return false;
  return status === "reconciled" || baselineBehindMerge(root, readLedger(ledgerPathOf(root)), unit);
}

// pb human take-base: the human merges the open unit's moved base in, even under a code run whose task has commits, since
// a merge rewrites no recorded sha (rebase-map.mjs keptByMerge). Held only by a running stage or a dirty tree
// (auto-route.mjs takeBaseHold). Conflicts are left marked and recorded (mergeConflicts); a run whose task has commits goes
// on and mends them before its next stage, one with none ends so the task that resolves them comes first. The unit's own
// worktree is the one it runs in: a parked unit's base is taken in from its own worktree, or after pb unit switch.
async function humanTakeBase(args) {
  if (args.length > 0) throw usageError("human take-base");
  const root = toplevel();
  const unit = readUnitOrRefuse(root);
  const hold = takeBaseHold({ run: existsSync(ledgerPathOf(root)) ? runForBase(readLedger(ledgerPathOf(root))) : null, dirty: remainingFiles(root), marked: conflictFilesLeft(root, unit) });
  if (hold !== null) throw new Refusal(hold);
  const branch = currentBranch(root);
  if (branch !== unit.branch) throw new Refusal(`HEAD is on ${branch ?? "a detached HEAD"}, not the unit's branch ${unit.branch}, so nothing was merged: run it in the unit's own worktree, or take the unit up with ${pbCommand("unit switch")} first`);
  const gitConfig = loadGitConfigOrRefuse(root);
  const result = baseStatusFor(root, unit, gitConfig);
  if (result.status !== "moved" && result.status !== "merged") return { ...(await unitStatus()), next: `Nothing to merge: the base is taken in already. Run ${pbCommand("status --action")}.` };
  const target = baseTarget(unit, gitConfig, result.base);
  mergeLeavingConflicts(root, unit, target, `git merge ${target} failed`);
  const done = await unitStatus();
  const next = done.conflictsLeft === undefined || done.codeRunEnded ? (done.next ?? `The base is merged in and every recorded commit kept its sha. Run ${pbCommand("status --action")}: the run goes on from where it was.`) : `The merge left conflicts marked in ${done.conflictsLeft.join(", ")}; the run goes on and mends them inside this run before its next stage. Run ${pbCommand("status --action")}: it names the step.`;
  return { ...done, merged: target, next };
}

// The plan's base branch (shared-node/plan-base.mjs): where the remote has it, against the trunk, and the step it needs
// before the plan goes on; null when the plan names no base. The trunk is where pull requests go without a plan base.
function planBaseState(root, planPath) {
  const { units, context } = readPlanContext(planPath);
  const base = context.planBase;
  if (base === null) return null;
  const gitConfig = loadGitConfigOrRefuse(root);
  const { remote } = gitConfig;
  const trunk = baseBranch(gitConfig, defaultBranchOf(root, remote));
  if (trunk === null) throw new Refusal(unknownBaseMessage(root, remote));
  if (trunk === base.branch) throw new Refusal(`the plan's Base branch: line names ${trunk}, the trunk itself. Nothing was touched: name the feature branch the plan builds on, or remove the line`);
  runGit(root, ["fetch", "-q", remote], { context: "nothing was touched" });
  const tip = tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${base.branch}`]) || null;
  const trunkRef = `refs/remotes/${remote}/${trunk}`;
  const count = (range) => Number(tryGit(root, ["rev-list", "--count", range]) ?? 0);
  const codeLeft = units.flatMap((u) => u.tasks).filter((t) => !t.human && !taskDone(t)).length;
  // Every unit whose code is not done (an agent task left, or parked unmerged) holds the landing back: it promotes the
  // whole plan. A unit only queued for its [HUMAN] task holds no code.
  const parkedCode = parkedEntries(root).filter((entry) => !(entry.kind === "human-task" && typeof entry.branch !== "string")).map(({ unit }) => unit);
  const unitsLeft = unitsBeforePromotion(units.map((u) => ({ ...u, tasks: u.tasks.filter((t) => !t.human) })), { parked: parkedCode }).length;
  const facts = { codeLeft, unitsLeft, onRemote: tip !== null, behind: tip !== null && count(`${tip}..${trunkRef}`) > 0, ahead:tip !== null && count(`${trunkRef}..${tip}`) > 0, landed: base.pr !== null };
  return { branch: base.branch, trunk, remote, trunkRef, tip, behind: facts.behind, step: baseStep(facts) };
}

// The base's next step before the plan goes on. Creating it is pb's own (it pushes only the trunk's commits, so nothing
// unapproved leaves the machine); landing it waits for the human's approval: a refusal naming the line they type.
function assertPlanBase(root, planPath) {
  const state = planBaseState(root, planPath);
  if (state?.step == null) return;
  if (state.step === "create") {
    runGit(root, ["push", "-q", state.remote, `${state.trunkRef}:refs/heads/${state.branch}`], { context: "nothing was pushed" });
    runGit(root, ["fetch", "-q", state.remote], { context: "the base was created" });
    return;
  }
  throw new Refusal(`${approvalSummary(state)} once the human approves. Nothing was pushed. The human picks ${humanCommand(root, `base ${state.step} --plan ${shellWord(planPath)}`)}`);
}

// pb human base create|update|land [--plan <plan.md>]: the human approves the step the plan's base needs now, and pb does
// the git work. The human's tree and branch are never touched, and nothing is force-pushed.
function humanBase(args) {
  const [step, ...rest] = args;
  const named = rest.length === 0 ? null : rest[0] === "--plan" && rest.length === 2 && !rest[1].startsWith("-") ? rest[1] : undefined;
  if (!["create", "update", "land"].includes(step) || named === undefined) throw usageError("human base");
  const root = toplevel();
  const plan = chosenPlan(named, `human base ${step} --plan`);
  const state = planBaseState(root, plan);
  if (state === null) throw new Refusal(`the plan ${plan} names no base branch: write the line Base branch: <name> under its title first. Nothing was touched`);
  // A moved trunk never holds the plan, but the human may have it merged in whenever the base is behind it.
  const due = step === "update" ? state.step === null && state.behind : state.step === step;
  if (!due) throw new Refusal(`the plan's base ${state.branch} needs ${state.step === null ? "nothing now" : `to ${state.step}`}, not ${step}. Nothing was touched`);
  const problem = branchProblemOf(root, state.branch);
  if (problem !== null) throw new Refusal(`${problem}. Nothing was touched`);
  if (step === "create") runGit(root, ["push", "-q", state.remote, `${state.trunkRef}:refs/heads/${state.branch}`], { context: "nothing was pushed" });
  const mend = step === "update" ? pushTrunkMerge(root, state) : null;
  if (mend !== null) return { ok: true, step, branch: state.branch, mend, next: `Merging ${state.trunk} into ${state.branch} conflicts in ${mend.files.join(", ")}, so nothing was pushed to ${state.branch}. pb opened unit ${mend.branch} on it with the merge's conflicts marked, as a unit's base merge leaves them: run ${pbCommand("status --action")}, which names the Mend that resolves them; its pull request into ${state.branch} carries the merge.` };
  const pr = step === "land" ? openLandingPr(root, state, plan) : undefined;
  return { ok: true, step, branch: state.branch, ...(pr && { pr }), next: `Done: ${baseStepWords(step, state)}. Run ${pbCommand("status --action")} to go on.` };
}

// Merges the trunk into the base in a worktree of its own and pushes the merge, a fast-forward. A conflict pushes nothing
// to the base and takes the mend route (baseMendUnit): { branch, files } then, else null.
function pushTrunkMerge(root, state) {
  const { branch, remote, trunk, trunkRef, tip } = state;
  ensureRunRoot(root);
  const dir = join(root, ".pairingbuddy", "run", `base-merge.${process.pid}`);
  let files = null;
  try {
    runGit(root, ["worktree", "add", "-q", "--detach", dir, tip], { context: "nothing was pushed" });
    if (tryGit(dir, ["merge", "-q", "--no-edit", "-m", `Merge ${trunk} into ${branch}`, trunkRef]) === null) {
      files = (tryGit(dir, ["diff", "--name-only", "--diff-filter=U"]) ?? "").split("\n").filter(Boolean);
    } else {
      rebuildBaseMerge(root, dir);
      runGit(dir, ["push", "-q", remote, `HEAD:refs/heads/${branch}`], { context: "nothing was pushed" });
    }
  } finally {
    tryGit(root, ["worktree", "remove", "--force", dir]);
    rmSync(dir, { recursive: true, force: true });
  }
  return files === null ? null : { branch: baseMendUnit(root, state), files };
}

// A trunk merge git cannot settle goes the way a unit's base merge does (mergeLeavingConflicts): pb opens a unit on a
// branch of its own from the base, merges the trunk in with the conflicts marked and recorded, and the unit's next task
// is the Mend that resolves them (unit-end.mjs conflictMendStep). Its pull request into the base, approved at G:publish,
// carries the resolved merge, so the human answers only that approval. The unit's branch name.
function baseMendUnit(root, { branch: base, trunk, trunkRef, tip }) {
  if (existsSync(unitPathOf(root))) throw new Refusal(`merging ${trunk} into ${base} conflicts, and a unit is open, so pb opened no Mend for it and pushed nothing: finish or park the open unit, then run the human's line again`);
  const held = dirtyHold(remainingFiles(root), "merged", "then run the human's line again");
  if (held !== null) throw new Refusal(held);
  const gitConfig = loadGitConfigOrRefuse(root);
  const slug = `merge-${trunk}-into-${base}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const branch = renderBranchOrRefuse(gitConfig.branch_template, { type: "chore", slug });
  assertUsableBranch(root, gitConfig, branch);
  if (branchExists(root, branch)) throw new Refusal(`branch ${branch}, where pb mends the merge of ${trunk} into ${base}, already exists, so nothing was touched: take it up with ${pbCommand("unit switch")}, or remove it`);
  const unit = { ...newUnit({ branch, base, baseSha: tip, configHash: validatedConfigHash(root), gitConfigHash: fileHash(gitConfigPath(root)) }), type: "chore" };
  writeJsonAtomic(unitPathOf(root), unit, { exclusive: true });
  runGit(root, ["switch", "-q", "-c", branch, tip], { context: "no unit was opened" });
  mergeLeavingConflicts(root, unit, trunkRef, `git merge ${trunkRef} failed`);
  return branch;
}

// The plan base's own take-in rebuilds what git merged as text, as a unit's does (rebuildAfterTakeIn): the generated files
// in one commit of their own on the merge. A generator that fails pushes nothing.
function rebuildBaseMerge(root, dir) {
  const { staged, failed } = rebuildGenerated(dir, declaredGenerators(root));
  if (failed.length > 0) throw new Refusal(`the generated files could not be rebuilt after merging the trunk in (${failed.map(failedLine).join("; ")}), so nothing was pushed`);
  if (staged.length > 0) runGit(dir, ["commit", "-q", "-m", REBUILD_SUBJECT, "--", ...staged], { context: "nothing was pushed" });
}

// Opens the base's pull request into the trunk and writes the plan's Base PR: line under its Base branch: line.
function openLandingPr(root, { branch, trunk }, plan) {
  const { realPlan, text } = readPlan(plan);
  const title = /^#\s+(.+)$/m.exec(text)?.[1].trim() ?? `Land ${branch}`;
  ensureRunRoot(root);
  const body = `Lands ${branch}, the base branch of the plan ${plan}, into ${trunk}.\n`;
  const url = withBodySnapshot(root, body, (bodyFile) => run(root, "gh", ["pr", "create", "--title", title, "--body-file", bodyFile, "--base", trunk, "--head", branch], { context: "no pull request was opened" })).split("\n").pop();
  writePlanText(realPlan, withBasePr(readFileSync(realPlan, "utf8"), url));
  return url;
}

// The task's baseline run again at the new HEAD after a take-in, as pb test --baseline records it; null when intake has
// not recorded one yet (it then runs on the new base by itself).
async function baselineAgain(root) {
  const path = ledgerPathOf(root);
  const { configHash, stage, tests } = readLedger(path);
  if (tests?.baseline === undefined) return null;
  const config = readTestConfig(root, configHash);
  const run = withReach({ ...(await settledSuiteRecord(fullSuiteFresh(config, root), root, stage)), ...lintNote(config, root), head: headOf(root) }, root, config);
  updateLedger(path, (ledger) => ({ ...ledger, tests: { ...ledger.tests, baseline: run } }));
  return run;
}

// With no run open, the commits past the base the unit has not recorded were made by a human between runs: they join the
// unit's commits, in order, and are marked in humanCommits. A run's own commits join at task end, so a run open adopts nothing.
function adoptHumanCommits(root, unit) {
  if (openRunOf(root) !== null) return [];
  const range = ownRange(unit.baseSha, unit.fixBase, unit.refMerges);
  const adopted = runGit(root, ["rev-list", "--reverse", ...range], { context: "nothing was written" }).split("\n").filter((sha) => sha && !unit.commits.includes(sha));
  const { foreignMerges, baseMerges } = mergesIn(root, range, [unit.baseSha, unit.fixBase], unit.refMerges);
  if (adopted.length > 0) refusingAs(() => remapCommits({ recorded: [], range: [], foreignMerges }));
  const withAdopted = adopted.length === 0 ? unit : { ...unit, commits: [...unit.commits, ...adopted], humanCommits: [...(unit.humanCommits ?? []), ...adopted] };
  // A base merge the record missed (an older pb wrote none) is recorded once git shows it, with or without adoption.
  const healed = withBaseMerges(root, withAdopted, baseMerges);
  if (healed !== unit) writeJsonAtomic(unitPathOf(root), healed);
  return adopted;
}

// Takes the open unit's moved base in now, then reconciles as pb unit status does: by a merge for a branch that was pushed,
// holds a base merge or has a commit of its own (auto-route.mjs takeInWay), so pb never rewrites pushed history or a
// recorded commit; a branch with nothing of its own is rebased onto the base. Refused while the take-in is held
// (auto-route.mjs takeInStep: conflicts left marked, a stage running, or a rebase under a task's commits; pb unit status
// then records what it can and says when the base comes in), on a dirty tree, or off the unit's branch; a take-in that
// stops on a conflict is merged in with the conflicts left marked.
async function unitRebase(args = []) {
  if (args.includes("--onto")) return unitRestack(args);
  if (args.length > 0) throw usageError("unit rebase");
  const root = toplevel();
  const unit = readUnitOrRefuse(root);
  const gitConfig = loadGitConfigOrRefuse(root);
  const result = baseStatusFor(root, unit, gitConfig);
  const step = takeInStepOf(root, unit, gitConfig, result, conflictFilesLeft(root, unit));
  if (step.do === "held") throw new Refusal(step.why);
  const branch = currentBranch(root);
  if (branch !== unit.branch) throw new Refusal(`HEAD is on ${branch ?? "a detached HEAD"}, not the unit's branch ${unit.branch}. Nothing was touched`);
  const held = dirtyHold(remainingFiles(root), "rebased", "then run pb unit rebase again");
  if (held !== null) throw new Refusal(held);
  if (step.do === "take-in") rebaseOntoBase(root, unit, gitConfig, result);
  return unitStatus();
}

// pb unit rebase --onto <unit>: the open unit moves onto another unit's branch (restackUnit).
function unitRestack(args) {
  const onto = flagValue(args, "--onto");
  if (args.length !== 2 || typeof onto !== "string" || onto === "" || onto.startsWith("--")) throw usageError("unit rebase");
  return restackUnit(toplevel(), onto);
}

// ---------- pb unit merge: any ref into the open unit's branch ----------
// A plan task like "Bring main into the <unit> branch" cannot run in a stage: a stage's start or stop puts the run's
// uncommitted changes away, and with them a half-done git merge (live, 2026-12-25: an empty merge, then a loop of wiped
// retries). pb brings the ref in itself, with the base take-in's own machinery: fetched, merged (mergeTargetIn), a
// conflict committed marked for the Mend task (mergeLeavingConflicts), a merge that dropped the ref's work undone
// (undoOwnDroppedMerge), and the merge recorded on the unit as a base merge (baseMerges, for publish, the safety net and
// the review) and in refMerges (so the ref's commits are never read as the unit's own). A ref that names the unit's base
// is a take-in: pb unit rebase. With no marker left, the full suite runs and the plan's merge task for the ref is ticked
// once it is green. Refused while a task's run is open (a stage among them), on a dirty tree, or off the unit's branch.
// --continue settles a merge started by hand (MERGE_HEAD) the same way; --abort drops it.
async function unitMerge(args = []) {
  const root = toplevel();
  if (args.length === 1 && args[0] === "--abort") return abortMerge(root);
  if (args.length === 1 && args[0] === "--continue") return continueMerge(root);
  if (args.length !== 1 || args[0].startsWith("-") || args[0] === "") throw usageError("unit merge");
  const ref = args[0];
  const unit = readUnitOrRefuse(root);
  const gitConfig = loadGitConfigOrRefuse(root);
  refuseUnitMerge(root, unit, `run ${pbCommand(`unit merge ${shellWord(ref)}`)} again`);
  fetchOrRefuse(root, gitConfig.remote);
  const target = mergeTargetOf(root, ref, gitConfig.remote);
  if (target === baseTarget(unit, gitConfig, unit.base)) return unitRebase([]);
  if (isAncestor(root, target, "HEAD")) return mergedRefDone(root, ref, { already: true });
  const before = headOf(root);
  // Always a merge commit (--no-ff), so the ref's commits are told from the unit's own by refMerges.
  mergeLeavingConflicts(root, unit, target, `git merge ${target} failed`);
  return recordRefMerge(root, unit, { ref, target, before });
}

// What stands in the way of pb bringing a ref in; again: how to try again once it is cleared.
function refuseUnitMerge(root, unit, again) {
  if (mergeInProgress(root) !== null) throw new Refusal(`a merge is already in progress in the unit's tree. Run ${MERGE_SETTLE}. Nothing was touched`);
  if (branchHoldingRun(root) !== null) throw new Refusal(`a task's run is open, and a stage's start or stop would put a merge in progress away: pb brings the ref in between tasks. Nothing was touched`);
  const branch = currentBranch(root);
  if (branch !== unit.branch) throw new Refusal(`HEAD is on ${branch ?? "a detached HEAD"}, not the unit's branch ${unit.branch}. Nothing was touched`);
  const held = dirtyHold(remainingFiles(root), "merged", `then ${again}`);
  if (held !== null) throw new Refusal(held);
  const marked = conflictFilesLeft(root, unit);
  if (marked.length > 0) throw new Refusal(`conflicts an earlier merge left are still marked in ${marked.join(", ")}: the Mend task resolves them first (${pbCommand(`plan next ${unit.plan ?? ""}`).trim()}). Nothing was touched`);
  refuseDroppedMerge(root, unit, "the ref was not merged, and nothing was touched");
}

// What git merges for a ref: the remote's fresh tip when the remote has a branch by that name, else the ref as given.
function mergeTargetOf(root, ref, remote) {
  if (!ref.startsWith(`${remote}/`) && tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${ref}^{commit}`]) !== null) return `${remote}/${ref}`;
  if (tryGit(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) !== null) return ref;
  throw new Refusal(`"${ref}" names no branch or commit, here or on ${remote}. Nothing was touched`);
}

// The merge pb made recorded on the unit (baseMerges, refMerges, mergeConflicts as mergeTargetIn left them), the generated
// files rebuilt, then the suite and the tick when no marker is left.
async function recordRefMerge(root, unit, { ref, target, before }) {
  const merged = readUnitOrRefuse(root);
  const head = headOf(root);
  if (head === before || tryGit(root, ["rev-parse", "--verify", "--quiet", "HEAD^2"]) === null) return mergedRefDone(root, ref, { already: true });
  const mend = (merged.mergeConflicts ?? []).filter(({ sha }) => !(unit.mergeConflicts ?? []).some((known) => known.sha === sha)).flatMap(({ files }) => files);
  const record = { ...withBaseMerges(root, merged, [head]), refMerges: [...(merged.refMerges ?? []), { sha: head, ref, target, at: new Date().toISOString() }] };
  const rebuilt = rebuildAfterTakeIn(root, record, { tookIn: true });
  writeJsonAtomic(unitPathOf(root), withRebuild(record, rebuilt));
  if (mend.length > 0) {
    addConflictMendTask(root);
    return { ok: true, merged: true, ref, target, head, mend, next: `The merge left conflicts marked in ${mend.join(", ")}: the Mend task resolves them. Run ${pbCommand(`plan next ${unit.plan ?? ""}`).trim()}` };
  }
  return { ...(await mergedRefDone(root, ref, { head })), merged: true, target, ...rebuilt.notes };
}

// A ref that is in the branch, with no marker left: the full suite at HEAD, recorded on the unit, and on green the plan's
// merge task for the ref ticked with pb's line under it. A red suite is refused after it is recorded: pb plan next adds
// the Mend that makes it pass.
async function mergedRefDone(root, ref, { already = false, head = headOf(root) } = {}) {
  const unit = readUnitOrRefuse(root);
  const suite = await rebaseSuiteOf(root, unit);
  writeJsonAtomic(unitPathOf(root), { ...readUnitOrRefuse(root), rebaseSuite: suite.rebaseSuite });
  if (!suiteGreen(suite.rebaseSuite)) throw new Refusal(`${ref} is in the branch, and the full suite failed at HEAD ${head.slice(0, 7)}: the merge task stays open, and ${pbCommand("status --action")} names the way on. ${suite.text}`);
  const ticked = tickMergeTask(root, unit, ref, head);
  return { ok: true, merged: false, ...(already ? { already: true } : {}), ref, head, rebaseSuite: suite.rebaseSuite, ...(ticked === null ? {} : { ticked }) };
}

// The unit's next task still to do, when it is a merge task for ref (ref-merge-task.mjs), ticked with pb's line under it.
// Its title, or null when there is none.
function tickMergeTask(root, unit, ref, head) {
  if (typeof unit.plan !== "string" || unit.plan === "" || typeof unit.unit !== "string") return null;
  const planPath = planFileOf(root, unit.plan);
  const text = readFileSync(planPath, "utf8");
  const task = (parsePlan(text).units.find((u) => u.unit === unit.unit)?.tasks ?? []).find((t) => !taskDone(t));
  if (task === undefined || !sameRef(mergeRefOfTask(task), ref)) return null;
  writePlanText(planPath, withMergedByPb(text, { path: unit.plan, title: task.title }, `${ref} is in the branch at ${head.slice(0, 12)}, and the full suite passed there`));
  return task.title;
}

// Two names of one ref: main and origin/main alike.
const sameRef = (a, b) => typeof a === "string" && typeof b === "string" && a.replace(/^origin\//, "") === b.replace(/^origin\//, "");

// pb unit merge --abort: the merge in progress dropped, the tree back to HEAD.
function abortMerge(root) {
  if (mergeInProgress(root) === null) throw new Refusal("no merge is in progress, so there is nothing to abort. Nothing was touched");
  runGit(root, ["merge", "--abort"], { context: "the merge is left in progress" });
  return { ok: true, aborted: true, head: headOf(root) };
}

// pb unit merge --continue: a merge started by hand settled as pb's own: committed when nothing is left conflicting (and
// undone if it dropped the other side's work), else committed with the conflicts marked for the Mend task; then recorded.
async function continueMerge(root) {
  const mergeHead = mergeInProgress(root);
  if (mergeHead === null) throw new Refusal(`no merge is in progress, so there is nothing to continue. To bring a ref in, run ${pbCommand("unit merge <ref>")}. Nothing was touched`);
  const unit = readUnitOrRefuse(root);
  const branch = currentBranch(root);
  if (branch !== unit.branch) throw new Refusal(`HEAD is on ${branch ?? "a detached HEAD"}, not the unit's branch ${unit.branch}. Nothing was touched`);
  if (existsSync(ledgerPathOf(root)) && isStageActive(readLedger(ledgerPathOf(root)))) throw new Refusal(`a stage is running: the merge is settled between stages. Nothing was touched`);
  const named = /^Merge (?:remote-tracking )?(?:branch|commit) '([^']+)'/.exec(readMergeMsg(root))?.[1];
  const ref = named !== undefined && tryGit(root, ["rev-parse", "--verify", "--quiet", `${named}^{commit}`]) === mergeHead ? named : mergeHead.slice(0, 12);
  const before = headOf(root);
  const conflicted = (tryGit(root, ["diff", "--name-only", "--diff-filter=U"]) ?? "").split("\n").filter(Boolean);
  if (conflicted.length > 0) settleStoppedMerge(root, unit, ref, { before, failed: "git stopped the merge" });
  else {
    runGit(root, ["commit", "-q", "--no-edit"], { context: "the merge is left in progress" });
    undoOwnDroppedMerge(root, unit, before);
  }
  return recordRefMerge(root, unit, { ref, target: mergeHead, before });
}

const readMergeMsg = (root) => {
  const dir = tryGit(root, ["rev-parse", "--absolute-git-dir"]);
  try {
    return dir === null ? "" : readFileSync(join(dir, "MERGE_MSG"), "utf8");
  } catch {
    return "";
  }
};

// ---------- what a name names: one resolver for every verb that takes a unit ----------
// shared-node/unit-names.mjs unitNamed over what pb knows of each unit (its plan title and PR line, its parked id and
// branch, the draft pb opened for it, the open unit), so pb unit switch, pb unit rebase --onto, pb unit rework and pb human
// parked each take a unit by any of its names: a parked, a published and a planned unit alike.

// One candidate per unit pb knows: from the plans of the open unit and the parked ones, the parked units, the drafts pb
// opened and the open unit.
function unitCandidatesOf(root) {
  const open = existsSync(unitPathOf(root)) ? readOpenUnit(root) : null;
  const parked = parkedEntries(root);
  const plans = [...new Set([open?.plan, ...parked.map(({ plan }) => plan)].filter((plan) => typeof plan === "string" && plan !== ""))];
  const planUnits = plans.flatMap((plan) => {
    try {
      return readPlanContext(plan).units;
    } catch {
      // A plan that cannot be read names no unit; the other sources still do.
      return [];
    }
  });
  return unitCandidates({ planUnits, parked, drafts: readDrafts(root), open });
}

// The unit name names, { unit, candidate, entry } (entry: its parked entry, when it is parked), or null when no unit answers
// to it. A name two units answer to is refused: pb never guesses. With lookUp, a name nothing pb keeps answers to is given
// to gh, which knows a pull request by its branch or number too: the plan unit whose PR line is that pull request answers.
function unitByName(root, name, { lookUp = false } = {}) {
  const candidates = unitCandidatesOf(root);
  const named = unitNamed(name, candidates);
  if (named.ambiguous) throw new Refusal(`"${name}" names more than one unit (${named.ambiguous.map((unit) => `"${unit}"`).join(", ")}), so pb does not guess: name it by its plan title or its parked id. Nothing was touched`);
  const url = named.match === null && lookUp ? prUrlNamed(root, name) : null;
  const match = named.match ?? (url === null ? null : (candidates.find(({ pr }) => pr === url) ?? null));
  if (match === null) return null;
  const entry = typeof match.id === "string" ? (parkedEntries(root).find(({ id }) => id === match.id) ?? null) : null;
  return { unit: match.unit, candidate: match, entry };
}

// The URL of the pull request gh knows by name (a branch, a number, a URL), or null.
function prUrlNamed(root, name) {
  try {
    const view = JSON.parse(gh(root, ["pr", "view", "--json", "url", "--", name.replace(/^#/, "")]));
    return typeof view?.url === "string" ? view.url : null;
  } catch {
    return null;
  }
}

// The parked entry name names: its id as given, else whatever the unit answers to.
function parkedEntryNamed(root, name) {
  return readEntry(root, name) ?? unitByName(root, name)?.entry ?? null;
}

// ---------- restack: an open unit moves onto another unit's branch ----------
// A unit can find mid-way that its task needs another unit's work, built on that unit's own branch (parked, or with an
// open pull request) and not on this one. Building it again here duplicates it and conflicts at merge, so pb moves the
// unit onto that branch the way it takes a moved base in (rebaseOntoBase's merge): the branch's head is merged into the
// unit's branch, in the unit's worktree, so no commit of the unit's is rewritten and a branch that holds base merges moves
// too. The unit records the new base (base, baseSha, stackedOn, under) as pb unit open would have, and the merge among its
// base merges. Against its new base the branch then holds only its own work. A merge git cannot settle is committed with
// its conflicts marked for the Mend task, as any base merge's (mergeLeavingConflicts). A branch pb pushed before is
// pushed again, a fast-forward, once no marker is left, and its open pull request goes to the new base (the stacked-PR
// rule). Between tasks only: a task's run records the shas of its own work. When the lower unit merges later, pb unit
// status moves the unit back onto the plan base (unit-status.mjs), as any stacked unit.
function restackUnit(root, onto) {
  const unit = readUnitOrRefuse(root);
  if (unit.fixOf) throw new Refusal(`the open unit fixes the pull request ${unit.fixOf}, whose base is that pull request's own, so it is not restacked. Nothing was touched`);
  const named = unitByName(root, onto, { lookUp: true });
  const name = named?.unit ?? onto;
  if (named?.candidate.open === true || name === unit.unit) throw new Refusal(`"${onto}" is the open unit itself. Nothing was touched`);
  if (unit.stackedOn?.unit === name) return { ok: true, restacked: false, already: true, base: unit.base, baseSha: unit.baseSha };
  if (branchHoldingRun(root) !== null) throw new Refusal(`a task's run is open, and its record holds the shas of its own work: the unit moves onto ${name} between tasks. Nothing was touched`);
  const branch = currentBranch(root);
  if (branch !== unit.branch) throw new Refusal(`HEAD is on ${branch ?? "a detached HEAD"}, not the unit's branch ${unit.branch}. Nothing was touched`);
  const held = dirtyHold(remainingFiles(root), "restacked", `then run pb unit rebase --onto ${shellWord(onto)} again`);
  if (held !== null) throw new Refusal(held);
  const marked = conflictFilesLeft(root, unit);
  if (marked.length > 0) throw new Refusal(`conflicts an earlier merge left are still marked in ${marked.join(", ")}, so the unit was not restacked: mend them first. Nothing was touched`);
  const gitConfig = loadGitConfigOrRefuse(root);
  refuseDroppedMerge(root, unit, "the unit was not restacked, and nothing was touched", gitConfig);
  fetchOrRefuse(root, gitConfig.remote);
  const target = restackTargetOf(root, unit, onto, named, gitConfig);
  const before = headOf(root);
  const remoteSha = tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${gitConfig.remote}/${unit.branch}`]);
  mergeTargetIn(root, unit, target.ref);
  const merged = readUnitOrRefuse(root);
  const mend = (merged.mergeConflicts ?? []).filter(({ sha }) => !(unit.mergeConflicts ?? []).some((known) => known.sha === sha)).flatMap(({ files }) => files);
  const head = headOf(root);
  const isMerge = head !== before && tryGit(root, ["rev-parse", "--verify", "--quiet", "HEAD^2"]) !== null;
  const entry = (unit.otherUnits ?? []).find(({ unit: other }) => other === name);
  const under = [{ unit: name, files: entry?.files ?? [] }, ...(unit.under ?? []).filter(({ unit: other }) => other !== name)];
  const record = { ...(isMerge ? withBaseMerges(root, merged, [head]) : merged), base: target.base, baseSha: target.sha, stackedOn: target.stackedOn, under, ...(unit.otherUnits ? { otherUnits: unit.otherUnits.filter(({ unit: other }) => other !== name) } : {}) };
  const left = mend.length === 0 ? "" : `; the merge left conflicts in ${mend.join(", ")}, marked for the Mend task`;
  const doubt = { step: "restacking the unit", ambiguity: `The unit needed ${name}'s work, which was on ${name}'s own branch, so pb moved this unit onto ${target.base} (${target.sha.slice(0, 12)} merged in${left}) instead of building that work again. Is that the order?`, autoAnswer: `Restacked on ${name}: this unit builds on its work` };
  // The other branch came in as any take-in: generated files git left stale are rebuilt once no marker is left.
  const rebuilt = rebuildAfterTakeIn(root, record, { tookIn: true });
  writeJsonAtomic(unitPathOf(root), decideInUnit(root, withRebuild(record, rebuilt), { gate: "G:next-unit", task: "restacking the unit", doubts: [doubt] }));
  const now = headOf(root);
  const published = remoteSha === null ? {} : republishRestacked(root, unit, gitConfig, { head: now, base: target.base, push: mend.length === 0 });
  return { ok: true, restacked: true, onto: name, base: target.base, baseSha: target.sha, head: now, ...(mend.length === 0 ? {} : { mend }), ...rebuilt.notes, ...published };
}

// The target merged into the unit's branch, as a moved base is (rebaseOntoBase): a merge git cannot settle is aborted and
// made again with its conflicts committed marked for the Mend task (mergeLeavingConflicts).
function mergeTargetIn(root, unit, target) {
  const before = headOf(root);
  const done = spawnSync("git", ["merge", "--no-edit", target], { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (done.status === 0) return undoOwnDroppedMerge(root, unit, before);
  spawnSync("git", ["merge", "--abort"], { cwd: unitGitCwd(root), stdio: "ignore" });
  mergeLeavingConflicts(root, unit, target, (done.stderr || done.stdout).trim().split("\n").at(-1));
}

// Where a unit restacks onto the unit named (unitByName): a parked unit's local branch (at its last green commit when it
// is not green), else the head branch of the unit's open pull request. A unit merged already, closed, unknown or not built
// is refused. ref: what git merges, the branch's name when the merge takes its tip.
function restackTargetOf(root, unit, onto, named, gitConfig) {
  if (named === null) throw new Refusal(`"${onto}" is no parked unit, no published unit and no unit of the open unit's plan, so there is no branch to restack onto. Nothing was touched`);
  const name = named.unit;
  const parked = typeof named.entry?.branch === "string" ? named.entry : null;
  if (parked !== null) {
    const tip = tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${parked.branch}`]);
    const sha = typeof parked.greenSha === "string" ? parked.greenSha : tip;
    if (sha === null) throw new Refusal(`${name}'s branch ${parked.branch} is gone, so the unit was not restacked. Nothing was touched`);
    return { base: parked.branch, sha, ref: sha === tip ? parked.branch : sha, stackedOn: { unit: name, branch: parked.branch, local: true, ...(typeof parked.greenSha === "string" ? { at: parked.greenSha } : {}) } };
  }
  const pr = named.candidate.pr;
  if (typeof pr !== "string" || pr === "") throw new Refusal(`"${name}" is not built yet: it has no branch to restack onto, so the unit does only what stands without it. Nothing was touched`);
  const view = prViewOf(root, { unit: name, pr }, "so the unit was not restacked");
  if (view?.state === "MERGED") throw new Refusal(`${name}'s pull request merged, so its work is on the base already: pb unit rebase takes the base in. Nothing was touched`);
  if (view?.state !== "OPEN" || typeof view.headRefName !== "string") throw new Refusal(`${closedParentReason(name, view?.state) ?? `${name}'s pull request state is unknown`}, so the unit was not restacked. Nothing was touched`);
  const sha = tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${gitConfig.remote}/${view.headRefName}`]);
  if (sha === null) throw new Refusal(`${name}'s branch ${view.headRefName} is not on ${gitConfig.remote}, so the unit was not restacked. Nothing was touched`);
  return { base: view.headRefName, sha, ref: `${gitConfig.remote}/${view.headRefName}`, stackedOn: { unit: name, pr, branch: view.headRefName } };
}

// A restack that could not be made leaves the unit as it was, with a doubt pb decided: the unit goes on without the
// other unit's work, and the end review shows why.
function restackLeft(root, unit, onto, why, conflicts) {
  const doubt = { step: "restacking the unit", ambiguity: `pb could not move this unit onto ${onto}'s branch: ${why}. Nothing was rewritten: the unit stays on ${unit.base} as it was. Does it need ${onto}'s work?`, autoAnswer: `Left on ${unit.base}: do only what stands without ${onto}'s work, and name the part that needs it in the draft` };
  writeJsonAtomic(unitPathOf(root), decideInUnit(root, readUnitOrRefuse(root), { gate: "G:next-unit", task: "restacking the unit", doubts: [doubt] }));
  return { ok: true, restacked: false, onto, why, conflicts };
}

// A restacked unit whose branch pb pushed before: the merge goes on top of what was pushed, so it is pushed as a plain
// fast-forward, never forced, and its open pull request goes to the new base. A merge with conflicts left marked is not
// pushed (pb publish pushes once the Mend is done), and the pull request still goes to the new base. A push or edit that
// fails is a warning: the local unit is restacked, and pb publish pushes again.
function republishRestacked(root, unit, gitConfig, { head, base, push }) {
  const warnings = [];
  if (push) {
    try {
      runGit(root, pushArgv(gitConfig.remote, head, unit.branch), { context: "the unit is restacked locally; pb publish pushes it" });
    } catch (e) {
      return { pushed: false, warnings: [e.message] };
    }
  }
  const pushed = push ? { pushed: true } : { pushed: false };
  let view = null;
  try {
    view = JSON.parse(gh(root, ["pr", "view", "--json", "url,state,baseRefName", "--", unit.branch]));
  } catch {
    // no pull request for the branch yet
  }
  if (view?.state === "OPEN" && typeof view.url === "string" && view.baseRefName !== base) {
    try {
      gh(root, ["pr", "edit", view.url, "--base", base]);
      return { ...pushed, prBase: { url: view.url, base } };
    } catch (e) {
      warnings.push(`the pull request ${view.url} still goes to ${view.baseRefName}: ${e.message}`);
    }
  }
  return { ...pushed, ...(warnings.length > 0 ? { warnings } : {}) };
}

// The take-in rule (auto-route.mjs takeInStep) on the unit's state: a moved or merged base comes in at once when nothing
// holds it (no conflicts left marked, no run holding the branch), HEAD is on the unit's branch and the tree is clean.
// Teams merge to the base all the time, so this is routine, not a human step.
function takeInStepOf(root, unit, gitConfig, result, marked) {
  const run = existsSync(ledgerPathOf(root)) ? runForBase(readLedger(ledgerPathOf(root))) : null;
  return takeInStep({
    moved: result.status === "moved" || result.status === "merged",
    run,
    way: takeInWayOf(root, unit, gitConfig),
    marked,
    onBranch: currentBranch(root) === unit.branch,
    clean: remainingFiles(root).length === 0,
  });
}

// git rebase --onto the base's remote tip; a branch that has already merged its base is brought up by another merge, since
// a rebase would replay the merged work. One that stops on a conflict is aborted, and the base is merged in with the
// conflicts left marked (mergeLeavingConflicts): never a manual merge for the session or the human.
function rebaseOntoBase(root, unit, gitConfig, result) {
  const target = baseTarget(unit, gitConfig, result.base);
  // From where the branch left its base (a fix unit's fixBase), so a merge at or under baseSha counts too; a pushed branch
  // is merged too (auto-route.mjs takeInWay).
  const merging = takeInWayOf(root, unit, gitConfig) === "merge" || (tryGit(root, ["rev-list", "--merges", "--first-parent", `${result.from ?? unit.baseSha}..HEAD`]) ?? "") !== "";
  const how = merging ? "merge" : "rebase";
  const argv = merging ? ["merge", "--no-edit", target] : ["rebase", "--onto", target, result.from, unit.branch];
  const before = headOf(root);
  const done = spawnSync("git", argv, { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (done.status === 0) return merging ? undoOwnDroppedMerge(root, unit, before) : undefined;
  spawnSync("git", [how, "--abort"], { cwd: unitGitCwd(root), stdio: "ignore" });
  mergeLeavingConflicts(root, unit, target, (done.stderr || done.stdout).trim().split("\n").at(-1));
}

// A base merge or a restack git cannot settle is never left to a person (2026-12-12): pb merges the target in with the
// conflicts marked in their files, commits that merge on the unit's local branch (nothing is pushed; the repo's commit
// hook is skipped for this one commit, since its files hold markers on purpose), and records them in unit.mergeConflicts.
// pb plan next then adds a task that resolves them through the normal task path, and pb publish refuses while any marker
// is left. A merge that fails with no conflicting file is aborted and refused, as git gives no files to resolve. A
// CHANGELOG.md where each side only added entries under [Unreleased] is resolved by pb first (keepBothChangelogs): with
// nothing else conflicting the merge is committed as any other, and no task is needed.
function mergeLeavingConflicts(root, unit, target, why) {
  const before = headOf(root);
  const merged = spawnSync("git", ["merge", "--no-ff", "--no-edit", target], { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (merged.status === 0) return undoOwnDroppedMerge(root, unit, before);
  settleStoppedMerge(root, unit, target, { before, failed: (merged.stderr || merged.stdout).trim().split("\n").at(-1) || why });
}

// A merge git stopped on (MERGE_HEAD set), settled as pb settles its own: the conflicts pb resolves are resolved, the rest
// committed marked for the Mend task and recorded in unit.mergeConflicts. before: HEAD before the merge; failed: git's
// last words, for a merge that stopped with no conflicting file.
function settleStoppedMerge(root, unit, target, { before, failed }) {
  const generators = generatorsOf(loadGitConfigOrRefuse(root));
  const conflicted = (tryGit(root, ["diff", "--name-only", "--diff-filter=U"]) ?? "").split("\n").filter(Boolean);
  if (conflicted.length === 0) {
    spawnSync("git", ["merge", "--abort"], { cwd: unitGitCwd(root), stdio: "ignore" });
    throw new Refusal(`the merge of ${target} into ${unit.branch} failed with no conflicting file to resolve, so it was aborted and the branch is as it was: ${failed}`);
  }
  const kept = keepBothChangelogs(root, conflicted);
  // Generated files are never the Mend's: each takes the base's side now and is rebuilt once no source holds a marker. A
  // file no commit of the unit's own changed has nothing of the unit's to keep: it takes the base's side too (mergeSplit).
  const unitFiles = tryGit(root, ["log", "--no-merges", "--format=", "--name-only", "HEAD", "--not", target]);
  const { generated, baseSide = [], mend } = mergeSplit({ conflicted, resolved: kept.map(({ file }) => file), isGenerated: isGeneratedOf(generators), ...(unitFiles === null ? {} : { unitFiles: unitFiles.split("\n").filter(Boolean) }) });
  const taken = [...takeGeneratedSides(root, generated), ...takeGeneratedSides(root, baseSide)];
  if (mend.length === 0 && committedKeptMerge(root, unit, target, { kept, taken, generators, baseSide })) return undoOwnDroppedMerge(root, unit, before);
  // A refused commit put every marker back: all the files are the Mend's.
  const files = mend.length === 0 ? conflicted : mend;
  // A file the unit deleted that the base changed: the add below keeps the base's copy, so the record names the deletion
  // and the Mend deletes it again (unit-end.mjs conflictsLeft).
  const deleted = unitDeletedIn((tryGit(root, ["status", "--porcelain", "--", ...files]) ?? "").split("\n")).filter((file) => files.includes(file));
  stageToCommit(root, conflicted, "the merge is left in progress");
  runGit(root, ["commit", "--no-verify", "-q", "-m", `Merge ${target} into ${unit.branch}, conflicts left marked for the unit's next task\n\nMarked: ${files.join(", ")}`], { context: "the merge is left in progress" });
  const sha = headOf(root);
  // The renames the merge brought whose old paths the tree still names: the Mend points each at its new path.
  const renamed = typeof before === "string" ? renameLeftovers(root, renamesBetween(root, before, sha)) : [];
  const current = readUnitOrRefuse(root);
  // at: when, so publish caps the take-ins that leave a Mend from base movement alone (publish-take-in.mjs).
  writeJsonAtomic(unitPathOf(root), { ...current, mergeConflicts: [...(current.mergeConflicts ?? []), { sha, target, files, ...(deleted.length === 0 ? {} : { deleted }), ...(renamed.length === 0 ? {} : { renamed }), at: new Date().toISOString() }] });
  freshenMendTasks(root);
}

// The CHANGELOG.md files of a stopped merge pb resolves itself (shared-node/changelog-merge.mjs keepBothChangelog), each
// written back resolved: read in diff3 style, so the rule sees what the merge base had there. A file the rule leaves
// marked, or one with no merge-base version (added on both sides), keeps git's own markers. Each resolved file comes with
// the marked text git left, so a refused commit can put it back.
function keepBothChangelogs(root, conflicted) {
  const kept = [];
  for (const file of conflicted.filter(isChangelogPath)) {
    if (tryGit(root, ["rev-parse", "-q", "--verify", `:1:${file}`]) === null) continue;
    const path = join(root, file);
    const marked = readFileSync(path, "utf8");
    if (spawnSync("git", ["checkout", "--conflict=diff3", "--", file], { cwd: unitGitCwd(root), stdio: "ignore" }).status !== 0) continue;
    const resolved = keepBothChangelog(readFileSync(path, "utf8"));
    writeFileSync(path, resolved ?? marked);
    if (resolved !== null) kept.push({ file, marked });
  }
  return kept;
}

// Each conflicted generated file takes the base's side (the unit's when the base deleted it, none when both sides did),
// staged with no marker: its generator rebuilds it from the merged sources. Each comes with the marked text git left (null
// when there was no file), so a refused commit can put it back.
function takeGeneratedSides(root, files) {
  return files.map((file) => {
    const path = join(root, file);
    const marked = existsSync(path) ? readFileSync(path, "utf8") : null;
    const side = ["--theirs", "--ours"].find((which) => spawnSync("git", ["checkout", which, "--", file], { cwd: unitGitCwd(root), stdio: "ignore" }).status === 0);
    if (side === undefined) runGit(root, ["rm", "-q", "--ignore-unmatch", "--", file], { context: "the merge is left in progress" });
    else stageToCommit(root, [file], "the merge is left in progress");
    return { file, marked };
  });
}

// The merge committed with every conflict resolved by pb: CHANGELOGs kept both ways, generated files rebuilt by their
// generators from the merged sources (every other output they find stale too). The repo's hooks and signing run as on any
// commit. False when a generator failed or the commit was refused: the files get git's markers back, for the Mend task as
// any other conflict, whose commit rebuilds the outputs once the sources are fixed.
function committedKeptMerge(root, unit, target, { kept, taken, generators, baseSide = [] }) {
  const files = kept.map(({ file }) => file);
  stageToCommit(root, files, "the merge is left in progress");
  const rebuilt = taken.length > 0 || generators.length > 0 ? rebuildGenerated(root, generators) : { staged: [], failed: [] };
  const outputs = [...new Set([...taken.map(({ file }) => file).filter((file) => !baseSide.includes(file)), ...rebuilt.staged])];
  const message = [
    `Merge ${target} into ${unit.branch}`,
    ...(files.length > 0 ? [`pb kept both sides' entries in ${files.join(", ")}: each side only added lines under [Unreleased], so the unit's come first and the base's follow.`] : []),
    ...(baseSide.length > 0 ? [`pb took the base's side of ${baseSide.join(", ")}: no commit of the unit's own changed them.`] : []),
    ...(outputs.length > 0 ? [`pb rebuilt the generated files ${outputs.join(", ")} with their generators from the merged sources.`] : []),
  ].join("\n\n");
  if (rebuilt.failed.length === 0 && spawnSync("git", ["commit", "-q", "-m", message], { cwd: unitGitCwd(root), stdio: "ignore" }).status === 0) return true;
  for (const { file, marked } of [...kept, ...taken]) if (marked !== null) writeFileSync(join(root, file), marked);
  return false;
}

// The patch-id of a commit's change. run reads the diff with the shared output limit, past the default 1 MB.
function patchIdOf(root, sha) {
  const context = "nothing was written";
  const diff = runGit(root, ["diff-tree", "-p", "--root", sha], { trim: false, context });
  const out = runGit(root, ["patch-id", "--stable"], { input: diff, context });
  return out.split(/\s+/)[0];
}

// Runs a pure shared-node rule; its own refusals become Refusals.
function refusingAs(rule) {
  try {
    return rule();
  } catch (e) {
    if (e instanceof UnitStatusRefused) throw new Refusal(e.message);
    throw e;
  }
}

// The unit's commits and task head shas moved onto the rebased range; a mapping that cannot be made is a refusal. A range
// commit no recorded one matched was made by a human between runs: it is adopted into commits and marked in humanCommits.
function remappedUnit(root, unit, result, gitConfig) {
  const { mapping, adopted, baseMerges } = refusingAs(() => remapOf(root, unit, result, gitConfig));
  const remap = (sha) => mapping[sha] ?? (sha === unit.baseSha ? result.baseSha : sha);
  const humanCommits = [...(unit.humanCommits ?? []).map(remap), ...adopted];
  const remapped = { ...unit, commits: [...unit.commits.map(remap), ...adopted], tasks: unit.tasks.map((task) => ({ ...task, headSha: remap(task.headSha) })) };
  return { unit: withBaseMerges(root, humanCommits.length === 0 ? remapped : { ...remapped, humanCommits }, baseMerges), adopted };
}

// The unit's recorded commits mapped onto its range at HEAD (rebase-map.mjs), with the range's base merges. Throws the
// rule's own refusals as they are, an UnmatchedCommit among them.
function remapOf(root, unit, result, gitConfig) {
  const gitLines = (args) => runGit(root, args, { context: "nothing was written" }).split("\n").filter(Boolean);
  const range = ownRange(result.baseSha, result.fixBase ?? unit.fixBase, unit.refMerges);
  const { foreignMerges, baseMerges } = mergesIn(root, range, [result.baseSha, unit.baseSha, result.fixBase, unit.fixBase], unit.refMerges);
  // A base taken in by a merge rewrote nothing: every recorded commit keeps its sha, and the rest of the range is adopted.
  if (keptByMerge({ recorded: unit.commits, headContains: (sha) => isAncestor(root, sha, "HEAD") })) {
    remapCommits({ recorded: [], range: [], foreignMerges });
    const rangeShas = gitLines(["rev-list", "--reverse", ...range]);
    // The open run's own commits are its task's, recorded at task end.
    const runCommits = existsSync(ledgerPathOf(root)) ? (readLedger(ledgerPathOf(root)).commits ?? []) : [];
    return { mapping: Object.fromEntries(unit.commits.map((sha) => [sha, sha])), adopted: rangeShas.filter((sha) => !unit.commits.includes(sha) && !runCommits.includes(sha)), baseMerges };
  }
  const rangeCommits = gitLines(["rev-list", "--reverse", ...range]).map((sha) => ({ sha, patchId: patchIdOf(root, sha) }));
  const recorded = unit.commits.map((sha) => ({ sha, patchId: patchIdOf(root, sha) }));
  return { ...remapCommits({ recorded, range: rangeCommits, foreignMerges, mergeCommand: `git merge ${baseTarget(unit, gitConfig, result.base)}` }), baseMerges };
}

// A rebase that left a recorded commit with no match (live, 2026-12-16: docs commits whose files auto-merged differently)
// is undone by pb and the base merged in instead, as the refusal used to tell the session to do by hand: git reset --keep
// to the head before it (ORIG_HEAD), then the merge, its conflicts left marked for the Mend task like any base merge's.
// Only when rebase-map.mjs undoesRebase says it is safe; else the refusal stands for the human. Whether it was undone.
function undoUnmatchedRebase(root, unit, result, gitConfig) {
  try {
    remapOf(root, unit, result, gitConfig);
    return false;
  } catch (e) {
    if (!(e instanceof UnmatchedCommit)) return false;
  }
  const before = tryGit(root, ["rev-parse", "--verify", "--quiet", "ORIG_HEAD^{commit}"]);
  const target = baseTarget(unit, gitConfig, result.base);
  const ownOf = (rev) => Number(tryGit(root, ["rev-list", "--count", "--no-merges", rev, "--not", target]) ?? Number.NaN);
  const facts = {
    before,
    beforeHoldsRecorded: before !== null && unit.commits.every((sha) => isAncestor(root, sha, before)),
    beforeOwn: before === null ? Number.NaN : ownOf(before),
    headOwn: ownOf("HEAD"),
    onBranch: currentBranch(root) === unit.branch,
    clean: remainingFiles(root).length === 0,
  };
  if (!undoesRebase(facts)) return false;
  runGit(root, ["reset", "-q", "--keep", before], { context: "the rebase is left as it was" });
  mergeLeavingConflicts(root, unit, target, `git merge ${target} failed`);
  return true;
}

const isAncestor = (root, sha, of) => tryGit(root, ["merge-base", "--is-ancestor", sha, of]) !== null;

// What git merges to take the unit's base in: its local branch when it stacks on a local one, else the remote tip.
const baseTarget = (unit, gitConfig, base) => (unit.stackedOn?.local === true ? base : `${gitConfig.remote}/${base}`);

// The merge commits of a range, told apart: a two-parent merge with at most one parent outside the base brings the base
// in; every other merge brings in something pb never saw.
function mergesIn(root, range, bases, refMerges = []) {
  const baseShas = [...new Set(bases.filter((sha) => typeof sha === "string"))];
  const onBase = (sha) => baseShas.some((base) => isAncestor(root, sha, base));
  const merges = runGit(root, ["rev-list", "--merges", "--parents", ...range], { context: "nothing was written" }).split("\n").filter(Boolean).map((line) => line.split(" "));
  // A ref pb unit merge brought in (unit.refMerges) counts as a base merge: pb made it and checked it as one.
  const known = new Set(refShas(refMerges));
  const bringsBase = ([sha, ...parents]) => known.has(sha) || (parents.length === 2 && parents.filter((parent) => !onBase(parent)).length <= 1);
  return { baseMerges: merges.filter(bringsBase).map(([sha]) => sha).reverse(), foreignMerges: merges.filter((merge) => !bringsBase(merge)).map(([sha]) => sha) };
}

// The unit's base merges, each with the files whose merged content is not what git would have made by itself: those were
// written by hand, so no review has seen them (resolved), except the ones pb resolved itself (pbResolved, splitResolved).
// A record an older pb wrote, with pb's own union among its files resolved by hand, is judged again (live: each such
// merge asked for a review, and the review's own take-in of the moved base made the next one).
function withBaseMerges(root, unit, shas) {
  const before = unit.baseMerges ?? [];
  const rejudged = before.map((merge) => (merge.pbResolved === undefined && merge.reviewed === undefined && (merge.resolved ?? []).some(isChangelogPath) ? { ...merge, ...splitResolved(root, merge.sha, merge.resolved) } : merge));
  // pb's own base merges (mergeConflicts) count once HEAD holds them, also one at or under baseSha an older pb left unrecorded.
  const own = (unit.mergeConflicts ?? []).map(({ sha }) => sha).filter((sha) => typeof sha === "string" && isAncestor(root, sha, "HEAD"));
  const fresh = [...new Set([...own, ...shas])].filter((sha) => !rejudged.some((merge) => merge.sha === sha)).map((sha) => ({
    sha,
    ...splitResolved(root, sha, runGit(root, ["log", "-1", "--remerge-diff", "--name-only", "--format=", sha], { context: "nothing was written" }).split("\n").filter(Boolean)),
  }));
  return fresh.length === 0 && rejudged.every((merge, i) => merge === before[i]) ? unit : { ...unit, baseMerges: [...rejudged, ...fresh] };
}

// A merge's files that differ from git's own merge, told apart: a CHANGELOG.md whose committed text is the union pb's
// rule makes of the two sides over their merge base (changelog-merge.mjs isKeptBothChangelog, checked on git's diff3 merge
// of the three versions) was resolved by pb (pbResolved); every other file was resolved by hand. pbResolved is there
// whenever a CHANGELOG.md was among the files, so the record is judged once.
function splitResolved(root, sha, files) {
  if (!files.some(isChangelogPath)) return { resolved: files };
  const pbResolved = files.filter((file) => isChangelogPath(file) && isPbUnion(root, sha, file));
  return { resolved: files.filter((file) => !pbResolved.includes(file)), pbResolved };
}

// Whether a merge's text of `file` is pb's own union of its two parents' (changelog-merge.mjs isKeptBothChangelog). False
// where a side or the merge base lacks the file, as pb's rule then leaves git's markers.
function isPbUnion(root, sha, file) {
  const [ours, theirs] = [tryGit(root, ["rev-parse", "--verify", "--quiet", `${sha}^1`]), tryGit(root, ["rev-parse", "--verify", "--quiet", `${sha}^2`])];
  const mergeBase = ours === null || theirs === null ? null : tryGit(root, ["merge-base", ours, theirs]) || null;
  const versions = [ours, mergeBase, theirs, sha].map((rev) => blobAt(root, rev, file));
  if (versions.some((bytes) => bytes === null)) return false;
  const dir = mkdtempSync(join(tmpdir(), "pb-union-"));
  try {
    const [oursPath, basePath, theirsPath] = ["ours", "base", "theirs"].map((name, i) => {
      const path = join(dir, name);
      writeFileSync(path, versions[i]);
      return path;
    });
    const merged = spawnSync("git", ["merge-file", "-p", "--diff3", "-L", "ours", "-L", "base", "-L", "theirs", oursPath, basePath, theirsPath], { cwd: unitGitCwd(root), encoding: "utf8", maxBuffer: OUTPUT_MAX_BUFFER });
    // merge-file exits with the number of conflicts it left (capped at 127); anything else is an error.
    if (merged.error || merged.status === null || merged.status > 127) return false;
    return isKeptBothChangelog(merged.stdout, versions[3].toString("utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The full suite at the rebased HEAD, recorded as passed and the head it ran at; a failed one also keeps each failing run
// (failingRuns), so what broke, and a runner stopped at its limit, can be read after the call is gone.
async function rebaseSuiteOf(root, unit) {
  const plans = fullSuiteFresh(readTestConfig(root, unit.configHash), root);
  const record = judgedRecord(await settledSuiteRecord(plans, root, { name: "rebase", attempt: 1 }), null);
  const green = suiteGreen(record);
  return { rebaseSuite: { passed: green, head: headOf(root), ...(green ? {} : { failing: failingRuns(record.runs) }) }, text: failedRunsText(record.runs) };
}

// Fetches, reads the inputs and applies the pure rule; the rule's own refusals become Refusals.
function baseStatusFor(root, unit, gitConfig) {
  fetchOrRefuse(root, gitConfig.remote);
  const inputs = statusInputsOf(root, unit, gitConfig);
  return refusingAs(() => baseStatusOf({ unit, remote: gitConfig.remote, ...inputs, way: takeInWayOf(root, unit, gitConfig) }));
}

// Publish goes on only when the base is current: true when the base needs reconciling first (reconcileThenPublish). A
// moved base publish need not take in (unit-end.mjs publishTakeInOf) goes out as it is: what is pushed is the tree that
// was tested, and the pull request's merge check judges the merge.
function baseToReconcile(root, unit, gitConfig) {
  const result = baseStatusFor(root, unit, gitConfig);
  if (result.status === "reconciled") return true;
  if (result.status === "moved" && !publishTakeInOf(root, unit).take) return false;
  refuseRebaseNeeded(unit, result);
  return false;
}

// A base to reconcile is pb's own step, run here as pb unit status runs it (a long verb, so its suite runs as a job), and
// publish then goes on from the reconciled record: nobody is told to type it.
async function reconcileThenPublish(root, unit, args) {
  await withUnitStatusMark(root, () => reconcileUnit(root, unit));
  return publish(args);
}

// A failed fetch leaves the remote tips untrusted, so it is a refusal.
function fetchOrRefuse(root, remote) {
  try {
    execFileSync("git", ["fetch", remote], { cwd: unitGitCwd(root), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    const why = String(e.stderr ?? e.message).trim();
    throw new Refusal(`git fetch failed for ${remote}, so the base tip cannot be trusted. Nothing was touched: ${why}`);
  }
}

// The reads the pure rule needs. The unstacked base and its tip matter only for a stacked unit, so only a stacked unit reads them.
function statusInputsOf(root, unit, gitConfig) {
  const { remote } = gitConfig;
  const tipOf = (branch) => tryGit(root, ["rev-parse", "--verify", `refs/remotes/${remote}/${branch}`]);
  const inputs = {
    baseTip: tipOf(unit.base),
    headContains: (sha) => tryGit(root, ["merge-base", "--is-ancestor", sha, "HEAD"]) !== null,
  };
  if (!unit.stackedOn) return inputs;
  // A parent parked while it waits for its approval has no pull request: its local branch is the base, and it is open.
  if (unit.stackedOn.local === true) return { ...inputs, baseTip: tryGit(root, ["rev-parse", "--verify", `refs/heads/${unit.base}`]), dependencyState: "OPEN" };
  const dependencyState = prViewOf(root, unit.stackedOn, "so the dependency PR could not be checked").state;
  const unstackedBase = unit.planBase ?? baseBranch(gitConfig, defaultBranchOf(root, remote));
  if (unstackedBase === null) throw new Refusal("the base branch cannot be told, so the unit cannot move off its dependency. Nothing was touched");
  const unstackedTip = tipOf(unstackedBase);
  if (unstackedTip === null) throw new Refusal(`${unstackedBase} is gone from the remote, so the unit cannot move off its dependency. Nothing was touched`);
  return { ...inputs, dependencyState, unstackedBase, unstackedTip };
}

// A moved or merged result is a refusal carrying the recipe the human types; any other result passes through.
function refuseRebaseNeeded(unit, result) {
  const refuse = (lead) => {
    throw new Refusal(`${lead}. ${NOTHING_CHANGED_BUT_FETCH}. Next:\n${result.recipe}`);
  };
  if (result.status === "moved") refuse(`the base ${result.base} moved from ${result.from} to ${result.to}`);
  if (result.status === "merged") refuse(`${unit.stackedOn.unit}'s PR merged, so the unit moves onto ${result.base} at ${result.to}`);
}

// The unit record after a reconcile: the new base and tip, and stackedOn dropped only when the unit unstacks. A fix unit
// also moves fixBase; one the human rebased keeps, in rebased, the parent it moved across and the PR head the remote still has.
function reconciledUnit(unit, result) {
  const { stackedOn, ...unstacked } = unit;
  const moved = { ...(result.unstack ? unstacked : unit), base: result.base, baseSha: result.baseSha };
  if (!result.fixRebased) return moved;
  // A base merged in rewrote nothing: the PR head stands, and publishing pushes on top of it, never over it.
  if (result.baseSha === unit.baseSha) return { ...moved, fixBase: result.fixBase };
  const rebased = { onto: result.base, parentFrom: unit.rebased?.parentFrom ?? unit.fixBase, parentTo: result.fixBase, headBefore: unit.rebased?.headBefore ?? unit.baseSha };
  return { ...moved, fixBase: result.fixBase, rebased };
}

// The PR head's copy after a fix unit's rebase: the newest PR commit whose change is still in the rebased range. A PR
// whose every change the new base already holds starts at the base itself.
function rebasedPrHead(root, unit, newBase) {
  // A base merged in rewrote nothing: the PR head is still where it was.
  if (isAncestor(root, unit.baseSha, "HEAD")) return unit.baseSha;
  const lines = (args) => (tryGit(root, args) ?? "").split("\n").filter(Boolean);
  // A merge has no change of its own (an empty patch-id), so it never stands for another commit.
  const byPatch = new Map(lines(["rev-list", "--reverse", `${newBase}..HEAD`]).map((sha) => [patchIdOf(root, sha), sha]).filter(([id]) => id !== ""));
  for (const old of lines(["rev-list", `${unit.fixBase}..${unit.baseSha}`])) {
    const hit = byPatch.get(patchIdOf(root, old));
    if (hit !== undefined) return hit;
  }
  return newBase;
}

// A plain call opens the template branch; --branch names another. The CLI reads no gate policy and asks nobody to confirm.
// The refusals come first and touch nothing, with one accepted exception: loadGitConfigOrRefuse bootstraps
// .pairingbuddy/git-config.json when it is missing, since the branch refusals need its template and protected list.
// That file is under .pairingbuddy/, so it never makes the tree dirty. Then run/unit.json is claimed exclusively before
// the branch is made, and removed again if the switch fails, so no branch is left without its record.
function unitOpen(args) {
  const type = flagValue(args, "--type");
  const slug = flagValue(args, "--slug");
  const usage = usageLine("unit open");
  if (args.includes("--yes")) throw new UsageError(`--yes is no longer accepted: pb unit open has no confirm step. ${usage}`);
  if (!type || !slug) throw new UsageError(usage);
  const plan = args.includes("--plan") ? flagValue(args, "--plan") : null;
  if (plan !== null && (!plan || plan.startsWith("--"))) throw new UsageError(usage);
  const chosen = chosenBranch(args);
  const root = toplevel();
  if (existsSync(unitPathOf(root))) throw new Refusal("a unit is already open (run/unit.json exists); nothing was touched");
  const planned = plan === null ? null : steppedPlan(plan);
  if (planned && !planned.next) throw new Refusal(`the plan ${plan} has no task left, nothing was touched`);
  if (planned) assertPlanBase(root, plan);
  const planBase = planned?.context.planBase?.branch;
  const gitConfig = loadGitConfigOrRefuse(root);
  const branch = chosen ?? renderBranchOrRefuse(gitConfig.branch_template, { type, slug });
  assertUsableBranch(root, gitConfig, branch);
  // The branch already checked out, cut from the base with no commits of its own (a worktree made for this work), is adopted.
  const adopting = branchExists(root, branch) && currentBranch(root) === branch;
  if (branchExists(root, branch) && !adopting) throw new Refusal(`branch ${branch} already exists; choose another name`);
  const configHash = validatedConfigHash(root);
  const gitConfigHash = fileHash(gitConfigPath(root));
  const base = planBase ?? baseBranch(gitConfig, defaultBranchOf(root, gitConfig.remote));
  if (base === null) throw new Refusal(unknownBaseMessage(root, gitConfig.remote));
  const git = (...a) => runGit(root, a);
  git("fetch", gitConfig.remote);
  const stacked = planned ? stackOnOf(root, planned, gitConfig, base) : undefined;
  const stackOn = stacked?.stackOn;
  const parent = stackOn?.branch ?? base;
  // A unit parked while it waits for its approval has no pull request yet: its local branch is the base.
  const baseSha = stackOn?.at ?? git("rev-parse", stackOn?.local ? `refs/heads/${parent}` : `${gitConfig.remote}/${parent}`);
  if (adopting && git("rev-list", `${baseSha}..HEAD`) !== "") throw new Refusal(`branch ${branch} already exists and has commits of its own; choose another name. ${NOTHING_CHANGED_BUT_FETCH}`);
  const followUp = planned ? followUpStanding(root, planned, baseSha, parent) : null;
  ensureRunRoot(root);
  const unit = { ...newUnit({ branch, base: parent, baseSha, configHash, gitConfigHash }), type };
  if (stackOn) unit.stackedOn = withoutDepth(stackOn);
  if (planBase) unit.planBase = planBase;
  if (planned) Object.assign(unit, { unit: planned.next.unit, plan: planned.context.plan, ...planIdField(planned.context), tracer: planned.next.tracer });
  if (stacked) Object.assign(unit, { under: stacked.under, otherUnits: stacked.otherUnits });
  const lacking = partParentDoubt(stackOn);
  const placed = inferredStackDoubt(stacked?.inferred, stackOn);
  const doubts = [placed, lacking, ...(followUp?.doubts ?? [])].filter((doubt) => doubt !== null);
  if (doubts.length > 0) Object.assign(unit, addQuestions(unit, { gate: "G:next-unit", task: planned.next.title, doubts }));
  writeJsonAtomic(unitPathOf(root), unit, { exclusive: true });
  try {
    if (adopting) git("merge", "--ff-only", "-q", baseSha);
    else git("switch", "-c", branch, baseSha);
  } catch (e) {
    rmSync(unitPathOf(root), { force: true });
    throw e;
  }
  const notReady = readyDoubt(root, configHash);
  recordHomeRepo(root);
  takePlanQuestions(root);
  const headsUp = stacked?.overCap ? { headsUp: `unit "${unit.unit}" stacks at depth ${stacked.overCap.depth}, past the cap ${stacked.overCap.cap} (pr.stack_depth), because the units below it are parked waiting for the human's approval: their pull requests open as a stack that deep` } : {};
  return { ok: true, branch, base: parent, baseSha, ...headsUp, ...(notReady === null ? {} : { notReady }), ...noticesField(planned ? openingNotices(withInferred(planned, stacked?.inferred)) : []), doctor: doctorReport(root) };
}

// A follow-up unit (the rework ledger links it to the unit it follows) is opened only for the findings it carries that
// still stand where it starts, at its unit's branch (finding-standing.mjs): a later round may have resolved them (live,
// Gap 15: routeBack was gone everywhere and its follow-up still opened). None standing: pb skips its tasks in the plan
// and opens nothing, so pb plan next passes over it. Some gone, or one pb cannot judge: it opens, and its doubts say so.
// Null for any other unit.
function followUpStanding(root, planned, sha, where) {
  const name = planned.next.unit;
  const chain = chainOf(readReworkLedger(root), name);
  if (!chain.isFollowUp || chain.carried.length === 0) return null;
  const { standing, gone, unclear } = standingSplit(chain.carried, gitLooker(root, sha));
  const at = `${where} at ${String(sha).slice(0, 12)}`;
  const goneWords = gone.map(({ print, why }) => `${print.gist} (${why})`).join("; ");
  if (standing.length === 0) {
    const reason = `every finding this follow-up carries no longer stands at ${at}: ${goneWords}`;
    const { realPlan, text } = readPlan(planned.context.plan);
    const titles = (planned.units.find(({ unit }) => unit === name)?.tasks ?? []).filter((task) => !taskDone(task)).map(({ title }) => title);
    skipInPlan(realPlan, text, planned.context.plan, titles, reason, "pb");
    throw new Refusal(`unit "${name}" was not opened: ${reason}. pb skipped its tasks in the plan, so run ${pbCommand(`plan next ${shellWord(planned.context.plan)}`)} and go on`);
  }
  const doubts = [
    ...(gone.length === 0 ? [] : [{ step: "opening the unit", ambiguity: `Not in this follow-up: ${gone.length === 1 ? "a finding it carries no longer stands" : `${gone.length} findings it carries no longer stand`} at ${at}: ${goneWords}. Is it right to leave ${gone.length === 1 ? "it" : "them"} out?`, options: ["Go on: leave them out", "Rework this unit to cover them"] }]),
    ...unclear.map(({ print, why }) => ({ step: "opening the unit", ambiguity: `This follow-up carries "${print.gist}", though ${why} at ${at}. Does it still need work?`, options: ["Go on: work on it as the task says", "Skip it: it no longer stands"] })),
  ];
  return { doubts };
}

// The unit's checkout made ready before its first step (shared-node/ready.mjs). One pb cannot make ready opens its unit all
// the same, with the problem as a doubt pb decided (principle 4): its first test run stops on it and sets the unit aside,
// the units that do not depend on it go on, and the end review lists it. Returns the problem's words, or null when ready.
// The checkout it made ready is stamped (shared-node/ready-stamp.mjs), so a later move of HEAD knows whether to set it up
// again; with no setup to run, the stamp is compared as after any move (freshenReady).
function readyDoubt(root, configHash) {
  const config = readTestConfig(root, configHash);
  const problem = readyProblem(root, config);
  if (problem === null) {
    if (Array.isArray(config.setup_commands)) stampSetup(root);
    else freshenReady(root, "pb unit open checked out a state other than the one pb last made ready");
    return null;
  }
  // pb runs the setup it derived itself; once it makes the checkout ready, the unit opens and the setup_commands it ran
  // are applied at once, as pb decides every config change it derives, and the end review lists them. Only a checkout pb
  // cannot make ready is the human's.
  const derived = problem.setup ?? [];
  if (derived.length > 0 && readyProblem(root, { ...config, setup_commands: derived }) === null) {
    applyConfigChange(root, "test-config.json", "setup_commands", derived, "a fresh checkout has no installed packages, so its tests cannot start");
    stampSetup(root);
    return null;
  }
  const said = `the checkout cannot run its tests: ${problem.error}${derived.length === 0 ? "" : `, and pb's own ${derived.join(", then ")} did not make it ready`}`;
  if (Array.isArray(config.setup_commands) || derived.length > 0) stampSetup(root, problem.error);
  const doubt = { step: "pb unit open", ambiguity: `${said[0].toUpperCase()}${said.slice(1)}. pb opened the unit all the same, so the units that do not depend on it go on; set setup_commands in .pairingbuddy/test-config.json, or make the checkout ready by hand.` };
  writeJsonAtomic(unitPathOf(root), decideInUnit(root, JSON.parse(readFileSync(unitPathOf(root), "utf8")), { gate: "G:next-unit", task: "opening the unit", doubts: [doubt] }));
  return said;
}

// The stamp of the checkout pb just ran the setup in (error: the setup failed there). Never stops pb unit open.
function stampSetup(root, error) {
  try {
    const now = readyStamp(unitGitCwd(root));
    if (now === null) return;
    writeReady(root, setupRan(now, readReady(root), error));
  } catch {
    // The next move of HEAD compares with the stamp before it.
  }
}

// pb unit fix: a unit on a published branch whose pull request is still open, for a fix the PR needs (its CI failed, a
// reviewer asked). The unit's work is only the commits past the PR's head, and publish pushes them to the same PR.
function unitFix(args) {
  if (args.length > 0) throw usageError("unit fix");
  const root = toplevel();
  if (existsSync(unitPathOf(root))) throw new Refusal("a unit is already open (run/unit.json exists); nothing was touched");
  if (existsSync(taskDirOf(root))) throw new Refusal("a task is in flight (run/task exists), so no unit can open; nothing was touched");
  const branch = currentBranch(root);
  const gitConfig = loadGitConfigOrRefuse(root);
  assertBranchNotProtected(gitConfig, root, branch, "fix a pull request", "; check out the pull request's own branch");
  const view = viewPr(root, branch, "", prRefreshViewArgv(branch));
  if (view.headRefName !== branch || view.state !== "OPEN") throw new Refusal(`${view.url} is ${view.state} from ${view.headRefName}, not an open pull request of ${branch}, so no unit was opened`);
  // Commits already made past the PR's head are part of the fix: pb unit status adopts them.
  const head = view.headRefOid;
  if (tryGit(root, ["merge-base", "--is-ancestor", head, "HEAD"]) === null) throw new Refusal(`HEAD does not hold ${view.url}'s head ${String(head).slice(0, 7)}, so no unit was opened. Get the pull request's commits first (git pull --ff-only)`);
  // Where the branch sits on its PR's base, so a base that moves later (a stacked PR's parent) can be rebased onto.
  const fixBase = tryGit(root, ["merge-base", `refs/remotes/${gitConfig.remote}/${view.baseRefName}`, "HEAD"]);
  const record = { ...newUnit({ branch, base: view.baseRefName, baseSha: head, configHash: validatedConfigHash(root), gitConfigHash: fileHash(gitConfigPath(root)) }), type: branch.split("/")[0], pr: { url: view.url, commented: true }, fixOf: view.url, ...(fixBase ? { fixBase } : {}) };
  ensureRunRoot(root);
  writeJsonAtomic(unitPathOf(root), record, { exclusive: true });
  recordHomeRepo(root);
  takePlanQuestions(root);
  return { ok: true, fixing: view.url, branch, base: view.baseRefName, next: `Run the fix as a task (pb run open --kind task), end it, then publish: the new commits go to ${view.url}. Run pb pr refresh afterwards if the description needs to change` };
}

// ---------- parked units ----------
//
// Waiting on the human never stops the work (shared-node/parking.mjs). pb unit park sets the open unit aside while it waits
// on the human (its G:publish approval, a decision, a [HUMAN] task) or at a task boundary: its run folder moves into
// .pairingbuddy/parked/<id>/ and its branch stays where it is. Nothing is pushed. pb unit switch takes a parked unit up
// again. The human answers a parked unit with pb human parked, from /pb-questions, whenever they come back.

// pb unit park [<unit>] [--hold '<why it waits>']: the open unit, set aside with what it waits on. With --hold it stays
// parked, whatever its next step (publish too), until the human says go on or pb unit rework adds the work it waits for: no
// route takes it up again on its own (parked-view.mjs isHeld), except once per hold when its base moves past the tip the
// hold was set on (parked.mjs heldBaseLift). Named, a unit already parked is held where it is.
function unitPark(args) {
  if (args.length === 0) return parkOpenUnit(toplevel());
  const named = args[0] === "--hold" ? null : args[0];
  const holdAt = named === null ? 0 : 1;
  const reason = args[holdAt] === "--hold" ? args.slice(holdAt + 1).join(" ").trim() : "";
  if (reason === "" || named?.startsWith("--")) throw usageError("unit park");
  const root = toplevel();
  if (named === null) return parkOpenUnit(root, { hold: reason });
  const found = unitByName(root, named);
  if (found?.candidate.open === true && found.entry === null) return parkOpenUnit(root, { hold: reason });
  const entry = parkedEntries(root).find(({ id }) => id === named) ?? found?.entry ?? null;
  if (entry === null) throw new Refusal(`"${named}" is neither the open unit nor a parked one, so nothing was held. Nothing was touched: ${pbCommand("human parked list")} names the parked units`);
  return holdParkedUnit(root, entry, reason);
}

// A unit already parked, held for the human where it is: its own wait is kept with the hold, and comes back once the human
// releases it (pb human parked <id> go-on), as for a unit parked with its hold.
function holdParkedUnit(root, entry, reason) {
  const kept = entry.hold?.why ?? entry.why ?? null;
  writeEntry(root, entry.id, () => ({ hold: { reason, at: new Date().toISOString(), why: kept, ...holdBaseTip(root, entry) }, why: `held: ${reason}` }));
  return { ok: true, held: entry.id, unit: entry.unit ?? entry.branch ?? null, reason, next: `Run ${pbCommand("status --action")} and go on: no route takes "${entry.unit ?? entry.id}" up while the hold stands, and the human releases it from /pb-questions` };
}

// The base tip a hold is set on ({ baseTip }, or {} when it does not read): once the base moves past it, the hold is
// lifted once to take the base in (parked.mjs heldBaseLift). Read from the last fetch, never fetched here.
// A unit stacked on another unit's local branch records that branch's tip, and the unpublished root it waits on by name.
function holdBaseTip(root, unit) {
  if (typeof unit?.base !== "string") return {};
  const tip = tryGit(root, ["rev-parse", "--verify", "--quiet", heldBaseRef(root, unit)]);
  const waitsOn = unit.stackedOn?.local === true ? unpublishedRootOf(unit, parkedEntries(root).filter(({ unit: name }) => name !== unit.unit)) : null;
  return { ...(typeof tip === "string" && tip !== "" ? { baseTip: tip } : {}), ...(waitsOn === null ? {} : { waitsOn }) };
}

// ---------- a later instruction wins over an approval not yet taken effect ----------
//
// ARCHITECTURE.md, Withdrawn approvals. The human's later instruction (in chat, relayed by the session) beats an approval
// given before it, as long as the approval has not taken effect: a G:publish approval until pb publish pushes, a gate's
// answer until its next stage starts. pb's own approvals likewise. The withdrawn record leaves the gates and is kept in
// voidedGates with the reason (gates.mjs withdrawApproval), and pb never passes that gate again on its own at the same
// HEAD (gates.mjs withdrawnStanding): only the human answering again, or new work, moves it.

// pb unit drop <unit> '<why>': a parked unit retired for good (parked.mjs retireEntry), kept for the report with why and
// who decided. Its branch and commits stay; nothing is deleted or pushed. The open unit, with no run open in it, is parked
// first; with a run open it is refused, as is a unit whose pull request is open and not a draft.
function unitDrop(args) {
  const [name, ...words] = args;
  const why = words.join(" ").trim();
  if (typeof name !== "string" || name === "" || name.startsWith("--") || why === "") throw usageError("unit drop");
  const root = toplevel();
  const named = unitByName(root, name);
  const entry = readEntry(root, name) ?? named?.entry ?? null;
  const open = entry === null && named?.candidate.open === true;
  if (open && existsSync(ledgerPathOf(root))) throw new Refusal(`a task's run is open in "${named.unit}", so it is not retired. Nothing was touched: end or abandon the run first`);
  if (entry === null && !open) throw new Refusal(`"${name}" is not a parked unit, so nothing was retired. Nothing was touched: ${pbCommand("human parked list")} names the parked units`);
  const url = named?.candidate.pr ?? entry?.pr?.url ?? null;
  if (typeof url === "string" && url !== "") refuseOpenReadyPr(root, named?.unit ?? entry?.unit ?? name, url);
  const id = entry?.id ?? parkOpenUnit(root).parked;
  const by = autoNow(root, null) ? "pb" : "human";
  retireEntry(root, id, { at: new Date().toISOString(), why, by });
  const kept = JSON.parse(readFileSync(join(retiredRootOf(root, id), "parked.json"), "utf8"));
  return { ok: true, retired: id, unit: kept.unit ?? kept.branch ?? null, branch: kept.branch ?? null, why, by, next: `Run ${pbCommand("status --action")} and go on: the unit's branch and commits stay as they were, and nothing was pushed` };
}

// A unit whose pull request is open for review (not a draft) is not retired: that pull request would be left with no unit.
function refuseOpenReadyPr(root, unit, url) {
  let view;
  try {
    view = JSON.parse(gh(root, ["pr", "view", "--json", "state,isDraft", "--", url]));
  } catch (e) {
    throw new Refusal(`pb cannot tell whether the pull request ${url} of "${unit}" is a draft (${String(e?.message ?? e).split("\n")[0]}), so it is not retired. Nothing was touched`);
  }
  if (view?.state === "OPEN" && view.isDraft !== true) throw new Refusal(`"${unit}" has an open pull request ${url} that is not a draft, so it is not retired: that pull request is up for review. Nothing was touched: close it or turn it back into a draft first`);
}

// pb unit rework <unit> [--onto <other unit>] '<what to change>': a publish-approved, not yet published unit (open or
// parked) goes back for rework. Its G:publish approval is withdrawn with the reason, a rework task is added to the unit
// through the rework ledger like any settled rework, and pb status then routes to the rework, never to publish. With
// --onto, the unit is first restacked onto that unit's work (restackUnit, by a merge), so the rework starts from it; a
// restack that conflicts leaves the conflicts marked for the Mend task, and the rework task names them. Both units are
// named by any of their names (unitByName).
async function unitRework(args) {
  const ontoAt = args.indexOf("--onto");
  const onto = ontoAt === -1 ? null : args[ontoAt + 1];
  const rest = ontoAt === -1 ? args : args.filter((_, i) => i !== ontoAt && i !== ontoAt + 1);
  const [name, ...words] = rest;
  const what = words.join(" ").trim();
  if (typeof name !== "string" || name === "" || name.startsWith("--") || what === "" || (ontoAt !== -1 && (typeof onto !== "string" || onto === "" || onto.startsWith("--")))) throw usageError("unit rework");
  const root = toplevel();
  const open = existsSync(unitPathOf(root)) ? readUnitOrRefuse(root) : null;
  const named = unitByName(root, name);
  if (open !== null && named?.candidate.open === true) return reworkOpenUnit(root, what, onto);
  const entry = named?.entry ?? readEntry(root, name) ?? undefined;
  if (entry === undefined) {
    const draft = readDrafts(root).find((published) => published.unit === (named?.unit ?? name));
    if (draft !== undefined) throw new Refusal(`"${name}" went out already, as the draft ${draft.url}: its approval took effect, so it is not withdrawn here. Nothing was touched: the human asks for its rework with ${humanCommand(root, `ready rework ${shellWord(`${name}: ${what}`)}`)}`);
    throw new Refusal(`"${name}" is neither the open unit nor a parked one, so there is no approval to withdraw and nothing to rework. Nothing was touched`);
  }
  if (onto === null || typeof entry.branch !== "string") return reworkParkedUnit(root, entry, what, onto);
  // The restack moves the unit's branch, which needs the unit open: it is taken up first, as pb unit switch takes it.
  if (open !== null && branchHoldingRun(root) !== null) throw new Refusal(`a task's run is open in "${open.unit ?? open.branch}", and "${name}" must be taken up to move it onto ${onto}. Nothing was touched: run this between tasks`);
  // What the restack would refuse is refused before the switch, so the unit stays parked as it was; what can only fail
  // once it is taken up undoes the switch (undoableSwitch).
  refuseRestackOfParked(root, entry, onto);
  return undoableSwitch(root, async () => {
    const switched = await unitSwitch([entry.id]);
    return { ...reworkOpenUnit(root, what, onto), switched: entry.id, ...(switched.setAside ? { setAside: switched.setAside } : {}) };
  });
}

// What restackUnit would refuse for a parked unit, checked before it is taken up (pb unit rework <parked> --onto): its
// branch, its own run, a dirty tree, conflicts still marked on its branch, the unit named (it resolves, is not the unit
// itself, and has a branch to restack onto). The open unit named is set aside by the switch, so its branch is the target.
function refuseRestackOfParked(root, entry, onto) {
  const name = entry.unit ?? entry.branch;
  const stays = `Nothing was touched: "${name}" stays parked`;
  if (tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${entry.branch}`]) === null) throw new Refusal(`"${name}"'s branch ${entry.branch} is gone, so it is not taken up to move it onto ${onto}. ${stays}`);
  const unit = existsSync(parkedUnitPath(root, entry.id)) ? JSON.parse(readFileSync(parkedUnitPath(root, entry.id), "utf8")) : {};
  if (unit.fixOf) throw new Refusal(`"${name}" fixes the pull request ${unit.fixOf}, whose base is that pull request's own, so it is not restacked. ${stays}`);
  const ledger = existsSync(parkedLedgerPath(root, entry.id)) ? readLedger(parkedLedgerPath(root, entry.id)) : null;
  if (ledger !== null && !(ledger.kind === "publish" && !isStageActive(ledger))) throw new Refusal(`a task's run is open in "${name}", and its record holds the shas of its own work: the unit moves onto ${onto} between tasks. ${stays}`);
  const held = dirtyHold(remainingFiles(root), "taken up or restacked", "then run pb unit rework again");
  if (held !== null) throw new Refusal(`${held}. ${stays}`);
  const marked = conflictFilesLeft(root, unit, { ref: entry.branch });
  if (marked.length > 0) throw new Refusal(`conflicts an earlier merge left are still marked in ${marked.join(", ")} on "${name}"'s branch, so it was not restacked: mend them first. ${stays}`);
  const named = unitByName(root, onto, { lookUp: true });
  if (named?.entry?.id === entry.id || (named?.unit ?? onto) === name) throw new Refusal(`"${onto}" is "${name}" itself. ${stays}`);
  if ((named !== null && unit.stackedOn?.unit === named.unit) || named?.candidate.open === true) return;
  const gitConfig = loadGitConfigOrRefuse(root);
  fetchOrRefuse(root, gitConfig.remote);
  try {
    restackTargetOf(root, unit, onto, named, gitConfig);
  } catch (e) {
    if (e instanceof Refusal) throw new Refusal(`${e.message.replace(/[.\s]*Nothing was touched\.?$/, "")}. ${stays}`);
    throw e;
  }
}

// Runs act, which takes a parked unit up and may then refuse. A refusal puts back what the switch moved (the run folder,
// the session's task.json, the parked units with their entries as they were, the human's guidance) and the checkout, so
// the refusal's "Nothing was touched" stays true: the unit is parked again and the unit set aside is open again.
async function undoableSwitch(root, act) {
  const state = join(root, ".pairingbuddy");
  const paths = [join(state, "run"), join(state, "task.json"), parkedDirOf(root), configFileOf(root, "human-guidance.json")];
  const kept = mkdtempSync(join(tmpdir(), "pb-switch-"));
  const copy = (from, to) => existsSync(from) && cpSync(from, to, { recursive: true, preserveTimestamps: true });
  paths.forEach((path, i) => copy(path, join(kept, String(i))));
  const branch = branchOf(root);
  const head = headOf(root);
  try {
    return await act();
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    paths.forEach((path, i) => {
      rmSync(path, { recursive: true, force: true });
      copy(join(kept, String(i)), path);
    });
    runGit(root, branch === null ? ["switch", "-q", "--detach", head] : ["switch", "-q", branch], { context: `the units are back as they were, but ${branch ?? head} is not checked out; check it out` });
    throw e;
  } finally {
    rmSync(kept, { recursive: true, force: true });
  }
}

// The words of the rework the human asked for, with what a restack that conflicted left for it to do.
function reworkAnswer(what, onto, restack) {
  const mend = restack?.restacked === true ? (restack.mend ?? []) : [];
  if (mend.length > 0) return `Rework: ${what}. Merging ${onto}'s branch into the unit conflicted in ${mend.join(", ")}: the conflicts are left marked for the Mend task, which runs first and keeps both sides' intent; then rework on top of ${onto}'s work`;
  if (restack?.restacked === false && typeof restack.why === "string") return `Rework: ${what}. The unit could not be moved onto ${onto}'s branch (${restack.why}), so build on ${onto}'s work as it stands`;
  return `Rework: ${what}`;
}

// The question that records the human's rework, answered, for settleQuestionInUnit to turn into a rework task.
const reworkQuestion = (name, answer) => ({ gate: PUBLISH_GATE, task: name, step: "the human, relayed by the session (pb unit rework)", ambiguity: `What should change in "${name}" before it is published?`, answer, answeredAt: new Date().toISOString() });

// The ledger with its G:publish record withdrawn (any source), its unanswered G:publish question cleared, or as it was.
const withdrawnPublish = (ledger, reason, headSha) => {
  const asked = ledger.needsHuman?.gate === PUBLISH_GATE ? { ...ledger, needsHuman: null } : ledger;
  return withdrawApproval(asked, PUBLISH_GATE, { reason, by: "human", headSha });
};

function reworkOpenUnit(root, what, onto) {
  if (branchHoldingRun(root) !== null) throw new Refusal("a task's run is open in the unit, and a rework is added between tasks. Nothing was touched: run pb unit rework once the task ends");
  const before = headOf(root);
  const ledgerPath = ledgerPathOf(root);
  const record = existsSync(ledgerPath) ? readLedger(ledgerPath).gates?.[PUBLISH_GATE] : undefined;
  // The restack comes first: what it refuses touches nothing.
  const restack = onto === null ? null : restackUnit(root, onto);
  if (existsSync(ledgerPath)) updateLedger(ledgerPath, (ledger) => withdrawnPublish(ledger, what, before));
  const unit = readUnitOrRefuse(root);
  const name = unit.unit ?? unit.branch;
  writeJsonAtomic(unitPathOf(root), { ...unit, questions: [...(unit.questions ?? []), reworkQuestion(name, reworkAnswer(what, onto, restack))] });
  const settled = settleQuestionInUnit(root, (unit.questions ?? []).length + 1, "rework");
  // An idle publish run the rework outgrew ends, kept for the report with the withdrawn approval; past the rework ceiling
  // it stays, so its withdrawal keeps pb from passing G:publish again on the same work.
  const ended = settled.settled === "rework" && openRunOf(root)?.kind === "publish" ? endIdlePublishRun(root) : null;
  return {
    ok: true, unit: name,
    withdrawn: record === undefined ? null : { gate: PUBLISH_GATE, source: record.source, reason: what },
    ...(settled.settled === "rework" ? { task: settled.task } : { ceiling: true }),
    ...(restack === null ? {} : { restack }),
    ...(ended === null ? {} : { endedPublishRun: ended }),
    next: `Run ${pbCommand("status --action")} and go on: ${settled.settled === "rework" ? "the rework runs next, and G:publish is asked again once it is done" : "the unit is at its rework ceiling, so the rework is a note for the human's review and G:publish waits for the human again"}`,
  };
}

// A parked unit: its parked copy's ledger and unit.json change in place, its hold is released and its stale binding goes,
// so pb takes it up for the rework at the next task boundary (parked-view.mjs publishStanding: work before approval).
function reworkParkedUnit(root, entry, what, onto) {
  const ledgerPath = parkedLedgerPath(root, entry.id);
  const record = existsSync(ledgerPath) ? readLedger(ledgerPath).gates?.[PUBLISH_GATE] : undefined;
  if (existsSync(ledgerPath)) updateLedger(ledgerPath, (ledger) => withdrawnPublish(ledger, what, entry.head ?? null));
  const unitPath = parkedUnitPath(root, entry.id);
  const unit = JSON.parse(readFileSync(unitPath, "utf8"));
  const name = unit.unit ?? entry.unit ?? unit.branch;
  writeJsonAtomic(unitPath, { ...unit, questions: [...(unit.questions ?? []), reworkQuestion(name, reworkAnswer(what, onto, null))] });
  const settled = settleQuestionInUnit(root, (unit.questions ?? []).length + 1, "rework", { unitPath });
  writeEntry(root, entry.id, () => ({ hold: undefined, binding: undefined }));
  return {
    ok: true, unit: name, parked: entry.id,
    withdrawn: record === undefined ? null : { gate: PUBLISH_GATE, source: record.source, reason: what },
    ...(settled.settled === "rework" ? { task: settled.task } : { ceiling: true }),
    next: `Run ${pbCommand("status --action")} and go on: pb takes "${name}" up for the rework at the next task boundary, never to publish what was approved before`,
  };
}

// pb gate withdraw <gate> '<why>': the open run's answer at gate, the human's or pb's own, withdrawn before it took effect
// (its next stage has not started). The gate comes due again, and pb asks the human at it: it never passes it on its own
// again at the same HEAD.
function gateWithdraw(args) {
  const [gate, ...words] = args;
  const why = words.join(" ").trim();
  if (typeof gate !== "string" || !gate.startsWith("G:") || why === "") throw usageError("gate withdraw");
  const { root, path } = runLedgerPath();
  const ledger = readLedger(path);
  if (!Object.hasOwn(ledger.gates ?? {}, gate)) throw new Refusal(`${gate} holds no answer in the open run, so there is nothing to withdraw. Nothing was touched`);
  const contract = loadStages(PLUGIN_ROOT);
  const { nodes } = contract.taskTypes[graphFor(contract, ledger.taskType).taskType];
  const at = nodes.findIndex((node) => node.gate === gate);
  const later = new Set(nodes.slice(at + 1).map(({ name }) => name));
  const started = at === -1 ? [] : ledger.stages.filter(({ name }) => later.has(name)).map(({ name }) => name);
  if (started.length > 0) throw new Refusal(`${gate}'s answer took effect already: ${started.join(", ")} started after it. Nothing was touched: send the run back with pb stage back, or the human answers redo`);
  const record = ledger.gates[gate];
  updateLedger(path, (current) => withdrawApproval(current, gate, { reason: why, by: "human", headSha: headOf(root) }));
  return { ok: true, gate, withdrawn: { source: record.source, answer: record.answer ?? null, reason: why }, next: `Run ${pbCommand("gate eval")}: ${gate} is due again, and the human is asked at it` };
}

// skip: the session skipped the step pb named (pb status --action --skip), so a run that would go on to its next stage is
// parked too, with its hold, as long as no stage is running.
function parkOpenUnit(root, { hold = null, skip = false } = {}) {
  const unit = readUnitJson(root, "nothing was parked", "Nothing was touched");
  if (unit === null) throw new Refusal("no unit is open, so nothing was parked");
  if (unitStatusRunning(root)) throw new Refusal("pb unit status is running in the unit, so nothing was parked: run it again for its result first");
  const ledger = existsSync(ledgerPathOf(root)) ? readLedger(ledgerPathOf(root)) : null;
  // Under auto a hold the parking rule does not see on its own (a crash or stop past its reruns, a refusal, a loop) is
  // set aside as a decision, as pb status --action said.
  const info = ledger !== null && autoRun(ledger) ? autoParkInfo(PLUGIN_ROOT, root) : null;
  const forced = info?.forced ?? null;
  const facts = parkingFacts(root, ledger, forced)?.active;
  // A run that stopped with no stage running (its stop cleared by pb stage fail, or its stage's workflow gone) waits on
  // nothing that runs: it is parked as a decision held for the human, with its stop recorded for the ask (live,
  // 2026-12-17: a futile run could not be parked, and a third attempt was spent only to reach a stop pb would park).
  const between = skip && hold !== null && ledger !== null && !(isStageActive(ledger) && ledger.stop === null && !stageDead(ledger, root));
  const stopped = facts?.busy && ledger !== null ? (stoppedRun(root, ledger) ?? (between ? { why: hold, record: null } : null)) : null;
  if (facts?.busy && stopped === null) throw new Refusal("a stage is running in the unit, or its run goes on to its next stage, so nothing was parked: a unit is parked while it waits on the human, between tasks, or once its run stopped with no stage running");
  const active = stopped === null ? facts : { ...facts, busy: false, waiting: true, kind: "decision", why: stopped.why };
  // What the run itself left uncommitted (a stopped step's half-done edit) is put away under a rollback ref, as an attempt's
  // start does; the human's own changes (tree.at) are never touched, and refuse below.
  const { left: leftovers } = withCurrentOutputsCommitted(root, runLeftovers(root, ledger));
  const putAway = leftovers.length === 0 ? null : rollbackUncommitted(root, { key: "unit park", prefix: rollbackPrefix(unit.branch ?? currentBranch(root), "park"), paths: leftovers });
  // The human's own uncommitted changes stay where they are: parking moves the run folder only, never the tree.
  const kind = active?.waiting ? active.kind : "aside";
  const record = { unit: unit.unit ?? null, plan: unit.plan ?? null, branch: unit.branch, base: unit.base, baseSha: unit.baseSha, head: headOf(root), ...(unit.stackedOn ? { stackedOn: unit.stackedOn } : {}), kind, why: hold === null ? (active?.why ?? null) : `held: ${hold}` };
  // A hold the session set for the human (pb unit park --hold): no route takes the unit up on its own while it stands.
  if (hold !== null) record.hold = { reason: hold, at: new Date().toISOString(), why: active?.why ?? null, ...holdBaseTip(root, unit) };
  if (kind === "publish") {
    // What the human approves from /pb-questions is what the question showed: its binding is taken now, while the unit is here.
    record.binding = publishBinding(root, ledger, ledger.needsHuman.shown ?? null);
    record.question = ledger.needsHuman.question ?? null;
  }
  if (kind === "decision") record.question = ledger.needsHuman?.question ?? null;
  // A hold the ledger does not show (a crash, a stop past its reruns, a refusal, a loop) keeps the unit waiting until the
  // human says go on, so it is not taken up again at once.
  if ((forced !== null || stopped !== null) && kind === "decision") record.held = true;
  // A stage whose tries are spent answers to the stop pb stage fail cleared from its last try, so the ask shows its evidence.
  const answers = stopped?.record ?? (kind === "decision" && ledger !== null && triesSpentAt(ledger, ledger.stage?.name) ? stageStopOf(ledger) : null);
  if (answers && ledger.stop === null) record.stopRecord = answers;
  // A stop with nothing that feeds the stage changed: the ask offers no Go on, and pb does not retry it on its own.
  const futile = kind === "decision" && ledger !== null ? futileOf(ledger, root) : { futile: false };
  if (futile.futile) record.futile = { code: stageStopOf(ledger).code, why: futile.why };
  // pb's own failure is tried again on its own later (shared-node/auto-route.mjs retryLater): the entry says so, with what
  // went wrong, for the note the next try gets.
  if (info?.selfFault === true && kind === "decision" && !futile.futile) Object.assign(record,{ selfFault: true, failure: info.why, ...(info.key ? { failureKey: info.key } : {}) });
  // The base tip it stopped on: once the base moves over the unit's own files, it is taken up once more on that base.
  const baseTip = kind === "decision" && typeof unit.base === "string" && unit.stackedOn?.local !== true ? tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${remoteOf(root)}/${unit.base}`]) : null;
  if (typeof baseTip === "string" && baseTip !== "") record.baseTip = baseTip;
  // A unit whose last task ended on a green suite, with nothing after it, is finished code: its dependants go on, stacked on it.
  if (kind === "decision" && greenAtLastTask(root, unit, ledger)) record.green = true;
  // Any other unit not waiting only for its approval is stacked on at its last green commit (principle 4).
  else if (kind !== "publish") record.greenSha = lastGreenSha(unit);
  // The pb build it stopped on: once pb changes, the unit is taken up once more on the new build before the human is asked.
  const build = pbBuild();
  if (kind === "decision" && build !== null) record.pbBuild = build;
  // A unit opened from its pull request knows only its branch: its name is the plan unit whose PR: line names that branch.
  const named = parkedUnitName(record, parkedContext(root, record).planText);
  if (named !== record.branch) record.unit = named;
  const id = parkRun(root, record);
  const waiting = parkedEntries(root).length;
  return { ok: true, parked: id, kind, parkedUnits: waiting, ...(putAway === null ? {} : { putAway: { paths: leftovers, ref: putAway.ref } }), next: `Run ${pbCommand("status --action")} and go on: nothing was pushed, and the human answers the unit from /pb-questions` };
}

// A code run that stopped with no stage running: { why, record } (record: the stop it answers to, or null), else null. A stage
// whose workflow is alive, or a run that only goes on to its next stage, is not stopped.
function stoppedRun(root, ledger) {
  if (isPublishRun(ledger) || isRefreshRun(ledger)) return null;
  const dead = isStageActive(ledger) && stageDead(ledger, root);
  if (isStageActive(ledger) && ledger.stop === null && !dead) return null;
  const answers = stageStopOf(ledger);
  if (answers !== null) return { why: `its run stopped: ${answers.why ?? answers.reason}`, record: answers };
  if (dead) return { why: `the workflow of ${plainName(ledger.stage.name) ?? ledger.stage.name} ended without finishing or stopping`, record: null };
  // A stage that failed on each of its tries goes on to no attempt: it waits on the human, as a stop does.
  return triesSpentAt(ledger, ledger.stage.name) ? { why: `${plainName(ledger.stage.name) ?? ledger.stage.name} failed on each of its ${STALL_AFTER} tries`, record: null } : null;
}

// What check returns; a refusal it throws says nothing was touched, as a refusal before any change does.
function refusedUntouched(check) {
  try {
    return check();
  } catch (e) {
    if (e instanceof Refusal && !/Nothing was touched/.test(e.message)) throw new Refusal(`${e.message.replace(/[.\s]+$/, "")}. Nothing was touched`);
    throw e;
  }
}

// pb unit switch <id>: the open unit, if one is open, is set aside, and the parked unit comes back with its branch checked out.
async function unitSwitch(args) {
  if (args.length !== 1) throw usageError("unit switch");
  const [name] = args;
  const root = toplevel();
  const entry = parkedEntryNamed(root, name);
  if (entry === null) throw new Refusal(`no parked unit is ${name}; ${pbCommand("status --action")} names the one to take up. Nothing was touched`);
  const { id } = entry;
  if (existsSync(taskDirOf(root)) && !existsSync(unitPathOf(root))) throw new Refusal("a run is open with no unit, so no parked unit was taken up: finish that run first. Nothing was touched");
  // A unit queued before it opened has no run and no branch: taking it up only takes it out of the queue, and pb plan next
  // then names its next task.
  if (entry.branch === null || entry.branch === undefined) {
    unparkRun(root, id);
    return { ok: true, switched: id, unit: entry.unit, next: `Run ${pbCommand(`plan next ${entry.plan}`)} and go on` };
  }
  // In auto mode a hold of pb's own with no retry cause left is pb's to settle (parked-view.mjs settlesItself), read before
  // its cause is recorded below.
  const settling = settlingNow(root, entry);
  // A stop whose cause is gone at its HEAD is cleared here, recorded, and releases the unit; one that needs a run at HEAD
  // first comes back with its stop, for the session to run the suites there. Read before its cause is recorded below.
  const stale = staleSwitch(root, entry);
  // The cause it is taken up for is recorded on it before anything that can fail, so no route offers it again for that
  // cause, whether it comes back parked or the switch fails: status never names the same switch in a loop.
  // A held unit whose base moved since its hold is taken up once to take the base in and try again (parked.mjs
  // heldBaseLift): read before its cause is recorded below.
  // So is one whose parent, the unit it stacked on locally, is published since (parked.mjs parentPublishedOf).
  const parentOut = parentPublishedOf(entry);
  const lifted = heldBaseLift(root, entry) ?? (parentOut === null ? null : { tip: null, cause: parentPublishedCause(entry), why: `"${parentOut}", the unit it stacks on, is published now` });
  const cause = offerCause(root, entry);
  recordOffer(root, id, cause);
  // pb's verdict for the session, read before anything moves (session-mode.mjs autoNow): the open run's, or with no run
  // open the session's record. The unit's run takes it on, so its gates are judged as this session's are.
  const sessionAuto = autoNow(root, null);
  const staleCleared = stale?.route === "stale-stop" && stale.judged?.stale === true ? clearStaleParkedStop(root, entry, stale.judged) : entry.staleCleared;
  // A unit with no green work has nothing to publish: pb records it as a doubt and goes on, its branch where it is.
  if (settling !== null && greenWorkAt(settling.unit) === null) return settleUnpublished(root, entry, settling);
  // pb changed since the unit stopped, or its base moved over the unit's files: it is taken up once more, as go-on does
  // (auto-route.mjs retryCause). What it releases is decided on the entry as it was offered.
  const parkedLedger = existsSync(parkedLedgerPath(root, id)) ? readLedger(parkedLedgerPath(root, id)) : null;
  const found = retryCause(entry, parkedLedger, { build: pbBuild(), baseMove: () => baseMoveOf(root, entry) });
  const rebuilt = found !== null && found.route !== "retry-later";
  const retry = found?.route === "retry-later";
  // Judged on the entry as it was offered (its offer is recorded above), with a stale stop pb just cleared.
  const released = releasedBySwitch(staleCleared === undefined ? entry : { ...entry, staleCleared }, { rebuilt: rebuilt || (lifted !== null && entry.kind === "decision") });
  // A branch git cannot check out, or a git config pb cannot read, is refused before the open unit is set aside, so
  // nothing moves for it.
  if (tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${entry.branch}`]) === null) throw new Refusal(`"${entry.unit ?? entry.branch}"'s branch ${entry.branch} is gone, so it was not taken up: restore the branch first. Nothing was touched`);
  const gitConfig = refusedUntouched(() => loadGitConfigOrRefuse(root));
  const setAside = existsSync(unitPathOf(root)) ? parkOpenUnit(root).parked : null;
  const back = unparkRun(root, id);
  runGit(root, ["switch", "-q", back.branch], { context: `the unit's run is back in place but its branch ${back.branch} is not checked out; check it out, then run ${pbCommand("status --action")}` });
  // Base first: the base may have moved while the unit was parked. With the remote's tips read, pb status --action names
  // the take-in before the unit's next stage while its task has no commit, and pb run open takes it in.
  fetchedQuietly(root, gitConfig.remote);
  if (existsSync(ledgerPathOf(root))) {
    // A G:publish question nobody answered is stale once the unit moved: gate eval asks again with what stands now.
    updateLedger(ledgerPathOf(root), (ledger) => (ledger.needsHuman?.gate === PUBLISH_GATE ? { ...ledger, needsHuman: null } : ledger));
    // Taken up in auto mode, the run is under the auto policy (G:publish passes as a draft, pb answers G:type), whatever
    // the session it was parked in said; the gate hook records the session's own verdict at its next call.
    if (sessionAuto) updateLedger(ledgerPathOf(root), (ledger) => (autoRunOf(ledger) ? ledger : { ...ledger, policy: { mode: "auto", source: SESSION_RECORD_SOURCE } }));
    // A gate question taken up for pb to answer (parked-view.mjs autoAnswersGate) goes, so gate eval judges it under auto.
    updateLedger(ledgerPathOf(root), (ledger) => (typeof ledger.needsHuman?.gate === "string" && cause === autoGateCause(entry, ledger.needsHuman.gate, pbBuild()) ? { ...ledger, needsHuman: null } : ledger));
    // A G:type question on a Mend whose type pb pins is pb's: the run goes on along the Mend's route (movable.mjs typePinned).
    pinMendRoute(root);
    // The human said go on from /pb-questions: the stop (or crash) is cleared as pb stage fail clears it, and the stage gets
    // its tries afresh (pb publish too), so auto does not set it aside again at once.
    // pb takes its own failure up again on its own: the same fresh start, and a note on what went
    // wrong in the task the agents read, so the next try takes another approach.
    // What it releases is the one rule the chooser read (shared-node/movable.mjs releasedBySwitch), so a unit named "can go
    // on" is never parked again on the next status: its kept refusal goes too, unless the line the human picked runs below.
    if (released) {
      const held = readLedger(ledgerPathOf(root));
      if (held.stop !== null || existsSync(join(taskDirOf(root), CRASH_FILE)) || stageDead(held, root)) stageFail([]);
      updateLedger(ledgerPathOf(root), (ledger) => ({ ...withoutPublishTries(ledger), stopsCleared: {}, ...(retry ? { task: retryNote(ledger.task, back.failure) } : {}) }));
      rmSync(join(root, ".pairingbuddy", "run", LOOP_FILE), { force: true });
      if (!Array.isArray(back.then)) rmSync(join(root, ".pairingbuddy", "run", HUMAN_WAIT_FILE), { force: true });
    }
  }
  // The base the hold may have waited for comes in next, by pb unit status (a job: it may run the full suite), which every
  // route names first until it ran (unit-end.mjs heldBaseRoute).
  if (lifted !== null) {
    writeJsonAtomic(unitPathOf(root), { ...readUnitOrRefuse(root), heldBase: { tip: lifted.tip, at: new Date().toISOString(), ...(typeof lifted.why === "string" ? { why: lifted.why } : {}) } });
    return { ok: true, switched: id, unit: back.unit, branch: back.branch, heldBase: { tip: lifted.tip }, ...(setAside === null ? {} : { setAside }), next: heldBaseRoute(readUnitOrRefuse(root)) };
  }
  if (settling !== null) return { ok: true, switched: id, unit: back.unit, branch: back.branch, settled: settleOpenUnit(root, back, settling), ...(setAside === null ? {} : { setAside }), next: `Run ${pbCommand("status --action")} and go on: the unit goes on to publish its green work as a draft` };
  // The line only the human types that they picked from /pb-questions runs now, in the unit's own run.
  const then = back.kind === "decision" && Array.isArray(back.then) ? await runPickedLine(root, back.then) : null;
  const staleSaid = stale === null ? {} : stale.route === "recheck" ? { recheck: stale.judged } : { staleCleared: back.staleCleared ?? null };
  const next = stale?.route === "recheck" ? `Its stop "${stale.judged.code}" was recorded at an older commit and no full run is recorded at its HEAD yet: run ${pbCommand("test --full")} to run the suites there (pb clears the stop itself once they are green), then run ${pbCommand("status --action")} and go on` : `Run ${pbCommand("status --action")} and go on`;
  return { ok: true, switched: id, unit: back.unit, branch: back.branch, ...(rebuilt ? { rebuilt: true } : {}), ...staleSaid, ...(then === null ? {} : { then }), ...(setAside === null ? {} : { setAside }), next };
}

// The stale-stop route a parked unit is taken up on ({ route: "stale-stop" | "recheck", judged }), or null.
function staleSwitch(root, entry) {
  try {
    const context = parkedContext(root, entry);
    const route = parkedRoute(entry, existsSync(parkedLedgerPath(root, entry.id)) ? readLedger(parkedLedgerPath(root, entry.id)) : null, context)?.route;
    return route === "stale-stop" || route === "recheck" ? { route, judged: context.stale } : null;
  } catch {
    return null;
  }
}

// ---------- pb settles a unit in auto mode ----------
//
// Principle 4 (ARCHITECTURE.md, Guardrail principles): genuinely stuck never stops the night. A unit set aside on a refusal
// or a loop with no retry that brings anything new is settled by pb, once nothing else can move: it takes the decision that
// keeps the most green work, records it as a decision of its own (unit-files.mjs decideInUnit, which the draft pull
// request lists), and goes on. The human's one approval at the end (pb human ready rework) reverses it.

// What settling reads of a parked unit, { unit, refusal, plan }, or null when it is not pb's to settle.
function settlingNow(root, entry) {
  try {
    const ledger = existsSync(parkedLedgerPath(root, entry.id)) ? readLedger(parkedLedgerPath(root, entry.id)) : null;
    const context = parkedContext(root, entry);
    return settlesItself(entry, ledger, context) ? { unit: context.unit, refusal: context.refusal, plan: context.plan ?? entry.plan ?? null } : null;
  } catch {
    return null;
  }
}

// The unit's tasks still to do in its plan, recorded skipped with why: the open part pb leaves for the human. Their titles.
function skipOpenTasks(plan, unitName, why) {
  if (typeof plan !== "string" || plan === "" || typeof unitName !== "string") return [];
  const { realPlan, text } = readPlan(plan);
  const titles = (parsePlan(text).units.find(({ unit }) => unit === unitName)?.tasks ?? []).filter(({ checked, skipped }) => !checked && !skipped).map(({ title }) => title);
  if (titles.length > 0) skipInPlan(realPlan, text, plan, titles, `it settled the unit in auto mode: ${why}`, "pb");
  return titles;
}

// The human reverses it at the end, at "Mark all ready" in /pb-questions, with the line it runs.
const reverseLine = (unit) => `To reverse it at the end, type "${unit}: <what to change>" at "Mark all ready" in /pb-questions (pb human ready rework '${unit}: <what to change>')`;

// A unit with green work: its stuck run ends, the branch goes back to its green work (what the run built past it kept under
// a rollback ref), its open tasks are recorded skipped, and the open part is a decision pb made, so the unit goes on to
// publish its green part as a draft whose body names the open part.
function settleOpenUnit(root, entry, { refusal, plan }) {
  const why = openPartOf(entry, refusal);
  const ledger = existsSync(ledgerPathOf(root)) ? readLedger(ledgerPathOf(root)) : null;
  const stuck = ledger === null ? null : taskTitle(ledger.plan?.title ?? ledger.task);
  if (ledger !== null) endOpenRun(root, ledger, "pb settled the unit in auto mode");
  const unit = readOpenUnit(root);
  const at = greenWorkAt(unit);
  const head = headOf(root);
  const kept = at !== head && isAncestor(root, at, head) ? rollbackTo(root, { prefix: rollbackPrefix(unit.branch ?? currentBranch(root), "settle"), to: at }) : null;
  if (kept !== null) writeJsonAtomic(unitPathOf(root), { ...unit, commits: (unit.commits ?? []).filter((sha) => isOnHead(root, sha)) });
  for (const name of [HUMAN_WAIT_FILE, LOOP_FILE]) rmSync(join(root, ".pairingbuddy", "run", name), { force: true });
  const skipped = skipOpenTasks(plan ?? unit.plan, unit.unit, why);
  const name = unit.unit ?? unit.branch;
  const open = [...new Set([stuck, ...skipped].filter(Boolean))];
  const ambiguity = `In auto mode pb settled "${name}" itself: ${why}, and no retry brought anything new. It publishes the unit's green work (its ended tasks, up to ${at.slice(0, 12)}) as a draft and leaves the open part: ${open.join(", ") || "what the stuck run was building"}${kept === null ? "" : `, with what that run built kept under ${kept.ref}`}. ${reverseLine(name)}`;
  const doubt = { step: "pb unit switch", ambiguity, autoAnswer: "Publish the green work as a draft; the open part is left for the human" };
  writeJsonAtomic(unitPathOf(root), decideInUnit(root, readOpenUnit(root), { gate: PUBLISH_GATE, task: stuck ?? open[0] ?? name, doubts: [doubt] }));
  return { as: "publish", at, ...(kept === null ? {} : { keptAt: kept.ref }), skipped };
}

// A unit with no green work cannot publish: pb records the open part as a doubt pb status shows for the end review, sets
// its open tasks aside so the plan goes on past it, and keeps its parked copy and its branch as they are.
function settleUnpublished(root, entry, { refusal, plan }) {
  const why = openPartOf(entry, refusal);
  const skipped = skipOpenTasks(plan, entry.unit, why);
  const name = entry.unit ?? entry.branch;
  const doubt = `In auto mode pb settled "${name}" itself: ${why}, and no retry brought anything new. It has no green work to publish, so no pull request opens; its branch ${entry.branch} keeps what it built, and its open tasks were set aside: ${skipped.join(", ") || "none left"}. ${reverseLine(name)}`;
  markSettled(root, entry.id, { at: new Date().toISOString(), why, doubt, skipped });
  return { ok: true, switched: null, unit: entry.unit, settled: { as: "unpublished", unit: entry.unit, branch: entry.branch, doubt }, next: `Run ${pbCommand("status --action")} and go on: nothing was pushed, and pb status lists the unit for the end review` };
}

// Runs the pb human verb a parked unit's kept refusal handed the human, picked from /pb-questions (pb human parked <id>
// <word>), once the unit's run is back in the root, where the verb acts. Only lines lineChoices takes are ever stored.
// Returns { line, ok } or { line, refused }: a refusal leaves the unit open with the wait standing, as typing it would.
async function runPickedLine(root, argv) {
  const line = `pb human ${argv.join(" ")}`;
  if (lineChoices({ lines: [line] }).length === 0) return { line, refused: "pb runs only its own human verbs for a parked unit" };
  try {
    await VERBS[`human ${argv[0]}`](argv.slice(1));
    rmSync(join(root, ".pairingbuddy", "run", HUMAN_WAIT_FILE), { force: true });
    return { line, ok: true };
  } catch (e) {
    return { line, refused: String(e?.message ?? e) };
  }
}

// The task with a note on what made an earlier attempt fail, so the next try takes another approach. The note replaces an
// earlier one, so tries do not pile notes up.
const RETRY_NOTE = "\n\nNote from an earlier attempt that pb set aside: ";
function retryNote(task, failure) {
  const base = typeof task === "string" ? task.split(RETRY_NOTE)[0] : "";
  return `${base}${RETRY_NOTE}${String(failure ?? "it failed").slice(0, 500)}. Take a different approach this time.`;
}

// Whether the unit's last ended task is where HEAD stands, with no commit since in the open run: finished, green code.
function greenAtLastTask(root, unit, ledger) {
  return lastTaskGreen(unit, headOf(root), ledger?.commits ?? []);
}

// The parked units that stack on unit's branch, and the open unit if it does.
function childrenOf(root, unitName) {
  const parked = parkedEntries(root).filter(({ stackedOn }) => stackedOn?.local === true && stackedOn.unit === unitName).map(({ unit }) => unit);
  const open = readOpenUnit(root);
  return open?.stackedOn?.local === true && open.stackedOn.unit === unitName ? [...parked, open.unit] : parked;
}

// pb human parked: the human's answer to a parked unit, from /pb-questions or typed. Only the human runs it. It answers the
// parked unit's own wait (its G:publish, its gate question, the go-on question after their stop, a hold), never the open
// unit's: the answer lands in the parked unit's run, and pb takes the unit up at the next boundary.
function humanParked(args) {
  const root = toplevel();
  // The entry's stored question names the unit's files under run/; while it is parked they are its parked copy.
  // A unit that waits on nobody names the route pb takes it up on (parked-view.mjs parkedRoute), so none is left unexplained.
  if (args.length === 1 && args[0] === "list") return { ok: true, parked: parkedEntries(root).map((entry) => ({ ...parkedPaths(entry, entry.id), answers: parkedAnswerLines(root, entry), ...routeOf(root, entry) })) };
  const [name, choice, ...words] = args;
  if (typeof name !== "string" || typeof choice !== "string" || (choice === "rework" && words.length === 0)) throw usageError("human parked");
  const entry = parkedEntryNamed(root, name);
  if (entry === null) throw new Refusal(`no parked unit is ${name}. Nothing was touched`);
  const { id } = entry;
  // A hold the session set (pb unit park --hold) goes with any answer the human gives: go-on releases it alone, any other
  // answer is then recorded as it would be with no hold. A refused answer leaves the hold standing.
  if (isHeld(entry)) {
    writeEntry(root, id, () => ({ hold: undefined, why: entry.hold.why ?? null }));
    if (choice === "go-on" && words.length === 0) return { ok: true, id, unit: entry.unit, answer: choice, released: entry.hold.reason };
    try {
      return { ...humanParked(args), released: entry.hold.reason };
    } catch (e) {
      writeEntry(root, id, () => ({ hold: entry.hold, why: entry.why }));
      throw e;
    }
  }
  const ledgerPath = parkedLedgerPath(root, id);
  const ledger = existsSync(ledgerPath) ? readLedger(ledgerPath) : null;
  const gates = ledger === null ? [] : gatesFor(loadStages(PLUGIN_ROOT), ledger.taskType);
  // Words go with the answer typed words land as there (the one rule, shared-node/typed-answer.mjs), and only with it.
  // A unit pb takes up again on its own is asked nothing, and still takes the human's words as go-on with them.
  // The human answers here, so their answer is read as theirs whatever pb would do in auto mode.
  const context = parkedContext(root, entry, { auto: false });
  // A publish unit pb does not take up on its own waits for the approval, whether or not its ledger still asks it.
  const asksPublish = entry.kind === "publish" && parkedRoute(entry, ledger, context) === null;
  if (asksPublish && ledger === null && choice !== "rework") throw new Refusal(`"${entry.unit}" has no run left in its parked copy, so pb cannot record ${choice} on it. Nothing was recorded: run ${pbCommand(`unit switch ${id}`)}, and pb drafts its pull request and asks again`);
  const typed = parkedWait(entry, ledger, context)?.typed?.word ?? (entry.kind === "decision" && !ledger?.needsHuman ? "go-on" : undefined);
  if (words.length > 0 && choice !== "rework" && choice !== typed) throw new Refusal(`"${entry.unit}" takes words only with ${typed ?? "no answer"}, so nothing was recorded. ${answerHow(root, entry)}`);
  if (words.length > 0 && choice !== "rework") return parkedTyped(root, entry, ledger, words.join(" ").trim(), gates);
  if (choice === "rework") {
    const unitPath = parkedUnitPath(root, id);
    const unit = JSON.parse(readFileSync(unitPath, "utf8"));
    const question = { gate: PUBLISH_GATE, task: entry.unit, step: "the human, from /pb-questions", ambiguity: `What should change in "${entry.unit}" before it is published?`, answer: `Rework: ${words.join(" ")}`, answeredAt: new Date().toISOString() };
    writeJsonAtomic(unitPath, { ...unit, questions: [...(unit.questions ?? []), question] });
    if (asksPublish && ledger?.needsHuman) updateLedger(ledgerPath, (current) => ({ ...current, needsHuman: null }));
    // A rework asked after the unit's G:publish was approved is a later instruction: the approval is withdrawn, so pb
    // never takes the unit up to publish what was approved before the rework.
    if (ledger !== null && Object.hasOwn(ledger.gates ?? {}, PUBLISH_GATE)) updateLedger(ledgerPath, (current) => withdrawnPublish(current, words.join(" "), entry.head ?? null));
    return { ok: true, id, unit: entry.unit, answer: question.answer };
  }
  const answers = parkedAnswers(entry, ledger, context);
  if (!answers.includes(choice)) throw new Refusal(`"${entry.unit}" does not take ${choice}, so nothing was recorded. ${answerHow(root, entry)}`);
  if (entry.kind === "human-task") return { ...humanTaskDone(context, entry), id, unit: entry.unit, answer: choice };
  // A line only the human types, picked for a unit set aside on it: pb runs it once the unit's run is back in the root.
  const picked = lineChoices(context.refusal).find(({ word }) => word === choice);
  if (picked !== undefined && typeof ledger?.needsHuman?.gate !== "string") {
    writeEntry(root, id, () => ({ goOn: true, then: picked.argv }));
    return { ok: true, id, unit: entry.unit, answer: choice, then: `pb human ${picked.argv.join(" ")}` };
  }
  if (asksPublish) {
    if (choice === "keep-local") {
      const children = childrenOf(root, entry.unit);
      if (children.length > 0) throw new Refusal(`${children.map((name) => `"${name}"`).join(" and ")} ${children.length === 1 ? "stacks" : "stack"} on "${entry.unit}", so keeping it local would leave ${children.length === 1 ? "that unit" : "them"} with nothing to stack on. Nothing was recorded: publish it, or rework it`);
    }
    // Review them first (parked-view.mjs REVIEW_CHOICE): no approval is recorded; pb takes the unit up to review the files
    // resolved by hand in its base merge, and asks again after.
    if (choice === "review") {
      updateLedger(ledgerPath, (current) => recordAnswer(current, PUBLISH_GATE, REVIEW_FIRST_LABEL, gates));
      return { ok: true, id, unit: entry.unit, answer: choice };
    }
    updateLedger(ledgerPath, (current) => recordAnswer(current, PUBLISH_GATE, choice === "publish" ? PUBLISH_LABEL : KEEP_LOCAL_LABEL, gates, choice === "publish" ? entry.binding ?? {} : {}));
    if (choice === "publish") clearQuestionsInUnit(parkedRootOf(root, id));
    return { ok: true, id, unit: entry.unit, answer: choice };
  }
  const gate = ledger?.needsHuman?.gate;
  if (typeof gate !== "string") {
    // go-on with no question of its own (a stop, a hold pb set, pb's own failure, a unit set aside): it clears the hold.
    writeEntry(root, id, () => ({ goOn: true }));
    return { ok: true, id, unit: entry.unit, answer: choice };
  }
  // The answer is the question's own choice, by its label: a gate's question, or a wait (the go-on question after the
  // human's stop, a changed test config), which records it as the tap does.
  const label = (ledger.needsHuman.question?.options ?? []).map((option) => option?.label).find((option) => typeof option === "string" && answerWord(option) === choice) ?? choice;
  const wait = isHumanWait(ledger);
  updateLedger(ledgerPath, (current) => (isHumanWait(current) ? recordWaitAnswer(current, label, { root, gates }) : recordAnswer(current, gate, label, gates)));
  // The redo's note goes on the parked unit, whose steps read it once it is taken up, not on the unit that builds now.
  if (!wait && label === "redo") addRedoNote(parkedRootOf(root, id), ledger, gates);
  // An answer that leaves the run unstopped releases a hold pb set too, so the unit is ready for the next boundary.
  if (readLedger(ledgerPath).stop === null) writeEntry(root, id, () => ({ goOn: true }));
  return { ok: true, id, unit: entry.unit, gate, answer: choice };
}

// pb human parked <id> <answer> <words>: words the human typed for a parked unit, answered by the one rule: at its question,
// what typed words answer there (a redo, bound to a type the words name at G:type); with no question of its own, go-on. The
// words land in the parked unit's guidance, which its steps read once it is taken up.
function parkedTyped(root, entry, ledger, text, gates) {
  const ledgerPath = parkedLedgerPath(root, entry.id);
  if (ledger?.needsHuman) updateLedger(ledgerPath, (current) => recordTyped(current, text, { root, gates, types: loadStages(PLUGIN_ROOT).migratedTypes }));
  addTypedNote(parkedRootOf(root, entry.id), ledger, text, gates);
  // With no question, the words go on, as go-on does; an answer that leaves the run unstopped releases a hold pb set too.
  if (!ledger?.needsHuman || readLedger(ledgerPath).stop === null) writeEntry(root, entry.id, () => ({ goOn: true }));
  const answer = typedRule(ledger?.needsHuman ?? null, text, loadStages(PLUGIN_ROOT).migratedTypes);
  return { ok: true, id: entry.id, unit: entry.unit, ...(ledger?.needsHuman ? { gate: ledger.needsHuman.gate } : {}), answer: answerWord(answer.answer), ...(answer.taskType === null ? {} : { taskType: answer.taskType }) };
}

// A parked unit's human task the person did, picked from /pb-questions: its first pending task is recorded done, as pb
// human task done records it.
function humanTaskDone(context, entry) {
  const task = context.planText === null ? undefined : firstPendingTask(parsePlan(context.planText).units, entry.unit);
  if (task?.human !== true) throw new Refusal(`"${entry.unit}" has no human task left in the plan. Nothing was recorded`);
  return humanTask(["done", TASK_NUMBER.exec(task.title)?.[1] ?? task.title, "--plan", context.plan]);
}

// The route pb takes a parked unit up on, { route, routeWhy }, when it waits on nobody; nothing when it waits on the human.
function routeOf(root, entry) {
  let ledger = null;
  try {
    ledger = JSON.parse(readFileSync(parkedLedgerPath(root, entry.id), "utf8"));
  } catch {
    ledger = null;
  }
  const route = parkedRoute(entry, ledger, parkedContext(root, entry));
  return route === null ? {} : { route: route.route, routeWhy: route.why };
}

// What answers a parked unit, for a refusal: the lines to type, or what else the human does.
function answerHow(root, entry) {
  const lines = parkedAnswerLines(root, entry);
  if (entry.kind === "human-task") return `It waits on a human task: do it, then pick ${lines.join("") || `"I did it" in /pb-questions`}.`;
  if (lines.length === 0) return "It waits on nobody: /pb-questions shows what each parked unit waits on.";
  return `Answer it by picking ${lines.join(", or ")}${entry.kind === "publish" ? ", or in /pb-questions type what should change" : ""}.`;
}

// A published parent's children stack on its pull request from now on, not on its local branch: pb unit status reads its
// state on the host, and their pull requests go to its branch there.
function retargetChildren(root, unitName, url) {
  for (const entry of parkedEntries(root)) {
    if (entry.stackedOn?.local !== true || entry.stackedOn.unit !== unitName) continue;
    const stackedOn = { unit: unitName, pr: url, branch: entry.stackedOn.branch };
    // What held it for the parent (its publish refused, a hold of the session's) is gone: pb takes it up once for that
    // (parked.mjs parentPublishedOf).
    writeEntry(root, entry.id, () => ({ stackedOn, parentPublished: { unit: unitName, pr: url, at: new Date().toISOString() } }));
    const unitPath = parkedUnitPath(root, entry.id);
    if (existsSync(unitPath)) writeJsonAtomic(unitPath, { ...JSON.parse(readFileSync(unitPath, "utf8")), stackedOn });
  }
}

// Names both places the base is looked for, and the two fixes: the setting, or the `!` line that sets <remote>/HEAD.
function unknownBaseMessage(root, remote) {
  return `cannot tell the base branch: .pairingbuddy/git-config.json sets no pr.base_branch, and ${remote}/HEAD is not set. Nothing was touched. Set pr.base_branch there to the branch PRs go to, or let git learn ${remote}'s default branch. The human types:\n!git -C ${shellWord(root)} remote set-head ${shellWord(remote)} --auto`;
}

// The stack rule's depth is for the rule's own cap; unit.json records only where the unit stacks.
function withoutDepth({ depth: _depth, ...stackedOn }) {
  return stackedOn;
}

const NOTHING_CHANGED_BUT_FETCH = "Nothing was changed but the fetch";

// What a unit refused for its stack depth tells the human; only the gh fetch has happened by then.
function stackStopMessage(stop) {
  return `unit "${stop.unit}" stops at ${stop.gate}, reason ${stop.reason}: it would stack at depth ${stop.depth}, past the cap ${stop.cap} (pr.stack_depth). ${NOTHING_CHANGED_BUT_FETCH}; it waits until a base merges`;
}

// Reads with gh the PRs on the next unit's Depends on chain and returns where the D18 rule stacks it (undefined means the base).
// Throws a Refusal when the rule refuses or stops.
function stackOnOf(root, { next, units }, gitConfig, base) {
  // A unit only queued for its [HUMAN] task has no branch yet: what depends on it opens on the base.
  const parked = Object.fromEntries(parkedEntries(root).filter(({ branch }) => typeof branch === "string").map(({ unit, branch, greenSha }) => [unit, { branch, ...(typeof greenSha === "string" ? { at: greenSha } : {}) }]));
  const views = {};
  const built = earlierBranchFiles(root, { next, units }, gitConfig, base, parked, views);
  // A unit whose tasks name a file only an earlier unit's branch has needs that unit's work, Depends on line or not: it
  // stacks on it, and the decision is kept for the end review (stack.mjs inferredDependency).
  const inferred = inferredDependency({ units, unit: next.unit, branchFiles: Object.fromEntries(built.map(({ unit, files }) => [unit, files])) });
  const graph = inferred === null ? units : units.map((unit) => (unit.unit === next.unit ? { ...unit, dependsOn: inferred.unit } : unit));
  const prs = {};
  for (const dep of dependencyChainOf(graph, next.unit)) if (dep.pr) prs[dep.pr] = views[dep.pr] ?? prViewOf(root, dep, "so its state is unknown and the unit cannot open");
  let result;
  try {
    result = stackFor({ units: graph, unit: next.unit, prs, parked, stackDepth: gitConfig.pr?.stack_depth });
  } catch (e) {
    if (e instanceof StackRefused) throw new Refusal(`unit "${next.unit}" cannot open: ${e.message}. ${NOTHING_CHANGED_BUT_FETCH}`);
    throw e;
  }
  if (result.stop) throw new Refusal(stackStopMessage(result.stop));
  return { ...(result.base ? {} : result), inferred, ...unitNeighbours(graph, next.unit, built) };
}

// The earlier units of the plan built on a branch this unit's base does not hold (parked with its branch, or with an open
// pull request), each with the files its branch added. A unit merged into the base, or whose state gh cannot show, has
// nothing apart: its files are on the base, or unknown. Reads only: git and gh. Each pull request gh showed is kept in
// views, so the stacking rule reads it once.
function earlierBranchFiles(root, { next, units }, gitConfig, base, parked, views) {
  const at = units.findIndex(({ unit }) => unit === next.unit);
  const baseRef = `${gitConfig.remote}/${base}`;
  const added = (ref) => (tryGit(root, ["diff", "--name-only", "--diff-filter=AR", `${baseRef}...${ref}`]) ?? "").split("\n").filter(Boolean);
  return units.slice(0, Math.max(at, 0)).flatMap((unit) => {
    if (parked[unit.unit]) return [{ unit: unit.unit, files: added(`refs/heads/${parked[unit.unit].branch}`) }];
    if (!unit.pr) return [];
    let view;
    try {
      view = JSON.parse(gh(root, ["pr", "view", "--json", "state,headRefName", "--", unit.pr]));
    } catch {
      return [];
    }
    if (view !== null && typeof view === "object") views[unit.pr] = view;
    return view?.state === "OPEN" && typeof view.headRefName === "string" ? [{ unit: unit.unit, files: added(`refs/remotes/${gitConfig.remote}/${view.headRefName}`) }] : [];
  });
}

// The units under the opening unit (its Depends on chain, the plan's or the one pb inferred) and every other unit of the
// plan not merged into the base: built ones with the files only their branch has, later ones not built yet. pb's answers
// to a doubt about another unit's work read these (stack.mjs dependencyAnswer).
function unitNeighbours(graph, unitName, built) {
  const filesOf = (name) => built.find(({ unit }) => unit === name)?.files ?? [];
  const chain = dependencyChainOf(graph, unitName).map(({ unit }) => unit);
  const at = graph.findIndex(({ unit }) => unit === unitName);
  const under = chain.map((unit) => ({ unit, files: filesOf(unit) }));
  const earlier = built.filter(({ unit }) => !chain.includes(unit)).map(({ unit, files }) => ({ unit, built: true, files }));
  const later = graph.slice(at + 1).filter(({ pr }) => !pr).map(({ unit }) => ({ unit, built: false, files: [] }));
  return { under, otherUnits: [...earlier, ...later] };
}

// A dependency PR gh cannot show, or shows as non-JSON, leaves its state unknown, so the unit refuses; the caller says what that means for it.
function prViewOf(root, { unit, pr }, consequence) {
  try {
    return JSON.parse(gh(root, ["pr", "view", "--json", "state,headRefName", "--", pr]));
  } catch (e) {
    // A failed gh call's message carries its stderr; a parse error's carries what was wrong.
    throw new Refusal(`gh pr view could not show unit "${unit}"'s PR ${pr}, ${consequence}. ${NOTHING_CHANGED_BUT_FETCH}: ${e.message}`);
  }
}

const GH_UNAVAILABLE = "gh is unavailable: the git settings were not checked.";
const PROTECTION_UNREADABLE = "branch protection could not be read: the default branch was not checked.";
const GH_TIMEOUT_MS = 10000;

// A stalled gh is killed at the timeout, which throws and becomes the gh-unavailable note.
function gh(root, args) {
  return execFileSync("gh", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: OUTPUT_MAX_BUFFER,
    timeout: GH_TIMEOUT_MS, killSignal: "SIGKILL", env: { ...process.env, GH_PROMPT_DISABLED: "1" },
  });
}

// Only the "Branch not protected" 404 means unprotected. Any other 404/403 (e.g. no admin rights) is unreadable.
// A failing gh api exits non-zero with the JSON body on stdout.
function protectionOf(root, repoPath, branch) {
  try {
    return JSON.parse(gh(root, ["api", `${repoPath}/branches/${branch}/protection`]));
  } catch (e) {
    const parsed = JSON.parse(e.stdout);
    if (parsed.message === "Branch not protected") return parsed;
    const isGithubError = typeof parsed.message === "string" || parsed.status === "404" || parsed.status === "403";
    if (isGithubError) return { unreadable: true };
    throw e;
  }
}

// Read-only gh calls. Never throws: any failure becomes the single gh-unavailable note.
function doctorReport(root) {
  try {
    const { nameWithOwner } = JSON.parse(gh(root, ["repo", "view", "--json", "nameWithOwner"]));
    const repoPath = `repos/${nameWithOwner}`;
    const repo = JSON.parse(gh(root, ["api", repoPath]));
    const protection = protectionOf(root, repoPath, repo.default_branch);
    const warnings = doctorWarnings({ repo, protection });
    return protection.unreadable ? { warnings, note: PROTECTION_UNREADABLE } : { warnings };
  } catch {
    return { warnings: [], note: GH_UNAVAILABLE };
  }
}

function gitDoctor() {
  return { ok: true, ...doctorReport(toplevel()) };
}

// The title is the one the tap filed in the draft artifact of the current pr-draft attempt, found through the ledger
// (the tap writes no separate title file).
function currentDraft(root) {
  const { stage } = readLedger(ledgerPathOf(root));
  if (stage.name !== "pr-draft") throw new Refusal(`the current stage is ${stage.name || "none"}, not pr-draft, so there is no draft to lint`);
  return readDraft(root, stage);
}

// The draft artifact the tap filed for this attempt of pr-draft.
function readDraft(root, stage) {
  return refusing(() => readDraftArtifact(root, stage));
}

function prLint(args) {
  assertNoArgs(args, "pr lint");
  const root = toplevel();
  if (!existsSync(unitPathOf(root)) && !existsSync(refreshPathOf(root))) throw new Refusal("no unit is open (run/unit.json is missing), so there is no draft to lint");
  const { title, labels } = currentDraft(root);
  // Issue 1, by plan: a lint failure is recorded here (exit 0) and goes to the human at G:publish, not stopped here.
  return refusing(() => runPrLint(root, title, labels ?? []));
}

// The shared lint and binding code throws its own refusals; the CLI reports them as its own.
function refusing(fn) {
  try {
    return fn();
  } catch (e) {
    if (isBindingRefusal(e)) throw new Refusal(e.message);
    throw e;
  }
}

function inRepoDocs(root) {
  try {
    const docs = JSON.parse(readFileSync(configFileOf(root, "doc-config.json"), "utf8")).in_repo_docs;
    return Array.isArray(docs) ? docs : [];
  } catch {
    return [];
  }
}

// All three files are written to temps first and only then renamed into place, so a failed write leaves the last snapshot whole.
function replaceFiles(files) {
  const temps = [];
  try {
    for (const [path, text] of files) {
      const temp = `${path}.${randomUUID()}.tmp`;
      temps.push(temp);
      writeFileSync(temp, text);
    }
  } catch (e) {
    for (const temp of temps) rmSync(temp, { force: true });
    throw e;
  }
  files.forEach(([path], i) => renameSync(temps[i], path));
}

const jsonText = (value) => JSON.stringify(value, null, 2) + "\n";

// Where pb snapshot leaves its judgment of the task's done conditions, under the run folder.
const DONE_CONDITIONS_FILE = "done-conditions.json";

function snapshot(args) {
  const root = toplevel();
  const subject = readPrSubjectOrRefuse(root);
  assertNoArgs(args, "snapshot");
  const git = (argv) => runGit(root, argv, { trim: false, env: GIT_ENV });
  const ledgerPath = ledgerPathOf(root);
  const ledger = existsSync(ledgerPath) ? readLedger(ledgerPath) : null;
  // A task run reviews its own changes; the PR (publish, refresh) and a snapshot outside a run review the whole unit.
  // A later safety-net round reviews only what changed since the HEAD the round before it reviewed (earlierRoundOf).
  // What a base merge brought in is never the subject; a Mend's resolution of its conflicts is (ownStart).
  const holds = (sha, of) => isAncestor(root, sha, of);
  const earlier = earlierRoundOf({ ledger, stage: SAFETY_NET_STAGE, holds });
  // The review of base merges' files resolved by hand reads just those files, each merge's against git's own merge of its
  // two parents (conflicts marked): the hand resolution and anything after it in them. Its later rounds read what changed since.
  const reviewed = mergesUnderReview(root, subject, ledger);
  const review = earlier === null && reviewed.length > 0 && reviewed.every(({ mergeTree }) => mergeTree !== null) ? reviewed.map(({ merge, mergeTree }) => ({ base: mergeTree, only: ["--", ...merge.resolved] })) : null;
  const parts = review ?? [{ base: ownStart(root, earlier?.head ?? reviewBaseOf({ unit: subject, ledger })), only: [] }];
  const runDir = join(root, ".pairingbuddy", "run");
  // A lens has no git: every version a merge review compares is written for it to read, first in its corpus.
  const versions = writeMergeVersions(root, runDir, reviewed);
  const familyPaths = writeFamilyClaim(root, runDir, ledger);
  const gitEach = (argvOf) => parts.map(({ base, only }) => git([...argvOf(base), ...only])).join("");
  const { diff, pieces } = writeSubjectPieces(runDir, gitEach(subjectDiffArgv), () => gitEach(subjectStatArgv), parts.map(({ base }) => `${base}..HEAD`).join(", "));
  const changed = [...new Map(parts.flatMap(({ base, only }) => parseChanged(git([...changedArgv(base), ...only]))).map((row) => [row.path, row])).values()];
  const tracked = parseTracked(git(trackedFilesArgv()));
  const nearest = nearestFiles(tracked, changed.map((c) => c.path));
  const named = namedFiles(tracked, ledger?.task);
  const corpus = buildCorpus(insideRepo(root, [...inRepoDocs(root), ...conventionPaths(root), "CLAUDE.md", ...named, ...nearest]), (p) => existsSync(join(root, p)));
  const own = [...versions.paths, ...familyPaths];
  const paths = [...own, ...withEarlierRound(runDir, corpus, earlier === null ? null : earlierRoundNote(root, ledger, earlier)).filter((path) => !own.includes(path))];
  replaceFiles([[join(runDir, SUBJECT_DIFF_FILE), diff], [join(runDir, CHANGED_FILE), jsonText(changed)], [join(runDir, CORPUS_FILE), jsonText({ paths })]]);
  // The task's done conditions as pb judges them, for the review's done-conditions lens: a code run's stage review only.
  if (ledger !== null && !isPublishRun(ledger) && !isRefreshRun(ledger)) writeFileSync(join(runDir, DONE_CONDITIONS_FILE), jsonText({ conditions: doneConditionRows(root, ledger).map(shownRow), ...acceptanceRowsOf(ledger) }));
  if (ledger !== null && isPublishRun(ledger)) rejudgeUnitAtHead(root);
  writeUnitSummary(runDir, ledger !== null && isPublishRun(ledger) ? readUnitOrRefuse(root) : null);
  if (ledger !== null && ledger.stage.name !== "") recordUntrackedAtStart(ledgerPath, root, ledger.stage);
  if (ledger !== null && readsPieces(ledger.stage.name)) recordStageSubject(ledgerPath, ledger.stage, pieces, headOf(root));
  const taskType = ledger === null ? null : ledger.taskType;
  const suite = ledger !== null && isPublishRun(ledger) ? { suiteMissing: suiteMissingInRun(root, ledger) } : {};
  // Said either way inside a run, so a relay that lost it reads as unread, never as a green suite.
  const atStage = ledger === null ? {} : { suiteRun: suiteRunAtStage(ledger), suiteRed: suiteRedAtStage(ledger) };
  // What the stage decides on comes before the path list, the longest part, which a runner is likeliest to cut short.
  const scenarios = ledger !== null && ledger.stage.name === SCENARIOS_STAGE;
  // The failing tests the task hands on, worked out now; one pb's own check drops waits as a doubt at publish.
  const failing = scenarios ? handedFailing(root, ledger) : [];
  const dropped = scenarios ? failingIdsInTask(ledger.task).filter((id) => !failing.includes(id)) : [];
  if (dropped.length > 0 && unitIsOpen(root)) deferQuestionsInUnit(root, { gate: PUBLISH_GATE, task: ledger.task, doubts: [{ step: "failing tests handed on", ambiguity: `pb handed on ${dropped.join("; ")} as failing, but its own existing_test check finds no such test, so the scenarios need not cover it. Check that the full suite passes on what it ran` }] });
  // The safety net removes cut tests before its review, so pb takes its own cuts first: a build that read stale scenarios
  // left tests for cases they no longer hold.
  const current = ledger !== null && isStageActive(ledger) && ledger.stage.name === SAFETY_NET_STAGE ? cutOffTaskTests(root, ledgerPath, ledger) : ledger;
  return { ok: true, taskType, rolledBack: ledger === null ? 0 : rolledBackCount(ledger, ledger.stage.name, { sinceKept: true, artifactsDir: artifactsDirOf(root) }), cutPresent: current === null ? [] : cutTestRows(root, current), ...suite, ...atStage, ...(failing.length === 0 ? {} : { failing }), pieces, ...(versions.manifest === null ? {} : { mergeReview: versions.manifest }), ...followUpScopeOf(root), paths };
}

// The scope of the open unit when it is a follow-up (the rework ledger links it): the files its carried findings name, for
// the safety net's fixer, which works only there (Gap 15). {} for any other unit, or none open.
function followUpScopeOf(root) {
  const unit = unitIsOpen(root) ? readUnit(root) : null;
  if (unit === null) return {};
  const chain = chainOf(readReworkLedger(root), ledgerKeyOf(unit));
  const files = chain.isFollowUp ? scopeFiles(chain.carried) : [];
  return files.length === 0 ? {} : { followUpScope: files };
}

// The base merges a merge review's run reviews, each read in git ({ merge, ours, theirs, mergeBase, mergeTree }: its two
// parents, their merge base or null, and the tree git's own merge of them makes, conflicts marked, or null): the ones its
// title names, then every other merge HEAD holds with files resolved by hand and no review, which joins it (a merge pb run
// open made when it took the moved base in, after the task was written: never a review task of its own after this one).
// [] for any other run; a merge whose parents git cannot read here is left out.
function mergesUnderReview(root, unit, ledger) {
  if (ledger?.kind !== "code" || !isMergeReviewTitle(ledger.task)) return [];
  const named = reviewedMergesOf(unit, ledger.task);
  const joining = mergesNeedingReview(unit, [ledger.task]).filter(({ sha }) => isAncestor(root, sha, "HEAD"));
  return [...named, ...joining].filter((merge) => (merge.resolved ?? []).length > 0).flatMap((merge) => {
    const [ours, theirs] = [tryGit(root, ["rev-parse", "--verify", "--quiet", `${merge.sha}^1`]), tryGit(root, ["rev-parse", "--verify", "--quiet", `${merge.sha}^2`])];
    if (ours === null || theirs === null) return [];
    return [{ merge, ours, theirs, mergeBase: tryGit(root, ["merge-base", ours, theirs]) || null, mergeTree: mergeTreeOf(root, ours, theirs) }];
  });
}

// A bug fix's family claim as the standing scenarios return makes it ({ from: that return's key, family,
// family_none_reason }), written for the family lens, which a build with no Glob leaves unable to list the artifacts
// folder that holds it. Returns the paths written: none for any other task type or with no scenarios return, which
// removes an earlier claim.
const FAMILY_FILE = "family.json";
function writeFamilyClaim(root, runDir, ledger) {
  rmSync(join(runDir, FAMILY_FILE), { force: true });
  if (ledger?.taskType !== "bug_fix") return [];
  const dir = artifactsDirOf(root);
  const key = scenariosKey(dir, ledger);
  const standing = key === null ? null : readReturn(dir, key);
  if (standing === null) return [];
  writeFileSync(join(runDir, FAMILY_FILE), jsonText({ from: key, family: Array.isArray(standing.family) ? standing.family : [], family_none_reason: typeof standing.family_none_reason === "string" ? standing.family_none_reason : "" }));
  return [`.pairingbuddy/run/${FAMILY_FILE}`];
}

// A file's bytes at a commit or tree, or null where it has no such file.
function blobAt(root, rev, path) {
  if (rev === null) return null;
  try {
    return execFileSync("git", ["show", `${rev}:${path}`], { cwd: unitGitCwd(root), stdio: ["ignore", "pipe", "ignore"], maxBuffer: OUTPUT_MAX_BUFFER });
  } catch {
    return null;
  }
}

// Every version a merge review compares, written under the run folder for its lenses and refuters, which read files and
// run no git: per merge under review and per file resolved by hand in it, the result the merge committed (merged), its
// version at the merge's first parent (parent1, the unit's side) and second (parent2, what the base brought in), at their
// merge base (base), and git's own merge of the two with its conflicts marked (gitMerge). A version a side lacks is null.
// The manifest lists the merges ({ merges: [{ merge, parent1, parent2, mergeBase, files }] }), and pb task end records
// each of them reviewed. Returns { manifest, paths }: the manifest's path and every path written, the manifest first;
// none for any other run, which removes what an earlier merge review left.
const MERGE_REVIEW_FILE = "merge-review.json";
const MERGE_REVIEW_DIR = "merge-review";
function writeMergeVersions(root, runDir, reviewed) {
  rmSync(join(runDir, MERGE_REVIEW_FILE), { force: true });
  rmSync(join(runDir, MERGE_REVIEW_DIR), { recursive: true, force: true });
  if (reviewed.length === 0) return { manifest: null, paths: [] };
  const relRun = ".pairingbuddy/run";
  const written = [];
  const merges = reviewed.map((each) => ({ merge: each.merge.sha, parent1: each.ours, parent2: each.theirs, mergeBase: each.mergeBase, files: mergeFileVersions(root, runDir, each, written) }));
  writeFileSync(join(runDir, MERGE_REVIEW_FILE), jsonText({ merges }));
  const manifest = `${relRun}/${MERGE_REVIEW_FILE}`;
  return { manifest, paths: [manifest, ...written] };
}

// The shas of the merges the open run's merge review was given (its snapshot's manifest), or [] when it wrote none or
// none that reads.
function mergesInReviewManifest(root) {
  let manifest = null;
  try {
    manifest = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", MERGE_REVIEW_FILE), "utf8"));
  } catch {
    return [];
  }
  return Array.isArray(manifest?.merges) ? manifest.merges.map((each) => each?.merge).filter((sha) => typeof sha === "string") : [];
}

// One merge's versions of each file resolved by hand in it (writeMergeVersions), under a folder of its own; each path
// written is pushed onto `written`.
function mergeFileVersions(root, runDir, { merge, ours, theirs, mergeBase, mergeTree }, written) {
  const relRun = ".pairingbuddy/run";
  return merge.resolved.map((path, i) => {
    const folder = `${MERGE_REVIEW_DIR}/${String(merge.sha).slice(0, 7)}/${i + 1}-${basename(path).replace(/[^\w.-]/g, "_")}`;
    mkdirSync(join(runDir, folder), { recursive: true });
    const versionOf = (name, rev) => {
      const bytes = blobAt(root, rev, path);
      if (bytes === null) return null;
      writeFileSync(join(runDir, folder, name), bytes);
      const at = `${relRun}/${folder}/${name}`;
      written.push(at);
      return at;
    };
    return { path, merged: versionOf("merged", merge.sha), parent1: versionOf("parent-1", ours), parent2: versionOf("parent-2", theirs), base: versionOf("base", mergeBase), gitMerge: versionOf("git-merge", mergeTree) };
  });
}

// The unit record told short (unitSummary, under a fixed size), which the pull request's lenses read in place of the whole
// record of a long unit. Only a publish run's snapshot writes it; any other leaves none behind.
const UNIT_SUMMARY_FILE = "unit-summary.json";
function writeUnitSummary(runDir, unit) {
  const file = join(runDir, UNIT_SUMMARY_FILE);
  if (unit === null) rmSync(file, { force: true });
  else writeFileSync(file, jsonText(unitSummaryForLenses(unit)));
}

// A later safety-net round's review reads the round before it (earlier: its findings and the edge gaps pb tracks) as the
// first file of its corpus. Any other snapshot leaves the corpus as it is and no such file behind.
const EARLIER_ROUND_FILE = "earlier-round.json";
function withEarlierRound(runDir, corpus, earlier) {
  const file = join(runDir, EARLIER_ROUND_FILE);
  if (earlier === null) {
    rmSync(file, { force: true });
    return corpus;
  }
  writeFileSync(file, jsonText({ about: "In earlier, the review round before this one: the subject is only what changed since its reviewedHead. Judge each finding that falls in your focus against the change as it stands, and report it as your own finding when it still holds. Each gap is behaviour already handed to the build, which pb checks by its tests: never report one again.", earlier }));
  return [`.pairingbuddy/run/${EARLIER_ROUND_FILE}`, ...corpus];
}

// What a later round checks of the round before it: the HEAD it reviewed, its surviving findings and the edge gaps.
function earlierRoundNote(root, ledger, { attempt, head }) {
  const findings = lensRoundAt(artifactsDirOf(root), { name: ledger.stage.name, attempt }, ledger.taskType, LENS_MAP, ledger).survivors;
  const gaps = edgeGapStates(edgeGapFacts(root, ledger)).map(({ id, text, built }) => ({ id, text, built }));
  return { reviewedHead: head, findings: findings.map(({ id, severity, title, claim, where }) => ({ id, severity, title, claim, where })), gaps };
}

// The subject in pieces a reviewer reads whole, under run/subject/, replacing the last snapshot's. Returns the pieces' paths
// and subject.diff's text: the diff itself when it is one piece, else an index naming each piece.
function writeSubjectPieces(runDir, whole, statOf, range) {
  const parts = subjectPieces(whole);
  const paths = parts.map((_, i) => `.pairingbuddy/run/${piecePath(i + 1)}`);
  const dir = join(runDir, SUBJECT_PIECES_DIR);
  const temp = join(runDir, `${SUBJECT_PIECES_DIR}.${randomUUID()}.tmp`);
  mkdirSync(temp, { recursive: true });
  parts.forEach(({ text }, i) => writeFileSync(join(temp, piecePath(i + 1).slice(SUBJECT_PIECES_DIR.length + 1)), text));
  rmSync(dir, { recursive: true, force: true });
  renameSync(temp, dir);
  return { diff: parts.length <= 1 ? whole : subjectIndex(parts, paths, statOf(), range), pieces: paths };
}

// A full suite this stage attempt ran is on record: the safety net runs it before its snapshot, so one missing means its
// run never landed, and the stage cannot tell a green suite from a red one.
const suiteRunAtStage = ({ tests, stage }) => tests?.full !== undefined && tests.full.stage === stage.name && tests.full.attempt === stage.attempt;

// The full suite this stage attempt ran before its first fix failed (judged against the task's baseline).
const suiteRedAtStage = (ledger) => suiteRunAtStage(ledger) && suiteRed(ledger.tests.full);

// Whether the publish run still has to run the full suite: no suite the unit or this run recorded ran on HEAD's content.
// The draft stage reads it from pb snapshot and runs the suite itself, so pb publish finds one there.
function suiteMissingInRun(root, ledger) {
  const unit = readUnitOrRefuse(root);
  const facts = { unit, head: headOf(root), runSuite: suiteSummary(ledger.tests?.full) };
  return suiteMissingOnHead({ ...facts, ...suiteTreeFacts(root, facts.head) });
}

// More untracked files than this and none is recorded, so no untracked file counts as a fix's: a rollback then refuses
// over them, as it did before the record existed, rather than keep an unbounded list in the ledger.
const MAX_UNTRACKED_BASELINE = 1000;

// The untracked files present as the stage starts, so a rollback can remove the ones a fix creates and leave these be.
// The pieces this stage attempt's review reads, one record per attempt (the last snapshot's): the stage report, the pane and
// the HTML report rebuild the review's coverage record (pieceCoverage) from them and the reviewers' pieces_read.
function recordStageSubject(ledgerPath, { name, attempt }, pieces, head) {
  updateLedger(ledgerPath, (current) => {
    const others = (current.subjects ?? []).filter((one) => !(one.stage === name && one.attempt === attempt));
    return { ...current, subjects: [...others, { stage: name, attempt, pieces, head }] };
  });
}

function recordUntrackedAtStart(ledgerPath, root, { name, attempt }) {
  const paths = untrackedFiles(root);
  updateLedger(ledgerPath, (current) => {
    const { untrackedAtStart: _old, ...fixes } = current.fixes ?? { rollbacks: [] };
    const record = paths.length <= MAX_UNTRACKED_BASELINE ? { untrackedAtStart: { stage: name, attempt, paths } } : {};
    return { ...current, fixes: { ...fixes, ...record } };
  });
}

function insideRepo(root, candidates) {
  const realRoot = realpathSync(root);
  return candidates.map((c) => {
    try {
      const inside = repoRelative(realRoot, realpathSync(resolve(root, c)));
      return inside === null ? null : repoRelative(realRoot, resolve(realRoot, c)) ?? inside;
    } catch {
      return null;
    }
  }).filter((p) => p !== null);
}

function conventionPaths(root) {
  try {
    const config = readGitConfig(root);
    return [...(config.commit?.conventions ?? []), ...(config.pr?.conventions ?? [])];
  } catch {
    return [];
  }
}

const readArtifact = (root, key) => JSON.parse(readFileSync(join(artifactsDirOf(root), `${key}.json`), "utf8"));

// The paths a fix's artifact lists, checked and de-duplicated.
// A return pb refused for being missing or broken lists nothing, so its rollback has no paths of its own to undo.
function pathsOfArtifact(root, key) {
  let artifact;
  try {
    artifact = readArtifact(root, key);
  } catch {
    return [];
  }
  return Array.isArray(artifact?.files_changed) ? [...new Set(artifact.files_changed.filter((listed) => !isStatePath(listed)).map((listed) => checkedPath(root, listed)))] : [];
}

// ---------- what a run leaves uncommitted (shared-node/leftovers.mjs) ----------

// Every path a return of this run lists in files_changed, refused tries' returns too: a step that listed a file owns it.
// With a stage attempt, only that attempt's returns: what pb stage finish commits is the finishing attempt's own work.
function claimedPaths(root, attempt = null) {
  const claimed = new Set();
  let names;
  try {
    names = readdirSync(artifactsDirOf(root)).filter((name) => name.endsWith(".json"));
  } catch {
    return claimed;
  }
  for (const name of names) {
    const key = name.slice(0, -".json".length);
    if (attempt !== null && !ofAttempt(key, attempt)) continue;
    for (const listed of pathsOfArtifact(root, key)) claimed.add(listed);
  }
  return claimed;
}

function ofAttempt(key, { name, attempt }) {
  try {
    const parts = parseKey(key);
    return parts.stage === name && parts.attempt === attempt;
  } catch {
    return false;
  }
}

// What the run accounts as no step's change: the tree pb run open found. A run opened before pb kept it takes the tree as
// this call finds it, less every path a step listed, which stays the step's. null: too many dirty paths to keep a record.
// keep false: only read, as a verb that must leave the ledger alone when it refuses (pb test) does.
function treeAtOf(root, path, { keep = true } = {}) {
  const kept = readLedger(path).tree;
  if (kept !== undefined) return kept.at;
  const claimed = claimedPaths(root);
  const found = Object.fromEntries(Object.entries(dirtyOids(root)).filter(([listed]) => !claimed.has(listed)));
  if (!keep) return (treeRecord(found) ?? { at: null }).at;
  updateLedger(path, (current) => (current.tree !== undefined ? current : { ...current, tree: treeRecord(found) ?? { at: null } }));
  return readLedger(path).tree.at;
}

// The changes made during the run that are not committed yet: those a step listed (claimed) and those none did (unclaimed).
// attempt: count only that stage attempt's returns as claiming.
function uncommittedChanges(root, path, attempt = null) {
  const at = treeAtOf(root, path);
  if (at === null) return { claimed: [], unclaimed: [] };
  const claimed = claimedPaths(root, attempt);
  const changed = changedSince(dirtyOids(root), at);
  return { claimed: changed.filter((listed) => claimed.has(listed)), unclaimed: changed.filter((listed) => !claimed.has(listed)) };
}

// The changes made during the run, not committed yet, that no step of the active attempt listed. Every attempt starts from
// the last commit, so no earlier attempt's list can claim anything still in the tree.
function unlistedChanges(root, path) {
  return uncommittedChanges(root, path, readLedger(path).stage).unclaimed;
}

// The verbs that run the project's tests: what a test run writes (a coverage or cache file the repo does not ignore) is no
// step's change, so it joins what the run accounts for, and the next step is not refused over it.
const TREE_ACCOUNTED_VERBS = new Set(["test", "checkpoint", "tdd recheck", "stage finish"]);

async function accountingRunFiles(run) {
  const root = findRunRoot(process.cwd());
  const path = root === null ? null : ledgerPathOf(root);
  const before = path !== null && hasTreeAccount(path) ? dirtyOids(root) : null;
  try {
    return await run();
  } finally {
    if (before !== null) accountWritten(root, path, before);
  }
}

function hasTreeAccount(path) {
  try {
    const at = existsSync(path) ? readLedger(path).tree?.at : null;
    return typeof at === "object" && at !== null;
  } catch {
    return false;
  }
}

function accountWritten(root, path, before) {
  try {
    if (!existsSync(path)) return;
    const after = dirtyOids(root);
    const written = writtenDuring(before, after, claimedPaths(root));
    if (written.length === 0) return;
    // The files are kept as pb's (tree.written): never a step's change, and never the human's own (shared-node/leftovers.mjs).
    updateLedger(path, (current) => (current.tree?.at ? { ...current, tree: { at: withWritten(current.tree.at, written, after), written: [...new Set([...(current.tree.written ?? []), ...written])].sort() } } : current));
  } catch {
    // Keeping the account never fails the verb: at worst the next step names a file a test run wrote.
  }
}

// A change made during the run that no step of this attempt listed never lands in a commit, and it never stops the run:
// pb puts it away (kept under a rollback ref, named in leftovers), so the step is judged on what it listed. The human's
// changes from before the run (tree.at) are never in it. Returns { ref, paths }, or null when there was none.
function putAwayUnlisted({ root, path, key, branch }) {
  // A generator's outputs on their own are never put away, as at an attempt's start (attempt-start.mjs attemptPutAway):
  // the stage's finish commits them when the generator's check says they are current (settleUncommitted).
  const unclaimed = attemptPutAway({ changed: unlistedChanges(root, path), isGenerated: isGeneratedOf(declaredGenerators(root)) });
  if (unclaimed.length === 0) return null;
  const { stage } = readLedger(path);
  const { ref } = rollbackUncommitted(root, { key, prefix: rollbackPrefix(branch ?? currentBranch(root), stage.name), paths: unclaimed });
  updateLedger(path, (current) => ({ ...current, leftovers: [...(current.leftovers ?? []), { stage: current.stage.name, attempt: current.stage.attempt, ref, paths: unclaimed, seq: current.seq + 1 }] }));
  return { ref, paths: unclaimed };
}

// Where this stage's rollback refs live, under the unit's own ref prefix.
const rollbackPrefix = (branch, stage) => `${unitRefPrefix(branch)}rollback/${stage}/`;

// A pr-draft fix is undone for its failed lint: the failures, one `rule: text` each.
// It counts only when the lint failed and was run on this fix's own body; a lint of another body says nothing about this fix.
function failedLintAccount(root, key) {
  const lint = readLintResult(root);
  if (lint?.ok !== false || !Array.isArray(lint.failures)) return null;
  const body = String(readArtifact(root, key).body ?? "");
  if ((lint.draftHash ?? lint.bodyHash) !== sha256(body)) return null;
  return `The PR lint failed: ${lint.failures.map(({ rule, text }) => `${rule}: ${text}`).join("; ")}`;
}

// Whatever lint result is on disk, passed or failed, or null when there is none or it cannot be read.
function readLintResult(root) {
  try {
    return JSON.parse(readFileSync(prLintPath(root), "utf8"));
  } catch {
    return null;
  }
}

// The newest standing draft of this attempt other than the one being rolled back: the body the PR keeps after the rollback.
function remainingDraftBody(root, stage, key) {
  const newest = newestDraftKey(artifactsDirOf(root), stage, key);
  if (!newest) throw new Refusal(`no draft is left once ${key} is rolled back, so there is no PR body to restore and nothing was touched`);
  return String(readArtifact(root, newest.pbKey).body ?? "");
}

// Put a body back as the PR body, whole or not at all, like the tap writes it.
function writePrBody(root, body) {
  const path = prBodyPath(root);
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, body);
  renameSync(temp, path);
}

// A rolled-back pr-draft fix also takes its body off the PR, so the newest draft left stands again.
// The body is read first, so a refusal leaves the artifact where it was.
function rollbackArtifactStep(root, key, parts, ledger, none) {
  const restored = parts.stage === "pr-draft" ? remainingDraftBody(root, ledger.stage, key) : null;
  rollbackArtifact(root, key);
  if (restored !== null) writePrBody(root, restored);
  return none;
}

// The account for a rolled-back artifact: the failed lint for a pr-draft fix, else why the stage could not finish with the
// fix standing (the fix loop rolls such a fix back before any checker), else the course checker's.
function artifactAccount(root, parts, key, ledger) {
  return (parts.stage === "pr-draft" && failedLintAccount(root, key)) || unkeptAccount(root, ledger, key) || checkerAccount(root, parts);
}

function unkeptAccount(root, ledger, key) {
  const problem = unkeepableFixProblem(artifactsDirOf(root), ledger, key);
  return problem === null ? null : `pb did not keep this fix, because the stage could not finish with it: ${problem}. Keep what the finish needs while you fix the findings.`;
}

// The course-checker's account of what went wrong, one entry per rollback, so the next attempt sees it.
function checkerAccount(root, parts) {
  const checkerKey = buildKey({ ...parts, role: "course-checker" });
  const verdict = readReturn(artifactsDirOf(root), checkerKey);
  if (verdict === null) throw new Refusal(`no course checker verdict for ${buildKey(parts)} (${checkerKey}), so nothing was touched`);
  if (verdict.verdict === "better") throw new Refusal(`the course checker said better for ${buildKey(parts)}: a better verdict keeps the commit, so nothing was touched`);
  return verdict.what_went_wrong;
}

// The tail of each failed run's output, like the refusal for a step that is not met.
const failedRunsExcerpts = ({ runs }) => failedRunsText(runs);

// The note's entry number: one sequence per stage within this task, for every kind of rollback.
// It is not the git ref number, which is the next free ref and can be higher because refs outlive the task.
// Every rollback numbers a note, also the ones that use no fix attempt.
const noteNumberOf = (ledger, stage) => (ledger.fixes?.rollbacks ?? []).filter((r) => parseKey(r.key).stage === stage).length + 1;

// Add one entry to the stage's rollback notes, so the next attempt sees what went wrong.
function appendRollbackNote(root, stage, number, key, body) {
  const notes = notesDirOf(root);
  mkdirSync(notes, { recursive: true });
  appendFileSync(join(notes, `${stage}.md`), `${rollbackHeading(number, key)}\n\n${body}\n\n`);
}

// Record a rollback in the ledger, optionally dropping a commit that is no longer one of the run's commits.
// When `capReason` is given the stage's fixes are capped in the same update: the fix loop fixes no more there, its
// findings are left as is, and the run goes on.
// `restoredType` is only given for an intake rollback, where null clears the type; leave the key out to keep it as is.
function recordRollback(path, entry, { droppedSha, capReason, ...restored }) {
  updateLedger(path, (current) => ({
    ...current,
    ...("restoredType" in restored ? { taskType: restored.restoredType } : {}),
    commits: droppedSha ? current.commits.filter((c) => c !== droppedSha) : current.commits,
    fixes: { ...current.fixes, rollbacks: [...(current.fixes?.rollbacks ?? []), entry], ...(capReason ? { capped: [...(current.fixes?.capped ?? []), capReason] } : {}) },
  }));
}

// Undo a rejected artifact fix: no git, the artifact just moves aside to rejected/ and the note keeps the checker's account.
function rollbackArtifact(root, key) {
  const rejected = join(taskDirOf(root), "rejected");
  mkdirSync(rejected, { recursive: true });
  renameSync(join(artifactsDirOf(root), `${key}.json`), join(rejected, `${key}.json`));
}

// A fix's approach as its artifact states it; a fix with no readable return states none.
function approachOf(root, key) {
  try {
    return String(readArtifact(root, key).approach ?? "");
  } catch {
    return "";
  }
}

// A fix repeats when its approach, normalized, equals one an earlier rolled-back fix of the same stage and item tried.
function repeatedApproach(root, ledger, key) {
  const { stage, item } = parseKey(key);
  const approach = approachOf(root, key);
  const target = normalizeApproach(approach);
  if (target === "") return null;
  const earlier = (ledger.fixes?.rollbacks ?? []).some((r) => {
    const p = parseKey(r.key);
    return p.stage === stage && p.item === item && normalizeApproach(approachOf(root, r.key)) === target;
  });
  return earlier ? approach : null;
}

// The roles whose keys make up a fix group, and share its round: the fix and its course check.
const FIX_GROUP_ROLES = new Set(["fix", "course-checker"]);

// The ledger-and-disk reasons to refuse a rollback, checked before anything is touched so a refusal changes nothing.
function assertRollbackAllowed(key, parts, ledger, root) {
  if (parts.role !== "fix") throw new Refusal(`only a fix group rolls back: ${key} is from role ${parts.role}. RED, GREEN and refactor-step commits never do, so nothing was touched`);
  // A stop reverts nothing: while the run is stopped, no fix group is rolled back either.
  if (ledger.stop !== null) throw new Refusal(`the run has stopped, so nothing is rolled back: ${ledger.stop.reason}`);
  assertKeyIsCurrent(key, ledger.stage);
  // A group is undone once: a second rollback of the same key would undo nothing new.
  if (ledger.fixes?.rollbacks?.some((r) => r.key === key)) throw new Refusal(`${key} was already rolled back, so nothing was touched`);
  // Only the newest fix group of an attempt can be undone: an older one sits under a later group (a fix or its course checker).
  // Rounds count per role, so only a fix group's own keys compare: a runner or a cut step's later round says nothing of
  // order. Live (2026-12-26): a refused fix was kept in the tree for a runner's round 7, and the suite that ran on it failed.
  const artifactsDir = artifactsDirOf(root);
  const onDisk = existsSync(artifactsDir) ? returnsAt(artifactsDir, { name: parts.stage, attempt: parts.attempt }) : [];
  const recorded = (ledger.checkpoints ?? []).filter(({ key: k }) => isKey(k)).map(({ key: k }) => ({ pbKey: k, ...parseKey(k) }));
  const newer = [...recorded, ...onDisk].find((other) => FIX_GROUP_ROLES.has(other.role) && other.stage === parts.stage && other.attempt === parts.attempt && other.round > parts.round);
  if (newer) throw new Refusal(`${key} is not the newest fix group: ${newer.pbKey} came after it, so nothing was touched`);
}

// The tree-side reasons to refuse a git rollback: the fix must be the newest commit (when committed), and nothing
// outside the group's own paths may be dirty (dirty is the tree's dirty paths, read once by the caller). record is the fix's checkpoint, or undefined for an uncommitted (red) fix,
// which also needs a failed test run and at least one of its listed paths changed. A repeated fix (repeated true) skips
// both checks, because the repeated approach is itself the reason to roll it back.
function assertTreeRollsBack(root, record, own, ledger, key, repeated, dirty, hookRefused = false) {
  if (record === undefined && !repeated && !hookRefused) {
    // Uncommitted work is only undone after a failed (red) test run: without one there is nothing to roll back.
    if (!suiteRed(ledger.tests.checkpoint)) throw new Refusal(`${key} has no commit and no red test run, so there is nothing to roll back and nothing was touched`);
    // A red fix that changed none of its listed paths has nothing to undo.
    if (!dirty.some((p) => own.includes(p))) throw new Refusal(`none of the paths ${key} lists has changed, so there is nothing to roll back and nothing was touched`);
  }
  // Only the newest commit can be undone cleanly: anything on top of the fix would be lost with it.
  if (record) {
    const head = headOf(root);
    if (record.sha !== head) throw new Refusal(`the fix commit ${record.sha} is not HEAD (${head}): only the newest commit rolls back, so nothing was touched`);
  }
  // Anything dirty outside the group's own paths is the human's work: refuse rather than touch it.
  const stray = dirty.filter((p) => !own.includes(p));
  if (stray.length) throw new Refusal(`the tree is dirty outside the fix group, so nothing was touched: ${stray.join(", ")}`);
}

// Undo a rejected fix group. Four kinds: an artifact fix, a committed fix (the ledger has a record), an uncommitted (red) one, or a repeated
// approach, which is record-only (no git work) when none of its own paths is dirty.
// The inputs are all read and every refusal is checked before anything moves, so a refusal or a missing checker artifact changes nothing.
function rollback(args) {
  const usage = usageLine("rollback");
  const parsed = parseRollbackArgs(args);
  if (parsed === null) throw new UsageError(usage);
  const { artifactForm, unjudged, key } = parsed;
  const root = toplevel();
  // Same guard as a commit: never undo work on a detached HEAD or a protected branch.
  const branch = currentBranch(root);
  assertBranchNotProtected(loadGitConfigOrRefuse(root), root, branch, "roll back");
  const { path } = runLedgerPath();
  const ledger = readLedger(path);
  const parts = parseKey(key);
  assertRollbackAllowed(key, parts, ledger, root);
  if (artifactForm && readReturn(artifactsDirOf(root), key) === null) throw new Refusal(`the fix artifact ${key} is missing, so there is nothing to set aside and nothing was touched`);
  // A recorded checkpoint means the fix was committed; otherwise it was only in the working tree (red).
  const record = artifactForm ? undefined : (ledger.checkpoints ?? []).find((c) => c.key === key);
  const repeated = artifactForm || record || unjudged ? null : repeatedApproach(root, ledger, key);
  const refusal = artifactForm || record || unjudged ? undefined : (ledger.fixes?.hookRefusals ?? []).findLast((r) => r.key === key);
  const formatMiss = artifactForm && !unjudged && parts.stage === "pr-draft" && failedLintAccount(root, key) !== null;
  // Nothing could judge the fix: it is set aside however far it got, with no verdict and no red run needed.
  const kind = formatMiss ? "lint" : artifactForm ? "artifact" : unjudged ? "unjudged" : record ? "commit" : repeated !== null ? "repeated" : refusal !== undefined ? "hook" : "red";
  const own = artifactForm ? [] : record ? pathsOfCommit(root, record.sha) : pathsOfArtifact(root, key);
  const { created, kept } = artifactForm ? { created: [], kept: [] } : untrackedSinceStart(root, ledger, parts);
  const dirty = artifactForm ? [] : remainingFiles(root).filter((p) => !created.includes(p) && !kept.includes(p));
  const ownChanged = dirty.some((p) => own.includes(p));
  if (!artifactForm) assertTreeRollsBack(root, record, own, ledger, key, repeated !== null || unjudged, dirty, refusal !== undefined);
  const failedAttempts = rolledBackCount(ledger, parts.stage, { sinceKept: true, artifactsDir: artifactsDirOf(root), undoing: key }) + (formatMiss ? 0 : 1);
  const prefix = rollbackPrefix(branch, parts.stage);
  const noteNumber = noteNumberOf(ledger, parts.stage);
  // Per kind: the note's account of what went wrong, and how the work is undone (the ledger entry it leaves).
  // A committed fix's or an artifact's note holds the checker's account; a red fix's holds the failed test runs' output.
  const none = { ref: null, sha: null, base: null };
  const steps = {
    artifact: { wrong: () => (unjudged ? "Nothing could judge this fix: its lint or its course check came back with nothing usable, so it was set aside and the group is tried again." : artifactAccount(root, parts, key, ledger)), undo: () => rollbackArtifactStep(root, key, parts, ledger, none) },
    // A draft the PR lint refused is a format miss, not a failed fix: noted, but it uses no fix attempt.
    lint: { wrong: () => artifactAccount(root, parts, key, ledger), undo: () => rollbackArtifactStep(root, key, parts, ledger, none) },
    commit: { wrong: () => checkerAccount(root, parts), undo: () => rollbackCommitted(root, { key, prefix, sha: record.sha }) },
    // pb's own refusal of the fix's checkpoint, when it gave one, is the reason (live, 2026-12-27: a fix set aside twice
    // with no reason while pb's refusal named it).
    unjudged: {
      wrong: () => {
        const refused = checkpointRefusalOf(path, ledger, key);
        return refused === null ? "Nothing could judge this fix: its checkpoint or its course check came back with nothing usable, so it was set aside and the group is tried again." : `pb refused the fix's checkpoint: ${refused}`;
      },
      undo: () => (record ? rollbackCommitted(root, { key, prefix, sha: record.sha }) : ownChanged ? rollbackUncommitted(root, { key, prefix, paths: own }) : { ...none, base: headOf(root) }),
    },
    red: { wrong: () => failedRunsExcerpts(ledger.tests.checkpoint), undo: () => rollbackUncommitted(root, { key, prefix, paths: own }) },
    // The hook's own words tell the next fixer what to change, as the failing runs do for a red fix.
    // A refused return that changed none of its own paths (it changed nothing, or there was no return) is record-only.
    hook: { wrong: () => `${refusal.source === "return" ? "pb refused the fix's return" : "The commit hook refused the fix"}:\n${refusal.output}`, undo: () => (ownChanged ? rollbackUncommitted(root, { key, prefix, paths: own }) : { ...none, base: headOf(root) }) },
    repeated: {
      wrong: () => `The fix repeated an approach already rolled back for this group: ${repeated}`,
      // Nothing of its own is dirty: record only, with the base at HEAD.
      undo: () => (ownChanged ? rollbackUncommitted(root, { key, prefix, paths: own }) : { ...none, base: headOf(root) }),
    },
  };
  // Every rollback keeps a reason: an account that came back empty takes pb's refusal of the fix, else says so.
  const account = String(steps[kind].wrong() ?? "").trim() || (checkpointRefusalOf(path, ledger, key) ?? `pb set this fix aside (${kind}) and kept no account of why.`);
  const done = steps[kind].undo();
  const removed = removeCreated(root, { key, prefix, paths: created.filter((p) => !own.includes(p)) });
  const entry = { key, kind, ref: done.ref, sha: done.sha, base: done.base, ...(removed ? { removed } : {}) };
  const wrong = removed ? `${account}\n\nThe fix also left files it did not list, now removed (kept under ${removed.ref}): ${removed.paths.join(", ")}. Edit files with the Edit tool, never sed -i.` : account;
  appendRollbackNote(root, parts.stage, noteNumber, key, wrong);
  // The one stall rule (shared-node/limits.mjs): STALL_AFTER undos in a row, since the last kept fix, and pb fixes no more.
  const capped = !formatMiss && failedAttempts >= STALL_AFTER;
  const capReason = capped ? { stage: parts.stage, attempt: parts.attempt, reason: `stage ${parts.stage} rolled back ${failedAttempts} fix attempts in a row, the stall limit of ${STALL_AFTER}, so the findings left are left as is` } : null;
  const restored = parts.stage === "intake" ? { restoredType: keptTypeOf(root, parts.attempt, ledger.task) } : {};
  recordRollback(path, entry, { droppedSha: record?.sha, capReason, ...restored });
  if (capped) writeReport(reportPathOf(root), buildReport(readLedger(path), artifactsDirOf(root)));
  return { ok: true, key, note: wrong, failedAttempts, stallAfter: STALL_AFTER, capped, stopped: false };
}

// pb's newest refusal of this fix's checkpoint (run/task/last-refusal.json), without its leading "pb: "; null when the
// newest refusal is another key's.
function checkpointRefusalOf(path, ledger, key) {
  const last = readLastRefusal(path, ledger.stage);
  return last?.key === key && typeof last.text === "string" && last.text.trim() !== "" ? last.text.trim() : null;
}

// The untracked files that appeared since this stage attempt's snapshot (created: the fix's, removed on rollback) and the
// ones already there (kept: never touched). With no snapshot record for this stage and attempt, neither list has
// anything, so every untracked file counts as the human's and a rollback refuses over it.
function untrackedSinceStart(root, ledger, { stage, attempt }) {
  const start = ledger.fixes?.untrackedAtStart;
  if (!start || start.stage !== stage || start.attempt !== attempt) return { created: [], kept: [] };
  const now = untrackedFiles(root);
  return { created: now.filter((p) => !start.paths.includes(p)), kept: now.filter((p) => start.paths.includes(p)) };
}

function keptTypeOf(root, attempt, task) {
  return runTypeOf(loadStages(PLUGIN_ROOT), task, keptIntakeReturn(artifactsDirOf(root), attempt)?.content?.task_type);
}

export const VERBS = {
  rollback,
  snapshot,
  "unit open": unitOpen, "unit fix": unitFix, "unit status": unitStatus, "unit rebase": unitRebase, "unit merge": unitMerge, "unit park": unitPark, "unit rework": unitRework, "gate withdraw": gateWithdraw, "unit switch": unitSwitch, "unit drop": unitDrop, "human parked": humanParked, "human watch": humanWatch, "human pause": humanPause, "human resume": humanResume, "git doctor": gitDoctor, "pr lint": prLint,
  "run open": runOpen, "run retask": runRetask, "run end": runEnd, "pr refresh": prRefresh, "gate eval": gateEval, "human approve": humanApprove, "human abandon": humanAbandon, "human reopen": humanReopen, "human cut-test": humanCutTest, "human adopt": humanAdopt, "human accept": humanAccept, "human answer": humanAnswer, "human config": humanConfig, "human leak": humanLeak, "human ready": humanReady, "human task": humanTask, "human allow-folder": humanAllowFolder, "human take-base": humanTakeBase, "human base": humanBase, test: runTests, checkpoint,
  "plan next": planNext, "plan new": planNew, "plan list": planList, "plan slices": planSlices, "plan draft": planDraft,"question settle": questionSettle, "question add": questionAdd, "config propose": configPropose, checks, "final-check": finalCheck, "guidance record": guidanceRecord, "stage finish": stageFinish, "stage stop": stageStop, "stage back": stageBack, "tdd state": tddState, "tdd carry": tddCarry, "tdd recheck": tddRecheck, "tdd skip": tddSkip, "refactor state": refactorState, "spike state": spikeState, "spike write": spikeWrite, "spike setup": spikeSetup, "stage fail": stageFail, "stage release": stageRelease, "stage report": stageReport, "artifact check": artifactCheck, status, "task end": taskEnd, publish,
};

// pb human pause: the human's clean stop. The running stage finishes; then no new stage starts, pb status --action says the
// run is paused, the Stop hook lets the turn end, the gate refuses a stage start, and pb human watch ends with "paused".
// pb human resume, or the human saying go on (hooks/prompt-resume.mjs), lifts it. Nothing is cleared or undone.
function humanPause(args) {
  if (args.length > 0) throw usageError("human pause");
  const root = pauseRoot();
  if (root === null) throw new Refusal("no git repository here");
  const already = readPause(root);
  if (already === null) writePause(root);
  return { ok: true, paused: true, ...(already === null ? {} : { already: true }), next: "The running stage finishes, then the run waits. Say go on to go on." };
}

function humanResume(args) {
  if (args.length > 0) throw usageError("human resume");
  const root = pauseRoot();
  if (root === null) throw new Refusal("no git repository here");
  const was = readPause(root) !== null;
  clearPause(root);
  return { ok: true, paused: false, ...(was ? {} : { wasPaused: false }) };
}

// pb human watch: the supervisor the human starts for the night (shared-node/watch.mjs). It runs the session headless, with
// claude -p --resume <session> --permission-mode auto "go on", from the repo root, and after each run decides from what
// ended it: pb says nothing can go on (done), a usage limit (wait for its reset), an outage (back off), an error only the
// human fixes (stop), or a plain end with work left (resume). The session gets headlessEnv(): claude -p otherwise stops a
// background stage 10 minutes after the turn ends. The interactive session must be closed first: two processes on
// one session would both drive the run. PB_CLAUDE_BIN names another claude; PB_WATCH_SLEEP_SCALE scales the waits (tests).
const WATCH_DEFAULT_HOURS = 16;
const STOP_FAILURE_FILE = "stop-failure.json";

function watchArgs(args) {
  const parsed = { session: null, pluginDir: null, hours: WATCH_DEFAULT_HOURS };
  for (let i = 0; i < args.length; i += 2) {
    const [flag, value] = [args[i], args[i + 1]];
    if (value === undefined) throw usageError("human watch");
    if (flag === "--session") parsed.session = value;
    else if (flag === "--plugin-dir") parsed.pluginDir = value;
    else if (flag === "--hours" && Number(value) > 0) parsed.hours = Number(value);
    else throw usageError("human watch");
  }
  if (!/^[\w-]+$/.test(parsed.session ?? "")) throw usageError("human watch");
  return parsed;
}

const sleepFor = (ms) => {
  const scaled = Math.max(0, Math.round(ms * Number(process.env.PB_WATCH_SLEEP_SCALE ?? "1")));
  if (scaled > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, scaled);
};

const watchLog = (line) => process.stderr.write(`pb human watch ${new Date().toISOString()}: ${line}\n`);

// What the run is at now, read as the session would under auto.
function watchStatus(root) {
  const out = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "status", "--action", "--json"], { cwd: root, encoding: "utf8", env: { ...process.env, PAIRINGBUDDY_GATE_POLICY: "auto" } });
  try {
    return JSON.parse(out.stdout);
  } catch {
    return { action: null };
  }
}

// What a run moves when it does any work: HEAD and the ledger's seq.
const progressMark = (root) => `${tryGit(root, ["rev-parse", "HEAD"]) ?? ""}:${ledgerSeqAt(root) ?? ""}`;

function readStopFailure(root, since) {
  try {
    const failure = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", STOP_FAILURE_FILE), "utf8"));
    return Date.parse(failure.at) >= since ? failure : null;
  } catch {
    return null;
  }
}

function humanWatch(args) {
  const { session, pluginDir, hours } = watchArgs(args);
  const root = toplevel();
  const [command, ...prefix] = (process.env.PB_CLAUDE_BIN ?? "claude").split(" ").filter(Boolean);
  const until = Date.now() + hours * 3600_000;
  let runs = 0;
  let outages = 0;
  let stalledRuns = 0;
  let unread = 0;
  while (Date.now() < until) {
    const now = watchStatus(root);
    // pb status that does not answer twice in a row is a run pb cannot read: the watch stops and says so.
    unread = typeof now.action === "string" ? 0 : unread + 1;
    if (unread >= 2) throw new Refusal(`pb human watch stopped after ${runs} runs: pb status --action did not answer, so the run cannot be read. Run it by hand to see why`);
    const gate = watchGate(now);
    const resetIn = Date.parse(readPause(root)?.until ?? "") - Date.now();
    if (gate === "paused" && resetIn > 0) {
      watchLog(`waiting ${Math.round(resetIn / 60_000)} minutes: the usage limit resets`);
      sleepFor(resetIn + 60_000);
      continue;
    }
    if (gate === "paused") {
      watchLog("paused by the human (pb human pause)");
      return { ok: true, result: "paused", runs };
    }
    if (gate === "done") {
      watchLog("nothing can go on without the human");
      return { ok: true, result: "done", runs, queue: now.action };
    }
    adoptGoneOwner(root, session);
    const before = progressMark(root);
    const started = Date.now();
    watchLog(`resuming session ${session} (run ${runs + 1})`);
    spawnSync(command, [...prefix, "-p", "--resume", session, "--permission-mode", "auto", ...(pluginDir === null ? [] : ["--plugin-dir", pluginDir]), "go on"], { cwd: root, env: headlessEnv(), stdio: ["ignore", "inherit", "inherit"] });
    runs += 1;
    const failure = readStopFailure(root, started);
    outages = failure !== null && failure.error !== "rate_limit" ? outages + 1 : 0;
    stalledRuns = nextStalledRuns({ stalledRuns, failure, moved: progressMark(root) !== before });
    const decided = watchDecision({ failure, now: Date.now(), outages: Math.max(0, outages - 1), stalledRuns });
    if (decided.do === "stop") throw new Refusal(`pb human watch stopped after ${runs} runs: ${decided.why}. Nothing was pushed by the watch itself`);
    if (decided.do === "sleep") {
      watchLog(`waiting ${Math.round(decided.ms / 60_000)} minutes: ${decided.why}`);
      sleepFor(decided.ms);
    }
  }
  return { ok: true, result: "time-up", runs, hours };
}

// Where pb keeps the last refusal whose way through is a line only the human types (shared-node/human-wait.mjs), at the
// run root, else the repo's top. Undefined outside a repo, or where no run or unit is open (.pairingbuddy/run is absent).
// make: a wait on a human action is kept even before any run, so /pb-questions offers it (a plan's base step).
function humanWaitPath(make = false) {
  let root = findRunRoot(process.cwd());
  if (root === null) {
    try {
      root = toplevel();
    } catch {
      return undefined;
    }
  }
  const run = join(root, ".pairingbuddy", "run");
  if (make) ensureRunRoot(root);
  return existsSync(run) ? { root, path: join(run, HUMAN_WAIT_FILE) } : undefined;
}

// A refusal that hands the human a typed line is kept, so the views say WAITING FOR YOU with that line. Never throws: a
// refusal must reach the session whatever happens here.
// Its actions are the pb human verbs the message names through /pb-questions (verbs.mjs handedLines), each { label, argv }
// for the door to run; their raw lines stay on the record beside any other line it hands out (a full test run).
function keepHumanWait(name, e) {
  try {
    const where = humanWaitPath(handedIn(e.message).length > 0);
    if (where === undefined) return;
    const handed = handedIn(e.message);
    const lines = [...handed.map(({ line }) => line), ...humanLinesIn(e.message, typedCommand(where.root, ""))];
    if (lines.length === 0) return keepFinishRefusal(where, name, e);
    // A refusal about the test settings is asked with what changed in them (shared-node/config-seen.mjs).
    const diff = configDiff(where.root, e.message, (args) => tryGit(where.root, args));
    const actions = handed.map(({ label, argv }) => ({ label, argv }));
    writeFileSync(where.path, `${JSON.stringify({ verb: name, message: e.message, lines, ...(actions.length > 0 ? { actions } : {}), ...(diff ? { diff } : {}), at: new Date().toISOString() }, null, 2)}\n`);
  } catch {
    // The refusal stands as it is.
  }
}

// Never over another verb's kept wait, which stands until its own way through. Never throws.
function keepStatusWait(result) {
  try {
    const message = String(result?.action ?? result?.text ?? "");
    // A gate still asking is the ledger's to offer (human-door.mjs doorItems), so a status naming only it keeps nothing.
    const ledger = jsonOrNull(ledgerPathOf(findRunRoot(process.cwd()) ?? toplevel()));
    const handed = handedIn(message).filter(({ argv }) => argv[0] !== "approve" || argv[1] !== ledger?.needsHuman?.gate);
    const where = handed.length > 0 ? humanWaitPath() : undefined;
    if (where !== undefined && !existsSync(where.path)) keepHumanWait("status", { message });
  } catch {
    // The status stands as it is.
  }
}

// The human actions this process handed out that the message names, once each, in the order it names them.
const handedIn = (message) => handedLines.filter(({ text, argv }, i) => String(message).includes(text) && handedLines.findIndex((one) => one.argv.join(" ") === argv.join(" ")) === i).sort((a, b) => String(message).indexOf(a.text) - String(message).indexOf(b.text));

// A routed verb's refusal (a finishing verb, pb unit status, pb run open) with no line for the human is kept with the state
// it refused on and the words it was given, so status does not name that command again on that state
// (shared-node/refused-verb.mjs). A wait on the human's line already there stands.
function keepFinishRefusal(where, name, e) {
  if (!ROUTED_VERBS.includes(name)) return;
  const kept = existsSync(where.path) ? JSON.parse(readFileSync(where.path, "utf8")) : null;
  if (Array.isArray(kept?.lines) && kept.lines.length > 0) return;
  const seq = ledgerSeqAt(where.root);
  // A refusal that moved the run on (a send-back to a stage) leaves status a new step to name: nothing to keep.
  if (seq !== seqBeforeVerb) return;
  const record = { verb: name, args: verbArgs, message: e.message, lines: [], seq, state: refusalState(where.root), at: new Date().toISOString() };
  writeFileSync(where.path, `${JSON.stringify(record, null, 2)}\n`);
}

// The human's own verb, or the refused verb going through, ends the wait.
function clearHumanWait(name) {
  try {
    const where = humanWaitPath();
    if (where === undefined || !existsSync(where.path)) return;
    const kept = JSON.parse(readFileSync(where.path, "utf8"));
    // A kept finishing refusal goes too once the state it refused on has moved, so the views stop saying WAITING.
    const moved = Array.isArray(kept.lines) && kept.lines.length === 0 && standingRefusal(where.root, kept) === undefined;
    if (name.startsWith("human ") || name === kept.verb || moved) rmSync(where.path, { force: true });
  } catch {
    // A wait that does not read clears on the next human verb's write.
  }
}

// The open run's crash file, else undefined: with no run open there is no view to tell.
function crashPath() {
  const root = findRunRoot(process.cwd());
  const task = root === null ? null : join(root, ".pairingbuddy", "run", "task");
  return task !== null && existsSync(task) ? join(task, CRASH_FILE) : undefined;
}

// Never throws: the failure must reach the session whatever happens here.
function keepCrash(name, e) {
  try {
    const path = crashPath();
    if (path !== undefined) writeFileSync(path, `${JSON.stringify({ verb: name, message: String(e?.message ?? e), at: new Date().toISOString() }, null, 2)}\n`);
  } catch {
    // The failure stands as it is.
  }
}

function clearCrash(name) {
  try {
    const path = crashPath();
    if (path !== undefined && existsSync(path) && JSON.parse(readFileSync(path, "utf8")).verb === name) rmSync(path, { force: true });
  } catch {
    // A crash file that does not read is overwritten by the next crash, and goes with the run.
  }
}

const REFUSALS = [Refusal, LedgerRefused, TestRunRefused, CheckpointRefused, PlanRefused, RollbackRefused];

// The open run's ledger seq, or null with no ledger.
function ledgerSeqAt(root) {
  const path = join(root, ".pairingbuddy", "run", "task", "ledger.json");
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")).seq ?? null) : null;
  } catch {
    return null;
  }
}

// The ledger seq as the verb started, so a kept refusal can tell whether the verb moved the run on before it refused.
let seqBeforeVerb = null;
// The words the verb was given, kept with its refusal so status knows the very command that refused (refused-verb.mjs).
let verbArgs = [];

const STAGE_LIFECYCLE_VERBS = new Set(["stage stop", "stage finish", "stage back"]);

// The build's test list as pb resolves it now (every rename the ledger records applied, shared-node/test-renames.mjs), beside
// the ledger, for the agents to read: an artifact keeps each return as it was made, and an agent that read the old names
// reported tests pb runs by their new names as gaps (live, T12c2 Task 131, 2026-12-16). Written after every verb a build
// step goes through, so each agent the stage spawns next reads it as it stands.
const TESTS_VIEW_FILE = "tests-now.json";
const VIEW_VERBS = new Set(["checkpoint", "snapshot", "tdd state", "tdd carry", "tdd recheck", "tdd skip", "stage finish"]);

function refreshTestsView() {
  let view = null;
  try {
    const root = findRunRoot(process.cwd());
    if (root === null) return;
    view = join(taskDirOf(root), TESTS_VIEW_FILE);
    const path = ledgerPathOf(root);
    const ledger = existsSync(path) ? readLedger(path) : null;
    if (ledger?.stage?.name !== TDD_STAGE) return;
    const rows = taskTestRows(readTestConfig(root, ledger.configHash), artifactsDirOf(root), ledger);
    writeJsonAtomic(view, { about: "the build's test list as pb runs it now: every rename a step declared is applied", tests: rows });
  } catch {
    // No list to show yet (or none pb can read): no view, rather than an old one.
    if (view !== null) rmSync(view, { force: true });
  }
}

// The verb's words with its file forms read (shared-node/file-forms.mjs): a value the Bash guard refuses inline comes from a
// file in the repo, or stdin. Only a verb that has file forms is ever looked at, so no other verb needs a repo here.
function fileFormsRead(name, args) {
  if (!Object.hasOwn(FILE_FORMS, name) || !args.some((arg) => Object.hasOwn(FILE_FORMS[name], arg))) return args;
  try {
    return withFileForms(name, args, { cwd: process.cwd(), root: toplevel(), readFile: (path) => readFileSync(path, "utf8"), readStdin: () => readFileSync(0, "utf8") });
  } catch (e) {
    if (e instanceof TextInputRefused) throw new Refusal(`${e.message}. Nothing was recorded`);
    throw e;
  }
}

async function runVerb(name, args) {
  const where = ROUTED_VERBS.includes(name) ? humanWaitPath() : undefined;
  verbArgs = args;
  seqBeforeVerb = where === undefined ? null : ledgerSeqAt(where.root);
  // Only the human actions this verb hands out are its own (a process may run more than one verb).
  handedLines.length = 0;
  try {
    const words = fileFormsRead(name, args);
    const result = await (TREE_ACCOUNTED_VERBS.has(name) ? accountingRunFiles(() => VERBS[name](words)) : VERBS[name](words));
    if (STEP_END_VERBS.has(name)) await endStep();
    clearHumanWait(name);
    clearCrash(name);
    // A status that names a human action (an adopt, an answered gate) keeps it as the wait too, so /pb-questions offers it.
    if (name === "status") keepStatusWait(result);
    return result;
  } catch (e) {
    if (e instanceof LedgerShaMismatch) throw keptWait(name, new Refusal(shaMismatchRemedy(e.message, findRunRoot(process.cwd()))));
    if (e instanceof ConfigHashChanged) throw keptWait(name, new Refusal(e.message));
    if (REFUSALS.some((kind) => e instanceof kind)) throw keptWait(name, e);
    // A stage verb its workflow called with words pb does not take is the workflow's fault, not the session's: kept as a
    // crash, so the stage is cleared and run again (docs/design/strict-at-the-edges.md).
    if (!(e instanceof UsageError) || STAGE_LIFECYCLE_VERBS.has(name)) keepCrash(name, e);
    throw e;
  } finally {
    if (VIEW_VERBS.has(name)) refreshTestsView();
  }
}

function keptWait(name, e) {
  keepHumanWait(name, e);
  return e;
}

// The verbs pb names to a session in its unknown-verb error: the human's own lines reach the human through the views.
const listedVerbs = () => Object.keys(VERBS).filter((verb) => !VERB_CLASSES.human.includes(verb));
// pb --help lists every verb pb accepts; the human's sit under their own heading, so a session reads them as the human's.
export const SESSION_HEADING = "pb verbs (pb <verb> --help shows one):";
export const HUMAN_HEADING = "human verbs (the human types these at the prompt):";
const usageLines = (verbs) => verbs.map((verb) => `  ${USAGE[verb]}`);
function helpList(verbs) {
  const human = verbs.filter((verb) => VERB_CLASSES.human.includes(verb));
  const session = verbs.filter((verb) => !human.includes(verb));
  const sections = [[SESSION_HEADING, session], [HUMAN_HEADING, human]].filter(([, list]) => list.length > 0);
  return sections.flatMap(([heading, list]) => [heading, ...usageLines(list)]).join("\n");
}

// What pb prints for a help line (shared-node/verbs.mjs), else null. A first word that starts no verb falls through to the
// unknown-verb error, which lists them all.
function helpFor(argv) {
  if (!isHelpLine(argv)) return null;
  if (argv.length === 1) return helpList(Object.keys(VERBS));
  const name = matchVerb(argv);
  if (name !== undefined) return Object.hasOwn(EFFECTS, name) ? `${usageLine(name)}\n${EFFECTS[name]}` : usageLine(name);
  const verbs = Object.keys(VERBS).filter((verb) => verb.split(" ")[0] === argv[0]);
  return verbs.length > 0 ? helpList(verbs) : null;
}

async function main(argv) {
  const help = helpFor(argv);
  if (help !== null) {
    console.log(help);
    return;
  }
  const name = matchVerb(argv);
  if (!Object.hasOwn(VERBS, name)) {
    const known = listedVerbs();
    throw new UsageError(`unknown verb: ${argv.slice(0, 2).join(" ") || "(none)"}. Known: ${known.join(", ")}`);
  }
  const rest = argv.slice(name.split(" ").length);
  const job = jobsOn && !inJob && isLongVerb(name, rest) ? jobScope(name) : null;
  if (job !== null) return runJob(argv, job);
  if (inJob && TREE_KEYED.has(name)) {
    const root = findRunRoot(process.cwd()) ?? toplevel();
    jobEndState = () => headTreeOf(root);
  }
  healHumanQueue(findRunRoot(process.cwd()));
  const recovered = recoverQuestionsInUnit();
  checkRunBuild();
  const watched = watchHead();
  const result = await runVerb(name, rest);
  const readied = watched === null ? null : readyAfterMove(watched, name);
  const object = result !== null && typeof result === "object" && !(result instanceof PlainText) && !Array.isArray(result);
  const shown = object ? { ...result, ...(recovered === null ? {} : { questionsRecovered: recovered }), ...(readied === null ? {} : { setupRerun: readied }) } : result;
  console.log(shown instanceof PlainText ? shown.text : JSON.stringify(shown));
}

// Where HEAD stands before a verb in a run with a test config: its commit and its branch, read in the unit's checkout.
// Every pb verb that moves HEAD (unit open, switch, merge, rebase and restack, rework --onto, a base take-in, a commit)
// is then followed by the ready check (readyAfterMove), without any verb having to call it.
function watchHead() {
  try {
    const root = findRunRoot(process.cwd());
    if (root === null || !existsSync(configFileOf(root, "test-config.json"))) return null;
    return { root, at: headAndBranch(root) };
  } catch {
    return null;
  }
}

const headAndBranch = (root) => tryGit(root, ["rev-parse", "HEAD", "--symbolic-full-name", "HEAD"]);

// After a verb moved HEAD or the branch, the checkout is compared with the stamp of the state pb last made ready, and the
// setup reruns when they differ (freshenReady). Returns what ran, or null.
function readyAfterMove({ root, at }, name) {
  try {
    if (headAndBranch(root) === at) return null;
    return freshenReady(root, `pb ${name} moved HEAD to a state other than the one pb last made ready`);
  } catch {
    return null;
  }
}

// An older pb kept questions past 20 only as a count (unit.json questionsMore). Before any verb reads the unit, pb rebuilds
// them from where it still holds their text, and turns the rest into questions saying their text is lost
// (shared-node/question-recovery.mjs). Gives { rebuilt, lost } when it healed, else null; never stops the verb.
function recoverQuestionsInUnit() {
  try {
    const root = findRunRoot(process.cwd());
    if (root === null || !existsSync(unitPathOf(root))) return null;
    const unit = JSON.parse(readFileSync(unitPathOf(root), "utf8"));
    const healed = recoverCountedQuestions(root, unit, loadStages(PLUGIN_ROOT));
    if (healed === null) return null;
    writeJsonAtomic(unitPathOf(root), healed.unit);
    return { rebuilt: healed.rebuilt, lost: healed.lost };
  } catch {
    return null;
  }
}

// Every pb call for a run compares this CLI's build with the one its owner session loaded (shared-node/session-build.mjs):
// on a drift the marker it leaves holds the run at the next stage boundary and the views say it; with none, a marker left
// standing is removed. Never stops the verb, and costs a git call only when the session's build is known.
function checkRunBuild() {
  try {
    const root = findRunRoot(process.cwd());
    if (root === null) return;
    const owner = readLedger(ledgerPathOf(root)).owner?.sessionId;
    if (typeof owner === "string") noteBuildDrift(root, owner, () => pbBuild());
  } catch {
    // A run pb cannot read here is read, and refused if need be, by the verb itself.
  }
}

// A stage's command ends in --call <key>: pb keeps what it printed and how it exited under that key, so the stage reads
// pb's own words, never the runner's copy of them (shared-node/call-results.mjs). Outside a run there is nothing to keep.
function keepCall(key, words, atExit) {
  const root = findRunRoot(process.cwd());
  if (root === null) return;
  let output = "";
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    stream.write = (chunk, ...rest) => {
      output += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      return write(chunk, ...rest);
    };
  }
  atExit((code) => {
    try {
      appendCallResult(root, key, { words, exitCode: code, output });
    } catch {
      // A record pb could not keep reads as a command pb never answered: the stage runs it again.
    }
  });
}

// The stage attempt a long verb belongs to, so a later attempt never collects an earlier one's run; with no run open (pb unit
// status between runs) the job is the repo's. A suite run is also tied to the commit and the working tree it ran on, so a
// changed tree runs it again. A checkpoint is not: it moves HEAD itself, and its words name the one return it commits.
const TREE_KEYED = new Set(["test", "unit status", "unit rebase", "unit merge"]);
function jobScope(name) {
  try {
    const root = findRunRoot(process.cwd()) ?? toplevel();
    const ledger = existsSync(ledgerPathOf(root)) ? JSON.parse(readFileSync(ledgerPathOf(root), "utf8")) : null;
    const head = TREE_KEYED.has(name) ? headTreeOf(root) : null;
    return { root, scope: { stage: ledger?.stage?.name ?? null, attempt: ledger?.stage?.attempt ?? null }, head };
  } catch {
    return null;
  }
}

const headTreeOf = (root) => `${headOf(root)}:${workingTreeOf(root)}`;

// In a job: the tree the job leaves, for a verb that can move HEAD itself (pb unit status merges a moved base in).
let jobEndState = () => null;

async function runJob(words, { root, scope, head }) {
  const waitMs = Number.parseInt(process.env.PB_JOB_WAIT_MS ?? "", 10);
  const { code, stdout, stderr } = await runAsJob({ root, cli: fileURLToPath(import.meta.url), words, scope, head, ...(Number.isInteger(waitMs) && waitMs >= 0 ? { waitMs } : {}) });
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exitCode = code;
}

function isEntryPoint() {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

// Set once at start: this process is a job pb started, so it runs the verb itself and never starts another job.
let inJob = false;
// Off only for a caller that runs pb in process and waits for it anyway (the test suite): a long verb then runs in the
// call, as in a job's own process, with no job to start, poll and collect.
let jobsOn = true;

// One pb call, as the binary runs it: atExit takes what must run when the process ends (by default process.on("exit")).
// Gives the exit code of a call that failed, or null when the verb ran: its exit code is then process.exitCode. The test
// suite runs pb in process through this same function (tests/js/pb-in-process.mjs).
export async function runCli(args, { atExit = (fn) => process.on("exit", fn), jobs = true } = {}) {
  jobsOn = jobs;
  jobEndState = () => null;
  const jobDone = takeJobEnv();
  inJob = jobDone !== null;
  if (inJob) recordJobExit(jobDone, () => jobEndState());
  const { key: callKey, words } = splitCall(args);
  if (callKey !== null) keepCall(callKey, words, atExit);
  try {
    await main(words);
    return null;
  } catch (e) {
    const expected = e instanceof Refusal || e instanceof UsageError || e instanceof LedgerRefused || e instanceof TestRunRefused || e instanceof CheckpointRefused || e instanceof PlanRefused || e instanceof RollbackRefused;
    // A put-away refused over a merge in progress leaves a doubt on the open unit (attempt-start.mjs recordMergeDoubt).
    if (e instanceof MergeInProgress) recordMergeDoubt(findRunRoot(process.cwd()) ?? process.cwd(), { stage: words.slice(0, 2).join(" ") });
    console.error(`pb: ${expected ? e.message : `unexpected failure: ${e.message}`}`);
    return e instanceof UsageError ? 2 : 1;
  }
}

if (isEntryPoint()) {
  const failed = await runCli(process.argv.slice(2));
  if (failed !== null) process.exit(failed);
}
