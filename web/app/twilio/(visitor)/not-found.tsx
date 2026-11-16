import Link from "next/link";

export default function NotFound() {
  return (
    <>
      <section className="cl-hero">
        <h1 className="cl-h1">This page is not part of the demo</h1>
        <p className="cl-sub">The link may be old. Everything in the demo starts from one page.</p>
      </section>
      <section className="cl-cards" aria-label="Where to go">
        <Link href="/twilio" className="cl-card cl-card-primary">
          <h2 className="cl-card-title">Back to the start</h2>
          <p className="cl-card-body">Choose the health app or Lakeshore Town.</p>
          <span className="cl-card-go" aria-hidden="true">Go &rarr;</span>
        </Link>
      </section>
    </>
  );
}
