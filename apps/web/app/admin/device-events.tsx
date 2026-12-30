'use client';

import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { adminApi } from '../lib/admin-client';

type DeviceEvent = { id: string; createdAt: string; student: { name: string; email: string } };

export function DeviceEvents({ user, refreshVersion }: { user: User; refreshVersion: number }) {
  const [events, setEvents] = useState<DeviceEvent[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void adminApi<{ devices: DeviceEvent[] }>(user, '/security/new-devices')
      .then((result) => { if (active) setEvents(result.devices); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load device activity.'); });
    return () => { active = false; };
  }, [user, refreshVersion]);
  return (
    <section className="mt-6 rounded-3xl border border-[#e0ebe3] bg-white p-6 sm:p-7">
      <h2 className="text-lg font-semibold">New device activity</h2>
      <p className="mt-1 text-sm text-[#7d9084]">New device identifiers are flagged for review; sign-in is not blocked.</p>
      {error && <p role="alert" className="mt-4 text-sm text-[#9b4939]">{error}</p>}
      <ul className="mt-5 max-h-72 divide-y divide-[#edf2ee] overflow-y-auto">{events.map((event) => <li key={event.id} className="flex flex-wrap justify-between gap-3 py-3 text-sm"><div><p className="font-semibold">{event.student.name}</p><p className="mt-1 text-xs text-[#84988b]">{event.student.email}</p></div><span className="text-xs text-[#647971]">{new Date(event.createdAt).toLocaleString()}</span></li>)}</ul>
      {!events.length && !error && <p className="py-4 text-sm text-[#83948a]">No new-device activity recorded.</p>}
    </section>
  );
}
