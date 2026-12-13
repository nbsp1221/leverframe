import { expect, test } from '@playwright/test';

test('search, evidence and return navigation use the same review', async ({ page }) => {
  await page.goto('/en/reviews?view=archive');
  await page.getByRole('textbox', { name: 'Search reviews' }).fill('example');
  await expect(page).toHaveURL(/query=example/);
  const detail = page.getByRole('link', { name: /Real E2E review/ });
  await expect(detail).toHaveAttribute('href', /query=example/);
  await detail.click();
  await page.getByRole('button', { name: 'View evidence' }).click();
  await expect(page.getByText('Stored E2E evidence', { exact: true })).toBeVisible();
  await page.route(
    '**/findings/*/context',
    async (route) => {
      await route.fulfill({ status: 503 });
    },
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Load context' }).click();
  await expect(page.getByText('Context error', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /retry|try again/i }).click();
  await expect(page.getByText('Stored evidence', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Back to reviews' }).click();
  await expect(page).toHaveURL(/query=example/);
  await expect(page.getByRole('textbox', { name: 'Search reviews' })).toHaveValue('example');
});
test('missing and failed reviews provide a path back', async ({ page }) => {
  await page.goto('/en/reviews/9999?view=runs');
  await expect(page.getByRole('heading', { name: 'Review run not found' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to reviews' }).click();
  await expect(page).toHaveURL(/view=runs/);
  await page.goto('/en/reviews/2');
  await expect(page.getByText('Fixture checkout failed').first()).toBeVisible();
});

test('live activity preserves retained events and only reports observed command outcomes', async ({
  page,
}) => {
  const retainedEvent = {
    schema_version: 1,
    sequence: 1,
    attempt: 1,
    observed_at: '2026-08-24T00:00:01.000Z',
    type: 'agent_message',
    item_id: null,
    command: null,
    status: null,
    exit_code: null,
    duration_ms: null,
    output: null,
    output_truncated: false,
    message: 'Retained activity from the initial snapshot',
    notice_code: null,
  };
  const omitted = {
    ...retainedEvent,
    sequence: 2,
    type: 'command_completed',
    item_id: 'probe',
    command: 'pnpm test # lf-check:C1',
    message: null,
    status: 'event_omitted',
  };
  const runningSnapshot = {
    review_id: 3,
    available: true,
    unavailable_reason: null,
    attempt: 1,
    status: 'running',
    stage: 'reviewing',
    started_at: '2026-08-24T00:00:00.000Z',
    process_heartbeat_at: null,
    last_activity_at: retainedEvent.observed_at,
    last_sequence: 4,
    trace_truncated: false,
    current_command: null,
    events: [
      retainedEvent,
      omitted,
      { ...omitted, sequence: 3, status: 'completed', exit_code: 0 },
      {
        ...omitted,
        sequence: 4,
        item_id: 'lint',
        command: 'pnpm lint',
        status: 'failed',
        exit_code: 1,
      },
    ],
  };
  await page.route('**/api/v1/reviews/3/execution', (route) =>
    route.fulfill({ json: runningSnapshot }),
  );
  await page.route('**/api/v1/reviews/3/execution/events?after=4', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
      body: `event: snapshot\ndata: ${JSON.stringify({ ...runningSnapshot, events: [] })}\n\n`,
    }),
  );

  await page.goto('/en/reviews/3');

  await expect(
    page.getByText('Retained activity from the initial snapshot', { exact: true }),
  ).toBeVisible();
  await page.waitForTimeout(300);
  await expect(
    page.getByText('Retained activity from the initial snapshot', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(`Completed · ${omitted.command}`, { exact: true })).toBeVisible();
  await expect(page.getByText('Failed · pnpm lint', { exact: true })).toBeVisible();
  await expect(page.getByText(`Failed · ${omitted.command}`, { exact: true })).toHaveCount(0);
  await expect(page.getByText('No activity to show yet.', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Execution details' }).click();
  await expect(page.getByText('Command completed · exit code 0')).toBeVisible();
  await expect(page.getByText(omitted.command, { exact: true })).toHaveCount(1);
});

test('live activity refreshes the server detail after a terminal snapshot', async ({ page }) => {
  const runningSnapshot = {
    review_id: 3,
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
  };
  const rscRequests: string[] = [];
  let releaseTerminalSnapshot: (() => void) | undefined;
  const waitForRelease = new Promise<void>((resolve) => {
    releaseTerminalSnapshot = resolve;
  });
  page.on('request', (request) => {
    if (request.headers().rsc === '1') {
      rscRequests.push(request.url());
    }
  });
  await page.route('**/api/v1/reviews/3/execution', (route) =>
    route.fulfill({ json: runningSnapshot }),
  );
  await page.route('**/api/v1/reviews/3/execution/events?after=0', async (route) => {
    await waitForRelease;
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
      body: `event: snapshot\ndata: ${JSON.stringify({
        ...runningSnapshot,
        status: 'completed',
        stage: 'done',
      })}\n\n`,
    });
  });

  await page.goto('/en/reviews/3');
  await expect(page.getByRole('heading', { name: 'Live activity' })).toBeVisible();
  const before = rscRequests.length;
  releaseTerminalSnapshot?.();
  await expect.poll(() => rscRequests.length).toBeGreaterThan(before);
});

test('queued review refreshes when execution begins', async ({ page }) => {
  const queuedSnapshot = {
    review_id: 5,
    available: false,
    unavailable_reason: 'not started',
    attempt: 0,
    status: 'queued',
    stage: 'queued',
    started_at: null,
    process_heartbeat_at: null,
    last_activity_at: null,
    last_sequence: 0,
    trace_truncated: false,
    current_command: null,
    events: [],
  };
  const rscRequests: string[] = [];
  let releaseRunningSnapshot: (() => void) | undefined;
  const waitForRelease = new Promise<void>((resolve) => {
    releaseRunningSnapshot = resolve;
  });
  page.on('request', (request) => {
    if (request.headers().rsc === '1') {
      rscRequests.push(request.url());
    }
  });
  await page.route('**/api/v1/reviews/5/execution', (route) =>
    route.fulfill({ json: queuedSnapshot }),
  );
  await page.route('**/api/v1/reviews/5/execution/events?after=0', async (route) => {
    await waitForRelease;
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
      body: `event: snapshot\ndata: ${JSON.stringify({
        ...queuedSnapshot,
        available: true,
        unavailable_reason: null,
        attempt: 1,
        status: 'running',
        stage: 'checking_out',
        started_at: '2026-08-24T00:00:00.000Z',
      })}\n\n`,
    });
  });

  await page.goto('/en/reviews/5');
  const before = rscRequests.length;
  releaseRunningSnapshot?.();
  await expect.poll(() => rscRequests.length).toBeGreaterThan(before);
});

test('terminal review without a trace does not look like it is still loading', async ({ page }) => {
  await page.route('**/api/v1/reviews/4/execution', async (route) => {
    await route.fulfill({
      json: {
        review_id: 4,
        available: false,
        unavailable_reason: 'trace unavailable',
        attempt: 1,
        status: 'cancelled',
        stage: 'cancelled',
        started_at: null,
        process_heartbeat_at: null,
        last_activity_at: null,
        last_sequence: 0,
        trace_truncated: false,
        current_command: null,
        events: [],
      },
    });
  });

  await page.goto('/en/reviews/4');

  await expect(page.getByText('Run ended', { exact: true })).toBeVisible();
  await expect(page.getByText('Loading activity', { exact: true })).toHaveCount(0);
  await expect(
    page.getByText('This run did not capture a trace or has not started yet.', { exact: true }),
  ).toBeVisible();
});

test('persists theme and switches locale while retaining period', async ({ page }) => {
  await page.goto('/en/reviews?days=7');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByRole('button', { name: 'English' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Korean' }).click();
  await expect(page).toHaveURL(/\/ko\/reviews\?days=7/);
});
