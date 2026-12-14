import type { ReviewResult } from './result.js';

type Check = ReviewResult['tests_run'][number];
type Execution = NonNullable<Check['execution']>;

function duplicateIds(ids: Iterable<string | undefined>): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    if (!id) {
      continue;
    }
    if (seen.has(id)) {
      duplicates.add(id);
    }
    seen.add(id);
  }
  return duplicates;
}

// One recorder per attempt. A tag must identify exactly one command, even
// when it is reused after the bounded display trace stops accepting events.
export class CheckExecutions {
  // Missing, pending, ambiguous, or completed.
  readonly #entries = new Map<string, 'pending' | 'ambiguous' | Execution>();

  start(command: string) {
    const tag = command.match(/\s# lf-check:(C[1-9]\d*)\s*['"]?$/)?.[1];
    if (!tag) {
      return undefined;
    }
    if (this.#entries.has(tag)) {
      this.#entries.set(tag, 'ambiguous');
      return undefined;
    }
    this.#entries.set(tag, 'pending');
    return tag;
  }

  finish(tag: string, execution: Execution) {
    if (this.#entries.get(tag) === 'pending') {
      this.#entries.set(tag, execution);
    }
  }

  get(tag: string) {
    const entry = this.#entries.get(tag);
    return typeof entry === 'object' ? entry : undefined;
  }
}

export function linkReviewChecks(result: ReviewResult, executions: CheckExecutions): ReviewResult {
  const duplicates = duplicateIds(result.tests_run.map((check) => check.id));
  const linked = new Set<string>();
  const tests: Check[] = [];
  for (const check of result.tests_run) {
    const { id, status, revision, command, evidence } = check;
    if (!id || !revision || duplicates.has(id)) {
      continue;
    }
    if (status === 'not_run') {
      tests.push({ id, status, revision, command, evidence });
      continue;
    }
    const execution = executions.get(id);
    if (!execution || (execution.exit_code === 0) !== (status === 'passed')) {
      continue;
    }
    linked.add(id);
    tests.push({ id, status, revision, command, evidence, execution });
  }

  let incomplete = tests.length !== result.tests_run.length;
  const findings: ReviewResult['findings'] = [];
  for (const finding of result.findings) {
    const requested = new Set(finding.check_ids);
    const confirmed = [...requested].filter((id) => linked.has(id));
    if (confirmed.length > 0 && confirmed.length === requested.size) {
      findings.push({ ...finding, check_ids: confirmed });
      continue;
    }
    const path = finding.code_path?.trim();
    if (requested.size > 0 || !path) {
      incomplete = true;
    }
    if (path) {
      findings.push({ ...finding, evidence: path, check_ids: confirmed });
    }
  }
  if (!incomplete) {
    return { ...result, tests_run: tests, findings };
  }
  return {
    ...result,
    tests_run: tests,
    findings,
    summary: 'Some review evidence could not be confirmed. Only supported findings are shown.',
    coverage: result.coverage && { ...result.coverage, complete: false },
    limitations: [
      ...result.limitations,
      'Some checks or findings lacked matching execution records or independent code evidence.',
    ],
  };
}
