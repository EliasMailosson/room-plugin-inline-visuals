# Inline visuals for Cloudroom

Agents answer with diagrams, charts, and interactive figures right in the chat, drawn from one shared kit. This is a community plugin, not an official part of Cloudroom.

![An architecture diagram with routed arrows](docs/architecture.png)

![A line chart with a tooltip](docs/chart.png)

![Key figures with tabs](docs/overview.png)

The agent describes data and relations. The kit places the boxes, routes the arrows, picks the scales, and adapts to light mode, dark mode, and phones.

## Install

```sh
room-cli plugin install https://github.com/EliasMailosson/room-plugin-inline-visuals
```

You need Cloudroom 217 or later, and Python 3 on the computer where the agent runs.

New threads get a `visual` skill. To make agents prefer it over the built-in `inline-vis`, add this to your custom instructions in Cloudroom:

> Use the visual skill, not the built-in inline-vis, for comparisons, architecture, timelines, status summaries, and large tables.

Then ask for something worth drawing: "Show how a request moves through our API."

Turn it off with `room-cli plugin disable inline-visuals`. `::visual` lines then show as plain text.

## What is in the kit

- **Diagrams:** nodes, labeled arrows, nested groups, and details that open on click
- **Charts:** line, area, bar, and scatter, with tooltips, filters, target lines, and a table view
- **Layouts:** flow, comparison, timeline, key figures, tabs, large tables, and interactive explanations
- **Follow-up questions:** a figure can suggest one, and the reader decides whether it goes into the draft

Figures work offline, from 320 px wide and up, in light and dark mode, and with the keyboard.

## Make a figure yourself

Agents do this on their own. By hand, start from a template in `skills/visual/kit/templates/`, then check and pack it:

```sh
python3 skills/visual/kit/build.py my-figure.html --lang en > figures/my-figure.html
```

The packer lists mistakes instead of packing them. `--lang` sets the language of the kit's own text, and the number and date formats.

A line of its own in the reply shows the file:

```text
::visual{file="figures/my-figure.html"}
```

- `file` is a relative path to an `.html`, `.htm`, `.md`, or `.markdown` file of at most 5 MiB.
- `source="thread-storage"` reads from the thread's own storage. The default is `workspace`, the project folder.
- `height="480"` caps the height, from 120 to 2000 pixels. HTML otherwise grows with its content.

[SKILL.md](skills/visual/SKILL.md) is the full guide that agents read.

## Follow-up questions

When you click a question in a figure, the exact text appears under it with **Add to draft** and **Cancel**. Only **Add to draft** changes your draft, and it keeps what you had already written. You send it yourself.

## Why a separate name

The built-in `inline-vis` is always on. Two plugins that claim the same directive turn every such line into plain text, so this one uses `::visual`.

## Security

Figures run in a sandboxed frame without access to the app. `build.py` adds a policy that blocks scripts, images, fonts, and requests from the network. Two limits: a figure can still navigate its own frame to a web page, and HTML that wasn't packed with `build.py` has no such policy.

## Develop

- `server.ts` finds and checks the file behind a directive.
- `app.tsx` and `lib/` draw the frame, theme, height, and question panel.
- `skills/visual/` holds the agent's guide and the kit.

```sh
npm install
room-cli plugin build .
npm run typecheck
npm test
npm run test:browser
npm run test:kit
```

The browser tests need Google Chrome and an installed Cloudroom, since they use its CSS. They have only been run on macOS. Set `KIT_PART` to `templates`, `specs`, or `use` to run the kit tests side by side.

Issues and pull requests are welcome.

## License

[Apache 2.0](LICENSE). The code that reads a file and shows it in a themed frame (`server.ts`, `app.tsx`, `lib/frame.ts`) is adapted from the `inline-vis` plugin in [Cloudroom](https://github.com/davidondrej/cloudroom), whose Apache 2.0 license allows that. Cloudroom builds on [BB](https://github.com/get-bb/bb) (MIT). See [NOTICE](NOTICE).
