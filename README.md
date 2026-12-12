# Leverframe

**Self-hosted GitHub pull request reviews with Codex.** Leverframe gives each review a disposable Docker Sandbox where Codex can run tests, start services and investigate a suspected defect before reporting it on GitHub. Use your existing Codex subscription and choose the model and reasoning effort from the dashboard.

- Review new pull requests and follow-up commits automatically.
- See evidence, suggested fixes, commands and verification limits. Some findings follow directly from the code, without a failing test.
- Track earlier findings as the pull request changes. Inspect failures, coverage, token usage and evidence in the private dashboard.

For example, a PR changes a free shipping threshold from `>= 100` to `> 100`. A reviewer can run the same checkout test on both revisions and show that an order of exactly 100 now incurs a fee. Whether that warrants a fix depends on the intended policy. This is an illustrative example.

## Quick start

This experimental release targets one operator running trusted private repositories on a Linux host. Reviews execute repository code and send context to the configured model provider. They consume your plan allowance and local compute. Use repositories whose contributors and automation you trust. Keep the dashboard private. It has no application-level login.

The review prompt includes the PR title and up to 8,000 Unicode characters of its description at review time. Leverframe sends this context to the model and stores the prompt snapshot locally. Keep sensitive information out of PR descriptions. Editing the description alone does not trigger a review.

### 1. Prepare the host

Use Docker Engine, Docker Compose v2 or later and Docker Sandboxes (`sbx` 0.39.0 or later). The supplied Compose file assumes a Linux user with UID 1000, a local `sandboxd` and the host paths shown in [compose.yaml](compose.yaml). Allow space for the template and at least 4 CPUs and 8 GiB for a review sandbox. Run the following from the repository root as the user who runs `sbx`.

```sh
sbx version
sbx daemon status
```

If needed, sign in to Docker with `sbx login` and start the daemon with `sbx daemon start`. For a new installation, connect your Codex account using `sbx secret set openai --oauth`. This changes the host user's global OpenAI secret for Docker Sandboxes. Skip it if the account is already configured. No separate model API key is needed for this workflow. Check the [Codex automation guidance](https://learn.chatgpt.com/docs/auth/ci-cd-auth) before sharing a runner.

### 2. Configure reviews

```sh
cp -n .env.example .env
mkdir -p -m 700 .leverframe
infra/reviewer-sandbox/install.sh
```

The installer builds and loads the local sandbox template. Copy its final `REVIEW_SANDBOX_TEMPLATE=...` line into `.env`, replacing the example. Set the following values before the first start.

