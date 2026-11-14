## Design-system foundation (2026-10-27)

`docs/system/README.md` is the central source-backed foundation index; `docs/system/button.md` records the current action/control contract. The development-only preview at `?view=design-system` uses existing production components without connecting to agents. It is excluded from production builds. This phase documents the approved outlined-button/OLED/Geist direction; it does not claim that legacy page overrides or every component state have been consolidated.

## Scoped search, collapsible tasks and installation details (2026-10-25)

The reader owns its search query; typing filters its members without closing the library. Clearing restores all members. Command/Ctrl+K returns to global search and focuses its input. Opening a library from global results retains all members, with direct skill targets focused and expanded.

Task sections are native keyboard-operable disclosures. Existing sections retain collapse state during filtering; a new search or direct skill target opens its matching section. Chevron motion uses140ms transform and respects keyboard/reduced-motion suppression. Closed groups use12px separation.

Expanded skills show each native installation with agent, Personal/project/Plugin/Built-in context, Enabled/Disabled/Not confirmed, plus a copyable path. Card summary badges remain compact; no installation or stale status is inferred from another copy.

## Automatic task sections inside libraries (2026-10-25)

The reader groups skills by their first learned task tag. Section labels come from classification data, including newly generated task tags, never skill/repository name mappings. Each unique skill is shown once. The latest available installation classification wins; content-based skillOrganization is the fallback until classification exists. Explicit uncertainty stays Other skills. Larger groups come first, Other skills last. Filtering and direct-skill search targets keep their original identities and details.

The existing organization pipeline queues newly discovered/changed descriptions when an agent provider is enabled. No new model call or backend change was introduced for rendering task sections.

## Skill reader and source access (2026-10-25)

Opened libraries use a two-column skill grid on desktop and one column when workspace width falls below650px. Each disclosure shows the exact skill name, a purpose preview of up to two lines and agent tags. Enabled is implicit; Off, Unknown and Mixed remain visible, with full per-agent counts in accessible names and tooltips. Full descriptions and classification tags stay inside the disclosure. Unknown descriptions are not invented.

The reader header exposes GitHub beside Details when a known package source or a unique installation repository is available. A skill disclosure also exposes its confirmed repository. Links accept credential-free HTTPS GitHub URLs only. Sources are never guessed from names or source candidates; built-ins and account plugins can legitimately have no public repository. Existing native external-link handling opens the standard browser. No source discovery or backend behavior changed.

## Library tile alignment (2026-10-25)

Library names, counts and agent tags share the left edge. Names occupy up to two lines within the folder width; counts and agent tags follow with 5px gaps instead of reserving blank title lines. Status is a compact icon on the folder, with its meaning retained in the tooltip and accessible button name. Folder artwork and source colors are unchanged.

## Layout under sidebar resizing (2026-10-25)

The folder grid responds to workspace container width rather than window width:5 columns at1000px+,4 below1000,3 below800,2 below600. This prevents wide sidebars from squeezing folder art into smaller tiles. Settings and navigation icons share an inset edge. Height-aware density protects Collections, Projects and the independent tree at the native minimum720x560 window size. No resize interpolation or animated grid dimensions.

## Source colors and adjustable sidebar (2026-10-25)

Topics retain semantic category colors. Libraries use one deterministic12-color source palette across topics, agents and tree leaves. URLs normalize repository transport, GitHub paths/case and.git suffixes; unnamed local sources fall back to stable package identity. No repo-name allowlist, network lookup or list-position assignment. Tabs are brighter than the restrained folder face. A finite palette may repeat; names remain the identifier.

Sidebar default260px; drag or keyboard between220–360px. Double-click resets to260px; Arrow keys step8px, Shift24px, Home/End set bounds. Width persists locally. At narrow widths the displayed maximum preserves480px of workspace without overwriting the preferred width. The sidebar owns resizing state so App and catalogue children do not rerender for each pointer movement. Resize follows the pointer immediately; no interpolation.

## Agent settings and motion (2026-10-25)

Visible agents is a saved local view preference. The scope switch, catalogue, integrations, marketplace list, update counts and CLI footer derive from that selection. All means all visible agents. One agent must remain selected. This preference does not uninstall agents, modify native configuration, or change global background-update policies.

