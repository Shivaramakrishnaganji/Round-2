import { createAppRuntime } from './app.js';
import { loadConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const runtime = await createAppRuntime(config);
  await runtime.start();

  console.log(
    `[krikbuzz-live] Server (${config.instanceId}) listening on http://localhost:${config.port} ` +
      `| db=${runtime.store.kind} | pubsub=${runtime.pubsub.mode} | ai=${runtime.aiService.providerName}`
  );

  const shutdown = async (signal: string) => {
    console.log(`[krikbuzz-live] Received ${signal}, shutting down cleanly...`);
    await runtime.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[krikbuzz-live] Fatal startup error:', err);
  process.exit(1);
});
