#!/usr/bin/env bash
set -euo pipefail

cd -- "$1"
jq -er '.parts[].file' manifest.json | while IFS= read -r part; do
  cat -- "$part"
done
