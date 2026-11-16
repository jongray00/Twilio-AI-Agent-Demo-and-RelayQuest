import type { Metadata } from "next";
import { Brief } from "@/components/console";

export const metadata: Metadata = { title: "Brief | Lakeshore AI Front Desk" };

export default function Page() {
  return (
    <Brief
      tiles={[
        { value: "3,000", label: "Calls a day" },
        { value: "4.5 min", label: "Average hold" },
        { value: "16%", label: "Callers hang up" },
        { value: "60%", label: "Goal: handled without staff" },
      ]}
      questions={[
        "Why do callers hang up on Monday mornings?",
        "What must the agent never do?",
        "Do we have to replace the phone system?",
      ]}
      steps={[
        { name: "After hours", when: "Days 8 to 21", gate: "Suite passes, no missed urgent handoffs" },
        { name: "Monday overflow", when: "Days 22 to 30", gate: "50% handled, abandonment falling" },
        { name: "All scheduling calls", when: "After day 30", gate: "60% handled, answer under 30 s" },
        { name: "Recall and waitlist", when: "After phase 3", gate: "Consent and calling-hour audits clean" },
      ]}
      recovered="$3.15M a year recovered at 12% no-shows"
      chips={["One BAA", "Minimum necessary", "Consent first", "Recording notice", "Audit per call"]}
    />
  );
}
