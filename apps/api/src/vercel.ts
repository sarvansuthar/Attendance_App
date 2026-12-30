import { createApiRuntime } from './runtime.js';

// Vercel invokes the Express application per request; it must not listen on a
// local port or assume that realtime subscribers share the same instance.
const runtime = createApiRuntime(process.env);
export default runtime.app;