Controls share an8px radius and neutral surface. Settings actions/selects use38px heights and sections share a single alignment edge. Settings uses a24px title rather than inheriting the section-heading size.

Motion: pointer folder-to-reader entrance180ms opacity/220ms translation8px, topic children160ms opacity, Settings240ms scale.97 to1 with140ms exit, folder paper lift/face tilt180ms on fine-pointer hover. No animated shadows, blur or layout dimensions. Existing reduced-motion and keyboard overrides remain. No artificial loading delays.

## Current navigation refinement (2026-10-25)

A single Base UI ToggleGroup chooses All, Codex or Claude. The independently scrolling tree contains scoped topics and library leaves, without duplicate agent branches. Children indent a full level (21px between text edges). Start with topic folders; All libraries exposes the complete catalogue. Projects stay above the tree and Collections below.

The pinned sidebar footer contains native agent versions, reviewed update actions and Settings. Settings uses the existing Base UI dialog and existing organization/update/source-lookup controls; it does not change their consent or native write authority. Agent tags replace prose separators on folders, reader headers and update rows. The Codex green-neutral and Claude clay accents distinguish agents without coloring the content surface. OLED and Geist remain.

Chrome has restrained tonal depth and a small Settings surface, following Apple's separation of navigation from content. This is CSS styling, not native AppKit Liquid Glass or behind-window vibrancy. No backdrop blur or shadow is animated. Chevron rotation uses a 160ms transform under no-preference; existing keyboard and reduced-motion overrides remain.

This section supersedes the earlier agent-branch and Updates-settings placement below.

# Current UI direction (25 October 2026)

The production UI is dark only. OLED canvas, Geist, Base UI primitives and the current folder artwork remain. `design-prototypes/relay-clean` is a visual reference only; none of its mock application code is merged. This section supersedes historical descriptions below.

Projects sit above a persistent All libraries → agents/topics → libraries navigation tree, with collections below. The tree has its own scroll area, separate disclosure buttons, arrow/Home/End keyboard navigation, active-path expansion and aria-current. Agent/topic selection is the library scope; no parallel agent scope selector is shown.

One topbar owns Back, the 30px page/library title, one 13px metadata line, search and Add source. Reader Details opens the existing inspector. The reader does not repeat its source or scope below the title. Library folders show a 15px name and one 13px metadata line; source/provenance/path/revision live in inspector Details. Reader skill names are14.5px and purpose previews13px; body14px, no decorative uppercase kickers.

Inspector content is title, meaningful description, Installed for, collapsed Details and reviewed Remove actions. Agent installation controls remain expandable; the duplicate skill catalogue and diagnostic status summaries are removed. Concrete stale/read failures retain a compact actionable refresh; a routine unknown-visibility caveat is not a permanent banner. Update actions, provider consent, automatic-update policy, review/apply/undo and native write authority are preserved.

At1440px the library grid has five columns. At720px the sidebar remains200px with visible project context and a separately scrollable tree; two folder columns and a wrapping topbar keep actions reachable. New navigation icons use the existing Lucide-derived SVG set, retaining the Relay folder icon. CSS transform/opacity motion remains short and respects reduced motion and keyboard input.

---

## Historical design notes

# Relay UI design

Relay is a desktop library for real agent configuration. The UI is deliberately quiet: source, scope, availability and pending changes carry more visual weight than generic product copy. Skills opens with a grid of tactile topic folders and one global search. Opening a topic reveals its libraries; opening a library reveals the skill reader. No library is selected automatically. Breadcrumbs and Back retain the current browsing context; Manage library opens the existing inspector for configuration. Apps and agent tools have a separate Integrations view.

