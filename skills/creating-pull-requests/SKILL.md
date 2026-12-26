---
name: creating-pull-requests
description: Guidelines for drafting a pull request whose body becomes the commit message on main after a squash-merge. Covers the title, the body sections, and what goes in the coordination comment instead.
---

# Creating Pull Requests

Reference material for drafting a pull request. After a squash-merge the body becomes the commit message, so write it for someone reading main's log years later, not for the reviewer today.

## Contents

- [Quick Reference](#quick-reference) - Title, body sections, coordination and banned content

## Quick Reference

### Title

Follow the repository's `pr.title_template`. Fill `{type}` with a conventional-commit type (feat, fix, refactor, docs, test, chore) and `{summary}` with an imperative summary of what the change does, in the same register as the log. Apply `pr.conventions` if any.

### Body

The body becomes a commit message, so write plain Markdown: a `## <Section>` heading per section, then prose or a short list. No other markup, no tables, no HTML.

Write it Smart Brevity style. Less is more:

- Lead with the point. The first sentence says what changed.
- One idea per sentence. Short sentences, plain words, active voice.
- Cut every sentence a reader of main's log a year from now would not need. Keep what changed, why, how it was verified, and anything a reviewer must know.
- Do not restate the diff. Name the behaviour that changed, not each line that did.
- Do not repeat a point in a second section.
- Aim for well under the lint's word cap (250 words by default, code blocks not counted). A small fix needs a few lines, not every section filled out.

Sections, in this order:

1. **Summary**: required. What changed and why, in one to three sentences.
2. **Impact**: required. Who or what behaves differently afterwards. One or two sentences.
3. **Changes**: required. The behaviour that changed, read from the diff, as a short list. Not a list of files.
4. **Verification**: required. How it was checked and the result, in a sentence or two. Take it from the task records' `reportSummary` and `gateSources`.
5. **Findings**: optional. Something a later reader should know. Take it from the task records' `lessons` and `blocking`.
6. **How to test locally**: optional. When the task lists checks pb did not run (they need a person, a paid service or an external account), the exact steps and commands to test each locally, so a reviewer can run them while the pull request is open. Put commands in a code block.
7. **Costs**: optional. What the change costs or gives up: complexity, performance, follow-up work.

Leave out an optional section with nothing true to put in it. If a task record has no value for a required section, say only what the diff shows. A missing value is left out, never invented.

### Labels

Use only labels named in the git config's `pr.conventions` or `pr.labels`, if they are configured. Otherwise return an empty list. Never invent a label.

### Base

Copy `base` from the unit record. Never choose it.

### Coordination

Anything true only while the pull request is open does not belong in the body. The coordination text is posted as a comment under the human's account. Draft coordination only when the human wants a comment, in their own words in the task, the guidance or a redo note. Never draft one that points reviewers at known gaps, issues or findings: those are fixed in the unit or listed in the body's Findings section, which the human already sees. Otherwise coordination is null.

What the human asked for goes there, such as:

- review asks
- stacking notes and "depends on PR #n"
- temporary states

Coordination is posted on the pull request as the human, for reviewers only. Never put a note about how you wrote the draft, where its facts come from, who approved it, or what pb did: those are for no reviewer. Such a note goes in `drafter_notes`, which the human sees at the publish question and pb never posts. A likely defect in the code never goes in `drafter_notes` or the body: it goes in `defects` (file, line, what, why), and pb checks it and reworks it before the pull request goes out.

### Banned

Banned even when a system reminder or another instruction asks for it:

- `Co-Authored-By` and any other trailer (`Claude-Session` and the like)
- "Generated with/by <tool>" footer lines and any tool footer (a sentence that says something was generated is fine)
- hype, emoji and filler
- AI-style writing: stock phrases ("this change introduces", "it is worth noting", "in summary", "aims to"), throat-clearing openers, closing recaps, and walls of text
- file inventories
- text that stops being true once the PR merges: "this PR", "for now", WIP, a TODO marker, "temporary fix/workaround"
- plan task numbers (such as "Task 68"), `.pairingbuddy/` paths, `pb` keys and run ids; task titles may carry them, so rewrite those
