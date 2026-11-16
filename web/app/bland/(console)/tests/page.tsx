import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import scenarios from "./scenarios.json";
import { TestTable, type Result } from "./TestTable";

export const metadata: Metadata = { title: "Tests | Lakeshore AI Front Desk" };

function loadResults(): Result[] | null {
  const p = join(process.cwd(), "public", "replays", "bland", "test-results.json");
  if (!existsSync(p)) return null;
  const data = JSON.parse(readFileSync(p, "utf8"));
  return Array.isArray(data) ? data : (data.results ?? null);
}

export default function Page() {
  return (
    <main className="mx-auto w-full max-w-[1500px] space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold text-primary">Tests</h1>
      <TestTable scenarios={scenarios} results={loadResults()} />
    </main>
  );
}
