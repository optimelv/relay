<p>
  <a href="#one-place">
    <picture>
      <source media="(max-width: 640px)" srcset="./docs/media/relay-one-place-mobile.webp">
      <img src="./docs/media/relay-one-place.webp" alt="Relay. Agent skills. One place. Watch the 37-second film." width="1600">
    </picture>
  </a>
</p>

# Relay for macOS

See what’s installed in **Codex** and **Claude Code**. Search by task, switch projects, and review updates in one Mac app. Your skills stay in the folders your agents already use.

**[Watch One Place (37s)](#one-place)** &nbsp;&nbsp; [Download for Apple silicon](https://github.com/optimelv/relay/releases/download/v0.1.0/Relay-0.1.0-macos-arm64.dmg) &nbsp;&nbsp; [Install](#run-on-your-mac) &nbsp;&nbsp; [Connect your agent](./docs/guide.md#agent-setup) &nbsp;&nbsp; [Read the guide](./docs/guide.md)

<p>
<picture>
  <source media="(max-width: 640px)" srcset="./docs/media/relay-library-mobile.webp">
  <img src="./docs/media/relay-library.webp" alt="Five topic folders in Relay. The sidebar filters the library by agent and project." width="1600">
</picture>
</p>

## Find a skill without knowing its name

While Relay runs, press <kbd>⌥</kbd> <kbd>R</kbd> from any app. Type `cover letters` to find `write-career-documents` in [Contextual Writing](https://github.com/optimelv/contextual-writing-skill). Press **Return** to open the skill or **⌘C** to copy its name.

<p>
<a href="https://github.com/optimelv/contextual-writing-skill">
<picture>
  <source media="(max-width: 640px)" srcset="./docs/media/contextual-writing-library-mobile.webp">
  <img src="./docs/media/contextual-writing-library.webp" alt="Relay finds write-career-documents in Contextual Writing and shows it in both Codex and Claude Code." width="1600">
</picture>
</a>
</p>

## See what changes before you update

Paste a GitHub link into **Add source**. Pick individual skills or [review the complete plugin](./docs/guide.md#install-from-github). When an update arrives, compare the files and check which project it affects. Changed your mind? Choose **Undo** in Recent changes.

<p>
<a href="./docs/guide.md#automatic-updates">
<picture>
  <source media="(max-width: 640px)" srcset="./docs/media/relay-undo-mobile.webp">
  <img src="./docs/media/relay-undo.webp" alt="A keyboard audit skill gains checks for Shift+Tab and focus traps. Relay offers Undo for the update to the Atlas project in Codex." width="1600">
</picture>
</a>
</p>

[Automatic updates](./docs/guide.md#automatic-updates) are off by default. Enable them for one installation or the whole library.

## One Place

https://github.com/user-attachments/assets/99571158-7ce8-440a-998d-65771feb0a1d

[Try the example](./docs/film.md#try-the-example) &nbsp;&nbsp; [Download the film](./docs/media/relay-one-place.mp4?raw=true)

## Run on your Mac

Apple silicon, macOS 13 or later. Browse local skills without a Relay account or an agent sign-in.

**[Download the DMG](https://github.com/optimelv/relay/releases/download/v0.1.0/Relay-0.1.0-macos-arm64.dmg)** &nbsp;&nbsp; [Install with your agent](./INSTALL.md#ask-your-agent) &nbsp;&nbsp; [NPX](./INSTALL.md#npx) &nbsp;&nbsp; [Homebrew](./INSTALL.md#homebrew) &nbsp;&nbsp; [Build from source](./docs/guide.md#build-from-source)

```text
Install Relay from https://github.com/optimelv/relay using INSTALL.md.
Build it locally, verify it and open it. Keep my skills and settings intact.
```

<details>
<summary>Installing the DMG and opening Relay for the first time</summary>

**Installing a DMG from [Releases](https://github.com/optimelv/relay/releases)?** Apple hasn’t notarized this build. [Verify the download](./docs/guide.md#verify-the-download) and continue only if you trust it. Stop if macOS reports damage or malware.

1. Quit Relay if it’s running. Drag **Relay** to **Applications** and choose **Replace** if asked. Eject the DMG, then open Relay from **Applications**.
2. If Apple says it can’t verify Relay, click **Done**. Go to **System Settings → Privacy & Security** and scroll to **Security**.
3. Click **Open Anyway** (*Dennoch öffnen*) next to **Relay** and confirm when prompted.

<p>
<picture>
  <source media="(max-width: 640px)" srcset="./docs/media/relay-mac-install-mobile.webp">
  <img src="./docs/media/relay-mac-install.webp" alt="Illustration of the Relay installer and the Open Anyway button beside Relay in the Security section of Privacy &amp; Security." width="1600">
</picture>
</p>

</details>

[Apple’s guide](https://support.apple.com/en-us/102445) &nbsp;&nbsp; [MCP and CLI](./docs/guide.md#mcp-and-cli) &nbsp;&nbsp; [Privacy](./docs/guide.md#data-and-boundaries) &nbsp;&nbsp; [MIT license](./LICENSE)
