import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import type { ApiDependencies } from './app.js';

/** Administrators receive invalidation events, never attendance data or tokens. */
export function createRealtime(server: HttpServer, deps: ApiDependencies, allowedOrigins: string[], recheckMs = 60_000) {
  const allowed = (origin: string | undefined) => !origin || allowedOrigins.includes(origin);
  const io = new Server(server, {
    cors: { origin: (origin, callback) => callback(null, allowed(origin)) },
    allowRequest: (request, callback) => callback(null, allowed(request.headers.origin)),
  });
  async function isAdmin(token: string): Promise<boolean> {
    const identity = await deps.verifyIdToken(token);
    return Boolean(await deps.findAdminId(identity.uid));
  }
  io.use((socket, next) => {
    const token: unknown = socket.handshake.auth.token;
    if (typeof token !== 'string' || token.length > 8_192 || !/^[A-Za-z0-9._-]+$/.test(token)) {
      next(new Error('Authentication required'));
      return;
    }
    void isAdmin(token).then((ok) => {
      if (!ok) { next(new Error('Administrator access required')); return; }
      socket.data.token = token;
      next();
    }).catch(() => next(new Error('Authentication required')));
  });
  io.on('connection', (socket) => {
    let checking = false;
    const timer = setInterval(() => {
      if (checking) return;
      checking = true;
      void isAdmin(socket.data.token as string)
        .then((ok) => { if (!ok) socket.disconnect(true); })
        .catch(() => socket.disconnect(true))
        .finally(() => { checking = false; });
    }, recheckMs);
    timer.unref();
    socket.on('disconnect', () => clearInterval(timer));
  });
  return { io, notifyAdminDataChanged: () => io.emit('data:changed') };
}
