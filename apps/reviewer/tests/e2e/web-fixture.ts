import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLeverframeServer } from '../../src/app/server.js';
import { CredentialStore } from '../../src/github/credentials.js';
import { JobDatabase } from '../../src/jobs/database.js';

const persistentRoot = process.env.LEVERFRAME_PREVIEW_ROOT;
const root = persistentRoot ?? mkdtempSync(join(tmpdir(), 'leverframe-e2e-'));
mkdirSync(root, { recursive: true });
const port = Number(process.env.LEVERFRAME_PREVIEW_PORT ?? '16722');
const dataRoot = join(root, 'data');
const credentialsDirectory = join(dataRoot, 'credentials');
const credentials = new CredentialStore(credentialsDirectory);
credentials.write({
  appId: 1,
  clientId: 'e2e-client',
  name: 'e2e',
  privateKey: 'e2e-private-key',
  slug: 'e2e',
  webhookSecret: 'e2e-webhook-secret',
});
const databasePath = join(dataRoot, 'state.sqlite');
const database = new JobDatabase(databasePath);
const result = {
  coverage: {
    changed_files: ['src/e2e.ts'],
    complete: true,
    omitted_files: [],
    reviewed_files: ['src/e2e.ts'],
  },
  finding_updates: [],
  findings: [
    {
      confidence: 'high' as const,
      evidence: 'Stored E2E evidence',
      explanation: 'E2E finding for the real reviewer contract.',
      file: 'src/e2e.ts',
      line: 12,
      severity: 'medium' as const,
      suggested_action: 'Add a regression test.',
      title: 'E2E finding',
    },
  ],
  limitations: [],
  summary: 'Real E2E review artifact',
  tests_run: [],
};

database.enqueuePullRequest({
  action: 'opened',
  deliveryId: 'e2e-1',
  model: 'gpt-6.3-astra',
  headSha: '1'.padStart(40, '0'),
  baseSha: 'a'.repeat(40),
  installationId: 42,
  policyVersion: 'e2e-v1',
  pullRequestNumber: 1,
  pullRequestTitle: 'Real E2E review',
  repository: 'e2e/example',
});
const job = database.claimNextJob();
if (job !== undefined) {
  database.updateJob({
    id: job.id,
    publishedReviewId: 1,
    state: 'DONE',
    expectedStates: ['CHECKING_OUT'],
  });
  database.recordReviewArtifact(job.id, result);
  database.analytics.saveAttempt(job.id, {
    attempt: 1,
    model: 'gpt-6.3-astra',
    complete: true,
    usage: {
      input_tokens: 90791,
      cached_input_tokens: 78720,
      cache_write_input_tokens: 0,
      output_tokens: 1389,
      reasoning_output_tokens: 9,
    },
  });
  database.enqueuePullRequest({
    action: 'opened',
    deliveryId: 'e2e-2',
    headSha: 'b'.repeat(40),
    installationId: 42,
    policyVersion: 'e2e-v1',
    pullRequestNumber: 2,
    pullRequestTitle: 'Failed checkout',
    repository: 'e2e/other',
  });
  const failure = database.claimNextJob()!;
  database.updateJob({
    id: failure.id,
    state: 'FAILED',
    expectedStates: ['CHECKING_OUT'],
    error: 'Fixture checkout failed',
  });
}

// Exercise the real detail routes, including transitions driven by the event stream.
if (!persistentRoot) {
  for (const [id, state] of [
    [3, 'REVIEWING'],
    [4, 'CANCELLED'],
    [5, 'QUEUED'],
  ] as const) {
    database.enqueuePullRequest({
      action: 'opened',
      deliveryId: 'e2e-' + id,
      headSha: String(id).repeat(40),
      installationId: 42,
      policyVersion: 'e2e-v1',
      pullRequestNumber: id,
      pullRequestTitle: 'Review ' + id,
      repository: 'e2e/activity',
    });
    if (state !== 'QUEUED') {
      const active = database.claimNextJob();
      if (!active || active.id !== id) {
        throw new Error('Expected an active review');
      }
      database.updateJob({ id, state });
    }
  }
}
const server = createLeverframeServer(
  {
    allowedOwnerId: 1,
    credentialsDirectory,
    databasePath,
    host: '127.0.0.1',
    jobsDirectory: join(dataRoot, 'jobs'),
    githubAppName: 'e2e',
    model: 'gpt-6-astra',
    port,
    uiBaseUrl: process.env.LEVERFRAME_E2E_UI_URL ?? 'http://127.0.0.1:16721',
    webhookUrl: `http://127.0.0.1:${port}/webhooks/github`,
    reasoningEffort: 'high',
    resourcesDirectory: fileURLToPath(new URL('../../resources', import.meta.url)),
    sandboxTemplate: `leverframe-review-sandbox:sha256-${'a'.repeat(64)}`,
  },
  database,
  credentials,
  {
    reviewModels: [
      { id: 'gpt-6-astra', name: 'GPT-6 Astra', reasoningEfforts: ['high'] },
      { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', reasoningEfforts: ['low', 'high', 'xhigh'] },
    ],
  },
);

server.listen(port, '127.0.0.1', () => {
  console.log(`E2E_REVIEWER_READY http://127.0.0.1:${port}`);
});

function shutdown() {
  server.close(() => {
    database.close();
    if (!persistentRoot) {
      rmSync(root, { recursive: true, force: true });
    }
    process.exit(0);
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
