import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { io as client, type Socket } from 'socket.io-client';
import type { ApiDependencies } from './app.js';
import { createRealtime } from './realtime.js';

function nextEvent(socket: Socket, event: string): Promise<void> {
  return new Promise((resolve) => { socket.once(event, () => resolve()); });
}

test('realtime events require an administrator and revoked access is disconnected', { timeout: 5_000 }, async () => {
  let allowed = true;
  const deps = {
    async verifyIdToken(token: string) { if (token !== 'admin-token') throw new Error('bad token'); return { uid: 'admin' }; },
    async findAdminId() { return allowed ? 'admin-id' : null; },
  } as unknown as ApiDependencies;
  const server = createServer();
  const realtime = createRealtime(server, deps, [], 30);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const unauthorized = client(url, { auth: { token: 'bad-token' }, transports: ['websocket'], reconnection: false });
  const authorized = client(url, { auth: { token: 'admin-token' }, transports: ['websocket'], reconnection: false, autoConnect: false });
  try {
    await nextEvent(unauthorized, 'connect_error');
    const connected = nextEvent(authorized, 'connect');
    authorized.connect();
    await connected;
    const received = nextEvent(authorized, 'data:changed');
    realtime.notifyAdminDataChanged();
    await received;
    const disconnected = nextEvent(authorized, 'disconnect');
    allowed = false;
    await disconnected;
    assert.equal(authorized.connected, false);
  } finally {
    unauthorized.close(); authorized.close();
    await new Promise<void>((resolve) => realtime.io.close(() => resolve()));
  }
});
