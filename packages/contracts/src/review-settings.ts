import { z } from 'zod';

export const reviewReasoningEffortSchema = z.enum([
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
]);

export const reviewModelSettingsSchema = z.object({
  model: z.string().min(1).max(200),
  reasoningEffort: reviewReasoningEffortSchema,
});

export const reviewSettingsWriteSchema = reviewModelSettingsSchema.strict();

export const reviewSettingsResponseSchema = z.object({
  current: reviewModelSettingsSchema,
  models: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      reasoningEfforts: z.array(reviewReasoningEffortSchema),
    }),
  ),
});

export type ReviewModelSettings = z.infer<typeof reviewModelSettingsSchema>;
export type ReviewSettingsResponse = z.infer<typeof reviewSettingsResponseSchema>;
export type ReviewModel = ReviewSettingsResponse['models'][number];
