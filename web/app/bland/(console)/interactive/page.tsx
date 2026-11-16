import type { Metadata } from "next";
import { Interactive } from "@/components/console";
import { blandDiagramConfig } from "../../diagram-config";
import { flows } from "../../flows";

export const metadata: Metadata = { title: "Interactive | Lakeshore AI Front Desk" };

// Both tabs talk to the same inbound pathway, so both light the inbound flow.
const inbound = flows.find((f) => f.id === "inbound") ?? null;

const starters = ["I need to reschedule", "Where do I park?"];

export default function Page() {
  return <Interactive diagram={blandDiagramConfig} flows={{ text: inbound, voice: inbound }} chips={{ text: starters, voice: starters }} />;
}
