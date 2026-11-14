// From NoteNerdOfficial/ai-skills-manager at 6c8cd73f055286b9c8fa8e83a362898d31ed9524 (MIT).
// Pure folding helper only; see THIRD_PARTY_NOTICES.md.
import type { DiffLine } from "./buildDiffLines.js";

export type DiffSegment = { kind: "rows" | "fold"; from: number; to: number };

/** Splits a diff into the stretches to draw and the unchanged stretches to fold away: every run
 *  of unchanged lines keeps `keep` lines of context next to each change and folds the rest, unless
 *  fewer than `minFold` lines would fold. `to` is exclusive. */
export function foldSegments(lines: DiffLine[], keep = 3, minFold = 4): DiffSegment[] {
  const segments: DiffSegment[] = [];
  const push = (kind: DiffSegment["kind"], from: number, to: number) => {
    if (to <= from) return;
    const last = segments[segments.length - 1];
    if (last && last.kind === kind && last.to === from) last.to = to;
    else segments.push({ kind, from, to });
  };
  let i = 0;
  while (i < lines.length) {
    if (lines[i].marker !== " ") {
      push("rows", i, i + 1);
      i++;
      continue;
    }
    let end = i;
    while (end < lines.length && lines[end].marker === " ") end++;
    const lead = i === 0 ? 0 : keep;
    const tail = end === lines.length ? 0 : keep;
    if (end - i - lead - tail >= minFold) {
      push("rows", i, i + lead);
      push("fold", i + lead, end - tail);
      push("rows", end - tail, end);
    } else {
      push("rows", i, end);
    }
    i = end;
  }
  return segments;
}
