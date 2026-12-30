'use client';

import { useEffect, useRef, useState } from 'react';
import type { IScannerControls } from '@zxing/browser';

export function Scanner({ onScan, onClose }: { onScan: (value: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let scanned = false;
    let controls: IScannerControls | undefined;
    async function start() {
      try {
        const { BrowserQRCodeReader } = await import('@zxing/browser');
        if (!video.current || !active) return;
        const reader = new BrowserQRCodeReader();
        const created = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' } }, audio: false },
          video.current,
          (result) => {
            if (!result || scanned || !active) return;
            scanned = true;
            controls?.stop();
            onScan(result.getText());
          },
        );
        controls = created;
        if (!active || scanned) controls.stop();
      } catch {
        if (active) setError('Camera access is unavailable. Allow camera access and use HTTPS, then try again.');
      }
    }
    void start();
    return () => { active = false; controls?.stop(); };
  }, [onScan]);

  return (
    <div className="fixed inset-0 z-10 grid place-items-center bg-[#10261eb3] p-5" role="dialog" aria-modal="true" aria-labelledby="scan-title">
      <section className="w-full max-w-md rounded-3xl bg-white p-7 shadow-2xl">
        <div className="flex items-center justify-between gap-4"><h2 id="scan-title" className="text-xl font-semibold">Scan attendance QR</h2><button type="button" onClick={onClose} className="rounded-full px-3 py-2 text-sm font-semibold text-[#426656] hover:bg-[#eef5f0]">Close</button></div>
        <div className="mt-5 overflow-hidden rounded-2xl bg-[#eaf2ed]"><video ref={video} className="aspect-square w-full object-cover" muted playsInline aria-label="Camera preview" /></div>
        {error ? <p role="alert" className="mt-4 text-sm text-[#9b4939]">{error}</p> : <p className="mt-4 text-sm text-[#647971]">Point your camera at the code displayed by your instructor.</p>}
      </section>
    </div>
  );
}
