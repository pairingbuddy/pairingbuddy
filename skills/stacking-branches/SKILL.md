---
name: stacking-branches
description: Guidelines for stacking a unit's branch on the open pull request of the unit it depends on. Covers when to stack, the depth cap, the rebase recipe when a base moves, and merge order.
---

# Stacking Branches

Reference material for stacking one unit's branch on another's open pull request. Stacking is for real code dependencies only. Pairing Buddy never rebases a branch that was pushed or holds a base merge: it merges the moved base in instead.

## Contents

- [Quick Reference](#quick-reference)

## Quick Reference

### When to stack

Stack only when a unit needs the code of another unit. Declare it in the plan with `Depends on: <unit>` between the unit heading and its first task. Without that line the unit branches from the base.
A unit lists what it adds with an `Adds: <name>, <name>` line there too; the plan check (any `pb plan next`, and `--dry-run` lists them) reports a later unit that names one of them with no `Depends on` line leading to the unit that adds it.
A unit that opens on the base after a parked, unpublished earlier letter of its tracer (T8b after T8a) with no `Depends on` line gets a notice from `pb unit open` and `pb run open`, never a stop.

### Where a unit branches from

`pb unit open --plan` decides:

- The dependency's PR is open: branch from that PR's branch, and target that branch with the new PR.
- The dependency's PR is merged: branch from the freshly fetched base.
- The dependency has no PR line yet: the unit also branches from the base, without the dependency's code. Publish the dependency first.
- The dependency's PR was closed without merging, or its state is unknown: stop; a human decides.

### Moving an open unit onto another unit

A unit that finds mid-way it needs another unit's work, built on that unit's own branch (parked, or with an open PR), is moved onto it rather than building the work again: `pb unit rebase --onto <unit>`, between tasks, on a clean tree, in the unit's worktree. pb moves it the way it takes a moved base in: it merges that branch's head into the unit, so no commit is rewritten and a branch that already holds base merges moves too. It records the new base and the merge among the unit's base merges, pushes a branch it pushed before (a fast-forward, never forced), and retargets an open PR to the new base; against that base the unit then holds only its own work. A conflict is committed marked for the Mend task, as a base merge's, and nothing is pushed until it is mended. Name the other unit any way: its plan title, parked id, branch, or PR URL or number, whether it is parked, published or only planned; every verb that takes a unit (`pb unit switch` and `pb unit rework` too) reads names the same way. In auto mode pb does this itself when a doubt names that unit's work or the plan gains a `Depends on` line naming it; otherwise the human is asked. Never run the rebase by hand.

### Depth

Depth is the number of open PRs down the chain. The cap is `pr.stack_depth` (default 100: bounded, never what stops a night's plan). `0` means a unit never stacks: with an open dependency it stops at `G:next-unit` and waits until the dependency merges; it does not fall back to the base. Past the cap the unit stops at `G:next-unit` with reason `stack-depth` and waits until a base merges.

### When a base moves

Under auto each unit's pull request opens as a draft as soon as the unit is done, stacked on its parent's branch as always. The human's one approval at the end ("Mark all ready" in /pb-questions) marks every draft ready, parents first. Never mark one ready yourself.

`pb unit status` fetches and compares the unit's base with what the unit started from. The plan loop runs it before each task when a unit is already open, and before the publish run. `pb publish` also checks right before it pushes or opens the PR, and refuses on a moved or merged base, printing the recipe, or on a reconcile that was not recorded (run `pb unit status` first).

It stops when the base moved or the dependency merged, and prints a recipe. One rule picks it: a branch that was pushed (it has a pull request or a remote branch), holds a base merge, or has any commit of its own takes the base in by a merge, never a rebase, since a rebase would rewrite history others already have or a commit the unit recorded (its pull request is squash-merged, so a rebase gains nothing):

```
git merge --no-edit <remote>/<new base>
```

Only a branch with nothing of its own gets the rebase recipe, which just moves it onto the base:

```
git rebase --onto <remote>/<new base> <old base sha> <branch>
```

`pb unit status` takes the base in itself that way when no stage is running, the tree is clean and the unit's branch is checked out, and so does `pb unit rebase`; on a conflict it merges with the conflicts marked and `pb plan next` adds a task that resolves them, so a conflict is no step of yours. The recipe is yours only for what pb refuses, typed with `!`. If the human rebased a pushed branch by hand, `pb publish` replaces the unit's own pre-rebase copy with a push leased on the tip it read, after the human's approval; work on the remote that is not the unit's is never overwritten. Then run `pb unit status` again: it records the new base, and when the dependency merged it drops the stacking so the PR targets the base branch. Pairing Buddy does not retarget a PR that is already open. Show the human the command to change its base, for them to type: `! gh pr edit <number> --base <base>`.

`pb unit status` re-proves the rebased unit: it remaps the unit's commits by patch-id, refuses a merge commit or a changed or reordered commit, adopts a commit a human made between runs (marked in `humanCommits` and in the report), and re-runs the full suite at the new HEAD. A merge of the base keeps every commit as it was; a rebase must keep each commit's change as it was. When a rebase leaves a recorded commit with no match, `pb unit status` undoes it itself (`git reset --keep` to the head before it) and merges the base in instead, when the head before it holds every recorded commit, nothing was made after it and the tree is clean; only otherwise is it the human's. If the suite fails, `pb publish` refuses until a full suite passes at HEAD. The earlier approval at `G:publish` no longer holds after a rebase, so it is asked again.

### Merge order

Merge stacked PRs in stack order, the dependency first, and squash-merge each. After a merge, the next unit up runs `pb unit status`, which prints the rebase onto the new base.
