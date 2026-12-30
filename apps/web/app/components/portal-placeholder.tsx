import Link from 'next/link';

export function PortalPlaceholder({ title, description }: { title: string; description: string }) {
  return (
    <main className="grid min-h-screen place-items-center bg-[#f4f7f6] px-6 py-16 text-[#162b2a]">
      <section className="w-full max-w-lg rounded-3xl border border-[#dae8e0] bg-white p-8 shadow-[0_12px_45px_rgba(24,77,61,0.06)] sm:p-10">
        <Link href="/" className="text-sm font-semibold text-[#39755f] hover:underline">← All portals</Link>
        <p className="mt-12 text-xs font-bold uppercase tracking-[0.18em] text-[#79a390]">Attendance</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-4 leading-7 text-[#647971]">{description}</p>
        <div role="status" className="mt-8 rounded-2xl bg-[#f0f7f2] p-4 text-sm leading-6 text-[#416e59]">Sign-in is not available yet. This portal is being set up.</div>
      </section>
    </main>
  );
}
