import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Lakeshore AI Front Desk",
  description: "An AI phone front desk for Lakeshore Family Health.",
};

// The console chrome lives in the (console) group so the presenter window stays bare.
export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
