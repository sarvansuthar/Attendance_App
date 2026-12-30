import express, { type Application, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit, type Store } from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import { AttendanceSessionNotFoundError, AttendanceSessionNotStoppedError, type PublishResult } from '../attendance/publish.js';
import { InvalidSessionTransitionError, type SessionStatus } from '../attendance/session.js';
import type { ManagedSessionAction } from '../attendance/change-session-status.js';
import { CourseNotFoundError, InvalidAttendanceDateError } from '../attendance/create-session.js';
import { AttendanceSessionNotActiveError } from '../attendance/issue-session-qr.js';
import { InvalidReportFilterError, ReportTooLargeError, parseAttendanceFilters, type AttendanceFilters, type AttendanceReportRow } from '../reports/attendance-report.js';
import { SessionCannotBeCorrectedError } from '../attendance/remove-pending.js';
import { RegistrationError } from '../registration/registration.js';
import { LogoutRestrictedError, StudentNotRegisteredError, StudentSessionError } from '../student/device-session.js';
import { AttendanceAlreadyMarkedError, InvalidAttendanceQrError } from '../attendance/mark-attendance.js';

export interface ApiDependencies {
  /** Must verify signature, issuer, audience, expiry and revocation. */
  verifyIdToken(token: string): Promise<{ uid: string }>;
  findAdminId(firebaseUid: string): Promise<string | null>;
  listCourses(): Promise<unknown[]>;
  findCourse(courseId: string): Promise<unknown | null>;
  createCourse(name: string, adminId: string): Promise<unknown>;
  updateCourse(courseId: string, changes: { name?: string; active?: boolean }, adminId: string): Promise<unknown>;
  listSessions(): Promise<unknown[]>;
  findSession(sessionId: string): Promise<unknown | null>;
  searchStudents(query: string): Promise<unknown[]>;
  listNewDevices(): Promise<unknown[]>;
  createSession(courseId: string, date: string, adminId: string): Promise<unknown>;
  issueSessionQr(sessionId: string): Promise<{ token: string; expiresAt: Date }>;
  publishSession(sessionId: string, adminId: string): Promise<PublishResult>;
  changeSessionStatus(sessionId: string, adminId: string, action: ManagedSessionAction): Promise<SessionStatus>;
  attendanceReport(filters: AttendanceFilters): Promise<AttendanceReportRow[]>;
  exportAttendance(filters: AttendanceFilters, format: 'xlsx' | 'pdf', adminId: string): Promise<Buffer>;
  removePendingAttendance(sessionId: string, studentId: string, adminId: string): Promise<boolean>;
  registration?: {
    requestOtp(uid: string): Promise<{ challengeId: string; expiresAt: Date }>;
    confirmOtp(uid: string, challengeId: string, code: string): Promise<void>;
    complete(uid: string, name: string, whatsappNumber: string): Promise<{ id: string; name: string; email: string }>;
  };
  student?: {
    openSession(uid: string, deviceId: string): Promise<{ token: string; newDevice: boolean }>;
    resolveSession(uid: string, token: string): Promise<{ id: string; studentId: string }>;
    profile(studentId: string): Promise<unknown>;
    history(studentId: string): Promise<unknown[]>;
    mark(studentId: string, deviceSessionId: string, token: string): Promise<{ sessionId: string; markedAt: Date; logoutBlockedUntil: Date }>;
    logout(studentId: string, deviceSessionId: string): Promise<void>;
  };
}

function asyncHandler(fn: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res, next) => { void fn(req, res).catch(next); };
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Create an API application; do not expose it until HTTPS, deployment
 * configuration and integration tests are in place.
 * Routes require a Firebase identity and the appropriate application role or
 * student device session.
 */
