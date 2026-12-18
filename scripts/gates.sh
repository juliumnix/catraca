#!/usr/bin/env bash
# Gates do projeto: verificação dos documentos (PRD, contratos, estado) + testes automatizados.
# Roda num container construído a partir da árvore atual, contra um banco de testes separado.
# Se o produto não estava no ar, derruba o que os gates subiram.
set -euo pipefail
cd "$(dirname "$0")/.."

WAS_UP="$(docker compose ps -q app 2>/dev/null || true)"
cleanup() {
  if [ -z "$WAS_UP" ]; then
    docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

docker compose build app
docker compose up -d --wait db

docker compose run --rm --no-deps \
  -e DATABASE_URL=postgres://catraca:catraca@db:5432/catraca_test \
  -e GATEWAY_DELAY_SCALE=0.001 \
  app sh -c 'node scripts/check-docs.js && node --test --test-concurrency=1 "test/**/*.test.js"'

echo "gates: OK"
