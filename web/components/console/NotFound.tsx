"use client";

import Link from "next/link";
import { useOps } from "./OpsProvider";

/** Route-scoped 404: the console chrome stays, the content says what happened. */
export function ConsoleNotFound() {
  const { config } = useOps();
  return (
    <main className="mx-auto w-full max-w-md px-6 py-24 text-center">
      <h1 className="text-3xl font-semibold tracking-tight text-primary">Page not found</h1>
      <p className="mt-3 text-muted">This page does not exist or has moved.</p>
      <Link href={config.base} className="mt-6 inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-medium text-white hover:bg-primary-dark">
        Back to Operations
      </Link>
    </main>
  );
}
