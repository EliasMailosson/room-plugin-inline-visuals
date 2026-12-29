---
name: visual
description: Draw an inline visual in your reply - architecture and flow diagrams with routed arrows, line, bar, area and scatter charts with tooltips and filters, comparisons, timelines, key figures, tabs, or an interactive explanation. Use when a relationship, a measured difference, or the effect of a choice is easier to see than to read. Use this instead of the built-in inline-vis skill, which has no kit.
---

# Inline visuals

A visual answers one question the reader would otherwise have to piece together. If one sentence answers it, write the sentence. If the user asks for an image file or an app, deliver that instead. A short table goes in the reply as Markdown, a large one in a visual. One visual per reply is usually enough.

## Make one

1. Write down the question. Then open the template that answers it, in `kit/templates/`:

   - `architecture`: parts and what passes between them, with boundaries and branches
   - `flow`: something changes form step by step
   - `chart`: change over time. `bars`: amounts per category
   - `comparison`: alternatives judged on the same criteria
   - `timeline`: events in order
   - `overview`: a status or summary with a few key figures, and details in tabs
   - `interactive`: one input the reader can move to see the result change

2. Write your own fragment from it. Describe the data and the relations. The kit places nodes, routes arrows, picks scales, and adapts to phones, so never write coordinates for a diagram or chart.
3. Check and pack it. `<skill-dir>` is this file's folder. The packer lists mistakes instead of packing them: fix those and run it again.

   ```sh
   python3 <skill-dir>/kit/build.py my-fragment.html --lang en > "$ROOM_THREAD_STORAGE/camera-flow-v1.html"
   ```

   `--lang` is the language of the visible text, such as `en` or `sv`. It sets number and date formats. Write the figure in the language of the conversation. Pass a template name instead of a path to see that example packed.

4. Put the directive on its own line, outside backticks and code fences:

   ```text
   ::visual{source="thread-storage" file="camera-flow-v1.html"}
   ```

## Draw the mechanism

- Show the path, the boundary, or the change. A box with a noun in it only says that the thing exists.
- One main question per figure. Keep every branch that changes the answer. Label branches with their condition and arrows with a verb or what moves.
- Aim for at most 60 visible words, table cells not counted: one short heading that states the finding, one line for unit or assumption, and 1-4 words per mark. Caveats and the user's own facts come before brevity. Reasoning goes in the chat, not in the figure. Don't repeat the figure in prose.
- Start neutral. Give color to what matters, by category and never by order. Two or three tones are enough in a diagram.
- Leave the outer edge transparent: no banner and no card around the figure. A box marks a real component, a choice, or an active field.
- Use the data you were given. Label example data in the figure itself. Show missing values as missing.
- Add a control only when moving it teaches something. Nothing may depend on hover.

## Diagrams

`<div data-diagram>` holds one `<script type="application/json">`:

- `nodes`: `id`, `label`, and `at: [column, row]` from 0. Half steps center a node between two rows. Optional: `note` (at most 5 words), `icon`, `tone`, `kind` (`choice` for a decision, `external` for something outside your control), and `detail`, a sentence shown when the reader clicks the node.
- `edges`: `from` and `to`. Optional: `label` (1-3 words), `dashed` for secondary or asynchronous, `both` for two-way, `tone`.
- `groups`: `label`, `nodes`, and optional `tone`. A group is a real boundary, such as a network or a team. Groups may nest one level.

Put the main path on one row, left to right. Four columns fit a reply, and phones turn the diagram on its side. Use `data-direction="down"` for decision trees. Split anything above about 9 nodes into an overview and a detail.

## Charts

`<div data-chart>` holds one `<script type="application/json">`:

- `type`: `line`, `area`, `bar`, or `scatter`. Optional: `stacked`, `horizontal`, `unit`, `decimals`, `yLabel`.
- `x`: names, numbers, or dates as `2026-11-02` or `2026-11`. Dates and numbers keep their true distance in lines and areas.
- `series`: `name` and `values`, with `null` for missing. At most six. Optional: `tone`, `dashed`, and `as: "line"` to draw one series as a line over bars.
- `scatter` uses `points: [[x, y, "name"]]` in each series instead, with `xLabel`, `yLabel`, and `xUnit`.
- `reference`: `{"label": "Target", "value": 200}` draws a target line.
- `views`: a list of `{"label", "x", "series"}` for a period or category filter above the chart.

Tooltips, keyboard reading, a legend that filters series, and a table view are built in. Bars and areas always start at zero. Set `"zero": false` on a line only when the change matters more than the level. Never put two units on one axis: use two charts.

## Parts

- Tabs: `role="tablist"`, `role="tab"`, and `role="tabpanel"` as in `overview`. Switching works by itself.
- Key figures: `<dl class="stats">`, 2-4 of them. A second `<dd data-tone="good">` holds the change, in words. `<dd data-spark="3,4,6">` draws a trend.
- Large tables: put the `<table>` in `<div class="scrolls" role="region" aria-label="...">`. It scrolls sideways on phones with the first column fixed. Add `class="num"` to number cells and their headers.
- Icons: `<i data-icon="database"></i>`. A wrong name makes the packer list them all.
- `class="btn"`, with `primary`, `quiet`, or `icon-only`. `class="badge" data-tone="warn"`. `class="row"` for a line of them. Buttons need a script that does something.
- Tones: `blue`, `orange`, `violet`, `teal`, `amber`, `rose` for categories. `good`, `warn`, `bad` only for status, always with words.
- For your own SVG or CSS: `--ink`, `--quiet` (secondary text), `--edge` (lines that carry meaning), `--rule` (dividers), `--paper`, `--series`, `--second`, and `--s1` to `--s8` for spacing. Never hardcode a color. Put text in HTML rather than SVG, and give an informative SVG a `<title>`.
- Start with `<figure class="visual" aria-labelledby="...">`. Use real `table`, `ol`, `label`, and `button` elements.

## Follow-up questions

A figure can propose a question for the chat. Copy the `#follow` element and its click handler from `kit/templates/interactive.html`. It sends this when the reader activates it:

```js
parent.postMessage({ type: "inline-vis:question", version: 1, prompt: "What does the camera miss at 8 frames per second?" }, "*");
```

Cloudroom shows the exact text under the figure with **Add to draft** and **Cancel**, so the figure itself keeps the question hidden there. Outside Cloudroom the figure shows it for copying. Only the reader sends it. Include the current choice in the question. Use 1-500 characters on one line, with exactly these three fields.

## Limits

- Write the file before the directive, and use a new file name for each visual: older messages read the same path again.
- `source="thread-storage"` is for replies. `source="workspace"`, the default, is for files that belong to the project.
- `file` is relative and ends in `.html`, `.htm`, `.md`, or `.markdown`. UTF-8, at most 5 MiB. The packer stops at 1 MB.
- The page is offline: the packer adds a policy that makes the browser block CDNs, web fonts, `fetch`, and forms. There is no storage either. Put all data in the file. Links open in the user's browser.
- The column decides the width, from 320 px and up. Don't add outer padding or fixed widths, and use `minmax(0, 1fr)` in grids.
- The frame grows with the content up to 2000 px, so never use `100vh`. `height="480"` (120-2000) caps it. Markdown is 224 px tall unless you set `height`.
