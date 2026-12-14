import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  contextResponseSchema,
  reviewAnalyticsSchema,
  reviewDetailSchema,
  reviewExecutionSnapshotSchema,
  reviewListResponseSchema,
  statusResponseSchema,
} from '@repo/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createLeverframeServer } from '../../../src/app/server.js';
import { CodexExecutionRecorder } from '../../../src/execution/codex-events.js';
import { ExecutionTraceStore } from '../../../src/execution/trace.js';
import { CredentialStore } from '../../../src/github/credentials.js';
import { JobDatabase } from '../../../src/jobs/database.js';
import { findingFingerprint } from '../../../src/review/result.js';

const config = {
  allowedOwnerId: 1,
  credentialsDirectory: '/unused',
  databasePath: ':memory:',
  host: '127.0.0.1',
  jobsDirectory: '/unused/jobs',
  githubAppName: 'test',
  model: 'model',
  port: 6571,
  uiBaseUrl: 'https://leverframe.example.com',
  webhookUrl: 'https://example.test/webhooks/github',
  reasoningEffort: 'low' as const,
  resourcesDirectory: '/unused',
  sandboxTemplate: `leverframe-review-sandbox:sha256-${'a'.repeat(64)}`,
};
const result = {
  coverage: {
    changed_files: ['src/a.ts'],
    complete: true,
    omitted_files: [],
    reviewed_files: ['src/a.ts'],
  },
  finding_updates: [],
  findings: [
    {
      confidence: 'high' as const,
      evidence: 'stored context',
      check_ids: ['C1'],
      code_path: null,
      explanation: 'bad path',
      file: 'src/a.ts',
      line: 12,
      severity: 'high' as const,
      suggested_action: 'fix it',
      title: 'Bug',
    },
  ],
  limitations: [],
  summary: 'one finding',
  tests_run: [
    {
      id: 'C1',
      revision: 'after' as const,
      command: 'probe',
      status: 'failed' as const,
      evidence: 'Wrong result',
      execution: { attempt: 1, sequence: 2, exit_code: 1 },
    },
  ],
};
const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const close of cleanup.splice(0)) {
    close();
  }
});

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'leverframe-api-'));
  const credentials = new CredentialStore(directory);
  credentials.write({
    appId: 1,
    clientId: 'client',
    name: 'test',
    privateKey: 'private',
    slug: 'test',
    webhookSecret: 'long-enough-secret',
  });
  const database = new JobDatabase(':memory:');
  database.enqueuePullRequest({
    action: 'opened',
    deliveryId: 'delivery-1',
    headSha: 'b'.repeat(40),
    baseSha: 'a'.repeat(40),
    installationId: 42,
    policyVersion: 'v1',
    pullRequestNumber: 1,
    pullRequestTitle: 'A title',
    repository: 'owner/repo',
  });
  const job = database.claimNextJob();
  if (job === undefined) {
    throw new Error('fixture job was not claimed');
  }
  database.updateJob({
    id: job.id,
    state: 'DONE',
    expectedStates: ['CHECKING_OUT'],
    ...(job.attempt === undefined ? {} : { attempt: job.attempt }),
  });
  database.recordReviewArtifact(job.id, result);
  const traceStore = new ExecutionTraceStore(join(directory, 'jobs'));
  const server = createLeverframeServer(
    { ...config, jobsDirectory: join(directory, 'jobs') },
    database,
    credentials,
    {},
    traceStore,
  );
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  cleanup.push(
    () => server.close(),
    () => database.close(),
    () => rmSync(directory, { recursive: true, force: true }),
  );
  return { database, job, traceStore, url: `http://127.0.0.1:${address.port}` };
}