| Setting                                      | What to enter                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GITHUB_ALLOWED_OWNER_ID`                    | Numeric ID of the repository owner. For your personal account, `gh api user --jq .id` prints it.                    |
| `GITHUB_APP_NAME`                            | A unique name for the private GitHub App you will register.                                                         |
| `APP_UI_BASE_URL`                            | The exact private origin you open in your browser, including scheme and port. The default works from the same host. |
| `GITHUB_WEBHOOK_URL`                         | A public HTTPS URL ending in `/webhooks/github` forwarded to the webhook listener on port 6573.                     |
| `REVIEW_MODEL` and `REVIEW_REASONING_EFFORT` | A model and effort available to your sandbox account. The example pair is a starting point.                         |
| `SANDBOX_CLI_PATH`                           | Output of `command -v sbx` if different from `/usr/bin/sbx`.                                                        |

Use the same absolute `APP_DATA_DIRECTORY` on the host and in the reviewer container. The example uses `.leverframe` under the current checkout. Keep the directory private and writable by the reviewer. It contains credentials, SQLite state and review artifacts.

### 3. Start the services

```sh
docker compose config --quiet
docker compose build reviewer web
docker compose up -d
docker compose ps
```

Open [Reviews](http://127.0.0.1:6572/en/reviews) or the equivalent path on your private origin. The web app is available while the reviewer checks the sandbox. Expose only the webhook listener publicly. See [deployment](#deployment) for the network layout.

### 4. Register the app and review a PR

1. Choose **Set up GitHub App** on the Reviews page. The private registration path is `/setup/github`.
2. Select **Create GitHub App**. GitHub returns you to the private callback, where Leverframe stores the credentials locally. The [registration manifest](apps/reviewer/src/github/manifest.ts) requests read access to contents, issues and metadata, and write access to checks and pull requests.
3. Follow **Install the GitHub App** and select a trusted repository belonging to the configured owner. Registration and repository installation are separate steps.
4. Open a non-draft PR, mark a draft ready for review, or push a new commit to an open non-draft PR. Look for the check on GitHub and the matching run in **Reviews**. Review the reported evidence and any skipped checks. A review can finish without findings.
5. Push a correction to the same PR to exercise follow-up review. Leverframe checks prior findings against the new head.

### Reading the evidence

Expand **View evidence** on a finding to see its related checks. **Before** and **After** identify the revisions reported by the reviewer. Leverframe matches each cited check to a command in the current attempt and checks its exit status. The model interprets the output, the revision tested and whether a behavior change violates the contract. A failing check alone does not establish a defect.

A **Code path** finding explains the defect directly from the code. If execution records are missing or ambiguous, Leverframe omits unsupported claims, keeps independently supported findings and marks the review incomplete. Raw execution logs stay in the private dashboard.

### Troubleshooting

| Symptom                                                       | First check                                                                                                                                                                                              |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server exits during startup                                   | Run `docker compose logs --tail=80 reviewer`. Check the required values in `.env`, host paths and directory ownership.                                                                                   |
| Sandbox preflight keeps retrying                              | Check `sbx daemon status` and the installed template tag. The worker retries automatically. Recreate the reviewer after changing `.env`.                                                                 |
| GitHub credentials are incomplete                             | Restore the full matching set from your backup. Leverframe blocks registration over a partial set.                                                                                                       |
| Callback fails                                                | Open `/setup/github` from the configured private origin and complete registration without restarting the reviewer mid-flow. Check your GitHub Apps for an existing registration before creating another. |
| No review appears                                             | Check the repository installation, owner ID, draft state and the latest webhook delivery in GitHub. Confirm the public proxy targets port 6573.                                                          |
| Missing models, authentication failure or exhausted allowance | Check the sandbox login and account access, then see [model settings](#code-review-model-settings). A visible model does not guarantee available capacity.                                               |

`GET /healthz` reports the local worker, sandbox runtime and database checks. `GET /api/v1/status` includes the local GitHub registration state and enabled workspace features. Neither confirms a repository installation or successful model inference.

## Architecture

The reviewer in `apps/reviewer` handles GitHub events, job state, sandbox execution and publication. The Next.js app in `apps/web` provides the private dashboard. Both use the schemas in `packages/contracts`.

```text
apps/reviewer/src/
├─ cli.ts       composition root and executable entry point
├─ app/         configuration and HTTP server
├─ github/      GitHub App credentials, API, manifest, and webhooks
├─ jobs/        durable state, commands, and review orchestration
├─ review/      review policy, results, history, and publication rules
├─ sandbox/     disposable Codex execution and recovery
└─ system/      operating-system process boundary
```

Imports remain explicit rather than using barrel exports. The `review` modules do not depend on job storage or the GitHub client; adapters consume their contracts instead.

## Deployment

The deployment boundary is:

```text
GitHub -> optional TLS reverse proxy -> webhook-only listener (6573)
Private-network operator -> optional TLS reverse proxy -> Next.js (6572) -> reviewer (6571)
reviewer -> host sandboxd Unix socket -> disposable Codex Docker Sandbox
```

Docker Compose provides a reproducible Leverframe process, health reporting, and restart policy. The trusted host `sandboxd` daemon remains the execution bridge because it owns Docker Sandbox lifecycle and operator-managed Codex OAuth. The Leverframe container does not receive the host Docker socket.

Compose runs two independently healthy services: the reviewer API listens on internal port `6571`, and the Next.js web app listens on internal port `6572`. Only Next.js (`WEB_PORT=6572`) and the webhook-only listener (`WEBHOOK_PORT=6573`) have host bindings, both loopback-only by default. The reviewer API stays inside the Compose network; set the corresponding `*_BIND_ADDRESS` values only when the deployment boundary requires it.

Next.js forwards API requests through a Route Handler and setup and documentation requests through built-in rewrites in development and production. The API handler completes uploads before forwarding and retains the 1 MiB request limit, with 32 MiB allowed for connector results. Caddy is optional: direct private-network access to Next.js uses the same routes. Set `APP_UI_BASE_URL` to the browser-facing origin, including its scheme and port, so browser write checks use the external address rather than the internal HTTP hop.

Rewrites are compiled at build time: non-Docker builds must receive `REVIEWER_INTERNAL_URL` when running `pnpm build`; the Docker build defaults it to `http://reviewer:6571`. Changing that internal destination requires rebuilding the web app. When running the reviewer outside Compose, set `GITHUB_WEBHOOK_PORT` to enable the separate webhook-only listener.

