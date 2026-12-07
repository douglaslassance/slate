# Slate

## Conventions

### Working with the repository

- The build is not tracked here. A vault that uses Slate commits `main.js`,
  `manifest.json` and `styles.css` into its own `.obsidian/plugins/slate`, so
  whoever clones that vault gets a working plugin with no Node, npm or build
  step. There are no tags, no GitHub releases and no publish workflow.
- The build goes nowhere on its own. `npm run dev` and `npm run build` write
  `main.js` at the repository root; copy it, `manifest.json` and `styles.css`
  into the plugin folder of whatever vault you are testing in, where Hot Reload
  loads them. Handing a vault a new build is the same copy, committed there.
- Make changes in the work tree and stop there. Do not `git add`, `git commit`, `git push`, or open a pull request unless asked to.
- When asked to commit, split the work tree into logical commits rather than one lump. Each commit should stand on its own.
- Work on the current branch (usually `main`). Do not create branches or open pull requests unless asked to.
- Never rewrite history (rebase, amend, squash) or force push a branch that has already been pushed without asking first.

### Commit messages

- A single line. No body, no bullet points, no trailers.
- Sentence case, imperative mood, no trailing period: `Add PDF export`, not `Added PDF export`, `add pdf export`, or `Add PDF export.`
- 72 characters maximum. Drop detail rather than go over.
- No `Co-Authored-By`, no "Generated with" footer, no emoji, no AI attribution of any kind.
- If a change seems to need a body, split it into several focused commits instead.

### Versioning

Slate is not published. A vault that uses it keeps a built `main.js`,
`manifest.json` and `styles.css` in its own `.obsidian/plugins/slate`, so work
here reaches anyone only once a build is copied in and committed there. There
are no tags, no GitHub releases and no publish workflow, and nothing should add
them back without a reason to publish.

`manifest.json` and `package.json` still carry a version, because Obsidian reads
it and it is the only sign of what a vault is running. Bare, no `v` prefix. A patch bump is for changes users cannot see; anything
they would notice (a new screen, copy, layout or behavior) bumps the minor.

### Pull requests

- Keep the description short and objective. State what the change does, not the story of how it got there, unless a reviewer genuinely needs it.
- No narration of rejected approaches, no open questions, no pre-emptive self review. If a decision needs input, ask it as one plain line.
- Describe only what the change contains. No "not in this PR" section, no future work, no list of what was deliberately left out. Anything out of scope belongs in an issue, not in the description.
- No wall of generated text, no AI attribution.
- When asked to merge, squash merge with the pull request's title as the one-line commit message, unless told otherwise.

### Writing

- No em dashes (—), en dashes (–), or any other non-hyphen dash character anywhere: code, comments, UI copy, commit messages, pull request descriptions, chat. Use a comma, a colon, parentheses, or a second sentence. A spaced hyphen (" - ") standing in for a dash counts as a dash. Plain hyphens are fine in compound words and as the ASCII minus in code.
- Sentence case for user facing strings: labels, section headers, notices, command names, settings. Acronyms and proper nouns keep their capitalization.
- Keep prose short and human. No generated wall of text, no filler, no comments restating the obvious.

### Comments and docstrings

One line. If it needs a second, it does not need a comment: it needs a better
name, a type, encapsulation, or a test. Wanting to write a paragraph is the
signal that two fields are encoding one decision, that a magic number wants an
enum, or that an invariant wants a test which fails loudly when someone breaks
it, where prose saying the same thing quietly becomes a lie.

A comment may state a fact the signature cannot carry: units, an origin, a
sentinel, a licence, a quirk in a format or protocol, why this shape rather than
the obvious one. It may also label a block, though a block that needs a label
usually wants to be a function, so write the function where you can.

TODO, FIXME and HACK are exempt. They are not explaining the code, they are
admitting something about it, and that is worth keeping however it reads.

No comment that restates the signature. No banner blocks, no divider lines, no
commented out code.

## Tests

Tests live in `tests/` and run on Node's built-in runner with native TypeScript,
so there is no test framework dependency and no build step. Every suite is
offline and always runs.

```bash
npm test
```

There is no live suite and no model to measure. Slate used to generate shot
breakdowns and storyboards through Ollama and mflux. That was removed, with its
settings, its prompt tuning notes and its benchmarks. Do not add a generative
feature back here without being asked for it.
