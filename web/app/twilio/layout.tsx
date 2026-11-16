import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Lakeshore Patient Engagement",
  description: "Reminders, rescheduling and outreach for Lakeshore Family Health.",
};

// The console chrome lives in the (console) group so the presenter window stays bare.
export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
