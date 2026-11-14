# Relay library reader: research and decisions

21 October 2026. This follow-up replaces the earlier cosmetic reduction with a change to the browsing workflow. Three GPT-6.1 Sol high agents separately reviewed the library experience, component sources and competitor evidence; a fourth reviewed the implementation. No Astra review was needed for this bounded iteration.

## Research coverage

[UI_SOURCE_COVERAGE_2026-10-21.md](UI_SOURCE_COVERAGE_2026-10-21.md) records all 30 entries in the project's component-source catalogue and eight inspiration/article sources, including exact pages and access/licence limits. Every catalogue entry received an official-page request. That is not a rendered, interactive review of every component. Several sites provided only catalogue metadata or JavaScript shells. The parent agent additionally opened and visually inspected Cult UI's Prompt Library and its picker in the browser; that is not a full demo acceptance test.

Concrete references that affected the implementation:

| Source | Useful principle | Relay implementation |
| --- | --- | --- |
| [DesignEng Component Index](https://www.designeng.tools/components) | Start with what someone wants to do, then expose relevant sources. | Small persistent topic folders narrow the source navigator without hiding the contents behind another landing screen. |
| [Cult Prompt Library](https://www.cult-ui.com/docs/components/prompt-library) | Selected contents deserve the main workspace. | Source folders on the left, actual skill descriptions on the right; management is a secondary action. |
| [shadcn Base Item](https://ui.shadcn.com/docs/components/base/item) | Title, supporting description and action can form a quiet readable row. | Existing Base UI primitives and native details/summary; no extra card or foundation layer. |
| [BoardUI Tree View](https://www.boardui.com/components/tree-view), [Xevrion Tree View](https://lab.xevrion.dev/lab/tree-view) | Keep hierarchy and selection explicit. | Exact source identity and current folder remain visible while reading. These demos' keyboard behavior was documented, not independently tested. |
| [Linear search](https://linear.app/docs/search) | Return the object someone is looking for with its context. | Matching skill actions open the exact expanded member in its library. |
| [Jakub Krehel: Less is more](https://jakub.kr/writing/less-is-more) | Remove elements that do not help the current decision. | No eyebrow, repeated Skills heading, permanent status dashboard, second view switch or decorative chip collection. |

Komo UI returned a hosting-activation placeholder. OpenDesign's official page reports its 2023 shutdown. Refero's extended results require login; Built by Designers exposed a shell. No visual quality claim is made for inaccessible examples. PanelUI now documents browser components, correcting the older native-only assessment. Kobra's docs are accessible, but its source-publication terms do not establish permissive redistribution rights.

## Competitor feedback and what it establishes

| Primary evidence | Status found in this review | Decision |
| --- | --- | --- |
| Skills Manager [#450](https://github.com/xingkongliang/skills-manager/issues/450), [#508](https://github.com/xingkongliang/skills-manager/issues/508) | Open reports describe losing library context among many loosely listed skills. They are specific reports, not proof of all users' preferences. | Preserve source groupings alongside task grouping, with readable individual contents. |
| [#530](https://github.com/xingkongliang/skills-manager/issues/530#issuecomment-6250357765) | Closed discussion endorses source-derived collapsible groups; closure is not proof the proposed grouping shipped. The maintainer separates grouping from deletion. | Groups are presentation metadata. Native installation identity continues to govern writes. |
| [#507](https://github.com/xingkongliang/skills-manager/issues/507), [#561](https://github.com/xingkongliang/skills-manager/issues/561), [#542](https://github.com/xingkongliang/skills-manager/issues/542) | Maintainer comments report update/Added-chip fixes in 1.42.1. | Do not advertise already-fixed competitor bugs as Relay's exclusive advantage. |
| [#550](https://github.com/xingkongliang/skills-manager/issues/550) | Enablement confusion is closed with explanation; an improved interaction is not independently proven. | Say enabled, disabled or unknown per agent. Installed does not mean used. |
| [#590](https://github.com/xingkongliang/skills-manager/issues/590) | Open discussion distinguishes local-source currency from remote currency and rejects automatically converting local installs to Git because of overwrite risk. | Never derive update authority from a topic or guessed repository. |
| [#582](https://github.com/xingkongliang/skills-manager/issues/582) | Open report of comparison failure appearing as an available update; not reproduced by us. | Preserve truthful failed/unknown checks and existing review guards. |
| [#594](https://github.com/xingkongliang/skills-manager/issues/594) | Closed after upstream Taste Skill paths moved; maintainer reports clearer errors in 1.43. The reported removal was not independently reproduced. | Treat upstream layout changes as a diagnostic case, not a reason to silently remap ownership. |
| [SkillIndex](https://github.com/arjitj2/skillindex) source reviewed by the research agent | Its UI uses “Currently used” for enabled entries. Its central-store model differs from Relay's native ownership. | Do not copy usage wording or centralize the user's native files. |
| [TasteCode](https://github.com/Leonxlnx/tastecode) | Apache-2.0 source supplies useful provider/scope/stale-state examples. | Borrow state distinctions as ideas; preserve Relay's shared service and existing adapters. |
| [tddworks SkillsManager](https://github.com/tddworks/SkillsManager) | README claims MIT, but this review did not locate a licence file or conclusive GitHub licence metadata. | No source copying under an assumed MIT licence. |

Issue status and maintainer claims were read from primary GitHub material in this session. These are bounded observations, not reproduced competitor failures or evidence that Relay will gain adoption or stars. Existing search/tag features are established patterns, not a novel advantage.

## Why no new component dependency

Cult's full prompt component brings seven registry dependencies and two icon packages; BoardUI's tree introduces React Aria, Motion, Remix icons and foundation styling. Neither is necessary for this workflow. Rare UI includes Commons Clause restrictions; Kobra and unknown-licence entries remain references. Reusing Relay's existing folder artwork, Base UI primitives and CSS is smaller and preserves the theme and native behavior.

No competitor/component source code was copied in this iteration. No runtime dependency was added, so no new third-party source notice was required. Prior reused code and notices remain in place.

## Implemented experience

- Compact topic folders, visible source folders and a main reader replace the giant topic entrance and management-first inspector route.
- Each skill exposes its supplied description and honest agent availability. Expansion retains full descriptions and every native path. Repeated identical agent descriptions appear once; names from different namespaces remain distinct.
- Search matches one metadata record or individual member. Multiword terms cannot be assembled from unrelated children; `frame budget` no longer matches `framework` plus another skill's `budgets`.
- Direct results open the exact member. Changing the query preserves typing focus. Switching libraries resets reader scroll; Manage library retains the existing preview/apply/undo path.
- Topic colours, folder identity, Geist, OLED default and native file ownership remain. The smaller layout stacks source navigation and reader without horizontal overflow.
