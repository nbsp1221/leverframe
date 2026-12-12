import { type ReviewModel, reviewReasoningEffortSchema } from '@repo/contracts/review-settings';
import { z } from 'zod';
import { runProcess } from '../system/process.js';

const listedModel = z.object({
  visibility: z.literal('list'),
  slug: z
    .string()
    .max(200)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/),
  display_name: z.string().trim().min(1).max(200),
  supported_reasoning_levels: z.array(z.object({ effort: z.string() })),
});

export function parseReviewModels(value: unknown): ReviewModel[] {
  const { models } = z.object({ models: z.array(z.unknown()) }).parse(value);
  const catalog = new Map<string, ReviewModel>();
  for (const entry of models) {
    const parsed = listedModel.safeParse(entry);
    if (!parsed.success) {
      continue;
    }
    const { slug, display_name, supported_reasoning_levels } = parsed.data;
    const reasoningEfforts = supported_reasoning_levels.flatMap(({ effort }) => {
      const level = reviewReasoningEffortSchema.safeParse(effort);
      return level.success ? [level.data] : [];
    });
    if (reasoningEfforts.length && !catalog.has(slug)) {
      catalog.set(slug, {
        id: slug,
        name: display_name,
        reasoningEfforts: [...new Set(reasoningEfforts)],
      });
    }
  }
  return [...catalog.values()];
}

export async function discoverReviewModels(
  name: string,
  signal?: AbortSignal,
): Promise<ReviewModel[]> {
  try {
    const { stdout } = await runProcess('sbx', ['exec', name, 'codex', 'debug', 'models'], {
      ...(signal === undefined ? {} : { signal }),
      timeoutMilliseconds: 30_000,
    });
    const models = parseReviewModels(JSON.parse(stdout));
    if (models.length) {
      return models;
    }
  } catch {
    signal?.throwIfAborted();
  }
  // Catalog availability controls edits only. Keep the configured runner usable.
  console.warn('Codex review model catalog unavailable. Review settings edits are disabled.');
  return [];
}
