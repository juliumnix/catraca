#!/usr/bin/env bash
# Derruba tudo que a subida iniciou: containers, rede e volume do banco.
set -euo pipefail
cd "$(dirname "$0")/.."

docker compose down -v --remove-orphans
echo "Catraca derrubada."
