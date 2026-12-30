import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp, type ApiDependencies } from './app.js';
import { AttendanceSessionNotStoppedError } from '../attendance/publish.js';

const sessionId = '123e4567-e89b-42d3-a456-426614174000';

function dependencies(): ApiDependencies {
  return {
    async verifyIdToken(token) {
      if (token === 'bad-token') throw new Error('invalid');
      return { uid: token };
    },
    async findAdminId(uid) { return uid === 'admin-token' ? 'admin-id' : null; },
    async listCourses() { return [{ name: 'Physics' }]; },
    async findCourse(id) { return id === sessionId ? { id, name: 'Physics' } : null; },
    async createCourse(name, adminId) { return { name, adminId }; },
    async updateCourse(id, changes, adminId) { return { id, ...changes, adminId }; },
    async listSessions() { return [{ id: sessionId }]; },
    async findSession(id) { return id === sessionId ? { id, attendance: [] } : null; },
    async searchStudents(query) { return [{ name: query || 'Student' }]; },
    async listNewDevices() { return []; },
    async createSession(courseId, date, adminId) { return { courseId, date, adminId }; },
    async issueSessionQr() { return { token: 'temporary-token', expiresAt: new Date('2026-01-01T00:00:05Z') }; },
    async attendanceReport() { return []; },
    async exportAttendance(_filters, format) { return Buffer.from(format); },
    async removePendingAttendance() { return true; },
    async publishSession(id) {
      if (id !== sessionId) throw new AttendanceSessionNotStoppedError();
      return 'published';
    },
    async changeSessionStatus(_id, _adminId, action) {
      return action === 'start' ? 'ACTIVE' : action === 'stop' ? 'STOPPED' : 'DELETED';
    },
  };
}

