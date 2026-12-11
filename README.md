# Slate

Write in Fountain, draw in Mermaid or Graphviz DOT, and keep the file explorer
to what you actually use.

## Fountain

`.fountain` files open in Obsidian's own editor, formatted as a screenplay as
you type, so undo, search and other editor plugins keep working. Reading mode
shows the near-print page, without the markup that only tells the parser what
a line is. Slate parses Fountain itself, following the
[Fountain 1.1 spec](https://fountain.io/syntax/) and nothing more, so a
transition needs `TO:` or a `>` and `FADE OUT.` is action, as in Highland, Beat
and Final Draft.

_New screenplay_, in the command palette or a folder's right-click menu, makes
an `Untitled.fountain` and opens it with its name selected.

Autocomplete offers scene heading prefixes, then the script's own locations,
times of day and characters, so a script in another language completes in its
own words.

### Character and location links

A character or location with a note of the same name links to it in every mode,
while the file stays plain Fountain. A click follows the name, and Cmd or Ctrl
click opens it in a new tab. Characters come from their cues and from the caps
that introduce them in action lines, and match on whole words in any case.

### Formatting

_Format Fountain_ uppercases scene headings and forced cues, puts exactly one
blank line between elements, strips trailing whitespace and ends the file with
one newline. It only touches lines it has identified and never changes what a
line means, keeping the two spaces that hold a speech open. It applies the
smallest edit it can, so the scroll position and undo history survive.

_Format on save_ is off by default. Try the command by hand first.

## Mermaid and DOT

`.mmd`, `.mermaid`, `.gv` and `.dot` files open as their diagram. Drag or scroll
to pan, pinch or Cmd scroll to zoom, and use the toolbar in the corner or the
_Zoom_ commands to step, reset or fit. The button in the header, or _Toggle
diagram source_, shows the source. The view only reads the file and redraws
when it changes.

Flowcharts and DOT graphs are drawn as cards, each label rendered as Markdown,
with subgraphs as titled groups and right-angled lines laid out by
[ELK](https://eclipse.dev/elk/). Crossing lines hop over each other, and hovering
a line lights it up end to end. Every other diagram is drawn by Obsidian's own
Mermaid. _Diagram direction_ in the settings can lay every diagram out top to
bottom or left to right.

A Mermaid label written as a Markdown string can hold headings, lists and code.

```text
prompt["`### prompt.py
Assembles the prompt from the pitch and the style.`"]
```

A DOT graph reads only what Graphviz does. A node's `label`, or else its id, is
its card's text, and `color`, `fillcolor` and `style=dashed` set its border,
fill and dashes. An arrow takes its `label`, `style` and `dir`, and `rankdir`
sets the direction. An arrow end naming a port, as `entry -> prompt:entry` or
with `tailport` and `headport`, draws the graph like a node editor, each port a
socket on its card's border.

_Export diagram as PNG_, _as SVG_ and _as PDF_, also in the view's and the
file's menus, save the diagram as Slate draws it, at the PNG scale the settings
give.

## File explorer

_Hide empty folders_ hides folders with nothing Obsidian can open, at any
depth, and _Ignored file types_ hides the file types you list too. It works
through the explorer's own filter, so sorting and dragging keep working.

## Conflicts

Only one plugin can own a file extension. When another plugin has `.fountain`,
`.mmd` or `.gv`, Slate names it in a notice and leaves those files to it. Quit
and reopen Obsidian after disabling that plugin.

## Development

```bash
npm test
npm run dev
```

The tests run on Node's own test runner, with no build step. `npm run dev`
rebuilds `main.js` on each change and `npm run build` makes a production build.
Copy `main.js`, `manifest.json` and `styles.css` into a vault's
`.obsidian/plugins/slate` to try it, with Hot Reload there to skip the restart.

Slate is not published. A vault keeps its build under version control, so
anyone who clones it gets the plugin with no build step.
