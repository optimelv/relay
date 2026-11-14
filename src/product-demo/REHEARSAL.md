# Relay product demo rehearsal

Date: 1 November 2026. Local preview: http://127.0.0.1:5240/?view=relay-demo (`npm run demo`).
Reusable component: `RelayDemo.tsx`; `still` renders the completed poster. The preview, its iframe clock and all copied kit code are development-only. No deployment or native installation was performed.

## Composition and story

Gold: Stageshow `dark-hero`, copied and filmed before adaptation (`gold-dark-hero.png`). Kept its dark surface steps, real Window geometry, bottom bleed and status payoff. Replaced its product anatomy with Relay's existing logo, FolderObject, AgentTags, icons, Base UI Button, OLED/Geist tokens and 6px button corners. Only used kit modules were retained; MIT license and original hashes are recorded in SOURCE.json and THIRD_PARTY_NOTICES.md.

One story: Skills → Discover → type animation → Review skill → choose Codex / All projects → Review installation → inspect selected skill and authentic SKILL.md excerpt → Install selected skills → In library → visible Skills navigation back to the opening. The new take resets only the hidden Discover state. No success counters, timings, revisions, search popularity or artificial progress were invented. The displayed source is emilkowalski/skills; the two file lines are authentic. The scene simplifies the full repository selection and complete diff; it is not a source security audit.

Wide stage: 1000×508. Compact stage: 358×358 in a 390px viewport, composed around one result with stacked actions, a closer review and retained target/source. It is a cropped desktop illustration, not a claim that Relay ships a mobile app. No service bridge, API, native account, source search or agent write is used.

## Captured and inspected

Artifacts: ../../artifacts/product-demo-2026-11-01/.

- `final-wide-states.png` and `final-compact-states.png`: opening, every mark, settled states and next-loop start.
- Full-loop contact sheets; earlier `relay-*` and `review-*` files retain intermediate failures and must not be mistaken for the final composition.
- `reviewer/final-*.png`: independent Sol 6.1 high review at requested 60ms spacing. It found an uninformative file-only row and a blank loop reset; both were corrected and independently reinspected with no new visible finding in those moments. The final compact crop was then tightened and inspected from `final-compact-states.png`.
- `final-poster-wide.png`, `final-poster-compact.png`: still/reduced-motion result, complete and readable. `viewer-wide.png` / `viewer-compact.png` include actual playback controls. The preview height now follows the Stage rather than the fixed iframe root; its resize regression is tested.
- `relay-demo-recording.webm`: real-time screen recording, including startup and the beginning of another loop; this is a QA recording, not a trimmed seamless video export. The React component itself loops.

## Checks and honest limits

- `npm run test:demo`: 13 interaction/isolation checks passed in Chrome 156. Pause freezes the iframe clock, Play resumes, Replay starts a clean scene, reduced motion settles and sleeps, preference restoration works, resize selects compact, iframe height fits, no horizontal overflow, buttons fit, keyboard reaches Replay, no runtime errors or external/native-service requests. A throwing window.relay getter additionally prohibits any native bridge access in every tested frame.
- `layout.mjs --strict`: host page at 1280/390 and direct still scene at 1280/390 reported no issues. Host scans explicitly exclude iframe interiors; direct scans cover them separately.
- `film.mjs --gate`: final wide and compact states end “rehearsal passed” for the critical visual heuristics. Their overall motion results remain **inconclusive**, not fully passed: 4/6 recording gaps exceeded 27ms and the last capture caught motion. Do not omit this limitation.
- `jumps.mjs --strict`: no geometric jump finding in the final run, but one sampling gap made its overall result **inconclusive**. Two-sided modal crossfades can be reported as SVG/footer handoff candidates; source and review are different surfaces, not a reparented icon. Tight adjacent folder layers are existing Relay artwork. Full-width quiet navigation and dot-based footer labels have deliberate different text anatomy. Candidate warnings are not erased or treated as a clean performance certificate.
- Separate real-time playback without film instrumentation: 864 frames; median and p95 16.7ms, maximum 33.3ms, no interval above 33.5ms, no long tasks; measured loop 11,995ms. This verifies one headless Chrome/Mac recording, not 120Hz, Safari, a physical phone, or native Electron frame pacing.
- `npm run build` (includes typecheck) passed. `npm test`: 402 passed, zero failed/skipped/cancelled. 33 server/vendor/shared source files match the preserved baseline. Demo strings/styles are absent from production renderer output. No service, MCP, CLI, native agent configuration or installed app was changed.

Not checked: Safari/Firefox, physical touch input, every glyph at 4×, public deployment, native Electron playback and live installation. None is claimed by this isolated demo.

To reproduce the optional QA video: install the small official FFmpeg tool into the project cache with `PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.cache/relay-demo-playwright" npm exec playwright-core -- install ffmpeg`, then run `node scripts/record-product-demo.mjs`. Film, jump and layout scripts need only the installed Chrome and playwright-core.
