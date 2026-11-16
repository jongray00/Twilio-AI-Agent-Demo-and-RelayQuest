import { ConsoleShell, type ConsoleConfig } from "@/components/console";
import { flows } from "../flows";

// The console group only hosts the presenter page, /twilio/live. Every other /twilio page is the visitor app.
const config: ConsoleConfig = {
  product: "Lakeshore Patient Engagement",
  base: "/twilio",
  home: "/twilio/live",
  opsPath: "/twilio/ops",
  liveChannel: "Text",
  flowNames: { text: "Text", voice: "Voice" },
  hideModeSwitch: true,
  nav: [{ label: "Live", href: "/twilio/live", icon: "live" }],
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <ConsoleShell config={config} runs={[]} flows={flows}>
      {children}
    </ConsoleShell>
  );
}
