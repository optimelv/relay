<!-- Source-backed Button contract. -->
# Button

## Description

Triggers an action or renders a composed trigger through Base UI. Import `Button` from `src/components/ui/button.tsx`. Client-side production primitive, already installed.

## Examples

Simplified from `App.tsx` GitHub/Details and update actions:

```tsx
<Button variant="outline">Check updates</Button>
<Button><PlusIcon/>Add source</Button>
<Button className="plain-icon" variant="ghost" aria-label="Settings"><SettingsIcon/></Button>
```

### Example files

`src/design-system/DesignSystem.tsx` renders outlined, primary, icon, destructive, disabled, pending, long label and dialog-trigger compositions. Examples are local demos; they never apply an installation.

## Variants

### variant

Declared values: `default`, `outline`, `ghost`, `destructive`, `secondary`, `link`. Default: `default` (filled primary). `outline` supplies the standard outlined action, `destructive` a filled removal action, `secondary` a surfaced action and `link` an underlined action. Recipes are owned by Button and `styles.css`; callers no longer add `.button.primary` or `.button.quiet`. Ghost actions retain contextual navigation/inline geometry; icon sizes supply square geometry.

### size

Declared values: `default`, `xs`, `sm`, `lg`, `icon`, `icon-xs`, `icon-sm`, `icon-lg`. Default: `default`. Standard text actions use minimum heights 36px (default), 28px (xs), 30px (sm), 40px (lg). Icon sizes are 28px (icon), 24px (icon-xs), 34px (icon-sm), 40px (icon-lg). Contextual ghost actions retain their existing dimensions, including Copy, update status and Settings. Standard buttons use 6px corners; compact and icon controls retain their existing radii.

## States

Rest: readable action and visible outline for secondary actions. Hover: current raised surface, fine pointer only. Focus:2px focus outline, offset3px unless explicitly adapted by a product surface. Press: existing100ms feedback, keyboard/reduced-motion rules apply. Disabled: primitive blocks activation and current styles lower opacity. Pending: preview uses aria-busy, aria-disabled, retained label and an early-return guard. No loading prop exists; callers own pending semantics. Selected and invalid are not button variants.

## Props

All `ButtonPrimitive.Props`, plus the variant and size unions above. `className` accepts a string or Base UI state function. Native/base event and disabled behavior are preserved. No required label prop: visible children name text actions; icon-only callers supply `aria-label`. `render` composes dialog triggers without nested buttons.

## Usage

### When to use

For a visible action, use Button. For URL navigation, use an anchor with the appropriate visual class instead.

### When not to use

Use the existing Toggle/ToggleGroup for agent selection; use native summary for disclosures. A button does not replace a link, checkbox or navigation tree.

### Rules

Choose the visual variant directly; use className for layout and established contextual controls. Keep destructive operations behind the product review flow. Icon-only controls need an accessible name. Pending actions retain a label and prevent repeat requests. These are current design rules; not all legacy callers have been migrated to the pending recipe.

### Content

Short action labels in sentence case. Keep the product's nouns: Add source, Check updates, Details, Remove. Do not change a machine ID or user-provided package name to satisfy copy style.

### Anti-slop

Not applicable: no independent generative comparison was run. The preview reproduces production compositions.

### Limits

Long-label preview is included; exhaustive native minimum-window sizing not measured in this foundation pass. No claim that every size/variant combination is ready.

## Accessibility

Base UI Button owns native button interaction. Enter/Space activate; disabled blocks activation. Icon buttons require aria-label. Dialog preview verifies the existing composition and focus return separately. The preview's pending example uses aria-disabled plus an early return, keeping keyboard focus.

## Tokens

Colors: `--text`, `--secondary`, `--canvas`, `--raised`, `--line`, `--danger`, `--focus`. Geometry: `--button-radius` (6px); other controls retain `--control-radius` (8px). Motion: `--relay-ease-out`. Source: `src/styles.css`.

## Related

Input for text entry; ToggleGroup for a selected agent; DialogTrigger for opening a modal; anchors for GitHub navigation.

Sources: `src/components/ui/button.tsx`, `src/App.tsx`, `src/components/CopyValue.tsx`, `src/styles.css`, `src/design-system/DesignSystem.tsx`.
Navigation trees, folder tiles, project rows and native disclosures retain their structural styles. Links use buttonVariants on an anchor. No service or write workflow was changed.
