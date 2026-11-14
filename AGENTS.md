# Relay project instructions

Relay is a free MIT desktop hub for Codex and Claude Code. Keep agent files at their native locations; every write goes through the shared service's preview/apply/undo workflow.

## Delegation

Use GPT-6.1 Sol as the default subagent model. Choose medium for bounded routine work, high for work requiring judgement, and max when the complexity justifies it. Reserve Astra for a targeted independent opinion on important product or technical decisions; do not use it for routine audits, source inventories or mechanical edits. Use a classifier only when classification itself adds value.

## UI components and sources

- Read `docs/system/README.md` for the current design-system foundation and `docs/system/button.md` for action/control contracts before UI changes. The foundation preview is development-only; its coverage gaps are explicit and are not permission to replace the production preset.

- Before selecting new UI components, read `ui-sources.json` and `UI_DESIGN.md`. `components.json` contains the verified shadcn registry namespaces available to the CLI and MCP. `COMPONENT_LIBRARY_AUDIT.md` explains the source and licence checks.
- Reuse `src/components/ui` first. For new patterns, search the configured registries with shadcn MCP or `npx shadcn@latest search`, then inspect the individual item, its dependencies and licence before adding it.
- Source availability is not blanket permission to install an entire library. Add only components needed by the requested flow; record copied code's licence and origin in `THIRD_PARTY_NOTICES.md`. Paid, restricted and unknown-licence entries are references until their concrete item is verified.
- Preserve the existing Base UI primitives, Geist, folder view, OLED default and independent sidebar scrolling. `src/styles.css` owns the current visual system; an imported item's Tailwind utilities or foundation tokens may require adaptation. Do not replace the preset or global theme implicitly.
- Use the installed shadcn and Emil Kowalski skills where relevant, including `animation-performance` for motion. Prefer short transform/opacity transitions, fine-pointer-only hover and reduced-motion support.

## Verification

- `npm run typecheck` checks types; `npm run build` builds the UI and Electron bundles.
- Run `npm test` for non-trivial service changes. Native smoke scripts write only to their isolated fixtures.
- Verify changed UI in a browser or the packaged app. Identify fixture data explicitly and distinguish code/build checks from live interaction checks.
- `npm run package` produces the unsigned local Apple Silicon app. Project component-source configuration is development tooling, not a new runtime dependency or an end-user component catalogue.

## Local workspace

Keep development files and build outputs in a local checkout outside cloud-synced folders. Open that checkout directly in Codex. Use the installed Relay app as the MCP entry point.
