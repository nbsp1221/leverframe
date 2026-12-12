import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execa } from 'execa';
import { expect, it, vi } from 'vitest';

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  if (!address || typeof address === 'string') {
    throw new Error('Missing TCP address');
  }
  return address.port;
}

it.each([false, true])(
  'starts before GitHub registration with development=%s',
  async (development) => {
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const root = mkdtempSync(join(tmpdir(), 'leverframe-first-start-'));
    // No host sandbox inventory, credentials or network calls during preflight.
    writeFileSync(
      join(root, 'sbx'),
      `#!/bin/sh
case "$1" in
  version) echo 'sbx version: v0.45.1' ;;
  list|daemon|create|rm) ;;
  exec) if [ "$3" = codex ]; then
    echo '{"models":[{"visibility":"list","slug":"test-model","display_name":"Test","supported_reasoning_levels":[{"effort":"high"}]}]}'
  fi ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o700 },
    );
    const child = execa(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'serve'], {
      reject: false,
      extendEnv: false,
      env: {
        HOME: root,
        PATH: root,
        APP_DATA_DIRECTORY: root,
        APP_PORT: String(port),
        APP_UI_BASE_URL: base,
        GITHUB_APP_NAME: 'test-reviewer',
        GITHUB_WEBHOOK_URL: 'https://example.test/webhooks/github',
        GITHUB_ALLOWED_OWNER_ID: '1',
        REVIEW_MODEL: 'test-model',
        REVIEW_SANDBOX_TEMPLATE: `leverframe-review-sandbox:sha256-${'a'.repeat(64)}`,
        ...(development ? { DEVELOPMENT_MODEL: 'dev-model' } : {}),
      },
    });
    try {
      await vi.waitFor(
        async () => {
          expect((await fetch(`${base}/healthz`)).status).toBe(200);
        },
        { timeout: 15_000, interval: 100 },
      );
      expect((await fetch(`${base}/setup/github`)).status).toBe(200);
      expect((await fetch(`${base}/api/v1/development/runs`)).status).toBe(development ? 200 : 404);
      await expect((await fetch(`${base}/api/v1/status`)).json()).resolves.toMatchObject({
        workspace: {
          github_registration: 'missing',
          development,
          decisions: false,
          connections: false,
        },
      });
      await expect((await fetch(`${base}/api/v1/settings/reviews`)).json()).resolves.toMatchObject({
        models: [{ id: 'test-model' }],
      });
    } finally {
      child.kill('SIGTERM');
      await child;
      rmSync(root, { recursive: true, force: true });
    }
  },
);
