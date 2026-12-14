# Spacing

Relay uses space to separate groups before adding borders or explanatory text. These rules extend the existing dark UI; typography, corner radii and folder artwork keep their established contracts.

## Scale

| Token | Value | Typical role |
| --- | --- | --- |
| `--space-1` | 4px | Small optical separation |
| `--space-2` | 8px | Icon and label, related metadata |
| `--space-3` | 12px | Adjacent controls |
| `--space-4` | 16px | Card inset |
| `--space-5` | 20px | Compact page inset, content interior |
| `--space-6` | 24px | Between major groups |
| `--space-7` | 28px | Standard page inset |
| `--space-8` | 32px | Folder-grid row gap |

`src/styles.css` owns the values. Use semantic aliases for repeated layout patterns. Do not copy the numbers into each screen. Existing 5px folder-caption spacing and component-specific optical adjustments are intentional; this is not a blanket legacy-spacing migration.

## Page toolbar

The filter/action row below a page header is a distinct group. Skills and topic views use this recipe:

| Semantic token | Value | Measured from |
| --- | --- | --- |
| `--toolbar-space-before` | 24px | Header divider to top of controls |
| `--toolbar-control-gap` | 12px | Border to border between adjacent controls; also row gap on wrap |
| `--toolbar-space-after` | 12px | Bottom of controls to end of toolbar |
| `--workspace-inset` | 28px; 20px at compact widths | Page edge to toolbar content |

The toolbar owns these outer insets. Do not add `margin-top` to its individual buttons or overwrite its padding per screen. Keep related controls aligned at their center; let long rows wrap using the same gap. Preserve each control's existing height and radius.

The next content region owns its own internal padding, such as space around folder hit areas. Do not add another toolbar margin there. Reading views without a filter row do not reserve an empty toolbar. The header title, filters, lists and scan footer share the workspace inset. Check updates is the primary action in the Updates header. Search takes a second row only when the workspace is too narrow. The header and footer sit outside the scrolling content. In nested library views, Back sits above the title on the same content edge. Skeleton placeholder geometry can differ from interactive controls, while keeping the same page alignment.

For new groups, leave at least twice the within-group gap between unrelated groups. Prefer shared alignment edges and logical `padding-inline`/`margin-block` properties over per-element offsets. Use a smaller screen-specific gap only after verifying a real fit problem.

## Preview and verification

The Spacing section at `?view=design-system` uses the real `.filters`, Select and Button recipes with a header divider and folder content. It is a local preview without agent calls. Check the production Skills/topic view, All libraries and Updates after changing the tokens; measure the gap from the actual divider to the first control, and verify wrapped rows and keyboard focus at a compact width.

The agent footer reserves a shared column for Update and Repair. Wide rows right-align versions with an 8px gap to the button. In narrow sidebars, the version sits under the agent name so the action stays visible.