describe('versioned reviewer API contracts', () => {
  it('keeps cumulative attempt usage across retries and incomplete turns independently of trace limits', async () => {
    const { database, job, traceStore, url } = await fixture();

    const recorderFor = (attempt: number) =>
      new CodexExecutionRecorder(traceStore, job.id, attempt, (snapshot) =>
        database.analytics.saveAttempt(job.id, { ...snapshot, model: 'example', attempt }),
      );

    const event =
      '{"type":"turn.completed","usage":{"input_tokens":90791,"cached_input_tokens":78720,"cache_write_input_tokens":0,"output_tokens":1389,"reasoning_output_tokens":9}}';
    const first = recorderFor(1);
    first.start();
    first.write(event + '\n{"type":"turn.failed"}\n');
    first.stop();
    const retry = recorderFor(3);
    retry.start();
    for (let i = 0; i < 520; i++) {
      retry.pulse();
    }
    retry.write(event + '\n' + event);
    retry.stop();
    retry.stop();
    const bad = recorderFor(4);
    bad.write('{"type":"turn.completed","usage":{"input_tokens":-1}}');
    bad.stop();
    const detail = reviewDetailSchema.parse(await (await fetch(url + '/api/v1/reviews/1')).json());
    expect(detail.attempts).toMatchObject([
      {
        attempt: 1,
        complete: false,
        usage: {
          input_tokens: 90791,
          output_tokens: 1389,
          cached_input_tokens: 78720,
          reasoning_output_tokens: 9,
        },
      },
      { attempt: 3, complete: true, usage: { input_tokens: 181582, output_tokens: 2778 } },
      { attempt: 4, complete: false, usage: null },
    ]);
    const from = detail.created_at;
    const until = new Date(Date.parse(from) + 1000).toISOString();

    const analytics = async (start: string, end: string) =>
      reviewAnalyticsSchema.parse(
        await (
          await fetch(
            url +
              '/api/v1/reviews/analytics?' +
              new URLSearchParams({ from: start, until: end }).toString(),
          )
        ).json(),
      );

    const window = await analytics(from, until);
    expect(window.runs[0]?.attempts).toEqual(detail.attempts);
    expect(window.findings).toEqual([]);
    expect((await analytics(new Date(Date.parse(from) - 1000).toISOString(), from)).runs).toEqual(
      [],
    );
    expect(
      (
        await fetch(
          url +
            '/api/v1/reviews/analytics?' +
            new URLSearchParams({ from: until, until: from }).toString(),
        )
      ).status,
    ).toBe(422);
  });

  it('counts each published discovery once and only advances evidence on successful follow-ups', async () => {
    const { database, url } = await fixture();
    const fingerprint = findingFingerprint(result.findings[0]!);

    const read = () =>
      database.analytics.read(
        { from: '2000-01-01T00:00:00Z', until: '2100-01-01T00:00:00Z' },
        () => 'completed',
      );

    function add(id: number, verdict?: 'fixed' | 'still_present', failed = false) {
      database.enqueuePullRequest({
        action: 'synchronize',
        deliveryId: 'delivery-' + id,
        headSha: String(id).repeat(40),
        installationId: 42,
        policyVersion: 'v1',
        pullRequestNumber: 1,
        repository: 'owner/repo',
      });
      const job = database.claimNextJob()!;
      database.recordReviewArtifact(job.id, {
        ...result,
        findings: verdict ? [] : result.findings,
        finding_updates: verdict
          ? [{ fingerprint, status: verdict, evidence: 'evidence ' + id }]
          : [],
      });
      database.updateJob({
        id: job.id,
        expectedStates: ['CHECKING_OUT'],
        state: failed ? 'FAILED' : 'DONE',
        ...(!verdict ? { publishedReviewId: id } : {}),
      });
    }

    add(2);
    expect(read().findings).toMatchObject([{ state: 'pending', first: { id: 2 } }]);
    add(3, 'still_present');
    add(4, 'fixed');
    add(5, 'fixed');
    add(6, 'still_present', true);
    expect(read().findings).toMatchObject([
      { state: 'fixed', latest: { id: 5, evidence: 'evidence 5' } },
    ]);
    const detail = reviewDetailSchema.parse(await (await fetch(url + '/api/v1/reviews/2')).json());
    expect(detail.artifact.findings[0]?.state).toBe('fixed');
    const history = database.findPreviousCompletedReview({ ...database.getReviewJob(6)!, id: 7 });
    expect(history?.headSha).toBe('5'.repeat(40));
    expect(history?.result.finding_updates).toMatchObject([{ fingerprint, status: 'fixed' }]);
    add(7, 'still_present');
    expect(read().findings).toMatchObject([
      { state: 'still_present', first: { id: 2 }, latest: { id: 7, evidence: 'evidence 7' } },
    ]);
    add(8);
    expect(read().findings).toMatchObject([
      { state: 'still_present', first: { id: 2 }, latest: { id: 8 } },
    ]);
  });

  it('reports unknown dependencies until they have been observed', async () => {
    const { url } = await fixture();
    const response = await fetch(`${url}/api/v1/status`);
    expect(response.status).toBe(200);
    const parsed = statusResponseSchema.parse(await response.json());
    expect(parsed.overall).toBe('unknown');
    expect(parsed.worker.status).toBe('unknown');
    expect(parsed.sandbox.status).toBe('unknown');
  });

  it('exposes a pull request title in list and detail responses before claiming the job', async () => {
    const { database, url } = await fixture();
    database.enqueuePullRequest({
      action: 'opened',
      deliveryId: 'queued-title-delivery',
      headSha: 'c'.repeat(40),
      installationId: 42,
      policyVersion: 'v2',
      pullRequestNumber: 2,
      pullRequestTitle: 'Visible while queued',
      repository: 'owner/repo',
    });
    const queued = database.listReviewJobs({ page: 1 }).items[0];
    if (queued === undefined) {
      throw new Error('queued fixture job was not persisted');
    }

    const list = reviewListResponseSchema.parse(
      await (await fetch(`${url}/api/v1/reviews?page=1`)).json(),
    );
    expect(list.items[0]).toMatchObject({
      id: queued.id,
      pull_request_title: 'Visible while queued',
      status: 'queued',
    });

    const detail = reviewDetailSchema.parse(
      await (await fetch(`${url}/api/v1/reviews/${queued.id}`)).json(),
    );
    expect(detail).toMatchObject({
      id: queued.id,
      pull_request_title: 'Visible while queued',
      status: 'queued',
    });
  });

  it('returns a bounded execution snapshot and resumable terminal SSE stream', async () => {
    const { job, traceStore, url } = await fixture();
    traceStore.append(job.id, job.attempt ?? 1, { type: 'attempt_started' });
    traceStore.append(job.id, job.attempt ?? 1, {
      type: 'command_completed',
      itemId: 'cmd_1',
      command: 'pnpm test',
      exitCode: 0,
      output: 'passed',
      status: 'completed',
    });
    const response = await fetch(`${url}/api/v1/reviews/${job.id}/execution`);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const snapshot = reviewExecutionSnapshotSchema.parse(await response.json());
    expect(snapshot.status).toBe('completed');
    expect(snapshot.events).toHaveLength(2);
    expect(snapshot.events[1]).toMatchObject({ command: 'pnpm test', exit_code: 0 });

    const stream = await fetch(`${url}/api/v1/reviews/${job.id}/execution/events?after=1`);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    const body = await stream.text();
    expect(body).toContain('id: 2');
    expect(body).toContain('event: trace');
    expect(body).toContain('event: snapshot');
    expect(body).not.toContain('id: 1');
  });

  it('lists stable page-20 results and validates detail and context contracts', async () => {
    const { url, database, job } = await fixture();
    for (let number = 2; number <= 22; number += 1) {
      database.enqueuePullRequest({
        action: 'opened',
        deliveryId: `delivery-${number}`,
        headSha: number.toString().padStart(40, '0'),
        installationId: 42,
        policyVersion: 'v1',
        pullRequestNumber: number,
        repository: 'owner/repo',
      });
    }
    const list = reviewListResponseSchema.parse(
      await (await fetch(`${url}/api/v1/reviews?page=1`)).json(),
    );
    expect(list.page_size).toBe(20);
    expect(list.items).toHaveLength(20);
    expect(list.items[0]?.id).toBeGreaterThan(list.items[1]?.id ?? 0);
    const completed = reviewListResponseSchema.parse(
      await (await fetch(`${url}/api/v1/reviews?status=completed`)).json(),
    );
    expect(completed.items[0]).toMatchObject({
      id: job.id,
      findings_count: 1,
      highest_severity: 'high',
    });
    expect((await fetch(`${url}/api/v1/reviews?status=Completed`)).status).toBe(200);
    expect((await fetch(`${url}/api/v1/reviews?status=completed,FAILED`)).status).toBe(200);
    expect((await fetch(`${url}/api/v1/reviews?page=0`)).status).toBe(422);
    database.enqueuePullRequest({
      action: 'opened',
      deliveryId: 'timed-out-delivery',
      headSha: 'c'.repeat(40),
      installationId: 42,
      policyVersion: 'v1',
      pullRequestNumber: 99,
      repository: 'owner/repo',
    });
    const timedOut = database.claimNextJob();
    if (timedOut === undefined) {
      throw new Error('timed out fixture was not claimed');
    }
    database.updateJob({ id: timedOut.id, state: 'TIMED_OUT', expectedStates: ['CHECKING_OUT'] });
    const failedList = reviewListResponseSchema.parse(
      await (await fetch(`${url}/api/v1/reviews?status=failed`)).json(),
    );
    expect(failedList.items.some((item) => item.id === timedOut.id)).toBe(true);
    const combinedStatusList = reviewListResponseSchema.parse(
      await (await fetch(`${url}/api/v1/reviews?status=completed,failed&status=superseded`)).json(),
    );
    expect(combinedStatusList.items.map((item) => item.status)).toEqual(
      expect.arrayContaining(['completed', 'failed']),
    );
    expect(combinedStatusList.items.every((item) => item.status !== 'queued')).toBe(true);
    expect((await fetch(`${url}/api/v1/reviews?page_size=100`)).status).toBe(422);
    const detail = reviewDetailSchema.parse(
      await (await fetch(`${url}/api/v1/reviews/${job.id}`)).json(),
    );
    expect(detail.artifact.available).toBe(true);
    expect(detail.artifact.findings[0]?.check_ids).toEqual(['C1']);
    expect(detail.artifact.tests_run).toEqual(result.tests_run);
    const firstFinding = result.findings[0];
    if (firstFinding === undefined) {
      throw new Error('fixture finding is missing');
    }
    const fingerprint = findingFingerprint(firstFinding);
    database.recordGitHubThreadAssociation({
      commentNodeId: 'PRRC_comment',
      fingerprint,
      jobId: job.id,
      pullRequestNumber: job.pullRequestNumber,
      repository: job.repository,
      reviewDatabaseId: '99',
      threadNodeId: 'PRRT_thread',
    });
    const detailWithThread = reviewDetailSchema.parse(
      await (await fetch(`${url}/api/v1/reviews/${job.id}`)).json(),
    );
    expect(detailWithThread.artifact.findings[0]?.thread_resolution).toMatchObject({
      state: 'open',
    });
    const context = contextResponseSchema.parse(
      await (await fetch(`${url}/api/v1/reviews/${job.id}/findings/${fingerprint}/context`)).json(),
    );
    expect(context.source).toBe('stored_evidence');
  });

  it('can sort completed runs by completion time rather than creation time', async () => {
    const { url, database } = await fixture();
    database.enqueuePullRequest({
      action: 'opened',
      deliveryId: 'older-created',
      headSha: 'd'.repeat(40),
      installationId: 42,
      policyVersion: 'v1',
      pullRequestNumber: 100,
      repository: 'owner/repo',
    });
    const older = database.claimNextJob();
    if (older === undefined) {
      throw new Error('older fixture job was not claimed');
    }
    database.enqueuePullRequest({
      action: 'opened',
      deliveryId: 'newer-created',
      headSha: 'e'.repeat(40),
      installationId: 42,
      policyVersion: 'v1',
      pullRequestNumber: 101,
      repository: 'owner/repo',
    });
    const newer = database.claimNextJob();
    if (newer === undefined) {
      throw new Error('newer fixture job was not claimed');
    }
    database.updateJob({ id: newer.id, state: 'VALIDATING', expectedStates: ['CHECKING_OUT'] });
    database.updateJob({ id: newer.id, state: 'DONE', expectedStates: ['VALIDATING'] });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 2);
    });
    database.updateJob({ id: older.id, state: 'VALIDATING', expectedStates: ['CHECKING_OUT'] });
    database.updateJob({ id: older.id, state: 'DONE', expectedStates: ['VALIDATING'] });

    const sorted = reviewListResponseSchema.parse(
      await (await fetch(`${url}/api/v1/reviews?sort=completed`)).json(),
    );
    expect(sorted.items[0]?.id).toBe(older.id);
    expect(sorted.items[1]?.id).toBe(newer.id);
  });

  it('excludes a valid-but-tampered artifact from findings', () => {
    const root = mkdtempSync(join(tmpdir(), 'leverframe-api-tamper-'));
    const path = join(root, 'state.sqlite');
    const database = new JobDatabase(path);
    database.enqueuePullRequest({
      action: 'opened',
      deliveryId: 'tamper-delivery',
      headSha: 'd'.repeat(40),
      baseSha: 'e'.repeat(40),
      installationId: 42,
      policyVersion: 'v1',
      pullRequestNumber: 3,
      repository: 'owner/repo',
    });
    const job = database.claimNextJob();
    if (job === undefined) {
      throw new Error('tamper fixture was not claimed');
    }
    database.updateJob({ id: job.id, state: 'DONE' });
    database.recordReviewArtifact(job.id, result);
    database.close();
    const tamper = new DatabaseSync(path);
    tamper
      .prepare('UPDATE review_artifacts SET result_json=? WHERE job_id=?')
      .run(JSON.stringify({ ...result, summary: 'tampered but valid JSON' }), job.id);
    tamper.close();
    const reopened = new JobDatabase(path);
    const row = reopened.listReviewJobs({ page: 1 }).items[0];
    expect(row?.findingsCount).toBe(0);
    expect(row?.highestSeverity).toBeUndefined();
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  });
});