export function createApp(deps: ApiDependencies, options: {
  allowedOrigins?: string[];
  requestsPerMinute?: number;
  authenticatedRequestsPerMinute?: number;
  failedAuthRequestsPerMinute?: number;
  rateLimitStores?: { network: Store; failedAuth: Store; authenticated: Store };
  trustProxy?: boolean;
  onAdminDataChanged?: () => void;
  secureCookies?: boolean;
} = {}): Application {
  const app = express();
  const notify = () => { try { options.onAdminDataChanged?.(); } catch { console.error('Realtime notification failed'); } };
  app.disable('x-powered-by');
  if (options.trustProxy) app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ credentials: true, origin: (origin, callback) => callback(null, !origin || (options.allowedOrigins ?? []).includes(origin)) }));
  // Many students may share one campus IP. Keep a broad network limit before
  // authentication, then limit verified accounts and failed authentication
  // separately so one user cannot consume the entire class's allowance.
  app.use(rateLimit({
    windowMs: 60_000, limit: options.requestsPerMinute ?? 2000, standardHeaders: 'draft-8', legacyHeaders: false,
    ...(options.rateLimitStores ? { store: options.rateLimitStores.network } : {}),
  }));
  const failedAuthLimit = rateLimit({
    windowMs: 60_000, limit: options.failedAuthRequestsPerMinute ?? 120, standardHeaders: 'draft-8', legacyHeaders: false,
    ...(options.rateLimitStores ? { store: options.rateLimitStores.failedAuth } : {}),
  });
  const authenticatedLimit = rateLimit({
    windowMs: 60_000, limit: options.authenticatedRequestsPerMinute ?? 120, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (_req, res) => String(res.locals.firebaseUid),
    ...(options.rateLimitStores ? { store: options.rateLimitStores.authenticated } : {}),
  });
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '16kb', strict: true }));
  app.use(cookieParser());

  const firebaseOnly: RequestHandler = (req, res, next) => {
    const header = req.get('authorization');
    const match = header && /^Bearer ([A-Za-z0-9._-]+)$/.exec(header);
    if (!match?.[1] || match[1].length > 8_192) {
      failedAuthLimit(req, res, () => { res.status(401).json({ error: 'Authentication required' }); });
      return;
    }
    void deps.verifyIdToken(match[1]).then(
      (identity) => { res.locals.firebaseUid = identity.uid; return authenticatedLimit(req, res, next); },
      () => failedAuthLimit(req, res, () => { res.status(401).json({ error: 'Invalid authentication token' }); }),
    ).catch(next);
  };

  const adminOnly: RequestHandler = (req, res, next) => {
    firebaseOnly(req, res, (error?: unknown) => {
      if (error) { next(error); return; }
      void deps.findAdminId(res.locals.firebaseUid as string).then((adminId) => {
        if (!adminId) { res.status(403).json({ error: 'Administrator access required' }); return; }
        res.locals.adminId = adminId;
        next();
      }).catch(next);
    });
  };

  function registrationError(error: unknown, res: Response) {
    if (!(error instanceof RegistrationError)) throw error;
    const status = error.code === 'cooldown' ? 429 : error.code === 'already-registered' ? 409 : 400;
    res.status(status).json({ error: error.message });
  }

  app.post('/v1/registration/otp', firebaseOnly, asyncHandler(async (_req, res) => {
    if (!deps.registration) { res.status(503).json({ error: 'Student registration is not available' }); return; }
    try { res.status(200).json(await deps.registration.requestOtp(res.locals.firebaseUid as string)); }
    catch (error) { registrationError(error, res); }
  }));

  app.post('/v1/registration/verify', firebaseOnly, asyncHandler(async (req, res) => {
    if (!deps.registration) { res.status(503).json({ error: 'Student registration is not available' }); return; }
    const body: unknown = req.body;
    const input = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
    if (typeof input.challengeId !== 'string' || !uuidPattern.test(input.challengeId) || typeof input.code !== 'string' || !/^\d{6}$/.test(input.code)) {
      res.status(400).json({ error: 'Invalid verification code' }); return;
    }
    try {
      await deps.registration.confirmOtp(res.locals.firebaseUid as string, input.challengeId, input.code);
      res.status(200).json({ verified: true });
    } catch (error) { registrationError(error, res); }
  }));

  app.post('/v1/registration/complete', firebaseOnly, asyncHandler(async (req, res) => {
    if (!deps.registration) { res.status(503).json({ error: 'Student registration is not available' }); return; }
    const body: unknown = req.body;
    const input = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 120 ||
        typeof input.whatsappNumber !== 'string' || !input.whatsappNumber.trim() || input.whatsappNumber.trim().length > 32 || /[\r\n]/.test(input.whatsappNumber)) {
      res.status(400).json({ error: 'Provide a name and WhatsApp mobile number' }); return;
    }
    const phone = input.whatsappNumber.trim();
    const digits = phone.replace(/\D/g, '');
    if (!/^\+?[\d ()-]+$/.test(phone) || digits.length < 7 || digits.length > 15) {
      res.status(400).json({ error: 'Provide a valid WhatsApp mobile number' }); return;
    }
    try {
      const student = await deps.registration.complete(res.locals.firebaseUid as string, input.name.trim(), phone);
      notify();
      res.status(201).json({ student });
    } catch (error) { registrationError(error, res); }
  }));

  const studentOnly: RequestHandler = (req, res, next) => {
    firebaseOnly(req, res, (error?: unknown) => {
      if (error) { next(error); return; }
      if (!deps.student) { res.status(503).json({ error: 'Student access is not available' }); return; }
      const headerToken = req.get('x-device-session');
      const cookieValue: unknown = req.cookies?.attendance_session;
      const cookieToken = typeof cookieValue === 'string' ? cookieValue : undefined;
      const token = headerToken || cookieToken;
      if (!token) { res.status(401).json({ error: 'Student session is required' }); return; }
      if (!headerToken && req.method !== 'GET' && !(options.allowedOrigins ?? []).includes(req.get('origin') ?? '')) {
        res.status(403).json({ error: 'Invalid request origin' }); return;
      }
      void deps.student.resolveSession(res.locals.firebaseUid as string, token).then((session) => {
        res.locals.studentSession = session;
        next();
      }).catch((cause: unknown) => {
        if (cause instanceof StudentSessionError) res.status(401).json({ error: cause.message });
        else next(cause);
      });
    });
  };

  const cookieOptions = { httpOnly: true, secure: options.secureCookies ?? false, sameSite: 'lax' as const, path: '/v1/student' };
  app.post('/v1/student/device-sessions', firebaseOnly, asyncHandler(async (req, res) => {
    if (!deps.student) { res.status(503).json({ error: 'Student access is not available' }); return; }
    const body: unknown = req.body;
    const input = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
    if (typeof input.deviceId !== 'string' || !uuidPattern.test(input.deviceId) || (input.client !== 'web' && input.client !== 'android')) {
      res.status(400).json({ error: 'A valid device ID and client type are required' }); return;
    }
    if (input.client === 'web' && !(options.allowedOrigins ?? []).includes(req.get('origin') ?? '')) {
      res.status(403).json({ error: 'Invalid request origin' }); return;
    }
    try {
      const session = await deps.student.openSession(res.locals.firebaseUid as string, input.deviceId);
      if (session.newDevice) notify();
      if (input.client === 'web') { res.cookie('attendance_session', session.token, cookieOptions); res.status(201).json({ created: true, newDevice: session.newDevice }); }
      else res.status(201).json({ token: session.token, newDevice: session.newDevice });
    } catch (error) {
      if (error instanceof StudentNotRegisteredError) res.status(404).json({ error: error.message });
      else throw error;
    }
  }));

  app.get('/v1/student/me', studentOnly, asyncHandler(async (_req, res) => {
    const session = res.locals.studentSession as { id: string; studentId: string };
    res.status(200).json({ student: await deps.student!.profile(session.studentId) });
  }));

  app.get('/v1/student/history', studentOnly, asyncHandler(async (_req, res) => {
    const session = res.locals.studentSession as { id: string; studentId: string };
    res.status(200).json({ history: await deps.student!.history(session.studentId) });
  }));

  app.post('/v1/student/attendance', studentOnly, asyncHandler(async (req, res) => {
    const body: unknown = req.body;
    const token = typeof body === 'object' && body !== null && 'token' in body ? body.token : undefined;
    if (typeof token !== 'string' || token.length > 256) { res.status(400).json({ error: 'Invalid attendance QR code' }); return; }
    const session = res.locals.studentSession as { id: string; studentId: string };
    try {
      const attendance = await deps.student!.mark(session.studentId, session.id, token);
      notify();
      res.status(201).json({ attendance });
    } catch (error) {
      if (error instanceof InvalidAttendanceQrError) res.status(400).json({ error: error.message });
      else if (error instanceof AttendanceAlreadyMarkedError) res.status(409).json({ error: error.message });
      else if (error instanceof StudentSessionError) res.status(401).json({ error: error.message });
      else throw error;
    }
  }));

  app.post('/v1/student/logout', studentOnly, asyncHandler(async (_req, res) => {
    const session = res.locals.studentSession as { id: string; studentId: string };
    try {
      await deps.student!.logout(session.studentId, session.id);
      res.clearCookie('attendance_session', cookieOptions);
      res.status(200).json({ loggedOut: true });
    } catch (error) {
      if (error instanceof LogoutRestrictedError) res.status(423).json({ error: error.message, until: error.until });
      else if (error instanceof StudentSessionError) res.status(401).json({ error: error.message });
      else throw error;
    }
  }));

  app.get('/v1/admin/courses', adminOnly, asyncHandler(async (_req, res) => {
    res.status(200).json({ courses: await deps.listCourses() });
  }));

  app.get('/v1/admin/courses/:courseId', adminOnly, asyncHandler(async (req, res) => {
    const courseId = req.params.courseId;
    if (!courseId || !uuidPattern.test(courseId)) {
      res.status(400).json({ error: 'Invalid course ID' });
      return;
    }
    const course = await deps.findCourse(courseId);
    if (!course) res.status(404).json({ error: 'Course not found' });
    else res.status(200).json({ course });
  }));

  app.post('/v1/admin/courses', adminOnly, asyncHandler(async (req, res) => {
    const body = req.body;
    const name = typeof body === 'object' && body !== null && 'name' in body ? body.name : undefined;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 200) {
      res.status(400).json({ error: 'Course name must contain 1 to 200 characters' });
      return;
    }
    const course = await deps.createCourse(name.trim(), res.locals.adminId!);
    notify();
    res.status(201).json({ course });
  }));

  app.patch('/v1/admin/courses/:courseId', adminOnly, asyncHandler(async (req, res) => {
    const courseId = req.params.courseId;
    const body = req.body;
    if (!courseId || !uuidPattern.test(courseId) || typeof body !== 'object' || body === null || Array.isArray(body)) {
      res.status(400).json({ error: 'Invalid course update' });
      return;
    }
    const input = body as Record<string, unknown>;
    if (Object.keys(input).some((key) => key !== 'name' && key !== 'active') || !Object.keys(input).length) {
      res.status(400).json({ error: 'Provide a course name or active status' });
      return;
    }
    const changes: { name?: string; active?: boolean } = {};
    if ('name' in input) {
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 200) {
        res.status(400).json({ error: 'Course name must contain 1 to 200 characters' });
        return;
      }
      changes.name = input.name.trim();
    }
    if ('active' in input) {
      if (typeof input.active !== 'boolean') {
        res.status(400).json({ error: 'Active status must be a boolean' });
        return;
      }
      changes.active = input.active;
    }
    try {
      const course = await deps.updateCourse(courseId, changes, res.locals.adminId!);
      notify();
      res.status(200).json({ course });
    } catch (error) {
      if (error instanceof CourseNotFoundError) res.status(404).json({ error: error.message });
      else throw error;
    }
  }));

  app.get('/v1/admin/sessions', adminOnly, asyncHandler(async (_req, res) => {
    res.status(200).json({ sessions: await deps.listSessions() });
  }));

  app.get('/v1/admin/sessions/:sessionId', adminOnly, asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!sessionId || !uuidPattern.test(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID' });
      return;
    }
    const session = await deps.findSession(sessionId);
    if (!session) res.status(404).json({ error: 'Attendance session not found' });
    else res.status(200).json({ session });
  }));

  app.delete('/v1/admin/sessions/:sessionId/attendance/:studentId', adminOnly, asyncHandler(async (req, res) => {
    const { sessionId, studentId } = req.params;
    if (!sessionId || !studentId || !uuidPattern.test(sessionId) || !uuidPattern.test(studentId)) {
      res.status(400).json({ error: 'Invalid session or student ID' });
      return;
    }
    try {
      const removed = await deps.removePendingAttendance(sessionId, studentId, res.locals.adminId!);
      if (removed) notify();
      res.status(200).json({ removed });
    } catch (error) {
      if (error instanceof AttendanceSessionNotFoundError) res.status(404).json({ error: error.message });
      else if (error instanceof SessionCannotBeCorrectedError) res.status(409).json({ error: error.message });
      else throw error;
    }
  }));

  app.get('/v1/admin/students', adminOnly, asyncHandler(async (req, res) => {
    const query = req.query.search;
    if (query !== undefined && (typeof query !== 'string' || query.length > 200)) {
      res.status(400).json({ error: 'Invalid student search' });
      return;
    }
    res.status(200).json({ students: await deps.searchStudents(typeof query === 'string' ? query.trim() : '') });
  }));

  app.get('/v1/admin/security/new-devices', adminOnly, asyncHandler(async (_req, res) => {
    res.status(200).json({ devices: await deps.listNewDevices() });
  }));

  app.get('/v1/admin/attendance', adminOnly, asyncHandler(async (req, res) => {
    try {
      const filters = parseAttendanceFilters(req.query);
      res.status(200).json({ attendance: await deps.attendanceReport(filters) });
    } catch (error) {
      if (error instanceof InvalidReportFilterError || error instanceof ReportTooLargeError) res.status(400).json({ error: error.message });
      else throw error;
    }
  }));

  for (const format of ['xlsx', 'pdf'] as const) {
    app.get(`/v1/admin/attendance/export.${format}`, adminOnly, asyncHandler(async (req, res) => {
      try {
        const filters = parseAttendanceFilters(req.query);
        const output = await deps.exportAttendance(filters, format, res.locals.adminId!);
        res.set('Content-Type', format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf');
        res.set('Content-Disposition', `attachment; filename="attendance.${format}"`);
        res.status(200).send(output);
      } catch (error) {
        if (error instanceof InvalidReportFilterError || error instanceof ReportTooLargeError) res.status(400).json({ error: error.message });
        else throw error;
      }
    }));
  }

  app.post('/v1/admin/sessions', adminOnly, asyncHandler(async (req, res) => {
    const body = req.body;
    const courseId = typeof body === 'object' && body !== null && 'courseId' in body ? body.courseId : undefined;
    const date = typeof body === 'object' && body !== null && 'date' in body ? body.date : undefined;
    if (typeof courseId !== 'string' || !uuidPattern.test(courseId) || typeof date !== 'string') {
      res.status(400).json({ error: 'A valid course ID and attendance date are required' });
      return;
    }
    try {
      const session = await deps.createSession(courseId, date, res.locals.adminId!);
      notify();
      res.status(201).json({ session });
    } catch (error) {
      if (error instanceof CourseNotFoundError) {
        res.status(404).json({ error: error.message });
      } else if (error instanceof InvalidAttendanceDateError) {
        res.status(400).json({ error: error.message });
      } else {
        throw error;
      }
    }
  }));

  app.post('/v1/admin/sessions/:sessionId/publish', adminOnly, asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!sessionId || !uuidPattern.test(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID' });
      return;
    }
    try {
      const result = await deps.publishSession(sessionId, res.locals.adminId!);
      if (result === 'published') notify();
      res.status(200).json({ result });
    } catch (error) {
      if (error instanceof AttendanceSessionNotFoundError) {
        res.status(404).json({ error: error.message });
      } else if (error instanceof AttendanceSessionNotStoppedError) {
        res.status(409).json({ error: error.message });
      } else {
        throw error;
      }
    }
  }));

  app.post('/v1/admin/sessions/:sessionId/qr', adminOnly, asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!sessionId || !uuidPattern.test(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID' });
      return;
    }
    try {
      res.status(200).json(await deps.issueSessionQr(sessionId));
    } catch (error) {
      if (error instanceof AttendanceSessionNotFoundError) {
        res.status(404).json({ error: error.message });
      } else if (error instanceof AttendanceSessionNotActiveError) {
        res.status(409).json({ error: error.message });
      } else {
        throw error;
      }
    }
  }));

  for (const action of ['start', 'stop', 'delete'] as const) {
    app.post(`/v1/admin/sessions/:sessionId/${action}`, adminOnly, asyncHandler(async (req, res) => {
      const sessionId = req.params.sessionId;
      if (!sessionId || !uuidPattern.test(sessionId)) {
        res.status(400).json({ error: 'Invalid session ID' });
        return;
      }
      try {
        const status = await deps.changeSessionStatus(sessionId, res.locals.adminId!, action);
        notify();
        res.status(200).json({ status });
      } catch (error) {
        if (error instanceof AttendanceSessionNotFoundError) {
          res.status(404).json({ error: error.message });
        } else if (error instanceof InvalidSessionTransitionError) {
          res.status(409).json({ error: error.message });
        } else {
          throw error;
        }
      }
    }));
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const code = typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined;
    const status = code === 400 || code === 413 ? code : 500;
    res.status(status).json({ error: status === 400 ? 'Invalid request body' : status === 413 ? 'Request body too large' : 'Internal server error' });
  });
  return app;
}
