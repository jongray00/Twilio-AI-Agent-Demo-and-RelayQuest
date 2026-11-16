import { Section, StatCard } from "@/components/ui";

export default function Home() {
  return (
    <main className="flex-1 bg-white">
      <div className="mx-auto max-w-5xl px-6 py-24">
        <p className="text-sm font-semibold uppercase tracking-widest text-accent">
          Lakeshore Family Health
        </p>
        <h1 className="mt-4 text-5xl font-semibold tracking-tight text-primary">Patient access</h1>
        <p className="mt-6 max-w-2xl text-lg leading-8 text-muted">
          A regional primary care group with 12 clinics and 85 providers, working to cut missed
          appointments and shorten phone wait times.
        </p>
      </div>
      <Section title="The situation" className="bg-panel">
        <div className="grid gap-6 sm:grid-cols-3">
          <StatCard label="Appointments per day" value="1,400" />
          <StatCard label="No-show rate" value="18%" note="Goal: 12%" />
          <StatCard label="Inbound calls per day" value="3,000" note="16% abandoned" />
        </div>
        <p className="mt-8 text-sm text-muted">Figures are illustrative.</p>
      </Section>
    </main>
  );
}
