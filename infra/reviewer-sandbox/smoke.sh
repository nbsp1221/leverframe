#!/bin/sh
set -eu

expected_node="v${LEVERFRAME_EXPECTED_NODE_VERSION:?}"
expected_pnpm="${LEVERFRAME_EXPECTED_PNPM_VERSION:?}"
expected_mise="${LEVERFRAME_EXPECTED_MISE_VERSION:?}"
expected_uv="${LEVERFRAME_EXPECTED_UV_VERSION:?}"
expected_devcontainer="${LEVERFRAME_EXPECTED_DEVCONTAINER_VERSION:?}"
expected_codex="codex-cli ${LEVERFRAME_EXPECTED_CODEX_VERSION:?}"

node_version="$(node --version)"
pnpm_version="$(pnpm --version)"
mise_version="$(mise --version | awk '{print $1}')"
uv_version="$(uv --version | awk '{print $2}')"
devcontainer_version="$(devcontainer --version)"
codex_version="$(codex --version)"

[ "${node_version}" = "${expected_node}" ]
[ "${pnpm_version}" = "${expected_pnpm}" ]
[ "${mise_version}" = "${expected_mise}" ]
[ "${uv_version}" = "${expected_uv}" ]
[ "${devcontainer_version}" = "${expected_devcontainer}" ]
if [ "${codex_version}" != "${expected_codex}" ]; then
  printf 'Expected %s, found %s\n' "${expected_codex}" "${codex_version}" >&2
  exit 1
fi

printf 'node=%s\n' "${node_version}"
printf 'pnpm=%s\n' "${pnpm_version}"
printf 'mise=%s\n' "${mise_version}"
printf 'uv=%s\n' "${uv_version}"
printf 'devcontainer=%s\n' "${devcontainer_version}"
printf 'codex=%s\n' "${codex_version}"

if [ "${1:-image}" = 'sandbox' ]; then
  sudo -n true
  docker info >/dev/null
  if grep -E '/home/agent/(\.agents|\.claude|\.codex)/skills([ /]|$)' /proc/self/mountinfo >/dev/null; then
    echo 'shared agent skills mount detected' >&2
    exit 1
  fi
  printf 'sudo=available\n'
  printf 'docker=%s\n' "$(docker version --format '{{.Server.Version}}')"
  printf 'shared_skills=disabled\n'
fi
