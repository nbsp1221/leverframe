import { z } from 'zod';

const count = z.number().int().nonnegative();
export const usageSchema = z.object({
  input_tokens: count,
  output_tokens: count,
  cached_input_tokens: count.nullable(),
  cache_write_input_tokens: count.nullable(),
  reasoning_output_tokens: count.nullable(),
});
export const attemptUsageSchema = z.object({
  attempt: count,
  model: z.string(),
  complete: z.boolean(),
  usage: usageSchema.nullable(),
});

export type AttemptUsage = z.infer<typeof attemptUsageSchema>;
export type TokenUsage = z.infer<typeof usageSchema>;

export const analyticsQuerySchema = z.object({ from: z.iso.datetime(), until: z.iso.datetime() });
const observation = z.object({
  id: count,
  sha: z.string(),
  evidence: z.string(),
});
export const observedFindingSchema = z.object({
  repository: z.string(),
  pull_request_number: count,
  fingerprint: z.string(),
  severity: z.enum(['critical', 'high', 'medium', 'low']),
  title: z.string(),
  file: z.string(),
  line: count,
  first: observation,
  latest: observation.nullable(),
  state: z.enum(['fixed', 'still_present', 'pending']),
});

export type ObservedFinding = z.infer<typeof observedFindingSchema>;
