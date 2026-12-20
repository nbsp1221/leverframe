import type { CodexExecutionRecorder } from '../execution/codex-events.js';
import { reviewProtocol } from '../identity.js';
import { CodexFailure, classifyCodexFailure } from '../review/failure.js';
import { modelResultSchema } from '../review/result.js';
import { runProcess, runStreamingProcess } from '../system/process.js';

export async function runCodexReview({
  sandboxName,
  model,
  reasoningEffort,
  prompt,
  schemaPath,
  recorder,
  signal,
}: {
  sandboxName: string;
  model: string;
  reasoningEffort: string;
  prompt: string;
  schemaPath: string;
  recorder: CodexExecutionRecorder;
  signal: AbortSignal;
}) {
  const sandboxOutputPath = reviewProtocol.sandboxOutputPath;
  recorder.start();
  try {
    await runStreamingProcess(
      'sbx',
      [
        'exec',
        '-i',
        '-w',
        reviewProtocol.sandboxWorkspace,
        sandboxName,
        'codex',
        'exec',
        '--model',
        model,
        '--config',
        `model_reasoning_effort="${reasoningEffort}"`,
        '--dangerously-bypass-approvals-and-sandbox',
        '--ephemeral',
        '--ignore-rules',
        '--output-schema',
        schemaPath,
        '--output-last-message',
        sandboxOutputPath,
        '--json',
        '-',
      ],
      {
        input: prompt,
        onStdout: (chunk) => recorder.write(chunk),
        signal,
        timeoutMilliseconds: 30 * 60 * 1000,
      },
    ).finally(() => recorder.stop());
  } catch (error) {
    // The CLI can report the cause in a JSON event or on stderr.
    const code =
      classifyCodexFailure(recorder.lastFailure ?? '') ??
      classifyCodexFailure(error instanceof Error ? error.message : '');
    if (!signal.aborted && code) {
      throw new CodexFailure(code, error);
    }
    throw error;
  }

  const output = await runProcess('sbx', ['exec', sandboxName, 'cat', sandboxOutputPath], {
    signal,
    timeoutMilliseconds: 60_000,
  });
  return modelResultSchema.parse(JSON.parse(output.stdout));
}
