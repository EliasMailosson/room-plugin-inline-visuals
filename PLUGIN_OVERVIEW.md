Ask how something works or how numbers changed, and the agent can answer with a figure in the reply. It describes the data and the relations. The kit places the boxes, routes the arrows, and picks the scales.

## What you get

- Architecture diagrams with routed arrows, labels, boundaries, and details you open with a click.
- Line, area, bar, and scatter charts with tooltips, a legend that filters, and a table view.
- Flows, comparisons, timelines, key figures, tabs, large tables, and small interactive explanations.
- Follow-up questions. A figure can suggest one, and you choose whether it goes into your draft. Nothing is sent for you.
- Light and dark mode, phone widths, and keyboard control.

## How it works

The plugin adds a `visual` skill. The agent writes a small file, and `kit/build.py` checks it and lists mistakes before anything is shown. A `::visual` line in the reply then draws the file in a sandboxed frame. Files packed by the kit can't load anything from the network.

It runs beside the built-in `inline-vis`, which keeps drawing its own figures. To make agents prefer this one, add a line to your custom instructions: "Use the visual skill, not the built-in inline-vis."

## Requirements

Python 3 on the computer where the agent runs. No account and no external service.
