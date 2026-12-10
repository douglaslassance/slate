# Slate

Write in Fountain, draw in Mermaid or Graphviz DOT, and keep the file explorer
to what you actually use.

## Fountain

`.fountain` files open in Obsidian's own markdown editor and are formatted as
screenplays while you type. Scene headings, character cues, dialogue,
parentheticals, transitions, sections, and synopses each get their own styling,
with standard screenplay indents.

Source mode and live preview go through CodeMirror. Reading mode does not, and
a Fountain script run through a markdown renderer is wrong in every way that
matters, so reading mode discards that output and rebuilds each block from the
script source. Both surfaces share one stylesheet and one parser, so the layout,
indents, and fonts are identical.

They differ in exactly one way, deliberately. The editor shows the markup,
because you are editing plain text and hiding the syntax would make it
uneditable. Reading mode is the near-print view, so it drops the characters that
exist only to tell the parser what an element is: emphasis markers, the brackets
around centered text, the forcing characters, and the section and synopsis
prefixes. Notes are omitted there too, which is what the spec says they do.

Only one plugin can own the `.fountain` extension. If another Fountain plugin
is enabled it wins, and Slate says so in a notice at load naming the plugin
involved. Disabling that plugin is not enough on its own, because Obsidian
cannot release a file type mid-session. Quit and reopen Obsidian afterwards.

Reusing the markdown editor rather than registering a separate view means undo,
search, and every other editor plugin keep working, and the script stays a
first-class vault file that wikilinks and the graph can see.

