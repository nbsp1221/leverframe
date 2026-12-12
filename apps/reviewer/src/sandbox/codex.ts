import type { CodexExecutionRecorder } from '../execution/codex-events.js';
import { reviewProtocol } from '../identity.js';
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
    // The CLI can report login failures on its JSON stream or stderr.
    const diagnostic = recorder.lastFailure ?? (error instanceof Error ? error.message : '');
    if (
      !signal.aborted &&
      /401 unauthorized|not logged in|please (?:run .*?codex login|sign in again)|refresh_token_(?:expired|reused|revoked)/i.test(
        diagnostic,
      )
    ) {
      throw new Error(
        'Codex authentication failed. Check the OpenAI login on the Docker Sandboxes host and retry the review.',
        { cause: error },
      );
    }
    throw error;
  }

  const output = await runProcess('sbx', ['exec', sandboxName, 'cat', sandboxOutputPath], {
    signal,
    timeoutMilliseconds: 60_000,
  });
  return modelResultSchema.parse(JSON.parse(output.stdout));
}
