<h1>
  <a href="./docs/film.md">
    <picture>
      <source media="(max-width: 640px)" srcset="./docs/media/relay-cover-mobile.webp">
      <img src="./docs/media/relay-cover.webp" alt="Relay — A local hub for your agent skills. Watch the 16-second launch film." width="1600">
    </picture>
  </a>
</h1>

**Relay** brings your installed **Codex** and **Claude Code** skills into one macOS library. The files stay in each agent’s own folders.

**[Run on your Mac](#run-on-your-mac)** &nbsp;&nbsp; [Connect your agent](./docs/guide.md#agent-setup)

## Find a skill by task

Open **Design & frontend** to find a motion skill. Filter by agent or project to see where it’s installed.

<picture>
  <source media="(max-width: 640px)" srcset="./docs/media/relay-library-mobile.webp">
  <img src="./docs/media/relay-library.webp" alt="Relay’s library groups installed skills into topic folders, with Codex and Claude Code filters in the sidebar." width="1600">
</picture>

Inside a library, related skills sit together. Open **GitHub** to visit the source when Relay knows the repository.

<picture>
  <source media="(max-width: 640px)" srcset="./docs/media/relay-reader-mobile.webp">
  <img src="./docs/media/relay-reader.webp" alt="The Animation group in Emil Kowalski’s library, with skill descriptions and the agent each skill is installed for." width="1600">
</picture>

## Install from GitHub

Paste a repository URL, pick the skills you want and choose where they go. Preview the changes before installing. You can undo a skill installation.

<picture>
  <source media="(max-width: 640px)" srcset="./docs/media/relay-install-mobile.webp">
  <img src="./docs/media/relay-install.webp" alt="Two steps from a real install. The source picker targets Codex, then the review lets you choose individual skills from Emil Kowalski’s repository." width="1600">
</picture>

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
