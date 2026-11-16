import type { Metadata } from "next";
import { LiveGate } from "./LiveGate";

export const metadata: Metadata = {
  title: "Live | Lakeshore Patient Engagement",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <LiveGate />;
}
