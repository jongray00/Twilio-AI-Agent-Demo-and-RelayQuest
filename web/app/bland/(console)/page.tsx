import { Operations } from "@/components/console";
import { blandDiagramConfig } from "../diagram-config";
import { pilotRanges } from "../pilot";

export default function Page() {
  return <Operations diagram={blandDiagramConfig} pilot={pilotRanges} />;
}
