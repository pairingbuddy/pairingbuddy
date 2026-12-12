---
name: brainstorming
description: Explores requirements through adaptive Socratic questioning with the human in the main context. Reads existing docs, validates understanding, probes blind spots. First step of the planning workflow.
---

# Brainstorming

## Purpose

Analyze a planning request and explore requirements through adaptive Socratic questioning, in the main context with the human. Read existing project documents, validate understanding, probe for blind spots, and produce structured requirements.

## Input

Reads `.pairingbuddy/plan/plan-config.json`:

```json
{
  "plan_name": "string (human-readable name for this plan)",
  "output_path": "string (where to write the plan markdown document)",
  "existing_docs": [
    {
      "path": "string (path to the document)",
      "type": "requirements | architecture | design | spike | other",
      "description": "string (brief description of what this document contains)"
    }
  ]
}
```

Also reads `.pairingbuddy/human-guidance.json` (if it exists) and applies any guidance from earlier steps.

## Instructions

1. Read all documents referenced in `plan-config.json` (`existing_docs`).
2. Assess clarity: is the request clear and specific, or vague and open-ended?
3. **If clear:** validate your understanding back to the human and probe for blind spots (unstated assumptions, edge cases, non-functional requirements, constraints). At least one round of validation.
4. **If vague:** explore with Socratic questions about goals, users, constraints, alternatives and priorities, over as many rounds as it takes.
5. **If the human says "skip" or "I've told you everything":** proceed with what you have.
6. Identify unknowns that may need spikes.
7. Structure findings into requirements with MoSCoW priorities (must/should/could).
8. Identify constraints (technical, business, timeline).

### Human Review

Present the analysis to the human: a summary, each requirement with priority and source, constraints, and unknowns with a suggested action (spike/ask_stakeholder/defer). If the human gives corrections, append them to `.pairingbuddy/human-guidance.json` at once, redo the analysis and ask again. Leave the loop only on explicit approval or explicit termination.

## Output

Write `.pairingbuddy/plan/plan-requirements.json` with the Write tool:

```json
{
  "summary": "string (one-paragraph summary of what we are building)",
  "requirements": [
    {
      "id": "string (unique identifier)",
      "description": "string (what this requirement specifies)",
      "priority": "must | should | could",
      "source": "string (where this requirement came from)"
    }
  ],
  "constraints": ["string (technical or business constraints)"],
  "unknowns": [
    {
      "id": "string (unique identifier)",
      "description": "string (what is unknown and why it matters)",
      "suggested_action": "spike | ask_stakeholder | defer"
    }
  ]
}
```

Then read it back to confirm it is valid JSON. Write no other files.