The web service is intentionally not blocked on reviewer health, so it can show its degraded backend state while the reviewer recovers.

Runtime state stays with the checkout in `.leverframe/`; no root-owned directory or system-wide application path is required. Only the reviewer mounts the data directory, sandbox CLI/configuration, and sandbox daemon state. The data directory is mounted at the same absolute path because the host `sandboxd` daemon must be able to resolve per-job anchor and resource paths created by the reviewer container. The web container receives no GitHub credentials, sandbox mounts, or data volume. Private repository contents are still cloned only inside the disposable Sandbox.

This MVP intentionally has no application-level authentication. Keep the UI, API, and setup flow behind an operator-controlled private network such as Tailscale; anyone who can reach them can read review artifacts and change evaluations. The public GitHub host must target the webhook-only listener, which accepts only `POST /webhooks/github` and returns 404 for every other method or path. Never target the private reviewer API or Next.js from that public host. The listener enforces this boundary without requiring path rules in a reverse proxy.

## Code review model settings

Open **Settings → Code review bot**, or use **Review settings** from the review list, to save the model and reasoning effort for automatic reviews across all repositories. The change applies when a review execution starts, including queued work; already running reviews keep their original settings. Connected computer conversations and agent development settings are unaffected.

At startup the reviewer reads visible models and supported reasoning levels from `codex debug models` in the disposable preflight sandbox. Restart the reviewer to refresh the list. If discovery fails, existing settings remain effective and editing is disabled until a successful restart. When a model requires a newer CLI, install an updated sandbox template and recreate the reviewer with the new `REVIEW_SANDBOX_TEMPLATE`.

The private `GET /api/v1/settings/reviews` endpoint returns the effective pair and supported runner model catalog; `PUT` validates and saves both fields together in SQLite. Saved values survive restarts and take precedence over `REVIEW_MODEL` and `REVIEW_REASONING_EFFORT`, which remain startup defaults when nothing has been saved. The catalog describes supported runner configurations, not verified account access or guaranteed review quality. These operator endpoints share the private network boundary of the observation API and must not be exposed publicly.

## Review dashboard

Open **Overview** to check review volume, token usage and PRs needing attention. Filter by repository, model and date range. Switch between KST and UTC or change the end date to inspect earlier periods. Select a day, repository or model to find the contributing runs. Use **PR history** to compare the initial evidence with the latest observation. **Runs** links to execution details, logs and optional feedback.

- Each job counts once. A reviewed PR has at least one completed job during the selected period. Median duration uses completed jobs with recorded start and completion times.
- Token totals include input and output from every recorded Codex attempt, including retries. Cached input and reasoning output are already included. Cache writes are listed separately. Partial attempts contribute only reported turns. Historical runs without usage show a dash. These figures measure processing volume and do not indicate remaining subscription allowance.
- Finding outcomes group confirmed publications by repository, PR and fingerprint. The discovery period selects the first report. Later successful reviews can update the outcome, including after the end date. A fixed finding is an observation about the code. It cannot tell you whether the review caused the change or how accurate the reviewer is.

## Review API

The web UI and external tools use the same versioned review API and evaluation revisions. Leverframe does not provide a separate agent API or run an approval workflow. An external agent can inspect a completed review, propose judgments to a human, and use the documented evaluation endpoints after the human approves the result.

Use `GET /api/v1/reviews/analytics` with UTC timestamps `from` (inclusive) and `until` (exclusive), up to 31 days apart. Runs use review start time when available and creation time otherwise. For discovery counts, include only findings whose `first.id` belongs to the selected runs. The response also includes older unresolved findings on those PRs.

The private deployment serves three views of the same contract:

- `/openapi.json` for machines and client generation
- `/docs` for the Scalar interactive reference
- `/llms.txt` for LLM-friendly Markdown generated from the OpenAPI document

The Scalar browser bundle is version-pinned and served by Leverframe itself. The documentation UI does not depend on a remote script, external fonts, telemetry, or Scalar registry requests at runtime.

