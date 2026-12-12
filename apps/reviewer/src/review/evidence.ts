import type { ReviewExecutionEvent } from '@repo/contracts';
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

// Only the host's trace can attest that a command ran. The revision and the
// meaning of its output remain the reviewer's interpretation.
function checkExecutions(events: readonly ReviewExecutionEvent[], attempt: number) {
  const started = new Map<string, string>();
  const executions = new Map<string, Execution>();
  const tags: string[] = [];
  for (const event of events) {
    if (event.attempt !== attempt || !event.item_id) {
      continue;
    }
    if (event.type === 'command_started') {
      const id = event.command?.match(/\s# lf-check:(C[1-9]\d*)\s*['"]?$/)?.[1];
      if (!id) {
        continue;
      }
      tags.push(id);
      started.set(event.item_id, id);
    } else if (event.type === 'command_completed') {
      const id = started.get(event.item_id);
      started.delete(event.item_id);
      if (
        id &&
        event.exit_code !== null &&
        (event.status === 'completed' || event.status === 'failed')
      ) {
        executions.set(id, { attempt, sequence: event.sequence, exit_code: event.exit_code });
      }
    }
  }
  for (const id of duplicateIds(tags)) {
    executions.delete(id);
  }
  return executions;
}

export function linkReviewChecks(
  result: ReviewResult,
  events: readonly ReviewExecutionEvent[],
  attempt: number,
): ReviewResult {
  const executions = checkExecutions(events, attempt);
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
