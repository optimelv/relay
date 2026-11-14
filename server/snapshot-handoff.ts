import type { Snapshot } from '../src/shared/types.js';

export function createSnapshotHandoff() {
  let version = 0;
  let pending: Snapshot | undefined;
  const invalidate = () => { pending = undefined; return ++version; };
  return {
    invalidate,
    publish(snapshot: Snapshot, started: number) { if (started === version) pending = snapshot; },
    take(projectId?: string | null) {
      const snapshot = pending;
      invalidate();
      return snapshot && snapshot.selectedProjectId === projectId ? snapshot : undefined;
    },
  };
}
