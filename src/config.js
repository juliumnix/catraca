export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL ?? 'postgres://catraca:catraca@db:5432/catraca',
    partnerApiKey: env.PARTNER_API_KEY ?? 'catraca-partner-dev-key',
    gatewayDelayScale: Number(env.GATEWAY_DELAY_SCALE ?? 1),
    sessionTtlHours: Number(env.SESSION_TTL_HOURS ?? 24),
  };
}
