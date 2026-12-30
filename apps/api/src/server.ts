import { createServer } from 'node:http';
import { createRealtime } from './http/realtime.js';
import { createApiRuntime } from './runtime.js';

const runtime = createApiRuntime(process.env);
// Vercel's Express builder may select this entry point from the start script.
// Export the app there; only open a local listener for the standalone server.
if (process.env.VERCEL !== '1') {
  const server = createServer(runtime.app);
  const realtime = createRealtime(server, runtime.deps, runtime.config.allowedOrigins);
  runtime.setNotifier(realtime.notifyAdminDataChanged);
  server.listen(runtime.config.API_PORT, runtime.config.API_HOST, () => {
    console.log(`Attendance API listening on ${runtime.config.API_HOST}:${runtime.config.API_PORT}`);
  });

  function shutdown() {
    realtime.io.close(() => { void runtime.prisma.$disconnect().finally(() => process.exit(0)); });
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

export default runtime.app;
