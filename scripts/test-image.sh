#!/usr/bin/env bash
set -euo pipefail

container=$(docker run -d --platform linux/amd64 -p 127.0.0.1::8080 "$1")
trap 'docker rm -f "$container" >/dev/null' EXIT
address=$(docker port "$container" 8080/tcp)
node scripts/smoke.mjs "http://$address" "$2"
