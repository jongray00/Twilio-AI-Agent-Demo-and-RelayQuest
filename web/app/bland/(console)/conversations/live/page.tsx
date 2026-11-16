import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveConversation } from "@/components/console";

export const metadata: Metadata = { title: "Conversation | Lakeshore AI Front Desk" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <LiveConversation />
    </Suspense>
  );
}
