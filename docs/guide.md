# Relay technical guide

[Back to Relay](../README.md)

A free, MIT-licensed desktop hub for the skills already installed in **Codex and Claude Code**. Local files remain owned by their agents. Relay adds automatic task folders, clear skill descriptions, separate integrations, source links, project context and reviewed changes.

**Local MVP, macOS first.** The interface uses OLED black and locally bundled Geist. Local library management needs no Relay account, telemetry or model call. Codex account plugin changes use your signed-in Codex account.

## Run

Run Relay from source on an Apple Silicon Mac, or use `npm run package` to create a local DMG and ZIP in `release/`.

```sh
npm ci
npm run build
npm start
```

Requirements: Node.js 24+, Git, and a separately installed `codex` and/or `claude` CLI. Native verification on 14 October 2026 used Codex 0.162.0 and Claude Code 2.1.296. The packaged app preserves the PATH inherited at launch and appends `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin` for common Mac installations. Shell-manager-only custom paths may still require a terminal launch. Claude Code and Codex are separate products; their accounts/usage terms still apply to agent work.

```sh
npm run dev       # Electron + Vite at 127.0.0.1:5190
npm test          # isolated filesystem/adapter regression tests
npm run test:native # public GitHub fetch + native writes in temporary configs only
npm run package   # locally signed macOS .app, DMG and ZIP for the current architecture
```

Packaging seals and verifies the app in a temporary local folder, then produces a DMG with an Applications shortcut and a ZIP without Finder resource metadata. Both the app and mounted DMG use the Relay icon from `assets/app/`. The current signature is ad-hoc for local testing, not an Apple Developer ID or notarization. Public macOS distribution still needs those steps; no Gatekeeper settings are changed by Relay.

## Browser preview for development

The built renderer can also use the same local Relay service from a browser:

```sh
npm run build
npm run browser:preview               # real library at http://127.0.0.1:5191
npm run browser:preview -- --fixture  # temporary QA skills at http://127.0.0.1:5192
npm run browser:preview -- --self-check # isolated boundary and operation checks on 5193
```

The default preview reads the real installed library and supports reviewed writes and undo. Use fixture mode for installation/removal QA; its banner identifies the temporary data and its only install source is `https://github.com/relay-qa/skills`. Fixture mode uses the actual shared Hub operations with a temporary agent adapter, rather than native agent processes.

This is development tooling bound to loopback. Reload after rebuilding or changing the library externally. Project context is shared across tabs within each preview process: use one tab, or select the intended project again before an operation. Native project picking remains in the desktop app. The preview server is excluded from the packaged app.

For a separate native test service, use `RELAY_DATA_DIR=/private/tmp/<test>/data RELAY_PREVIEW_PORT=5194 npm run browser:preview`. The optional port is validated; the normal service remains on 5191. This uses native agents, unlike `--fixture`'s temporary adapter.

## Agent setup

On first launch, Relay offers optional Codex and Claude Code setup. Open the library to skip it or return via Settings → Agent setup. Relay detects installed CLIs, can run the official macOS installers, and can start the native browser sign-in. A provider login is optional for local library management.

Enable Relay tools registers the bundled local MCP launcher in the selected agent’s user configuration and checks that it starts. The launcher uses Relay’s packaged runtime. A pre-existing MCP entry named `relay` is preserved. After enabling tools, start a new session to pick up the agent’s configuration.

## MCP and CLI

The app, CLI and MCP share one local Relay service. The CLI or MCP launches that service headlessly when it is not running, so the GUI may stay closed. The service runs locally; Codex account plugin operations contact Codex through its native app-server. Relay exposes 20 MCP tools: `library_list`, `sources_check`, `project_add`, `collection_create`, `collection_assign`, `package_group`, `package_ungroup`, `skill_install_preview`, `plugin_install_preview`, `account_plugin_install_preview`, `skill_action_preview`, `plan_apply`, `plan_discard`, `operation_undo`, `updates_check`, `agent_updates_check`, `agent_update_preview`, `updates_configure`, `updates_run` and `catalog_search`.

