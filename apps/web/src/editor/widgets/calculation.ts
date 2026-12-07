/** State of a database snapshot, as a widget showing calculated values sees it. */
export interface SnapshotState {
  online: boolean;
  success: boolean;
  fetchedAfterMount: boolean;
  native: boolean;
  pending: number;
  mutating: number;
}

/**
 * Calculated values are shown only from a native snapshot confirmed since mount,
 * never from a cached, offline, queued or optimistic one. A background refresh of
 * a confirmed snapshot keeps it shown until the server answers.
 */
export const isCalculationReady = (s: SnapshotState) =>
  s.online && s.success && s.fetchedAfterMount && s.native && s.pending === 0 && s.mutating === 0;
