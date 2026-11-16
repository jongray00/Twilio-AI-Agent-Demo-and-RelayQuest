import type { Metadata } from "next";
import "./theme.css";

export const metadata: Metadata = {
  title: "Lakeshore Family Health: AI receptionist demo",
  description: "A fictional clinic group with synthetic data, built by Jon Gray.",
  robots: { index: false, follow: false },
};

export default function VisitorLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="cl-root">
      <meta name="robots" content="noindex" />
      <header className="cl-header">
        <div className="cl-header-inner">
          <span className="cl-brand">Lakeshore Family Health</span>
          <span className="cl-tag">Synthetic demo</span>
          <span className="cl-byline">Built by Jon Gray</span>
        </div>
      </header>
      <main className="cl-main">{children}</main>
      <footer className="cl-footer">All patients and data are synthetic.</footer>
    </div>
  );
}
