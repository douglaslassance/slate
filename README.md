# Slate

Obsidian plugin to generate shot breakdowns and storyboards from screenplays.

## Features

- **Script to storyboard in one step**. Run _Generate storyboard from script_ on a screenplay note to go straight from script to rendered storyboard. It writes the breakdown, resolves wikilinks, builds the prompts, and renders every frame in a single command. The individual steps are still available when you want to edit the breakdown before rendering.
- **Shot breakdown** — paste a screenplay excerpt into a note and run _Generate shot breakdown_ to get a structured markdown table with scene headings, camera type, action, description, and dialogue for every shot. Wikilinks (`[[Character]]`, `[[Location]]`) in the source are preserved throughout.
- **Language translation** — optionally translate the generated breakdown into a target language while keeping the JSON schema keys in English.
- **Custom instructions** — append extra directives to the shot-breakdown prompt for house style, tone, or project-specific rules.
- **Storyboard prompts** — run _Generate storyboard prompts_ on a breakdown note to produce a richly structured markdown file you can inspect and edit. Each shot section includes art style, previous-shot context, location, camera, action, description, and a _Featured in this shot_ block summarising any referenced vault notes.
- **Wikilink resolution** — linked vault notes (characters, locations, props) are read, summarised in a single Ollama request, and injected into the relevant shot prompts so the image model has full visual context.
- **Storyboard image generation** — run _Generate storyboard_ to render a PNG for every shot via mflux. Images are copied into the vault as they finish and immediately visible in the auto-created storyboard note.
- **2-column storyboard gallery** — the storyboard note lays out images in a two-column markdown table using native Obsidian wikilink embeds; no extra plugins required.
- **Style reference image** — optionally supply a reference image path to guide the visual style of every generated frame.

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
Fountain plugin, because the shot breakdown needs the parse as data and an
Obsidian plugin cannot import another plugin's internals. One parser means a
scene heading is the same thing in the editor and in the breakdown.

The parse also yields the cast and location rosters straight from the script,
since character cues and scene headings are structural elements rather than
guesses. That is what entity resolution matches vault notes against.

Times of day fall back to a built-in list, the same one Slugline offers, so a
page with no scene headings yet still has somewhere to start. The script's own
words come first, which is what keeps a script written in another language
leading with its own vocabulary rather than an English list it will never use.

If another plugin already claims `.fountain`, Slate leaves it alone and only
skips the file association.

### Character and location links

Names resolve to vault notes at render time. The script on disk stays clean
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

### Scripts are always Fountain

_Generate shot breakdown_ and _Generate storyboard from script_ only run on a
`.fountain` file. Prose or markdown goes through _Convert to Fountain_ first,
which writes a `.fountain` file beside the note. That is the only way in, and it
means one parser and one set of assumptions rather than a markdown path and a
Fountain path kept in step with each other.

The script declares no links. `[[...]]` is a Fountain note, so it is stripped
before the model ever sees the text. Characters and locations are recognised in
the model's output afterwards, by matching the roster the parse produced.

Matching inside a script is case sensitive, because a screenplay already says
what it means: a name in capitals is the character, the same word in lower case
is the word. That is what keeps `un homme qui va couper un ruban` from linking
to the man in the spacesuit. In derived text it is not, because shot text comes
back from the model as ordinary prose where that convention does not hold, so
the breakdown links only names that have a note behind them instead. The
breakdown records the script it came from in its frontmatter, so the storyboard
commands can rebuild that roster when run on their own from `Breakdown.md`.

Chunk boundaries come from the parse rather than a pattern, so a forced sub-slug
counts as a boundary too.

The breakdown, on the other hand, is an ordinary markdown note, so the cast and
locations are wrapped in wikilinks on the way into it. Brackets cost nothing
there and buy the graph, backlinks, hover preview, and a click that creates a
character note that does not exist yet. The casing written in the prose is kept,
since Obsidian resolves `[[MARA]]` and `[[Mara]]` to the same note and rewriting
the sentence to match the roster would be worse.

## Mermaid

