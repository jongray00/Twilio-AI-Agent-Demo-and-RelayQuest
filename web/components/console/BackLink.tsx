import Link from "next/link";
import type { ReactNode } from "react";

/** The one back link used on detail pages. */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline lg:min-h-8">
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M9 3L5 7l4 4" />
      </svg>
      {children}
    </Link>
  );
}
