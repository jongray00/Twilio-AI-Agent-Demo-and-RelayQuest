import type { Metadata } from "next";
import "./theme.css";

export const metadata: Metadata = {
  title: "Lakeshore Family Health: AI receptionist demo",
  description: "A fictional clinic group with synthetic data, built by Jon Gray.",
  robots: { index: false, follow: false },
};

// PageChrome sets .cl-root[data-page] only after hydration, so the server HTML painted the 64rem light shell
// first and then jumped to the page's full-width layout. This runs while the HTML is parsed, before the header
// paints; PageChrome keeps the attribute right on client navigations.
const SET_PAGE = `(function(r,p){p=location.pathname.replace(/\\/+$/,"");var m={"/twilio":"land","/twilio/devhub":"dev","/twilio/game":"game"};var v=m[p]||(p.indexOf("/twilio/app")===0?"app":"");if(v)r.dataset.page=v})(document.currentScript.parentElement)`;

export default function VisitorLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="cl-root" suppressHydrationWarning>
      <script dangerouslySetInnerHTML={{ __html: SET_PAGE }} />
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
