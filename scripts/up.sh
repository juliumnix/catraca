#!/usr/bin/env bash
# Sobe o produto a partir de um clone limpo, com a seed carregada, num único comando.
# Uso: ./scripts/up.sh        (porta do host: APP_PORT, padrão 3000)
set -euo pipefail
cd "$(dirname "$0")/.."

docker compose up -d --build --wait
PORT="${APP_PORT:-3000}"
echo
echo "Catraca no ar."
echo "  WEB: http://localhost:${PORT}"
echo "  API: http://localhost:${PORT}/api/partner  (cabeçalho X-Api-Key; ver README)"
