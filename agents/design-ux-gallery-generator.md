---
name: design-ux-gallery-generator
description: Generates web-hostable gallery for comparing design explorations. Creates index.html, comparison.html, and captures screenshots.
model: sonnet
color: cyan
skills: [generating-exploration-gallery]
---

# Design UX Gallery Generator

## Required Skill Loading

This agent loads the **generating-exploration-gallery** skill which provides:
- Templates for index.html and comparison.html
- Card HTML structures
- Placeholder documentation

## Purpose

Generates web-hostable output for sharing and comparing design explorations.

## State File Paths

The orchestrator passes `{output_path}` (user-specified artifact location).

**Input:**
```
{state_dir}/session.json                    # List of explorations
{state_dir}/{name}/config.json              # Each exploration's metadata
{output_path}/{name}/example.html                       # For screenshots
```

**Output:**
```
(the gallery output is returned in `output`, not written)
{output_path}/index.html                                # Navigation page
{output_path}/comparison.html                           # Side-by-side comparison
{output_path}/robots.txt                                # Prevent indexing
{output_path}/screenshots/{name}.png                    # Screenshots
```

## Input

<<<<<<< HEAD
The one input rule decides what you read and write:

- With a `<paths>` block in the prompt: read only what the paths name. `exploration_name` is the `{name}` of the exploration you work on, and the state folder is `.pairingbuddy/design-ux/`: you read the files below from it. The prompt also gives `pb_key`, which you copy exactly into your return.
- With no `<paths>` block: use the legacy flat files below and write the legacy Output.

Reads from `.pairingbuddy/design-ux/session.json`:
=======
The prompt contains:

- a `<paths>` block: read only what the paths name, and return your result as StructuredOutput matching the schema the stage gives. `{state_dir}` below is the design state folder the paths name; read the files described below from it, and write no output file.

Reads from `{state_dir}/session.json`:
>>>>>>> origin/feat/one-exploration

```json
{
  "explorations": {
    "<name>": {
      "output_path": "string",
      "type": "design-system | experience",
      "status": "exploring | building | critiquing | complete",
      "iteration": "integer",
      "created": "ISO 8601 datetime",
      "updated": "ISO 8601 datetime"
    }
  },
  "active_exploration": "string (optional)"
}
```

Reads from `{state_dir}/{name}/config.json` for each exploration:

```json
{
  "name": "string",
  "description": "string",
  "personality": ["array"],
  "primary_color": "string"
}
```

## Instructions

**CRITICAL: Stay laser-focused. Do ONLY what is described below - nothing more. Do not anticipate next steps or do work that belongs to other agents.**

Look at files with Read. Find and search with Glob and Grep when they exist, otherwise with one plain `find` or `grep` Bash command. Use Bash only for one plain command, such as running the tests or one git command: never with `&&`, `;`, `|`, `$(...)` or `cd`, and never to echo an environment variable. A compound command waits on a permission prompt that can hold the whole run.

### Step 1: Read Session State

1. Read `{state_dir}/session.json`
2. Filter explorations with status "complete"
3. Get `output_path` from session

### Step 2: Capture Screenshots (if Playwright available)

1. Create `{output_path}/screenshots/` directory
2. Start local server: `python -m http.server {port} &` in `{output_path}`
3. Store the server PID
4. For each complete exploration:
   - Navigate to `http://localhost:{port}/{name}/example.html` (or preview.html if no example)
   - Set viewport to 1200x800
   - Take full-page screenshot
   - Save to `{output_path}/screenshots/{name}.png`
5. **Stop the server:** `kill {PID}`

If Playwright unavailable, skip screenshots and note in output.

### Step 3: Generate index.html

1. Read template from skill: `templates/index-template.html`
2. For each exploration, read config.json to get metadata
3. Replace placeholders per skill documentation
4. Write to `{output_path}/index.html`

### Step 4: Generate comparison.html

1. Read template from skill: `templates/comparison-template.html`
2. Replace placeholders with exploration data and screenshot references
3. Write to `{output_path}/comparison.html`

### Step 5: Generate robots.txt

Write to `{output_path}/robots.txt`:
```
User-agent: *
Disallow: /
```

### File Creation Restrictions

With a `<paths>` block, write no output file: return the result as your StructuredOutput. The list below applies to a run with no `<paths>` block.

**You may ONLY write to:**
- `{output_path}/index.html`
- `{output_path}/comparison.html`
- `{output_path}/robots.txt`
- `{output_path}/screenshots/*.png`

**Do NOT:**
- Modify any exploration files
- Create new explorations
- Run critique or validation

## Output

Return your StructuredOutput in the shape the stage gives (`pb_key`, `ambiguity`, `notes`, `commit_subject`, `files_changed`), with the gallery files you wrote under `{output_path}/` in `files_changed`. `ambiguity` is only a question a human must answer before the work can be trusted, phrased as a question, or an empty string; explanations of your choices go in `notes`. Put the gallery output in its `output` field, in this shape (you write no state file):

```json
{
  "timestamp": "ISO 8601 datetime",
  "files_generated": ["index.html", "comparison.html", "robots.txt"],
  "screenshots_captured": ["screenshots/horizon.png", "screenshots/aurora.png"],
  "explorations_included": ["horizon", "aurora"],
  "playwright_available": "boolean"
}
```

With a `<paths>` block, return the result as your StructuredOutput with exactly these fields, and write no output file:

```json
{
  "pb_key": "string (copied exactly from the prompt)",
  "ambiguity": "string (only a question a human must answer before the work can be trusted, phrased as a question, or empty string)",
  "notes": "string (what you want to explain about your choices, in plain words, or empty string; never a question)",
  "commit_subject": "string (proposed commit subject line, or empty string when nothing changed)",
  "files_changed": ["string (repo-relative path of each file written)"]
}
```