For a packaged app in `/Applications`, use the physical bundled scripts:

```sh
node /Applications/Relay.app/Contents/Resources/app.asar.unpacked/.electron/cli.cjs tools
node /Applications/Relay.app/Contents/Resources/app.asar.unpacked/.electron/cli.cjs library_list '{}'
```

Point a standard stdio MCP configuration at the matching bundled `mcp.cjs` file (adjust the app path if Relay is installed elsewhere):

```json
{
  "mcpServers": {
    "relay": {
      "command": "node",
      "args": [
        "/Applications/Relay.app/Contents/Resources/app.asar.unpacked/.electron/mcp.cjs"
      ]
    }
  }
}
```

Account plugin actions use the same preview/apply/undo flow in the desktop app, CLI and MCP. For a source checkout after `npm run build`:

```sh
npm run relay -- account_plugin_install_preview '{"pluginId":"superpowers@openai-curated-remote"}'
# Read the returned review before applying its exact plan ID.
npm run relay -- plan_apply '{"planId":"<reviewed-plan-id>"}'
# Find the account root installation ID in library_list before reviewing removal.
npm run relay -- skill_action_preview '{"installationId":"<account-root-installation-id>","action":"remove"}'
# Apply the reviewed removal plan, or undo an earlier applied operation.
npm run relay -- plan_apply '{"planId":"<reviewed-removal-plan-id>"}'
npm run relay -- operation_undo '{"operationId":"<returned-undo-id>"}'
```

For MCP, call `account_plugin_install_preview` with `{"pluginId":"superpowers@openai-curated-remote"}`, then `plan_apply` with the reviewed `{"planId":"..."}`. Removal uses `skill_action_preview` with the exact account root installation ID and `"action":"remove"`, followed by `plan_apply`; `operation_undo` takes the returned `undoId` as `operationId`. Account plugins apply as complete packages; individual skill selection is unavailable.

Run `npx tsx scripts/account-transport-smoke.ts` after building to verify both built MCP and CLI transports against the shared service. This smoke uses an isolated `/private/tmp` fixture provider and mock Codex account RPC; it does not authenticate or change a real account.

Real authenticated Codex turns read native skills, discovered public catalogue entries, and reviewed standalone skill installation and removal through both MCP and CLI, with an independent filesystem observer. No GUI interaction was needed. Run `npm run package && npm run test:agents:mac` to reproduce the Codex checks; these use the signed-in Codex account and consume model usage. A live Claude model turn is deferred until an authenticated funded Claude account is available. Filesystem/adapter checks for Claude are separate evidence, not a claim of live model execution.

## Automatic updates

Automatic updates are **off by default**. The Updates page offers a global setting: Off, Check daily or Update daily. Each recorded standalone installation can inherit that setting or override it independently, including different Codex/Claude copies and project installations.

The shared service checks while it is running; closing the desktop window keeps that service available, but quitting Relay stops the schedule. No new macOS autostart service is installed. `Run now` uses the saved settings and never overrides Off. The same controls are available to agents through `updates_configure` and `updates_run`.

Automatic replacement requires a tracked source and a reliable installation baseline. Local edits, shared directories, symlinks and agent-owned plugin caches remain protected. Source affiliation alone does not enable updates. Each automatic replacement uses the existing preview/apply checks, operation backup and undo journal; its last-run entry offers Undo update. Native plugin auto-updates remain managed by their own agent.

## Codex and Claude Code CLI updates

The sidebar checks the installed CLIs after the first library scan and then hourly. When the appropriate release channel has a newer version, an Update button appears beneath that agent's version. The existing Check updates action checks CLI versions too. Ordinary library scans do not make these release requests.

Clicking Update opens a shared-service review with installed/available versions, the detected installer, active installation path and command. Apply revalidates that installation and release, runs its original installer, and rereads the active CLI's version. These updates are separate from skill auto-update policies and never run automatically. Native package-manager upgrades cannot be undone by Relay; the review states this before Apply.