async function withServer<T>(deps: ApiDependencies, run: (baseUrl: string) => Promise<T>, options: { allowedOrigins?: string[]; requestsPerMinute?: number; authenticatedRequestsPerMinute?: number; failedAuthRequestsPerMinute?: number } = {}): Promise<T> {
  const app = createApp(deps, options);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  try {
    return await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test('admin endpoints reject missing, invalid and non-admin identities', async () => {
  await withServer(dependencies(), async (url) => {
    for (const [header, status] of [
      ['', 401],
      ['Bearer bad-token', 401],
      ['Bearer student-token', 403],
    ] as const) {
      const response = await fetch(`${url}/v1/admin/courses`, {
        headers: header ? { Authorization: header } : {},
      });
      assert.equal(response.status, status);
      assert.equal(response.headers.get('x-powered-by'), null);
    }
  });
});

test('an admin can list and create courses with validated input', async () => {
  await withServer(dependencies(), async (url) => {
    const headers = { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' };
    const list = await fetch(`${url}/v1/admin/courses`, { headers });
    assert.equal(list.status, 200);
    assert.deepEqual(await list.json(), { courses: [{ name: 'Physics' }] });
    const invalid = await fetch(`${url}/v1/admin/courses`, { method: 'POST', headers, body: JSON.stringify({ name: '  ' }) });
    assert.equal(invalid.status, 400);
    const created = await fetch(`${url}/v1/admin/courses`, { method: 'POST', headers, body: JSON.stringify({ name: '  Physics  ' }) });
    assert.equal(created.status, 201);
    assert.deepEqual(await created.json(), { course: { name: 'Physics', adminId: 'admin-id' } });
    const update = await fetch(`${url}/v1/admin/courses/${sessionId}`, { method: 'PATCH', headers, body: JSON.stringify({ active: false }) });
    assert.equal(update.status, 200);
    assert.deepEqual(await update.json(), { course: { id: sessionId, active: false, adminId: 'admin-id' } });
    const badUpdate = await fetch(`${url}/v1/admin/courses/${sessionId}`, { method: 'PATCH', headers, body: JSON.stringify({ active: 'no' }) });
    assert.equal(badUpdate.status, 400);
  });
});

test('publication validates the session ID and exposes lifecycle conflicts', async () => {
  await withServer(dependencies(), async (url) => {
    const options = { method: 'POST', headers: { Authorization: 'Bearer admin-token' } };
    const invalid = await fetch(`${url}/v1/admin/sessions/not-a-uuid/publish`, options);
    assert.equal(invalid.status, 400);
    const conflict = await fetch(`${url}/v1/admin/sessions/123e4567-e89b-42d3-a456-426614174001/publish`, options);
    assert.equal(conflict.status, 409);
    const published = await fetch(`${url}/v1/admin/sessions/${sessionId}/publish`, options);
    assert.equal(published.status, 200);
    assert.deepEqual(await published.json(), { result: 'published' });
  });
});

test('session state changes require administrator access', async () => {
  await withServer(dependencies(), async (url) => {
    const path = `${url}/v1/admin/sessions/${sessionId}/start`;
    assert.equal((await fetch(path, { method: 'POST' })).status, 401);
    const started = await fetch(path, { method: 'POST', headers: { Authorization: 'Bearer admin-token' } });
    assert.equal(started.status, 200);
    assert.deepEqual(await started.json(), { status: 'ACTIVE' });
  });
});

test('administrators can list and create sessions', async () => {
  await withServer(dependencies(), async (url) => {
    const headers = { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' };
    const list = await fetch(`${url}/v1/admin/sessions`, { headers });
    assert.deepEqual(await list.json(), { sessions: [{ id: sessionId }] });
    const invalid = await fetch(`${url}/v1/admin/sessions`, { method: 'POST', headers, body: JSON.stringify({ courseId: 'invalid', date: '2026-01-01' }) });
    assert.equal(invalid.status, 400);
    const created = await fetch(`${url}/v1/admin/sessions`, { method: 'POST', headers, body: JSON.stringify({ courseId: sessionId, date: '2026-01-01' }) });
    assert.equal(created.status, 201);
    assert.deepEqual(await created.json(), { session: { courseId: sessionId, date: '2026-01-01', adminId: 'admin-id' } });
  });
});

test('QR issuance is restricted to administrators and returns no-store headers', async () => {
  await withServer(dependencies(), async (url) => {
    const endpoint = `${url}/v1/admin/sessions/${sessionId}/qr`;
    assert.equal((await fetch(endpoint, { method: 'POST' })).status, 401);
    const response = await fetch(endpoint, { method: 'POST', headers: { Authorization: 'Bearer admin-token' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json() as { token: string }).token, 'temporary-token');
  });
});

test('admin review and student search endpoints require authorization', async () => {
  await withServer(dependencies(), async (url) => {
    const headers = { Authorization: 'Bearer admin-token' };
    assert.equal((await fetch(`${url}/v1/admin/students`)).status, 401);
    const students = await fetch(`${url}/v1/admin/students?search=Alex`, { headers });
    assert.deepEqual(await students.json(), { students: [{ name: 'Alex' }] });
    const session = await fetch(`${url}/v1/admin/sessions/${sessionId}`, { headers });
    assert.deepEqual(await session.json(), { session: { id: sessionId, attendance: [] } });
    const course = await fetch(`${url}/v1/admin/courses/${sessionId}`, { headers });
    assert.deepEqual(await course.json(), { course: { id: sessionId, name: 'Physics' } });
  });
});

test('rate-limits requests and only allows configured browser origins', async () => {
  await withServer(dependencies(), async (url) => {
    const headers = { Origin: 'https://portal.example', Authorization: 'Bearer admin-token' };
    const first = await fetch(`${url}/v1/admin/courses`, { headers });
    assert.equal(first.headers.get('access-control-allow-origin'), 'https://portal.example');
    const second = await fetch(`${url}/v1/admin/courses`, { headers: { ...headers, Origin: 'https://other.example' } });
    assert.equal(second.headers.get('access-control-allow-origin'), null);
    assert.equal((await fetch(`${url}/v1/admin/courses`, { headers })).status, 429);
  }, { allowedOrigins: ['https://portal.example'], requestsPerMinute: 2 });
});

test('limits each verified account independently on a shared network', async () => {
  const deps = dependencies();
  deps.findAdminId = async () => 'admin-id';
  await withServer(deps, async (url) => {
    const request = (token: string) => fetch(`${url}/v1/admin/courses`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal((await request('student-one')).status, 200);
    assert.equal((await request('student-one')).status, 200);
    assert.equal((await request('student-one')).status, 429);
    assert.equal((await request('student-two')).status, 200);
  }, { requestsPerMinute: 20, authenticatedRequestsPerMinute: 2 });
});

test('limits failed authentication without blocking a verified user on the same network', async () => {
  await withServer(dependencies(), async (url) => {
    const invalid = () => fetch(`${url}/v1/admin/courses`, { headers: { Authorization: 'Bearer bad-token' } });
    assert.equal((await invalid()).status, 401);
    assert.equal((await invalid()).status, 401);
    assert.equal((await invalid()).status, 429);
    assert.equal((await fetch(`${url}/v1/admin/courses`, { headers: { Authorization: 'Bearer admin-token' } })).status, 200);
  }, { requestsPerMinute: 20, failedAuthRequestsPerMinute: 2 });
});

test('attendance reports and exports require admin access and validate filters', async () => {
  await withServer(dependencies(), async (url) => {
    assert.equal((await fetch(`${url}/v1/admin/attendance`)).status, 401);
    const headers = { Authorization: 'Bearer admin-token' };
    assert.equal((await fetch(`${url}/v1/admin/attendance?status=ABSENT`, { headers })).status, 400);
    const report = await fetch(`${url}/v1/admin/attendance?order=asc`, { headers });
    assert.deepEqual(await report.json(), { attendance: [] });
    const pdf = await fetch(`${url}/v1/admin/attendance/export.pdf`, { headers });
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.equal(await pdf.text(), 'pdf');
  });
});

test('only an administrator can remove a pending attendance record', async () => {
  await withServer(dependencies(), async (url) => {
    const path = `${url}/v1/admin/sessions/${sessionId}/attendance/${sessionId}`;
    assert.equal((await fetch(path, { method: 'DELETE' })).status, 401);
    const response = await fetch(path, { method: 'DELETE', headers: { Authorization: 'Bearer admin-token' } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { removed: true });
  });
});
