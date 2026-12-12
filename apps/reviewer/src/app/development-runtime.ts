import type { GitHubAppClient } from '../github/client.js';
import type { JobDatabase } from '../jobs/database.js';
import { DevelopmentController } from '../development/controller.js';
import { DevelopmentSandboxManager } from '../sandbox/development.js';
import { MulticaCliTicketAdapter } from '../tickets/multica-cli.js';
import { TicketProjectionWorker } from '../tickets/projection-worker.js';
import type { ServerConfig } from './config.js';
import type { ServerHooks } from './server-common.js';

export function createDevelopmentRuntime(
  config: ServerConfig,
  database: JobDatabase,
  dataRoot: string,
  getGitHub: () => GitHubAppClient,
) {
  if (!config.development) {
    return undefined;
  }
  const ticketAdapter =
    config.multicaCliPath === null || config.multicaCliPath === undefined
      ? undefined
      : new MulticaCliTicketAdapter({ cliPath: config.multicaCliPath });
  const developmentController = new DevelopmentController({
    allowedOwnerId: config.allowedOwnerId,
    database: database.development,
    get github() {
      return getGitHub();
    },
    model: config.development.model,
    resources: database.developmentResources,
    sandbox: new DevelopmentSandboxManager({
      dataDirectory: dataRoot,
      sandboxTemplate: config.sandboxTemplate,
      commitSkillDirectory: config.development.commitSkillDirectory,
      createPrSkillDirectory: config.development.createPrSkillDirectory,
    }),
    verificationCommand: config.development.verificationCommand,
    workerId: `leverframe-${process.pid}`,
  });
  const ticketProjectionWorker =
    ticketAdapter === undefined
      ? undefined
      : new TicketProjectionWorker({
          adapter: ticketAdapter,
          database: database.development,
          projections: database.developmentProjections,
        });
  const hooks: ServerHooks = {
    listDevelopmentRepositories: async () =>
      (await getGitHub().listRepositories(config.allowedOwnerId)).map((repository) => ({
        default_branch: repository.defaultBranch,
        private: repository.private,
        repository: repository.repository,
      })),
    resolveDevelopmentRepository: async (repository) => {
      const resolved = await getGitHub().resolveRepository({
        allowedOwnerId: config.allowedOwnerId,
        repository,
      });
      if (resolved === undefined) {
        return undefined;
      }
      return {
        baseSha: resolved.defaultBranchSha,
        cloneUrl: resolved.cloneUrl,
        defaultBranch: resolved.defaultBranch,
        installationId: resolved.installationId,
        repositoryId: resolved.repositoryId,
      };
    },
    ...(ticketAdapter === undefined
      ? {}
      : {
          listDevelopmentTickets: async () =>
            (await ticketAdapter.listTickets({ limit: 100, offset: 0 })).map((ticket) => ({
              id: ticket.id,
              key: ticket.key,
              priority: ticket.priority,
              project_id: ticket.projectId,
              status: ticket.status,
              title: ticket.title,
            })),
          importDevelopmentTicket: async (id: string) => {
            const [ticket, repositories] = await Promise.all([
              ticketAdapter.getTicket(id),
              getGitHub().listRepositories(config.allowedOwnerId),
            ]);
            const accessible = new Set(repositories.map((repository) => repository.repository));
            return {
              id: ticket.id,
              key: ticket.key,
              priority: ticket.priority,
              project_id: ticket.projectId,
              status: ticket.status,
              title: ticket.title,
              goal: [ticket.title, ticket.description].filter(Boolean).join('\n\n'),
              repository_suggestions: ticket.repositorySuggestions.map((repository) => ({
                accessible: accessible.has(repository),
                repository,
              })),
              external_source: {
                provider: 'multica' as const,
                id: ticket.id,
                key: ticket.key,
                url: ticket.url,
              },
            };
          },
        }),
    onDevelopmentRunCreated: (runId: number) => {
      void developmentController.startPlanning(runId);
    },
    onDevelopmentRunCancelled: (runId: number) => developmentController.cancelRun(runId),
    onDevelopmentRunCleanup: (runId: number) => developmentController.cleanupRun(runId),
    onDevelopmentClarificationAnswer: (
      input: Parameters<DevelopmentController['answerClarification']>[0],
    ) => {
      developmentController.answerClarification(input);
    },
    onDevelopmentPlanApproval: (input: Parameters<DevelopmentController['approvePlan']>[0]) => {
      void developmentController.approvePlan(input);
    },
    onDevelopmentPublicationApproval: (
      input: Parameters<DevelopmentController['approvePublication']>[0],
    ) => {
      void developmentController.approvePublication(input);
    },
  };
  return { controller: developmentController, ticketProjectionWorker, hooks };
}
