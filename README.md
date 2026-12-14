<p>
  <a href="#one-place">
    <picture>
      <source media="(max-width: 640px)" srcset="./docs/media/relay-one-place-mobile.webp">
      <img src="./docs/media/relay-one-place.webp" alt="Relay. Agent skills. One place. Watch the 37-second film." width="1600">
    </picture>
  </a>
</p>

# Relay for macOS

Find the skills you already use in **Codex** and **Claude Code**. Browse by task, filter by agent or project, and keep the files in each agent’s own folders.

**[Watch One Place (37s)](#one-place)** &nbsp;&nbsp; [Run on your Mac](#run-on-your-mac) &nbsp;&nbsp; [Connect your agent](./docs/guide.md#agent-setup)

<p>
<picture>
  <source media="(max-width: 640px)" srcset="./docs/media/relay-library-mobile.webp">
  <img src="./docs/media/relay-library.webp" alt="Relay’s library groups installed skills into topic folders, with Codex and Claude Code filters in the sidebar." width="1600">
</picture>
</p>

Open [Contextual Writing](https://github.com/optimelv/contextual-writing-skill) to find the skill for a cover letter, a research paper, or a slide deck. Relay groups all ten by task.

<p>
<a href="https://github.com/optimelv/contextual-writing-skill">
<picture>
  <source media="(max-width: 640px)" srcset="./docs/media/contextual-writing-library-mobile.webp">
  <img src="./docs/media/contextual-writing-library.webp" alt="The Writing group in Contextual Writing shows contextual-writing and write-career-documents. Both cards show Codex and Claude Code." width="1600">
</picture>
</a>
</p>

## Install from GitHub

Use **Add source** to preview and install standalone skills from GitHub. You can undo the install. Already use the Skills CLI? Relay picks up those project installs too.

<p>
<a href="https://github.com/optimelv/contextual-writing-skill#get-started">
<picture>
  <source media="(max-width: 640px)" srcset="./docs/media/contextual-writing-install-mobile.webp">
  <img src="./docs/media/contextual-writing-install.webp" alt="The Skills CLI installs Contextual Writing from GitHub. Relay shows the new library with ten skills and tags for Codex and Claude Code." width="1600">
</picture>
</a>
</p>

## One Place

https://github.com/user-attachments/assets/99571158-7ce8-440a-998d-65771feb0a1d

The film previews the upcoming Mac build with system-wide <kbd>⌥</kbd> <kbd>R</kbd> search. [Try the example](./docs/film.md#try-the-example) &nbsp;&nbsp; [Download the film](./docs/media/relay-one-place.mp4?raw=true)

## Run on your Mac

You’ll need an Apple Silicon Mac, Git, Node.js 24 or later, and the Codex or Claude Code CLI.

```sh
git clone https://github.com/optimelv/relay.git
cd relay
npm ci
npm run build
npm start
```

[Technical guide](./docs/guide.md) &nbsp;&nbsp; [MCP and CLI](./docs/guide.md#mcp-and-cli) &nbsp;&nbsp; [MIT license](./LICENSE)
