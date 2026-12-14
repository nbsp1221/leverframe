import { type TokenUsage, usageSchema } from '@repo/contracts';

const eventUsage = usageSchema.partial({
  cached_input_tokens: true,
  cache_write_input_tokens: true,
  reasoning_output_tokens: true,
});

export type UsageSnapshot = { usage: TokenUsage | null; complete: boolean };

function sum(previous: number | null | undefined, next: number | null | undefined) {
  return previous === null || next === undefined || next === null ? null : (previous ?? 0) + next;
}

// Each turn reports a delta. Publish cumulative snapshots so re-saving an attempt is safe.
export class AttemptMeter {
  #total: TokenUsage | null = null;
  #missed = false;

  constructor(readonly save: (snapshot: UsageSnapshot) => void) {}

  start() {
    this.save({ usage: this.#total, complete: false });
  }

  finish(raw: unknown) {
    const parsed = eventUsage.safeParse(raw);
    if (!parsed.success) {
      this.#missed = true;
    } else {
      const next = parsed.data;
      const total = this.#total;
      this.#total = {
        input_tokens: (total?.input_tokens ?? 0) + next.input_tokens,
        output_tokens: (total?.output_tokens ?? 0) + next.output_tokens,
        cached_input_tokens: sum(
          total?.cached_input_tokens,
          (next.cached_input_tokens ?? 0) <= next.input_tokens ? next.cached_input_tokens : null,
        ),
        cache_write_input_tokens: sum(
          total?.cache_write_input_tokens,
          next.cache_write_input_tokens,
        ),
        reasoning_output_tokens: sum(total?.reasoning_output_tokens, next.reasoning_output_tokens),
      };
    }

    this.save({
      usage: this.#total,
      complete: this.#total !== null && !this.#missed,
    });
  }
}
