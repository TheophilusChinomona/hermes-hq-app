#!/bin/bash
# Build a throwaway source install with its own PM state. A selected Python
# environment on the user's existing installation must never be republished.
set -euo pipefail
project=$(pwd)
source_tree="$HOME/.hermes/hermes-agent"
bootstrap="$source_tree/.venv/bin/python"
if [[ ! -x "$bootstrap" ]]; then
  bootstrap=$(command -v python3)
fi
sandbox=$(mktemp -d "${TMPDIR:-/tmp}/hq-source-XXXXXXXX")
trap 'rm -rf "$sandbox"' EXIT
root="$sandbox/.hermes/hermes-agent"
mkdir -p "$root"
if [[ $# == 1 ]]; then
  # For a worker with a pinned, clean source tarball and no Git checkout.
  tar -xzf "$1" --strip-components 1 -C "$root"
else
  git -C "$source_tree" archive HEAD | tar -xf - -C "$root"
fi
touch "$root/.hq-throwaway-source"
(
  cd "$root"
  /usr/bin/env -i HOME="$sandbox" HERMES_HOME="$sandbox/.hermes" HERMES_RUNTIME_DIR="$sandbox/.hermes/tools" \
    PATH=/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin LANG=en_US.UTF-8 TMPDIR="$sandbox" \
    "$bootstrap" -I -c 'import os, sys; sys.path.insert(0, os.getcwd()); from pm import client; client.sync_venv(explicit=True)'
)
cd "$project"
HOME="$sandbox" node_modules/.bin/tsx scripts/isolated.ts --plugins
