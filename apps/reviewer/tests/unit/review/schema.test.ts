import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { reviewResultSchema } from '../../../src/review/result.js';

describe('review result compatibility', () => {
  it('keeps stored results from before coverage and finding updates readable', () => {
    expect(
      reviewResultSchema.parse({
        findings: [],
        limitations: [],
        summary: 'Legacy review',
        tests_run: [],
      }),
    ).toMatchObject({ summary: 'Legacy review' });
  });

  it('requires check references in model output and reserves execution metadata for the host', () => {
    const schema = JSON.parse(
      readFileSync(new URL('../../../resources/review-schema.json', import.meta.url), 'utf8'),
    ) as {
      properties: Record<
        'findings' | 'tests_run',
        { items: { required: string[]; properties: Record<string, unknown> } }
      >;
    };
    const findings = schema.properties.findings.items;
    const checks = schema.properties.tests_run.items;
    expect(findings.required).toEqual(expect.arrayContaining(['code_path', 'check_ids']));
    expect(checks.required).toEqual(expect.arrayContaining(['id', 'revision']));
    expect(checks.properties).not.toHaveProperty('execution');
    expect(Object.keys(findings.properties).sort()).toEqual(
      Object.keys(reviewResultSchema.shape.findings.element.shape).sort(),
    );
    expect([...Object.keys(checks.properties), 'execution'].sort()).toEqual(
      Object.keys(reviewResultSchema.shape.tests_run.element.shape).sort(),
    );
  });
});
