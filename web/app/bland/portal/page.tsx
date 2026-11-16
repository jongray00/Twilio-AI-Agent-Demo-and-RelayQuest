import type { Metadata } from "next";
import { PortalClient } from "./PortalClient";

export const metadata: Metadata = { title: "Patient portal | Lakeshore Family Health" };

export default function Page() {
  return <PortalClient />;
}