`.mmd` and `.mermaid` files open as their diagram on a canvas. Drag or scroll to
pan, pinch or Cmd+scroll to zoom, and use the toolbar in the corner to step the
zoom, go back to 100%, or fit the whole diagram. The command palette has the
same four as _Zoom in_, _Zoom out_, _Zoom to actual size_ and _Zoom to fit_, for
anyone who wants hotkeys. The button in the header, or _Toggle Mermaid source_,
swaps the drawn diagram for the Mermaid it is drawn from, numbered and coloured
in the theme's code colours.

A flowchart is drawn as cards: each node's label is rendered as Markdown by
Obsidian, so headings, lists, links and highlighted code blocks look as they do
in a note, and each card is measured before the layout is built around it.
Subgraphs become titled groups and links run as right-angled lines with rounded
corners, routed by [ELK](https://eclipse.dev/elk/). Every other kind of diagram
is drawn by Obsidian's own Mermaid, redrawn at each zoom so it stays sharp. When
the file changes, the diagram reloads and keeps its framing. A syntax error
shows Mermaid's message over the last diagram that worked.

The view only reads the file, so editing it elsewhere is always safe. Like
`.fountain`, the extensions can belong to one plugin only, and Slate says so in
a notice if another Mermaid plugin has them.

### Export

_Export Mermaid diagram as PNG_, _as SVG_ and _as PDF_, also in the diagram's
more options menu and a Mermaid file's context menu, ask where to save, named
after the file and starting beside it, inside the vault or out. They save what
Slate's view draws, the cards with their Markdown, fonts and colours, the
groups and the lines, at 100% on the theme's background, not standard Mermaid
output.

The diagram is drawn again out of sight and turned into a plain SVG, text as
text, by [dom-to-svg](https://github.com/felixfbecker/dom-to-svg). The PNG is
that SVG at twice its size, and the PDF is that SVG printed by Obsidian's own
Chromium on a page of its size, with the fonts embedded. The SVG names its
fonts rather than embedding them, so it shows in the vault's fonts only where
they are installed.

### As a canvas

_Convert Mermaid diagram to canvas_, also in the diagram's more options menu,
writes a flowchart out as `diagram.canvas` beside `diagram.mmd` and opens it.
Each node becomes a card, each subgraph a group, each link a line. From then
on the canvas follows the file: save the `.mmd` and the canvas updates. Where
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

## Testing

The shot breakdown is a prompt plus a model, so its quality is not something the
type checker can protect. The suites under `tests/` exist to catch a regression
when the model changes.

```bash
npm test             # everything, live suites self-skip when Ollama is down
npm run test:offline # parser, chunking, and LoRA suites, no Ollama needed
npm run test:live    # prompt quality against the shipped model
npm run test:density # slow benchmark, see below
```

`tests/breakdown.test.ts` runs the real prompt against a fixture scene and
asserts the things that quietly degrade with a weaker model. Shot count,
schema completeness, camera field format, wikilink survival, and dialogue
capture. Point it at any candidate model to compare on equal footing:

```bash
SLATE_TEST_MODEL=mistral:latest npm run test:live
```

`tests/density.test.ts` answers whether the script still needs to be split into
chunks before it is sent to the model. It measures shots per 100 words for a
whole-script call against the same script sent in pieces, then holds that answer
in place. One assertion guards the chunked density against a model that starts
summarising. Another goes red on good news, when a single call gets close enough
to the chunked result that splitting stops paying for itself.

On `qwen2.5:32b` the split still buys about 29% more shots, so chunking stays.

```bash
npm run test:density
```

## Development

Open `test-vault` as a vault in Obsidian, then run `npm run dev`. Each change rebuilds Slate and copies it into the test vault, where the Hot Reload plugin loads it without a restart. Real vaults install Slate from its releases instead.

## Releasing

```bash
npm version 0.2.0 --no-git-tag-version
```

That sets the version in `package.json`, `manifest.json` and `versions.json`. Commit it, then push a tag of the same bare version, such as `0.2.0`. The release workflow builds Slate and attaches `main.js`, `manifest.json` and `styles.css` to a GitHub release, which vaults install and update through the BRAT plugin.
