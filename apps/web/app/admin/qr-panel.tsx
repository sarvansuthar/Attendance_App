'use client';

import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import QRCode from 'qrcode';
import { adminApi } from '../lib/admin-client';

export function QrPanel({ user, sessionId, onClose }: { user: User; sessionId: string; onClose: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let sequence = 0;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      const request = ++sequence;
      try {
        const result = await adminApi<{ token: string; expiresAt: string }>(user, `/sessions/${sessionId}/qr`, { method: 'POST' });
        const image = await QRCode.toDataURL(result.token, { errorCorrectionLevel: 'M', margin: 2, width: 320 });
        if (!active || request !== sequence) return;
        const remaining = new Date(result.expiresAt).getTime() - Date.now();
        if (remaining <= 0) { setQr(null); return; }
        setError('');
        setQr(image);
        if (expiryTimer) clearTimeout(expiryTimer);
        expiryTimer = setTimeout(() => { if (active) setQr(null); }, remaining);
      } catch (cause) {
        if (!active || request !== sequence) return;
        setQr(null);
        setError(cause instanceof Error ? cause.message : 'Could not refresh the QR code.');
      }
    }
    void refresh();
    const interval = setInterval(() => { void refresh(); }, 5_000);
    return () => { active = false; clearInterval(interval); if (expiryTimer) clearTimeout(expiryTimer); };
  }, [user, sessionId]);

  return (
    <div className="fixed inset-0 z-10 grid place-items-center bg-[#10261eb3] p-5" role="dialog" aria-modal="true" aria-labelledby="qr-title">
      <div className="w-full max-w-sm rounded-3xl bg-white p-7 text-center shadow-2xl">
        <div className="flex items-center justify-between gap-4 text-left">
          <div><p className="text-xs font-bold uppercase tracking-widest text-[#6f9b87]">Active session</p><h2 id="qr-title" className="mt-1 text-xl font-semibold">Attendance QR</h2></div>
          <button type="button" onClick={onClose} className="rounded-full px-3 py-2 text-sm font-semibold text-[#426656] hover:bg-[#eef5f0]">Close</button>
        </div>
        <div className="mt-5 grid min-h-64 place-items-center rounded-2xl bg-[#f4f8f5] p-3">
          {qr ? <img src={qr} alt="Attendance QR code" width={280} height={280} /> : <p className="text-sm text-[#637b6e]">{error || 'Preparing a fresh QR code…'}</p>}
        </div>
        <p className="mt-4 text-sm text-[#6a7e74]">This code refreshes every five seconds.</p>
      </div>
    </div>
  );
}
