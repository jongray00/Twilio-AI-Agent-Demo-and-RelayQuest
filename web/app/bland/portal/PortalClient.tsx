"use client";

import { PortalShell } from "@/components/portal";
import { blandPortal } from "./adapter";

export function PortalClient() {
  return <PortalShell adapter={blandPortal} />;
}
