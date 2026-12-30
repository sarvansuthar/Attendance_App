import Link from 'next/link';

const portals = [
  { number: '01', label: 'Student portal', description: 'View attendance and scan a session QR code.', href: '/student', cta: 'Open student portal' },
  { number: '02', label: 'Admin portal', description: 'Manage courses, sessions, and attendance.', href: '/admin', cta: 'Open admin portal' },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-[#f4f7f6] px-6 py-8 text-[#162b2a] sm:px-10 lg:px-16">
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-6xl flex-col">
        <header className="flex items-center justify-between border-b border-[#dce6e1] pb-6">
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="grid h-10 w-10 place-items-center rounded-xl bg-[#184d3d] text-lg font-bold text-white">A</span>
            <span className="text-sm font-bold tracking-wide">ATTENDANCE</span>
          </div>
          <span className="text-xs font-medium text-[#668076]">IIT Ropar</span>
        </header>
        <section className="grid flex-1 items-center gap-14 py-16 lg:grid-cols-[1fr_1.05fr]">
          <div className="max-w-xl">
            <p className="mb-5 text-xs font-bold uppercase tracking-[0.2em] text-[#39755f]">Attendance management</p>
            <h1 className="text-5xl font-semibold leading-[1.08] tracking-[-0.045em] sm:text-6xl">A simpler way to stay present.</h1>
            <p className="mt-6 max-w-md text-base leading-7 text-[#5f736d]">Choose your portal to access attendance sessions, records, and course information.</p>
          </div>
          <div className="grid gap-4">
            {portals.map((portal) => (
              <Link key={portal.href} href={portal.href} className="group rounded-3xl border border-[#dae8e0] bg-white p-7 shadow-[0_8px_30px_rgba(24,77,61,0.04)] transition hover:border-[#9dc9b4] hover:shadow-[0_12px_36px_rgba(24,77,61,0.09)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#184d3d] sm:p-8">
                <div className="flex items-start justify-between gap-5">
                  <div>
                    <span className="text-xs font-semibold tracking-widest text-[#79a390]">{portal.number}</span>
                    <h2 className="mt-4 text-2xl font-semibold tracking-tight">{portal.label}</h2>
                    <p className="mt-2 text-sm leading-6 text-[#6b7d76]">{portal.description}</p>
                  </div>
                  <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#ecf6f0] text-xl text-[#27664f] transition group-hover:bg-[#d9eee0]">↗</span>
                </div>
                <p className="mt-7 text-sm font-semibold text-[#236a50]">{portal.cta} <span aria-hidden="true">→</span></p>
              </Link>
            ))}
          </div>
        </section>
        <footer className="border-t border-[#dce6e1] pt-5 text-xs text-[#80938a]">Attendance management system</footer>
      </div>
    </main>
  );
}
