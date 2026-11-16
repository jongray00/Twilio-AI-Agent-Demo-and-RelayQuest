import { ConsoleShell, type ConsoleConfig } from "@/components/console";
import { loadRuns } from "@/lib/replay-files";
import { BLAND_SCENARIOS } from "../diagram-config";
import { flows, scenarioFlow } from "../flows";

const config: ConsoleConfig = {
  product: "Lakeshore AI Front Desk",
  base: "/bland",
  opsPath: "/bland/ops",
  liveChannel: "Voice",
  flowNames: { text: "Text", voice: "Inbound" },
  nav: [
    { label: "Operations", href: "/bland", icon: "operations" },
    { label: "Conversations", href: "/bland/conversations", icon: "conversations" },
    { label: "Architecture", href: "/bland/whiteboard", icon: "architecture" },
    { label: "Tests", href: "/bland/tests", icon: "tests" },
    { label: "Brief", href: "/bland/brief", icon: "brief" },
    { label: "Patient portal", href: "/bland/portal", icon: "portal" },
  ],
};

export default function Layout({ children }: { children: React.ReactNode }) {
  const { runs } = loadRuns("bland", BLAND_SCENARIOS.map((s) => s.id), scenarioFlow, flows);
  return (
    <ConsoleShell config={config} runs={runs} flows={flows}>
      {children}
    </ConsoleShell>
  );
}
