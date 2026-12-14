import { expect, test } from '@playwright/test';

test('serves the UI, API, setup and local API documentation through Next.js alone', async ({
  request,
  baseURL,
}) => {
  const page = await request.get('/en/reviews');
  expect(page.status()).toBe(200);
  expect(await page.text()).toContain(`content="${baseURL}/brand/og-image.png"`);
  expect((await request.get('/healthz')).status()).toBe(200);
  const setup = await request.get('/setup/github', { maxRedirects: 0 });
  expect(setup.status()).toBe(409);
  expect(await setup.text()).toContain('GitHub App is already registered');
  const contract = await request.get('/openapi.json');
  expect(contract.status()).toBe(200);
  expect(await contract.json()).toHaveProperty('openapi', '3.1.0');
  const docs = await request.get('/docs');
  expect(docs.status()).toBe(200);
  const asset = (await docs.text()).match(/src="(\/docs\/assets\/scalar-[0-9a-f]{16}\.js)"/)?.[1];
  expect(asset).toBeDefined();
  expect((await request.get(asset!)).status()).toBe(200);
  expect((await request.get('/llms.txt')).status()).toBe(200);

  const pair = { model: 'gpt-6-astra', reasoningEffort: 'high' };
  expect(
    (
      await request.put('/api/v1/settings/reviews', { headers: { origin: baseURL! }, data: pair })
    ).status(),
  ).toBe(200);
  expect(
    (
      await request.put('/api/v1/settings/reviews', {
        headers: {
          'origin': 'https://untrusted.example',
          'x-forwarded-host': new URL(baseURL!).host,
          'x-forwarded-proto': 'https',
        },
        data: pair,
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await request.put('/api/v1/settings/reviews', {
        data: { model: 'x'.repeat(1024 * 1024), reasoningEffort: 'high' },
      })
    ).status(),
  ).toBe(413);
});