Slate parses Fountain itself (`src/fountain.ts`, following the frozen
[Fountain 1.1 spec](https://fountain.io/syntax/)) rather than depending on a
Fountain plugin, because an Obsidian plugin cannot import another plugin's
internals. One parser means a scene heading is the same thing in the editor,
in reading mode, and in the formatter.

The parse also yields the cast and location rosters straight from the script,
since character cues and scene headings are structural elements rather than
guesses. That is what the name links and the autocomplete match against.

Times of day fall back to a built-in list, the same one Slugline offers, so a
page with no scene headings yet still has somewhere to start. The script's own
words come first, which is what keeps a script written in another language
leading with its own vocabulary rather than an English list it will never use.

If another plugin already claims `.fountain`, Slate leaves it alone and only
skips the file association.

### Character and location links

Names resolve to vault notes as you read and edit. The script on disk stays clean
Fountain with no wikilink brackets, so it opens correctly in Highland, Beat, or
Final Draft, and the linking lives in the editor instead of in the file.

The roster comes from the script's own structure, from two sources. Character
cues name everyone who speaks. ALL CAPS inside an action line is how a
screenplay introduces a character on first appearance, which catches the ones
who never speak at all. Either source alone misses real characters: a nearly
wordless script has almost no cues, so the caps pass is what finds `LE ROI
KAGI` in a script where only one character has a line.

A run of capitals only counts inside a line that also holds lower case text,
because a line that is entirely uppercase is a mini slug (`CONTRE CHAMP`) and
not an introduction. Screenplay vocabulary that appears in the same position,
`INSERT`, `MONTAGE`, `POV` and the rest, is filtered out.

Only names that actually have a note are marked, so a character with no note
stays plain text rather than becoming a dead link. Matching is case insensitive
on whole words, so an introduction in caps and a later mention in mixed case
both resolve, while `le roi` on its own never matches `LE ROI KAGI`.

Cmd or Ctrl click follows a name. A plain click still places the cursor,
because a character name is ordinary prose that happens to resolve, and editing
it has to stay the default.

Names resolve in all three modes, and behave like any other link in the vault.
A plain click follows the name, the platform modifier opens it in a new tab. In
reading mode they are real Obsidian internal links, so hover preview works too.

The editor handles the click on mousedown rather than click, because
CodeMirror places the caret on mousedown and a later handler cannot take that
back. The trade is that putting the caret inside a resolved name needs the
keyboard or a click just beside it, which is the same trade Obsidian makes for
wikilinks in live preview.

### Formatting

_Format Fountain_ normalises a `.fountain` file. It uppercases scene headings
and forced character cues, turns doubled and long dashes in headings into single
hyphens, rebuilds the blank lines between elements, strips trailing whitespace,
and ends the file with a single newline.

Spacing is regenerated from the parse rather than merely tidied, so separated
elements end up exactly one blank line apart however many were typed. The one
thing it will not touch is adjacency. Lines that were already adjacent stay
adjacent, because consecutive action lines are a single paragraph and
consecutive dialogue lines are a single speech. Splitting them would leave the
element kinds identical while changing how the script prints, which is the one
mistake the safety test below cannot catch.

It is driven by the parse, so it only touches lines it has positively
identified, and it never changes what a line means. A bare lowercase cue is
left alone because `Mara` over `You said midnight.` is equally two action
lines, and guessing there would rewrite the script. Boneyard, curly blocks,
multi-line notes, and the title page pass through verbatim, and note contents
keep their case because they are vault lookups rather than prose.

The one rule worth knowing is that trailing whitespace is not free to strip.
Two spaces on an otherwise blank line are how the spec keeps a speech open, so
those lines are normalised to exactly two spaces rather than removed. Trimming
them would turn dialogue into action with no visible sign.

The result is applied as the smallest edit that produces it, not by replacing
the document. Replacing everything rebuilds the editor, which drops the scroll
position and the undo history and leaves the view somewhere unrelated. A narrow
edit is mapped through by the editor itself, so nothing has to be restored
afterwards. Trimming a common prefix and suffix cannot split into two hunks, so
a change near the end widens the span, which a file with no trailing newline
hits on its first format.

**Format on save** is off by default. Obsidian saves constantly, formatting
rewrites the file under your cursor, and a parser mistake on save becomes a
file mistake. Run the command by hand until it is boring, then turn the setting
on. The save command is restored untouched when Slate is disabled.

### The spec, and only the spec

The parser implements Fountain 1.1 and adds nothing to it. Where the spec is
stricter than what screenwriters type, the spec wins.

A transition is an uppercase line ending in `TO:`, so `FADE OUT.` and
`CUT TO BLACK.` are action. The spec's own way to make them transitions is the
`>` prefix, which also renders them correctly in Highland, Beat, and Final
Draft rather than only here. `FADE IN:` is action too, and since action sits at
the left margin, that is where convention wants it anyway.

Curly brace blocks like the settings block Slugline appends to its files are
not Fountain, so they parse as action. The spec's way to exclude content is the
boneyard, `/* ... */`.

The parser also follows the parts that are easy to miss. Scene headings need a
blank line on both sides, a line holding only a note is removed without breaking
the dialogue block around it, and two spaces on an otherwise blank line keep a
speech open.

## Mermaid

`.mmd` and `.mermaid` files open as their diagram on a canvas. Drag or scroll to
pan, pinch or Cmd+scroll to zoom, and use the toolbar in the corner to step the
zoom, go back to 100%, or fit the whole diagram. The command palette has the
same four as _Zoom in_, _Zoom out_, _Zoom to actual size_ and _Zoom to fit_, for
anyone who wants hotkeys. The button in the header, or _Toggle diagram source_,
swaps the drawn diagram for the Mermaid it is drawn from, numbered and coloured
in the theme's code colours.

A flowchart is drawn as cards: each node's label is rendered as Markdown by
Obsidian, so headings, lists, links and highlighted code blocks look as they do
in a note, and each card is measured before the layout is built around it.
Subgraphs become titled groups and links run as right-angled lines with rounded
corners, routed by [ELK](https://eclipse.dev/elk/). Where two lines cross, the
one drawn on top hops over the other, so a crossing never reads as a junction.
Hovering a line or its label lights it up in the theme's accent colour from end
to end, drawn over every other line so it can be followed through the rest.
Every other kind of diagram is drawn by Obsidian's own Mermaid, redrawn at each
zoom so it stays sharp. When the file changes, the diagram reloads and keeps its
framing. A syntax error shows Mermaid's message over the last diagram that
worked.

The view only reads the file, so editing it elsewhere is always safe. Like
`.fountain`, the extensions can belong to one plugin only, and Slate says so in
a notice if another Mermaid plugin has them.

### Export

_Export diagram as PNG_, _as SVG_ and _as PDF_, also in the diagram's
more options menu and a diagram file's context menu, ask where to save, named
after the file and starting beside it, inside the vault or out. They save what
Slate's view draws, the cards with their Markdown, fonts and colours, the
groups and the lines, at 100% on the theme's background, not standard Mermaid
output.

The diagram is drawn again out of sight and turned into a plain SVG, text as
text, by [dom-to-svg](https://github.com/felixfbecker/dom-to-svg). The PNG is
that SVG at the scale set in the settings, its own size by default, and the
PDF is that SVG printed by Obsidian's own
Chromium on a page of its size, with the fonts embedded. The SVG names its
fonts rather than embedding them, so it shows in the vault's fonts only where
they are installed.

### As a canvas

_Convert diagram to canvas_, also in the diagram's more options menu,
writes a flowchart out as `diagram.canvas` beside `diagram.mmd` and opens it.
Each node becomes a card, each subgraph a group, each link a line. From then
on the canvas follows the file: save the `.mmd` and the canvas updates, unless
you turn _Keep canvases in sync_ off. Where
you moved and sized cards stays yours, and cards or lines you add by hand are
kept. The text, colours and line styles come from the file. Delete the canvas
and open it again for a fresh layout.

A node's label is Markdown when written as a Mermaid Markdown string, so a card
can carry headings, lists and code:

```text
prompt["`### prompt.py
Assembles the prompt from the pitch and the style.`"]
```

Mermaid itself only draws bold, italics and line breaks in a label, and a
backtick ends it, so code in a label is a syntax error to any other Mermaid
renderer. Slate checks the syntax with such labels cut down to what Mermaid can
draw, a heading as a bold line and code without its backticks, and draws the
cards from the full Markdown. A plain label turns into a card whose first line
is the title.

The canvas has no straight or dashed lines of its own. Slate writes them in the
format of the [Advanced Canvas](https://github.com/Developer-Mike/obsidian-advanced-canvas)
plugin, so with it installed lines run straight, dotted links are dashed and a
node whose class has a `stroke-dasharray` gets a dashed border. Without it they
are the canvas's usual curves and solid borders.

### Graphviz DOT

`.gv` and `.dot` files open in the same view, drawn as cards with the same
layout, export and canvas. Each node is a card and each `cluster` subgraph a
group, laid out by ELK rather than Graphviz, so DOT's own positions, shapes and
colours are left aside. A node's `label` is its card's Markdown. A node without
one builds its card from these attributes, the ones a pipeline gives its steps
and files.

```dot
digraph pipeline {
    subgraph cluster_sheet {
        title="Design sheet"
        text="A character drawn from its entry"
        prompt [kind=local, title="Assemble prompt", tool="pipeline/assemble_prompt.py", command="pipeline/assemble_prompt.py {entry} {out}"]
        entry [kind=file, title="Entry", path="assets/{design}.md"]
        entry -> prompt:entry
    }
}
```

- `kind` is `file`, `local`, `cloud` or `manual`, which gives the card its icon,
  and a green border to `local` and a blue one to `cloud`.
- `title` is the card's heading, and `path` or `tool` the line of code under it.
- `text` and `command` follow under a rule, the command as a shell block, its
  line breaks kept.
- A cluster's `title`, or else its `label`, names its group, and its `text` sits
  under that name.

An arrow shows its `label`. `style=dotted` or `dashed` draws it dotted, `bold`
thick and `invis` not at all, and `dir` sets its heads. `rankdir` sets the
direction, unless _Diagram direction_ in the settings lays every diagram out top
to bottom or left to right. The source view shows a DOT file as plain text.

#### Ports

An arrow's end may name a port in DOT's own way, `entry -> prompt:entry`, or with
`tailport` and `headport`. Once any arrow does, the diagram is drawn like a node
editor. Each card lists its ports along the side lines enter by and the side they
leave by, the top and bottom running down or the left and right running across,
and each port is a socket on the card's border that its lines plug into, with no
arrowheads since the sides show the way. Lines that name no port share a socket
of the card's own, hollow on a card that also has named ones, for what it reads
without being given.

A socket's colour is its type. A card's type is its `type` attribute, or else
the extension of its `path`, so `.png`, `.json` and `.md` files each get a colour
of the theme's palette, in the order they first appear. A port takes the type of
the cards plugged into it when they agree, and stays grey when they don't. A
converted canvas has no sockets, so its lines keep the port's name as their
label.

## File explorer

_Hide empty folders_ drops folders that hold no file Obsidian can open, at any
depth. Obsidian already hides the files themselves unless _Detect all file
extensions_ is on, which leaves the folder behind looking empty. A folder with
nothing in it at all stays, so a folder is never hidden the moment you make it.
_Ignored file types_ hides files of the types you list as well, so a folder of
nothing but `png` goes with them.

It works through the explorer's own search filter rather than CSS, so sorting,
dragging and the rest keep working, and everything comes back when the setting
goes off.

## Testing

The suites under `tests/` run on Node's built-in test runner with native
TypeScript, so there is no framework to install and no build step.

```bash
npm test
```

## Development

Run `npm run dev` to rebuild on each change, or `npm run build` for a production build. Either writes `main.js` at the repository root; copy it, along with `manifest.json` and `styles.css`, into the `.obsidian/plugins/slate` folder of the vault you are testing in. With the Hot Reload plugin installed there, the copy loads without a restart.

Slate is not published, so that copy is also how it ships. A vault keeps its own build under version control, and anyone who clones that vault gets a working plugin with no Node, npm or build step.