Copy and hierarchy follow [Jakub Krehel's Less is more, more or less](https://jakub.kr/writing/less-is-more): every visible element must help understanding or a concrete action. Do not add decorative eyebrow text, repeated result summaries or duplicate navigation. Topic folders show a name and count; task tags belong in the filter. Library folders show a name, skill count and compact provenance. Skill details stay behind their disclosure. The accessible page heading announces context without repeating the visible navigation. The inspector starts with the package name, with no category eyebrow; its blank native drag header retains the close button. Preserve provenance, availability, stale-state warnings, review details and accessible names when simplifying.

## System

- **Palette:** OLED black (`#000000`) is the default, with stepped charcoal layers for navigation, work surface, and inspector. A saved light mode retains warm paper (`#f6f3ed`) and archive grey (`#eeeae1`). Folder tints follow the current topic; All libraries uses each package’s primary topic. Unsorted uses neutral grey. The topic is always named in text, never communicated by colour alone. Topic colours are controlled object hues, including teal for workflow and plum for media, without coloured surfaces or glow. The only strong action contrast is the inverted primary action.
- **Type:** Locally bundled Geist Variable uses neutral (`0`) tracking for body, controls, and folder metadata. Folder names are 14px, ordinary controls and descriptions 13–14px, and supporting labels 12px; ui-monospace is reserved for literal source/path/skill data. The brand and 24–28px application titles use `-.02em`; body and controls keep `0` tracking. No 100px+ display tier exists in the application. Labels are sentence case and actions start with verbs.
- **Shape:** 5–8px radii, hairline borders, shallow shadows only for temporary surfaces. No permanent bordered selection cards or decorative surface gradients. Folder artwork may use restrained material shading and layered paper; the surrounding surface remains plain.
- **Motion:** folder-object lift is limited to 3px on fine pointers (140ms); it never runs when packages refresh or filters change. The inspector overlays the stable folder grid and enters/exits from 20px in 180–220ms; modal reviews scale from `.985`, and the installation drawer uses the same 20px edge direction. A selected folder lifts its paper 4px and tilts its face 8 degrees in 140ms on fine pointers. Disclosure arrows turn and revealed contents fade in 120ms. All transient surfaces retain Base UI presence through exit, and their closing content becomes inert. Base UI supplies the short-lived starting/ending state attributes for overlay and surface entry. Entry motion is CSS-driven and uses only `transform` and `opacity`; no `will-change` is set because no layer-promotion fault has been measured. Reduced motion keeps state changes immediate. Theme changes switch the shared surface tokens immediately; no per-frame CSS variable, scroll listener, stagger, bounce, shadow, blur or layout animation is used.
- **Access:** official shadcn Base UI Button, Dialog, Input, Checkbox and Select primitives are used for the review and input paths; controls retain labelled inputs, labelled icon buttons, recoverable errors and undo feedback. Select menus are keyboard navigable, use 44px option targets and sit above review/install dialogs. Review errors stay inside the active dialog and controls stop accepting changes while a plan applies.
- **Scroll model:** the desktop shell is fixed to the viewport, including during focus-driven scrolling. The brand and agent-version footer stay fixed; only the navigation between them scrolls. The folder workspace, skill reader and inspector retain their own scroll contexts. The source column and persistent topic strip are removed; only the active navigation level is shown. Folder grids reflow at narrower widths. The mobile bottom navigation stays fixed while the workspace scrolls.

## Primary paths

1. Scan Codex and Claude Code → choose a topic/source folder → read skill descriptions in the main workspace → Manage library → review update, mode, or removal → apply an adapter-provided plan.
2. Add a public GitHub package → choose agent and target → inspect discovered skills, conflicts, source revision and destinations → apply selected plan.
3. Choose project context → inspect Codex and Claude availability in the package inspector → alter project-local Claude visibility only through a review plan.

## Logo

`assets/relay-mark.svg` is original vector artwork: an open skill-library folder whose face resolves into a compact Relay “R”. The monochrome silhouette and cut-out R remain legible at navigation size, with theme-specific contrast. `assets/brand/relay-mark-light.svg` and `assets/brand/relay-mark-dark.svg` are contrast-matched variants for theme-aware delivery. For future iterations, prototype in [Penpot](https://penpot.app/) (free/open-source) or refine paths in [Inkscape](https://inkscape.org/) (free/open-source); both preserve vector ownership and avoid account/payment dependencies.

## Inspector and review hierarchy

- The inspector separates package identity, source, agent availability, skills and collection. Update state is neutral until checked. Availability summaries count native plugin ownership separately from bundled skill files, report enabled and unknown owner states from the adapter, and retain per-skill on/off/unknown states. An unknown value never appears as enabled. Zero-skill native packages are labelled Plugin, with No bundled skills in the inspector. Native plugin titles use their exact name segment; the complete native identity stays under Source. Multi-skill packages do not reuse the first child skill’s description as a package description; single-skill and Codex-managed descriptions remain visible.
- Each agent disclosure contains its installation sources. Expanding a source exposes its full path, any read-only reason and the existing review actions. Individual skill names remain visible in a compact list, with agent availability alongside them.
- Installation uses a labelled repository field and agent/destination choices, followed by service-generated review. Reviews separate destination facts, warnings, selected skills and expandable file changes; destructive apply actions are visually distinct. Existing MIT diff algorithms from ai-skills-manager remain in use.
- Desktop navigation and the active workspace keep independent scroll contexts. At narrow widths, folder grids reflow and the inspector fills the viewport. Search and agent filtering remain available.

## Loading and focus

Initial skeleton cards reserve the same title/source/metadata geometry as real cards. Refresh and project changes retain the existing shelf, mark it busy, disable stale selection and name the requested context. Context changes commit after success. Filtering out a selected package closes its inspector and does not restore it when filters clear. Package changes reset inspector scroll and disclosure state. Reviews return focus to the initiating control, with explicit Add from GitHub and Create collection return targets. Cancelling installation does not trigger a redundant library scan.

## Review and recovery details

Long package titles use a smaller 24px inspector tier with a full-name disclosure. Descriptions use a three-line preview; security warnings and required installation documents remain fully readable. Paths use a compact middle representation with selectable full text and an exact-copy button. Revision previews use seven characters. Folder and supporting counts use the same locale formatting.

An error belongs to the active review, installation drawer, collection dialog or inspector. Full diagnostics stay available behind Details. Passive scans keep their own error state and cannot erase an operation diagnostic. Failed account and CLI reviews stop accepting Apply; recovery requires a fresh review. Required native installation disclosures are completed through Codex, with Relay's mutation blocked. Unknown enablement remains Unknown until an explicit mode is chosen.

The spinner reserves its geometry immediately and reveals its graphic after 150ms; operation state, controls and announcements update immediately. Keyboard transitions override open-state selector specificity, and reduced motion disables movement. The inspector reserves 72px above scroll targets for its fixed header. Empty library, empty collection, filtered no-result and no-update states each give a suitable next action.

Codex account inventory failures retain the last confirmed account folders and marketplaces. The account banner, folder badge and inspector explicitly identify that older observation; dates use its confirmation timestamp, never the latest scan timestamp. Current enablement is Unknown and installation actions remain disabled until a fresh account inventory confirms the state. Marketplace counts are labelled last known. A confirmed empty inventory removes the older account entries. Local installations remain available.

Account reviews place a required-disclosure blocker immediately below the action title, with separate installation and removal wording. Routine account-policy and version/undo details remain available in a neutral disclosure; native hook/app/server/task capability risks remain visible warnings. Inspector summaries distinguish enabled plugins from individual skill availability, and ordinary account-managed guidance is neutral while stale state and blocked changes retain warning emphasis.


## Find and manage skills (2026-10-21)

- Discover uses the same bounded skills.sh search as CLI/MCP. Search runs on explicit submission; results disclose the repository and are discovery hints, not compatibility or safety endorsements.
- Opening a result reuses the native preview/apply/undo path. Preselect only a unique matching directory (or unique exact name); conflicts and ambiguity leave the selection empty. A result already in the library can still be reviewed for another agent.
- Library search includes full individual descriptions. The reader and inspector show short purpose previews, derived locally from the author's description and capped at 100 characters. Remove activation boilerplate and process detail; never substitute a generic topic description or infer capabilities from a skill name. The main reader omits the redundant generated library summary. Expanding a skill reveals the original description and native paths without repeating its short preview. Identical originals across agents appear once; distinct native paths and availability remain separate. Exact names, including namespaces, identify skills in details and tooltips; the reader label may omit a repeated namespace. One-owner installation controls in Manage library start expanded.
- Main chrome is 60px high, reader titles 23px and the content gutter 28px. Topic and source objects scale the original 116×86px folder. Topic folders occupy the entry view; descriptions appear after a library is opened.
- Source/package availability caveats stay visible without an alert surface when there is no actionable failure. Stale or unavailable account authority retains its dedicated warning and mutation guard.
- New result and description reveals use short opacity transitions; loading uses stationary placeholders. No animated layout dimensions or new animation dependencies.


## Task-based library (2026-10-21)

- Skills opens on Design & frontend, Code & quality, Research & knowledge, Writing & documents, Business & data, Agents & workflow and Media & audio. Only nonempty topics appear; Unsorted retains libraries without a recognized task. All libraries and task/name/source search remain available.
- Topic matching is local and deterministic. It prefers each distinct skill’s name and leading task description, suppresses exclusions, and uses later positive trigger clauses only as fallback. Declared package descriptions can explain otherwise opaque members. Duplicate-agent metadata keeps a useful description when another installation has none. Package topics follow the share of matching skills, with at most two topics per library. Author and repository allowlists are not used. Broader vocabulary and non-English descriptions may remain Unsorted; no model or hosted classification API is required.
- Plugins are packaging, not a skill type. A plugin with discovered skill files remains in Skills. Native tools without skill files appear in Integrations. Account entries with unavailable local contents appear separately under Account apps as Contents unknown; zero discovered skills is not proof that a remote package contains none. Built-in skill files remain visible.
- Presentation metadata is derived in the shared service and returned through library_list to both MCP and CLI. It is not installation provenance, enablement, compatibility or an update baseline. Native files, package IDs, review/apply/undo and source verification retain their existing owners.
- Opening a topic shows matching library folders; opening a library shows its reader. Global task/name/source search bypasses topic browsing and clears the topic/tag scope; Back from a result retains the search query and agent filter. All relevant task tags remain available through the filter, with library counts that respect search, agent and topic. Multiword search ignores word order, accents and hyphen/underscore separators, but must match one metadata record or individual skill; unrelated child descriptions cannot combine into a match. Single-word prefixes support typing. Matching skill actions open the exact expanded member in the reader. Author/source-only queries retain the full member list. Verified/resolved GitHub source URLs are accessible in the reader; unresolved sources are never guessed from a name. Updates still require the native installer or a trustworthy installation record.
- Discovery shows catalogue install counts only when returned by the existing skills.sh search. These are catalogue installs, not user counts, ratings, safety or compatibility evidence.
- The interface uses English, ordinary labels and flat navigation. Topics and task filters replace marketing slogans and decorative list markers. Source changes reset reader scroll and focus its heading; direct member actions focus the expanded summary. Editing the global query clears that target without stealing input focus. Manage library closes back to its initiating button. Reduced motion and keyboard use skip the short opacity reveal.

Research and source-selection limits are recorded in [UI_SOURCE_COVERAGE_2026-10-21.md](UI_SOURCE_COVERAGE_2026-10-21.md) and [LIBRARY_READER_RESEARCH_2026-10-21.md](LIBRARY_READER_RESEARCH_2026-10-21.md).


## Folder overview (2026-10-24)

- The default Skills view is the topic folder grid. It does not render an arbitrary first library or a second search box. All libraries remains an explicit entry point.
- Topic and library tiles use original layered folder artwork with semantic tints, visible paper and controlled edge highlights. The supplied folder reference, Affect UI side-folder and useLayouts confidential-folder informed the material treatment; their code, long motion sequences and pointer-follow effects were not imported.
- Library navigation, global search, empty results and detail management retain their existing data and safety semantics. A compact visual hierarchy must never turn unknown or stale availability into an enabled state.
- Disclosures use outlined chevrons from the installed Lucide family, not filled browser markers. Keyboard focus and reduced-motion states remain immediate.
- The reader shows the concise skill name and purpose first. Full names, original descriptions, tags, agent states and copyable paths remain accessible in details.

## Agent navigation and updates (2026-10-24)

- Skills retains the topic overview. Codex and Claude Code are persistent sidebar branches with expandable topics and library leaves. Counts refer to libraries with skill files for that agent; they do not imply enablement. Integrations remain separate.
- Selecting an agent keeps search, topic counts and the reader scoped to that agent. The breadcrumb exposes that scope. Skills or the brand returns to the global overview; Back walks from library to topic to agent. Sidebar disclosure and navigation are distinct keyboard-accessible buttons.
- Updates is an action list, not folder browsing. Available updates and local changes have separate sections. Review update acts on one native installation through the existing preview/apply/undo flow. Package source matches never substitute for installation provenance. Unsupported, account-managed, stale and read-only rows expose their reason. The sidebar badge counts available packages only, not local changes.
- The scan status is outside the content scroller, pinned to the bottom on every page. The sidebar remains independently scrollable with native agent versions at its bottom.
- Main navigation stays above the scrolling folder tree, so expanded branches cannot push Updates out of reach. Automatic update settings follow the actionable update list.
- The configured shadcn registry's `sidebar-11` file-tree example was inspected for nested disclosure, folder icons and breadcrumbs. Relay reuses its existing buttons and Lucide icons; no block code, dependency or theme replacement was imported.

## Compact Updates (2026-10-24)

- Available updates show one package row, agent scope and installation count. The available count matches the sidebar badge; local changes have their own count in a collapsed secondary section.
- A single eligible installation has a visible Review update button. Multiple eligible installations use Review updates to reveal explicit per-installation review buttons. Nothing applies or updates in bulk; every mutation retains the shared preview/apply/undo path.
- Installation names, full copyable paths, revisions and safety reasons remain behind the row's labelled details toggle. Agent-managed or otherwise blocked packages open the library review. Local-edit protection remains explicit in expanded details and in the service review.
- Automatic updates use one compact setting row. Scheduling and preservation guidance and per-installation override counts are available under How it works; previous results and undo remain under Last run.
- Library filters and the reader share the 28px main gutter with the topbar and Updates. Navigation and theme controls use the existing Lucide icon family. OLED tokens, Geist, folder artwork and independent scroll regions remain unchanged.
- Update sections and agent filters use each native installation's confirmed update state. A package with both an available owner and an edited owner appears in both sections with the corresponding owners only. Current and unknown owners do not inherit another owner's update action. Legacy snapshots without an installation state retain the package-state fallback.


## Focused library reader and recovery (2026-10-25)

- Opening a library removes the global filter toolbar from the reader. Breadcrumbs retain the browsing/search context. The topbar Search skills button and Cmd/Ctrl+K restore the previous query and focus its search field. Shorter reader spacing keeps three complete sample skill rows visible at the 720 × 560 native minimum.
- Non-retryable native skill-visibility notes name and count affected libraries, with direct inspection and agent labels. They do not offer an unhelpful generic refresh. Unrelated global visibility notes are omitted from a reader with confirmed skill availability; actionable scan errors and stale-account warnings remain.
- Source-review failures distinguish known invalid GitHub addresses, connection failures and unavailable repositories. Address errors identify the field and are associated with the visible explanation; editing the address clears stale field errors. Raw diagnostics remain copyable. The review button retains its label while loading.
- Integration rows show a supported purpose or explicitly missing description, alongside their actual installed agent. Generic packaging sentences are not presented as purposes.
- The narrow Updates policy section uses the same 28px content gutter as the available and locally changed sections. Discover avoids redundant introductory and empty-result headings.


## Folder motion (2026-11-02)

- Keep Relay's original folder artwork and stable source colors. Hover separates all three paper layers and tilts the front from its bottom edge; the text and tile bounds stay fixed.
- Use interruptible transform transitions, 160–200ms for hover and 100ms for press, with existing easing tokens. No mouse tracking, blur, shadow animation or added motion library.
- Folder activation opens its content immediately; the existing 180–220ms reader transition bridges the change. Back restores grid position and focus without smooth scrolling. Keyboard and reduced-motion navigation remain immediate.
- Rare UI's folder was an interaction reference only. No Rare UI source, assets or dependencies were copied.
