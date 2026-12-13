import {
  type ReviewExecutionEvent,
  type ReviewExecutionSnapshot,
  reviewExecutionEventSchema,
  reviewExecutionSnapshotSchema,
} from '@repo/contracts';
import { describe, expect, it } from 'vitest';
import {
  applyExecutionEvent,
  mergeExecutionSnapshot,
  shouldRefreshForStatusChange,
  shouldRefreshForTerminalSnapshot,
} from './review-execution-state';

const snapshot: ReviewExecutionSnapshot = reviewExecutionSnapshotSchema.parse({
  review_id: 42,
  available: true,
  unavailable_reason: null,
  attempt: 1,
  status: 'running',
  stage: 'reviewing',
  started_at: '2026-08-24T00:00:00.000Z',
  process_heartbeat_at: null,
  last_activity_at: null,
  last_sequence: 0,
  trace_truncated: false,
  current_command: null,
  events: [],
});

function event(input: Partial<ReviewExecutionEvent>): ReviewExecutionEvent {
  return reviewExecutionEventSchema.parse({
    schema_version: 1,
    sequence: 1,
    attempt: 1,
    observed_at: '2026-08-24T00:00:01.000Z',
    type: 'process_heartbeat',
    item_id: null,
    command: null,
    status: null,
    exit_code: null,
    duration_ms: null,
    output: null,
    output_truncated: false,
    message: null,
    notice_code: null,
    ...input,
  });
}

describe('review execution state', () => {
  it('keeps process heartbeat separate from Codex activity', () => {
    const next = applyExecutionEvent(snapshot, event({}));
    expect(next.process_heartbeat_at).toBe('2026-08-24T00:00:01.000Z');
    expect(next.last_activity_at).toBeNull();
  });

  it('tracks the current command and ignores duplicate sequences', () => {
    const started = applyExecutionEvent(
      snapshot,
      event({
        type: 'command_started',
        item_id: 'cmd_1',
        command: 'pnpm test',
      }),
    );
    expect(started.current_command?.command).toBe('pnpm test');
    expect(applyExecutionEvent(started, started.events[0] ?? event({}))).toBe(started);

    const truncated = applyExecutionEvent(
      started,
      event({
        sequence: 2,
        type: 'trace_notice',
        notice_code: 'TRACE_LIMIT_REACHED',
      }),
    );
    expect(truncated.trace_truncated).toBe(true);
    expect(truncated.current_command).toBeNull();

    const completed = applyExecutionEvent(
      started,
      event({
        sequence: 2,
        observed_at: '2026-08-24T00:00:03.000Z',
        type: 'command_completed',
        item_id: 'cmd_1',
        exit_code: 0,
      }),
    );
    expect(completed.current_command).toBeNull();
    expect(completed.last_activity_at).toBe('2026-08-24T00:00:03.000Z');
  });

  it('preserves retained events when a state-only snapshot has no events', () => {
    const retained = applyExecutionEvent(
      snapshot,
      event({ type: 'agent_message', message: 'retained activity' }),
    );
    const incoming = reviewExecutionSnapshotSchema.parse({
      ...retained,
      last_activity_at: '2026-08-24T00:00:02.000Z',
      events: [],
    });

    const merged = mergeExecutionSnapshot(retained, incoming);
    expect(merged.events).toEqual(retained.events);
    expect(merged.last_activity_at).toBe('2026-08-24T00:00:02.000Z');
  });

  it('refreshes once when the execution status changes after server rendering', () => {
    expect(shouldRefreshForStatusChange('running', 'completed', false)).toBe(true);
    expect(shouldRefreshForStatusChange('queued', 'running', false)).toBe(true);
    expect(shouldRefreshForStatusChange('running', 'running', false)).toBe(false);
    expect(shouldRefreshForStatusChange('running', 'completed', true)).toBe(false);
  });

  it('refreshes once when the first client snapshot is already terminal', () => {
    expect(shouldRefreshForTerminalSnapshot('completed', false)).toBe(true);
    expect(shouldRefreshForTerminalSnapshot('completed', true)).toBe(false);
    expect(shouldRefreshForTerminalSnapshot('running', false)).toBe(false);
  });
});