macOS support covers verified npm global receipts/prefixes, Homebrew receipts for the specific formula/cask, and verified Claude native installations. Unknown, ambiguous or unsupported installations receive a blocked review instead of switching their installer. Claude channel/version restrictions are preserved. No administrator command, broad Homebrew upgrade or downloaded shell installer is run.

The approach was informed by [Tastecode's CLI update adapters](https://github.com/Leonxlnx/tastecode/tree/d4461e93c5b427ddcefd8bb71ab4f61a8d0bb7ff/packages). Relay's implementation is original; no Tastecode source was copied.

## Included

- Read your real Codex and Claude Code library, search skill members, inspect provenance and native installation paths.
- Organise collections without relocating skills. When a user asks to organise the whole current inventory, Relay can create routine local groups from the exact returned installation IDs; no confirmation is needed for each individual folder.
- Pick a project and see its installed skills alongside personal/global skills.
- Review a public GitHub repository, `/tree/ref/subpath` folder link or direct `SKILL.md` link, select skills and install directly into agent directories. Existing targets are never silently overwritten.
- Codex standalone on/off through `skills/config/write` (global setting); Claude standalone on/name-only/user-invocable-only/off via personal or project-local settings.
- Claude plugin enable/disable through its native CLI. Plugin caches and managed resources are never rewritten by Relay.
- Review and install complete Codex account plugins, remove their account root, and undo through native inverse actions. Reviews show the version, declared skills, hooks, apps, MCP servers and scheduled tasks.
- Check updates for tracked skills and external copies with a verified source and matching files. The Updates view reports skipped and failed checks. Review changes before applying an external update. Known local edits or unknown baselines block automatic replacement.
- Remove a standalone installation and undo. Symlink removal preserves its target. Shared canonical directories are protected.
- Before applying or undoing, recheck the reviewed file state. Private operation journals and backups support restoration.

## Data and boundaries

Relay stores collections, project paths, source/baseline records and operation backups under its local Electron user-data directory (normally `~/Library/Application Support/Relay`). Downloads are staging data and are deleted after successful application, update checks, or ordinary shutdown. Backups remain private and are not a second active skills library.

Codex personal installs go to `~/.agents/skills`; project installs go to `<project>/.agents/skills`. Claude uses `~/.claude/skills` or `<project>/.claude/skills` and respects absolute `CLAUDE_CONFIG_DIR`. Configuration respects absolute `CODEX_HOME`. Existing Vercel v3 skill locks are read, never rewritten. Externally installed standalone skills with a matching full-payload receipt or clean Git-origin payload offer **Review source**. Adoption records their source and baseline through preview/apply/undo without changing native files. The review shows the current upstream diff; updates remain a separate action. Symlinks, plugin-owned content and skill directories that are themselves Git checkout roots cannot be adopted for replacement.

Relay discovers affiliation automatically, including skills installed outside Relay. It watches the native Codex/Claude skill and plugin directories and registered project roots, reads verified installer receipts and Git origins, and can search skills.sh and public GitHub for unknown skill names when Public source lookup is enabled. This setting defaults to off; local receipts and Git origins still work without public searches. Search results are candidates; exact local SHA256 and Git-tree comparisons establish display evidence. Older versions can be recovered from recorded refs, published tags or bounded public file history. A Git history fallback handles GitHub API failures without requiring an API key. No per-skill mapping table is used.

Native changes refresh Personal and all registered projects while preserving the selected GUI context. Skills arriving during another discovery batch are queued. A project therefore does not need to be open for an external installation to acquire verified affiliation. The macOS end-to-end check is `npm run package && npm run test:external:mac`; it runs the actual external `skills` CLI and native-copy cases in temporary locations, checks persisted grouping before any project library request, and tests modified same-name copies.

Discovery runs in the background with bounded batches and a local hash cache. Each pass allows up to 32 checkouts, 32 public-name queries and eight historical path lookups. Only names/folder slugs used as public search terms and public repository paths leave the machine; skill bodies and local hashes are compared locally. Skills inside local/private Git checkouts suppress public name queries. Installer receipts must match the current native payload before being used. Automatic evidence never creates an update baseline or authorizes native writes.

Agents can configure public lookups with `sources_configure {"enabled":true}` after user authorization, or disable them with false. `sources_check {}` starts automatic checks only while that setting is enabled. It returns the current snapshot immediately with `sourceDiscovery` status while discovery continues in the background; `library_list` reads refreshed results. Explicit candidate checks remain synchronous; optional public candidate repositories and commit revisions remain available for explicit investigation. Native plugin identities remain separate. Byte-identical copies in unrelated repositories appear as matching candidates, not an invented installation origin. Custom/private skills, removed or unindexed sources and copies without receipts may remain unidentified. Complete origin recovery cannot be guaranteed after that information has been discarded.

The library is a fresh native/filesystem inventory, not proof of every already-running chat's loaded state. Reload or restart an existing agent session after changing its skills. No Codex Cloud synchronisation is included. Claude project-local writes in Git worktrees are blocked where the settings target cannot be resolved safely; open the main checkout.

The GitHub installer supports standalone skill directories. Native Codex plugin install/remove supports configured marketplaces and reviewed new public GitHub marketplaces with repository-local plugin sources and a `.codex-plugin` compatibility manifest. Registered native Codex/Claude marketplaces, including empty entries, are visible in the library and `library_list`. Codex inventories query configured marketplaces directly and use the native experimental `plugin/installed` request for account-managed plugins, avoiding full remote catalogue downloads. Account roots are shown even without local files, with native display names, enabled state and exact identity. Relay refreshes the selected context every minute while its local service runs; filesystem events still reconcile registered projects. Cache presence never proves installation; local-only responses preserve an account-unavailable warning.

After a confirmed account inventory, a failed or partial plugin check keeps those plugins, their known skills and marketplaces visible as **Stale**, with the original confirmation time, while the account identity remains verifiable. Current availability becomes Unknown and account changes are blocked in the app, CLI and MCP until a new confirmed check succeeds. Confirmed empty inventories remove old entries. The last confirmed metadata survives Relay restarts, scoped to the Codex root, workspace/account, signed-in user and project; it contains no tokens or skill bodies. Missing auth identity, account/root changes and invalid saved data prevent reuse. A new user with no confirmed inventory sees Unavailable rather than guessed cache contents.

Account cache reuse and account mutations currently require verified native `file` credential storage. Relay reads the effective configuration and managed authentication requirements through Codex, then checks the local identity without exposing tokens. Healthy live inventories remain visible with `keyring`, `auto` and `ephemeral`, but those modes do not authorize file-bound cache reuse or account writes. A total native failure that also prevents credential-storage verification shows Unavailable rather than reusing a potentially different account's saved inventory. Relay does not read Keychain or alter login/storage settings.

Account reviews and undo receipts are also bound to the signed-in account context. Switching accounts between preview and apply or undo blocks the change. Older account receipts without this binding cannot be restored by Relay; use native Codex to inspect and recover those changes.

Account installation and removal run through native `plugin/install` and `plugin/uninstall`, with the exact backend identity, reviewed version and account state rechecked before applying. Undo uses the native inverse action rather than filesystem backups, and remains available after restarting Relay. It cannot restore external service connections or authorizations. Removal is blocked for disabled plugins or installed versions that differ from the current catalogue, because Codex cannot restore that prior state safely. A changed account state, identity, version or declared capability blocks undo; an interrupted or uncertain mutation must be checked in Codex before recovery, never blindly retried.

Bundled skill files come from the native skills inventory or from a strictly validated local plugin manifest matching a currently confirmed account installation. Fallback files have Unknown per-skill availability. A Stale inventory preserves previously confirmed metadata and makes no claim of current installation or active-session loading. Marketplace updates, native Claude plugin install/remove, arbitrary private Git hosts, symlinked downloaded content, and automatic conflict merging are outside this release. Remote directory/file limits are enforced. Updates cover the selected skill subtree; external dependencies are not analysed.

Ordinary shutdown waits for queued operations. A forced process/OS crash can leave a journal and backup under `operations`; this MVP has no crash-recovery UI. Do not delete an unfinished operation's backup; review the journal paths before manual recovery. Moving a backup across filesystems can fail with `EXDEV`; Relay keeps the original data rather than substituting an unverified copy.

## UI component sources

`components.json` configures verified public shadcn registries for the CLI and MCP. `ui-sources.json` is the wider source catalogue: component libraries, official documentation, licence evidence, useful patterns and integration limits. `COMPONENT_LIBRARY_AUDIT.md` records the checks.

Codex reads the project `AGENTS.md`; Claude Code imports the same instructions through `CLAUDE.md`. For UI work, these instructions direct the agent to the catalogue and configured registries before choosing a component. The catalogue is read when needed rather than inserted into every conversation.

Search and inspect individual registry items before copying them. A source being configured does not install its components or dependencies. Check each selected item's licence and requirements, adapt it to Relay's existing Base UI/Geist/CSS system, and record copied code in `THIRD_PARTY_NOTICES.md`. Paid or restricted variants and entries with an unresolved licence remain references.

## Code and reuse

Electron's isolated renderer talks to a fixed, validated IPC API. It has no Node.js privileges and cannot supply shell commands or arbitrary target paths. Agent CLIs and Git run with argument arrays. Git ignores global/system configuration, hooks, submodules and inherited Git overrides; HTTPS sources are restricted to GitHub.

Small MIT modules from Vercel Skills and NoteNerd's AI Skills Manager are included alongside official shadcn/Base UI primitives. Commits, changes and licence texts are in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). The Claude Agent SDK is not bundled. The vector mark in `assets/relay-mark.svg` is original.

## Next

The current native adapters are Codex and Claude Code only. A project-scoped inbox for saved links/notes/prompts (inspired by Copper), resource rules and component references can build on the same project metadata. Further agent adapters should ship only with tested native read/write contracts. No background usage tracking or star-count prediction is included.


### Discover skills in the app

Discover searches the public skills.sh catalogue by keyword. Each result links to its repository. Choose **Review skill**, select Codex or Claude Code and the project scope, then review the exact skills before installation. A unique selected skill is preselected; ambiguous matches and existing destinations require an explicit choice. Existing results remain installable for another agent.

The library also searches installed skill descriptions. Open a folder to search its individual skills, read full descriptions and copy native file paths. Discovery reuses `catalog_search`, `skill_install_preview` and `plan_apply`; it adds no separate skill store or model subscription.


### Browse installed skills by task

Skills opens a folder grid with persistent agent/topic navigation in the sidebar. Projects remain above the independently scrolling tree; collections sit below it. Choose a topic or source to read skill descriptions and per-agent availability directly. Expand a skill for its full description; Details opens installation controls, with sources, revisions and native paths inside its Details disclosure. Task counts respect search, agent and topic. Multiword search accepts words in any order within one metadata record or skill, without combining unrelated child descriptions. Matching skill actions open the exact member; author/source searches keep the full skill list. With Organize enabled, the selected native agent interprets each skill name and complete frontmatter description to assign topics and task tags. Basic local matching is used while a result is pending or the agent is off; uncertain agent results stay Unsorted. Topic, tag and agent filters intersect on the individual skill, so opening a topic does not expose every unrelated member of a mixed source library. No author/repository mapping table is used. A library may appear in two topics without duplicated files. Media & audio appears only when relevant skills are installed.

Integrations lists native agent tools and account apps separately. Plugins with discovered SKILL.md files still appear in Skills. Unavailable account contents are labelled Contents unknown, not asserted to be skill-free. MCP and CLI library_list expose the same organization metadata. Source links reuse existing verified/resolved provenance; topics never create update baselines.

Run npm run test:topics:mac to test randomized unknown external skills with the real installed Codex and Claude discovery adapters, automatic file events and disposable homes. No model turn or personal installation is performed. See [the reader research](../LIBRARY_READER_RESEARCH_2026-10-21.md) for the design decisions.


### Agent-written descriptions, topics and tags

In **Organize**, select Codex or Claude Code once. Relay sends skill names and their complete frontmatter `description` metadata through that CLI's existing account, generates a short English purpose plus up to two topics and two task tags, and stores them in Relay's local cache. This consumes the selected provider's allowance; it is off by default. New skills and changed names or frontmatter descriptions are processed automatically, including externally installed skills and saved projects. Skill bodies are not sent to the organizer; body-only edits do not change its input or trigger reclassification. Identical name/description pairs share a cached result across installations. Original skill files, full descriptions and search stay intact.

The background runner disables tools, MCP, plugins, hooks and project instructions, accepts only requested, unique result identities, and never blocks install/review/undo. Individually valid results are retained. Missing or invalid records retry once in isolation, then pause only those skills for an hour or until Retry; other skills continue. Unsupported CLI versions and account failures pause the provider; Retry resumes it. Tool-operation responses are discarded. Results are keyed by name, frontmatter description, provider, prompt version and organization vocabulary. Incomplete source metadata may produce no summary, so Relay keeps the original. The input guard rejects a batch over 256 kB explicitly instead of silently truncating it.

Agents can configure the same setting through MCP or CLI: `relay descriptions_configure '{"provider":"codex"}'` (or `claude` / `off`; optional `retry:true`). Enabling requires the user's authorization to send description metadata through that provider.


Name/frontmatter-based semantic organization reuses the description queue and provider selection; it does not inspect the skill body. Existing cached descriptions stay visible while older entries are enriched once. Results include per-installation `classification` metadata in `library_list`, including provider and generation time. Model output is restricted to the existing topic IDs; task tags reuse the shared vocabulary where possible, with specific new task labels when needed. Libraries inherit all their members’ semantic topics, so minority tasks remain reachable. Integrations without skill files stay separate, and organization never establishes source identity, update authority or enablement.

`npx tsx scripts/semantic-organization-smoke.ts` exercises real Codex inference on unfamiliar externally written skills in disposable native-layout directories, including an edited purpose and a later external addition. It consumes the existing Codex allowance; inventory RPC is stubbed, while file parsing and model responses are real. It does not alter personal agent files.

Existing UI primitives use the `data-slot` rules in `src/styles.css`. Registry configuration alone does not activate arbitrary Tailwind utilities: adapt new copied components to this stylesheet and verify them visually. Do not replace the theme or add preflight implicitly.

Current UI: the sidebar agent switch filters a single topic/library tree. The pinned footer shows native agent versions and reviewed update actions. Settings contains global automatic updates, organization and public source lookup; per-installation policies remain in Details. The app starts with topic folders.

## Design system

[Foundation and component contracts](system/README.md) document the current OLED/Geist UI and outlined-button direction. For the development-only interactive preview, run `npm exec vite -- --host 127.0.0.1 --port 5233` and open `http://127.0.0.1:5233/?view=design-system`. It makes no agent-service calls or native writes. This is the first foundation phase; production-wide component consolidation is not complete.

## Illustrated product demo

Run `npm run demo` and open [Relay demo](http://127.0.0.1:5240/?view=relay-demo). This development-only route illustrates Discover, the Codex source form, installation review and the installed result using fixed data. It does not connect to the Relay service, search skills.sh, install skills or change agent files. Pause/Play and Replay operate an isolated preview iframe. Reduced motion shows the finished installation. The compact view is composed separately, not a scaled desktop window.

The reusable React component is `src/product-demo/RelayDemo.tsx`; the host supplies Relay's current `styles.css` and Geist. Stage and motion parts are copied from the MIT Stageshow skill, with provenance in `src/product-demo/SOURCE.json` and THIRD_PARTY_NOTICES.md. The route and illustration are excluded from production builds.

With the demo server running, `npm run test:demo` verifies playback, replay, reduced motion, resize, control layout and service isolation. `src/product-demo/REHEARSAL.md` records captures, findings and limits.
