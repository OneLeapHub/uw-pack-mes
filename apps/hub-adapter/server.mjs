import { loadEnvFiles } from './src/config.mjs';
import { createAdapter } from './src/adapter.mjs';

loadEnvFiles();

const adapter = createAdapter();

try {
  const { port, host } = await adapter.listen();
  console.log(`[hub-adapter] ${adapter.config.systemId} listening on http://${host}:${port}`);
} catch (err) {
  console.error(`[hub-adapter] failed to start: ${err?.message ?? err}`);
  process.exit(1);
}

const shutdown = async () => {
  try {
    await adapter.close();
  } finally {
    process.exit(0);
  }
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);