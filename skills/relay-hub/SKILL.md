---
name: relay-hub
description: Manage installed Codex and Claude Code skills through the local Relay hub; inspect libraries, organize collections or suites, discover public skills, and review authorized changes.
license: MIT
---

Use Relay MCP tools when the user asks to manage or organize agent skills. Relay currently has native adapters for Codex and Claude Code only.

## Context and inventory

1. Start with `library_list`. For project work, send the user's explicit absolute `projectPath`; omit it for Personal. This reads that context only and does not change the GUI project.
2. Preserve that same `projectPath` on every later context-aware call. Do not infer a project from the GUI or a path in a skill name. After a project change, read its inventory before choosing package or installation IDs.
3. Keep exact package IDs, installation IDs, source records and destination paths returned by Relay. More than one installation can expose the same physical skill.

## Organization

4. Use `collection_create` and `collection_assign` for semantic organization from the actual returned inventory. Collections are local Relay metadata and do not relocate agent files.
5. If the user explicitly asks Relay to organize the whole current inventory, create the routine collections and local groups needed to do so; do not ask again for every individual folder. Use only exact installation IDs returned by `library_list` with `package_group`. Do not group by a name prefix or invent ownership.
6. `package_group` never establishes a shared update source or file ownership. `package_ungroup` removes the local grouping and leaves installed skills and settings intact; it is not a transactional restoration of earlier collection membership. Use `operation_undo` only when a returned undo ID covers the specific operation.

## Sources, discovery and changes

7. Relay automatically watches native skill/plugin roots and registered projects. It reads hash-verified installer receipts and Git origins, then discovers candidates through public skill-name searches on skills.sh/GitHub. It compares exact hashes locally, including bounded historical revisions. No skill-name mapping table is needed. Private/local Git-owned skills suppress public name queries. Unrecorded or ambiguous origins stay explicitly unresolved.
8. Identity evidence is display-only. It never grants update or removal rights. Preserve local changes and native plugin ownership; never treat a local group, collection or inferred candidate as an actionable update source.
9. To recover missing affiliation, check `publicSourceLookup` first. It defaults to off; ask for authorization before enabling `sources_configure {"enabled":true}` because unknown names are sent to public search services. When enabled, call `sources_check` with `{}` to start background discovery without manual candidates. This returns the current snapshot immediately with `sourceDiscovery` status; read `library_list` later for refreshed affiliation while continuing other work. Optional `sources` accepts 1–8 public GitHub repositories and exact historical commit revisions when independent evidence supplies them. It verifies hashes, refreshes package affiliation and preserves native files and update baselines. Never replace this check with name-prefix grouping. Use `catalog_search` only with public keywords. It searches skills.sh and returns discovery hints, not proof of compatibility or installation. Never send private skill text. Inspect a public GitHub URL with `skill_install_preview`, read all warnings/revision/destinations, and select exact discovered item IDs. Do not guess a subdirectory from a title.
10. For any manual installation, update, removal or mode change, read the complete preview and apply only the action, scope and destination the user authorized. Use explicit `itemIds` for standalone skill installs; native plugin plans apply as complete packages without `itemIds`. Mode previews need an explicit `settingScope`: Codex is global/user only; Claude can be user or project-local.
11. Call `updates_check` only for the selected context. It checks known public GitHub sources and does not apply changes. A public matching candidate remains informational. For a native installation exposing `adoptableSource`, use `skill_action_preview` with `action:"adopt"`; review the complete upstream diff before applying authorized metadata-only adoption. This leaves native files intact and returns undo. Only then review/apply a separate update. Never infer adoption authority from a name match or package source link.

## Native Codex plugins

Use `plugin_install_preview` with the exact `pluginId` (`name@marketplace`). For a new public GitHub marketplace, provide `marketplaceSource`; for an already configured marketplace, omit it. Review the pinned revision, complete payload, native installation path and warnings before authorized `plan_apply`. This installs the full plugin through Codex, preserving declared skills and integrations. Repository-local sources with a Codex compatibility manifest are supported; unpinnable external sources stay blocked. Do not extract native plugin skills into a standalone installation.

Native plugins without skills remain visible as packages with zero skills. To remove a complete Codex plugin, use `skill_action_preview` on its returned native root row (`scope: plugin`), then apply the reviewed plan. Native children remain read-only. Successful native local operations retain undo IDs; unrelated configuration changes during execution stop the operation and preserve its configuration/backup for inspection.

Discard an unused review with `plan_discard` and its exact `planId`, releasing temporary staging. Applied/discarded plans are an idempotent no-op; do not discard another client's plan.

## Codex account plugins

