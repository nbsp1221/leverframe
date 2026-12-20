// Only these fixed messages may cross the boundary from a failed runner to GitHub.
const codexMessages = {
  CODEX_AUTHENTICATION:
    'Codex authentication failed. Check the OpenAI login on the Docker Sandboxes host.',
  CODEX_USAGE_LIMIT:
    'Codex reached its usage limit. Check the available allowance before retrying.',
  CODEX_POLICY_BLOCKED: 'Codex stopped the review because of a safety policy.',
};

export const reviewFailureMessages = {
  ...codexMessages,
  TIMEOUT: 'The review timed out.',
  REVIEW_FAILED: 'The review could not finish. See the private Leverframe run for details.',
};

export type ReviewFailureCode = keyof typeof reviewFailureMessages;

export class CodexFailure extends Error {
  constructor(
    readonly code: keyof typeof codexMessages,
    cause: unknown,
  ) {
    super(codexMessages[code], { cause });
  }
}

export function classifyCodexFailure(diagnostic: string): keyof typeof codexMessages | undefined {
  if (
    /flagged for possible cybersecurity risk|content_policy_violation|blocked by (?:a |the )?safety policy/i.test(
      diagnostic,
    )
  ) {
    return 'CODEX_POLICY_BLOCKED';
  }
  if (
    /401 unauthorized|not logged in|please (?:run .*?codex login|sign in again)|refresh_token_(?:expired|reused|revoked)|token_expired/i.test(
      diagnostic,
    )
  ) {
    return 'CODEX_AUTHENTICATION';
  }
  if (
    /usage_limit_reached|(?:hit|reached|exceeded) (?:your |the )?usage limit|insufficient_quota/i.test(
      diagnostic,
    )
  ) {
    return 'CODEX_USAGE_LIMIT';
  }
  return undefined;
}