A write client should read `GET /api/v1/reviews/{reviewId}/evaluations`, pass the current revision as `expected_previous_id`, and handle `409 STALE_EVALUATION` by presenting the newer revision for renewed human review. If a response is lost, read the history again instead of blindly repeating the write. Evaluation history is append-only, and withdrawals add a revision rather than deleting prior judgments.

The generated contract documents the complete read and evaluation surface. Review execution, cancellation, retry, authentication, CORS, CLI, and MCP are intentionally outside this API version.

## Reverse proxy example

This example assumes the proxy can resolve the Compose service names and restricts the dashboard to the operator network. Adjust the hosts and access rules for your network.

```caddy
app.example.com {
    @not-tailnet not remote_ip 100.64.0.0/10 fd7a:115c:a1e0::/48
    handle @not-tailnet {
        respond 403
    }

    reverse_proxy web:6572
}

api.example.com {
    reverse_proxy reviewer:6573
}
```

A containerized proxy needs a shared network with the services. A proxy on the host can use their loopback ports instead. The sandbox daemon directory is mounted read-only so a daemon restart can replace its socket.

## Optional development workflow

Reviews run without the development controller, development model, host agent skills, ticket adapter or computer connections. To use the separate development workflow, set `DEVELOPMENT_MODEL` in `.env`. The optional [development Compose file](compose.development.yaml) mounts the host skill directory read-only. Existing development installations must include it on recreation if they use the default commit and PR skill paths.

```sh
docker compose -f compose.yaml -f compose.development.yaml up -d
```

Include any local overrides explicitly when passing `-f`. For the optional ticket adapter, also configure its two host paths in `.env` and append `-f compose.multica.yaml` before `up`. The [decision inbox](docs/decision-requests.md) has its own configuration.

## Template and database upgrades

The reviewer requires Docker Sandboxes 0.39.0 or newer. At service startup it creates and removes a disposable canary using the configured local template, verifies the pinned baseline, sudo, the private Docker Engine, and shared-skill isolation, and starts the review worker only after that preflight succeeds.

Install the review template into the local Docker Sandbox runtime with:

```sh
infra/reviewer-sandbox/install.sh
```

The installer builds for the Docker host's `amd64` or `arm64` architecture, verifies every pinned input while building, loads the image into the local Sandbox template store, removes its temporary archive and Docker build tags, and prints the `REVIEW_SANDBOX_TEMPLATE` value to copy into `.env`. No registry account or package publication is required. Pass an explicit platform such as `linux/arm64` only when cross-building intentionally.

Before an image or schema upgrade, stop only the reviewer so SQLite closes cleanly, copy every `state.sqlite*` file to a timestamped directory, and record checksums. Keep the previous image and Compose file until the upgraded reviewer, web UI, and representative review artifacts have passed smoke tests.

```sh
set -a
. ./.env
set +a
backup_directory="${APP_DATA_DIRECTORY}/backups/$(date +%Y%m%d-%H%M%S)"
docker compose stop reviewer
mkdir -p "$backup_directory"
cp -a "${APP_DATA_DIRECTORY}"/state.sqlite* "$backup_directory"/
sha256sum "$backup_directory"/state.sqlite* > "$backup_directory/SHA256SUMS"
docker compose up -d reviewer
```

To roll back, stop the reviewer again, verify `SHA256SUMS`, restore the saved `state.sqlite*` files, restore the previous image and Compose file, and then start the reviewer. Migrations 2 and 3 are additive, but the database backup remains the authoritative recovery point; never run a destructive downgrade against the only copy.

## Contributing

Requirements:

- Node.js 24 or newer
- pnpm 11
- Docker Engine and Docker Sandboxes (`sbx`)
- An immutable review sandbox template built from `infra/reviewer-sandbox/`

Install dependencies and run the checks.

```sh
corepack pnpm install
corepack pnpm --filter @repo/web exec playwright install chromium
corepack pnpm check
```

For CLI usage, run the following command.

```sh
corepack pnpm --filter @repo/reviewer dev --help
```

Tests are separated by execution boundary:

- `tests/unit` contains deterministic policy and transformation tests.
- `tests/integration` exercises SQLite, files, HTTP, and process boundaries.
- `tests/e2e` launches the executable entry point as an external process.

Each group has a matching `test:unit`, `test:integration`, or `test:e2e` script for CI.

## License

[MIT](LICENSE)