Use `account_plugin_install_preview` with the exact canonical `pluginId` (`name@marketplace`). Review its version, developer, declared skills, hooks, apps, MCP servers, scheduled tasks, account-wide scope and warnings. This uses the signed-in native Codex app-server; it does not copy plugin files into Relay. An authorized `plan_apply` installs the complete account plugin, without `itemIds`.

For removal, choose its exact account root installation from `library_list` (`pluginOrigin: account`, `scope: plugin`), call `skill_action_preview` with `action: remove`, then apply the reviewed plan. Child skills cannot be removed individually. A disabled installation or one whose installed version differs from the current catalogue is blocked because Codex cannot restore that exact prior state.

The returned `undoId` works across service restarts. `operation_undo` uses Codex's inverse account action and blocks changed identities, state, declarations or catalogue versions. It cannot restore external connections or authorizations. Interrupted account apply/undo is uncertain: re-read the native inventory; never automatically retry or treat a pending journal as confirmed. Account plugin settings and updates remain managed by Codex.

## Codex and Claude Code program updates

`agent_updates_check` reads the installed CLI versions and their official release channels. It is independent of skill updates and does not replace files. `agent_update_preview` accepts an exact `agent` (`codex` or `claude`) and prepares a review for that program's detected original installer. Read the installed/available versions, installation path, command, restrictions and warnings. Unknown or ambiguous installer ownership blocks applying the plan; never switch to a different installer to bypass it.

Use `plan_apply` for an agent-update plan only after the user authorizes upgrading that specific CLI. Native package-manager upgrades cannot be undone through Relay and return no undo ID. npm upgrades first prepare the exact release in a temporary directory and verify its executable before changing the native CLI; Codex platform components are required during that check. The service revalidates the reviewed installation/release and rereads the active CLI version after execution. A verified npm Codex receipt with a missing platform component may offer an explicit repair; receipt versions are never presented as working CLI versions. A failed or interrupted upgrade requires a fresh inventory and preview; never retry its consumed plan automatically. Program updates are always explicit, never part of the skill auto-update policy.

## Automatic updates

Automatic updates are off by default. `updates_configure` writes only Relay's policy metadata. Global modes are `off`, `check` (check daily without replacement) and `auto` (safe replacement daily). An exact `installationId` overrides its global default; `inherit` removes that override. Preserve `projectPath` when configuring a project installation. Codex/Claude and Personal/project installation IDs are independent even when their skill names match.

Enable `auto` only after the user authorizes ongoing automatic replacement. The running service checks Personal plus all registered projects, preserving the GUI context, and uses the complete preview/apply workflow internally. It requires a Relay-tracked source and installation baseline, blocks local edits, native plugins, managed installations, symlinks and shared targets, and preserves pinned tracking refs. Source discovery alone never creates update authority or a baseline. Existing untracked skills remain blocked.

`updates_run` runs the saved policy now, across every registered context. It bypasses the daily interval but never overrides `off`. Read `automaticUpdates.lastRun.results` for `blocked`, `error`, `current`, `available` and `updated` outcomes. An updated result includes the exact `undoId` for `operation_undo`; successful undo removes that result's undo affordance. Never retry interrupted update runs automatically; inspect the inventory and journal first.

The scheduler runs only while Relay's GUI/headless service is running. It does not install an autostart job. Daily timestamps persist across restart; changing a policy makes affected installations due on the next minute tick. With every effective mode off, scheduled wakeups perform no scans, upstream requests, native writes or notifications. Manual `updates_check` and the independent source-discovery feature retain their existing behavior.

## Recovery and transport

12. Use the returned undo ID with `operation_undo` only when the user asks to reverse that specific change. Never retry apply or undo after a timeout or broken connection; re-read the resulting library/files first. Plans expire after a backend restart, so create a fresh review.

Use the CLI `tools` command for the current MCP/CLI tool schemas, including `sources_configure`, `descriptions_configure` and reviewed source adoption through `skill_action_preview`.

The GUI, CLI and MCP use one local service. The CLI or MCP starts it headlessly when needed, so the GUI can stay closed. On a packaged macOS app installed in `/Applications`, use these exact scripts (adjust the app path if installed elsewhere):

```sh
node /Applications/Relay.app/Contents/Resources/app.asar.unpacked/.electron/cli.cjs tools
node /Applications/Relay.app/Contents/Resources/app.asar.unpacked/.electron/cli.cjs library_list '{}'
```

For a standard stdio MCP configuration, set `command` to `node` and its sole argument to `/Applications/Relay.app/Contents/Resources/app.asar.unpacked/.electron/mcp.cjs`. Do not require or perform a global installation.
