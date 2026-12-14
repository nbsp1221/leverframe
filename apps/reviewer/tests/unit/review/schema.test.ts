import { describe, expect, it } from 'vitest';
import {
  modelOutputSchema,
  modelResultSchema,
  reviewResultSchema,
} from '../../../src/review/result.js';

describe('model output contract', () => {
  it('requires check references in model output and reserves execution metadata for the host', () => {
    const schema = JSON.parse(modelOutputSchema) as {
      properties: Record<
        'findings' | 'tests_run',
        { items: { required: string[]; properties: Record<string, unknown> } }
      >;
    };
    expect(
      modelResultSchema.safeParse({ findings: [], summary: 'ok', tests_run: [], limitations: [] })
        .success,
    ).toBe(false);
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
