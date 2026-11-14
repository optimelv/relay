# Relay design system

Status: foundation v1. This describes Relay's current UI and supplies a development-only preview using its real components. It is not a claim that every production state has passed an audit.

## Source of truth

- `src/styles.css`: semantic colors, typography, geometry, interaction states and motion.
- `src/components/ui`: Base UI/shadcn primitives. Do not install a second primitive system.
- `UI_DESIGN.md`: product layout and behavior decisions. The newest dated decision wins over historical notes.
- `docs/system/button.md`: current Button composition, state and accessibility contract.
- `docs/system/spacing.md`: spacing scale, shared page-toolbar insets and grouping rules.
- `src/design-system/DesignSystem.tsx`: executable examples; no agent service, model requests or native writes.

Run `npm exec vite -- --host 127.0.0.1 --port 5233` and open `http://127.0.0.1:5233/?view=design-system`.
The route exists only in Vite development. Production continues to mount the normal Relay app.

## Foundations

One dark theme. OLED canvas. Geist bundled locally. No decorative eyebrows, dashboard filler or explanatory copy where a control communicates the action. Preserve the current folder artwork.

| Role | CSS token / current value |
| --- | --- |
| Canvas | `--canvas` / `#000000` |
| Default surface | `--surface` / `#101012` |
| Raised surface | `--raised` / `#19191c` |
| Control surface | `--control-surface` / `#151518` |
| Control boundary | `--line` / `#62626e` |
| Quiet content divider | `--line-subtle` / `#222226` |
| Primary text | `--text` / `#efeff2` |
| Supporting text | `--secondary` / `#b1b1bb` |
| Metadata | `--muted` / `#9999a5` |
| Keyboard focus | `--focus` / `#88b3ff` |
| Success / warning / danger | `--success`, `--warning`, `--danger` |
| Standard button radius | `--button-radius` / `6px` |
| Other control radius | `--control-radius` / `8px` |

Token values are documented from source, not duplicated into a new runtime theme. Borders communicate interaction: use `--line` for inputs/actions and `--line-subtle` for passive separation. A status uses an icon or word as well as color. Source-folder colors identify stable repository identity; they never indicate success, warning or freshness.

| Text role | Current contract |
| --- | --- |
| Page title | 30px, weight600, tracking−.02em |
| Library name | 15px, weight550 |
| Reader skill | 14.5px, weight550 |
| Body / action | 14px, tracking0 |
| Description / metadata | 13px |
| Agent badge | 12px, line-height20px |

Paths and names retain their originals. Clamp previews with a route to the complete value. Do not generate descriptions by trimming unknown text into invented meaning.

Spacing uses the shared 4/8/12/16/20/24/28/32px scale. Page toolbars use 24px above, 12px between controls and 12px below, with a 28px page inset (20px in compact layouts). Folder text keeps its existing 5px optical spacing. See [spacing.md](spacing.md) for ownership and nesting rules. Navigation and content scroll independently.

## Component families

| Family | Production source | Preview / coverage |
| --- | --- | --- |
| Actions | `ui/button.tsx`, `.button`, `.plain-icon`, `.sidebar-settings` | Outlined, primary, destructive, icon, disabled, pending, keyboard focus and long label |
| Form fields | `ui/input.tsx`, `ui/select.tsx`, `ui/checkbox.tsx` | Input rest/disabled/invalid and checkbox rest/checked/disabled; Select still needs a state matrix |
| Overlay | `ui/dialog.tsx` | Open/close and focus return; install/review variants remain product flow checks |
| Typography | semantic headings, paragraphs, metadata and code in `styles.css` | Actual type-role specimens; no new text wrapper required |
| Identity | `AgentTags`, `FolderObject`, `library-color.ts` | Agent tags and folder material; source-color algorithm tested separately |
| Navigation | `AgentLibraryTree`, `ResizableSidebar` | Product-owned behavior; not duplicated in the preview |
| Skill content | `SkillList`, `LibraryBrowser` | Product-owned grouped/disclosure reader; existing workflow evidence applies only to tested states |
| Feedback | `BusyIndicator`, `ErrorDisclosure`, native status rows | Spinner in action preview; error/stale/undo matrices pending |

## Button direction

Outlined is the standard secondary action. A filled button is reserved for the primary action in that area. Ghost controls are for quiet navigation or icon actions. Destructive styling is reserved for actual removal and does not replace the preview/apply/undo requirement.

Use the real Button primitive with `variant="outline"`, default filled primary, or `variant="destructive"`. Variant recipes are shared by production and preview. Use `buttonVariants` for styled native links. Ghost actions preserve established contextual geometry. Standard action corners are 6px; search, selects, switch, icons, compact actions and surfaces keep their existing radii.

## Motion

Use short transform/opacity transitions with the existing `--relay-ease-out` and `--relay-ease-drawer`. Press100ms, release140ms, disclosure chevrons140ms, reader180–220ms, Settings enter240ms/exit140ms. No animated dimensions, shadow or blur. Hover requires fine-pointer support. Keyboard navigation is immediate; reduced-motion disables movement. Resizing follows the pointer without interpolation.

Folder hover uses independent paper transforms (180–200ms), a bottom-hinged front (180ms) and a 2px lift (160ms); press feedback is 100ms. Resting folder artwork, source colors and text geometry stay fixed. Only fine-pointer hover animates, and keyboard/reduced-motion paths stay immediate. No hover delays, continuous motion, animated shadows or runtime motion dependency. Opening starts the existing reader transition immediately. Returning restores the library grid's scroll position and focus; filter/agent changes must not inherit another grid's scroll position.

## Known gaps and next migration boundary

1. Button variants now own standard action recipes. Contextual ghost controls and structural navigation deliberately retain their own geometry; do not apply standard dimensions to tree rows or folder tiles.
2. `styles.css` has historical overrides and repeated raw values. Token coverage is partial. No zero-drift or zero-raw-value claim.
3. Text and control contrast must be measured against their actual adjacent surfaces. Swatches alone are not an accessibility certification.
4. Preview input/checkbox recipes mirror existing settings styles. These scoped demo recipes must not silently become a second production control implementation.
5. Full focus-return, error/loading, Select, tooltip and native-window matrices still need dedicated captures before broad migration.

No new runtime dependency, external component code or license was added for this foundation.

## Foundation verification

Build/typecheck passed. Browser checks covered keyboard focus, disabled state, checkbox interaction, dialog Enter/Escape and return focus. The pending example kept its label and measured148.9296875px both before and during loading after fixing its icon slot. Measured contrast pairs: text/canvas18.30:1, secondary/surface8.94:1, muted/control6.47:1, control border/control3.03:1. These are specific pairs, not an exhaustive accessibility audit. Evidence is in `artifacts/design-system-2026-10-27/`.

The existing Base UI/shadcn API was checked against the official [Button](https://ui.shadcn.com/docs/components/base/button), [Input](https://ui.shadcn.com/docs/components/base/input) and [Checkbox](https://ui.shadcn.com/docs/components/base/checkbox) documentation; no upstream component was installed or overwritten.
