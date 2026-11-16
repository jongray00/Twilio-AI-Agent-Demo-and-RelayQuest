"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Flow } from "@/lib/flows";
import { CLINICS, type Clinic } from "@/lib/ops";
import type { RecordedRun } from "@/lib/recorded";
import { OpsProvider, useOps, type Mode } from "./OpsProvider";
import type { ConsoleConfig, ConsoleIcon } from "./types";

const ICONS: Record<ConsoleIcon, ReactNode> = {
  operations: <path d="M3 3h6v8H3zM11 3h6v5h-6zM11 10h6v7h-6zM3 13h6v4H3z" />,
  conversations: <path d="M3 4h14v9H8l-4 3v-3H3z" />,
  architecture: <path d="M3 3h5v4H3zM12 3h5v4h-5zM7.5 13h5v4h-5zM5.5 7v3h9V7M10 10v3" />,
  tests: <path d="M4 5l2 2 3-3M4 12l2 2 3-3M12 6h5M12 13h5" />,
  brief: <path d="M5 3h7l3 3v11H5zM12 3v3h3M8 10h5M8 13h5" />,
  portal: <path d="M3 5h14v10H3zM3 8h14M6 12h4" />,
  live: <path d="M10 4v12M6.5 7v6M3 9v2M13.5 7v6M17 9v2" />,
  guide: <path d="M4 4.5h5a1.5 1.5 0 0 1 1 .5v11a1.5 1.5 0 0 0-1-.5H4zM16 4.5h-5a1.5 1.5 0 0 0-1 .5v11a1.5 1.5 0 0 1 1-.5h5z" />,
  quest: <path d="M5 17V3M5 4h9l-2 3 2 3H5" />,
};

function Icon({ name }: { name: ConsoleIcon }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

function isActive(pathname: string, config: ConsoleConfig, href: string, icon: ConsoleIcon) {
  if (href === config.base) return pathname === config.base;
  if (icon === "conversations") return pathname.startsWith(`${config.base}/conversations`) || pathname.startsWith(`${config.base}/replay`);
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function ModeBadge({ mode }: { mode: Mode }) {
  const live = mode === "live";
  return (
    <span
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-semibold",
        live ? "bg-[#e1f3e8] text-[#14663c]" : "bg-[#eceff0] text-[#47585b]",
      )}
      title={live ? "Showing live traffic from the backend" : "Showing recorded runs"}
    >
      <span className={cn("h-2 w-2 rounded-full", live ? "bg-[#1f9d55]" : "bg-[#7b8c8f]")} aria-hidden />
      {mode === "connecting" ? "Connecting" : live ? "Live" : "Recorded"}
    </span>
  );
}

function ClinicSwitcher({ className }: { className?: string }) {
  const { clinic, setClinic, siteLocked } = useOps();
  return (
    <label
      className={cn("inline-flex items-center gap-2 text-sm text-muted", className)}
      title={siteLocked ? "Pilot data covers all sites" : undefined}
    >
      <span className="sr-only sm:not-sr-only">Site</span>
      <select
        value={siteLocked ? "All sites" : clinic}
        disabled={siteLocked}
        onChange={(e) => setClinic(e.target.value as Clinic)}
        className="h-11 rounded-lg border border-panel-border bg-white px-2.5 text-sm font-medium text-foreground disabled:opacity-60 lg:h-9"
      >
        {CLINICS.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Presentation (recorded runs) or Interactive (type to the agent). Neither is lit on pages that belong to neither. */
function ModeSwitch({ config, className }: { config: ConsoleConfig; className?: string }) {
  const pathname = usePathname();
  const interactive = pathname.startsWith(`${config.base}/interactive`);
  const presentation = pathname.startsWith(`${config.base}/conversations`) || pathname.startsWith(`${config.base}/replay`);
  const items = [
    { label: "Presentation", href: `${config.base}/conversations`, on: presentation },
    { label: "Interactive", href: `${config.base}/interactive`, on: interactive },
  ];
  return (
    <div className={cn("flex rounded-full bg-panel p-0.5 text-sm font-medium", className)} role="group" aria-label="Mode">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={i.on ? "page" : undefined}
          className={cn("inline-flex min-h-11 items-center rounded-full px-3 sm:min-h-8", i.on ? "bg-primary text-white" : "text-foreground hover:bg-white")}
        >
          {i.label}
        </Link>
      ))}
    </div>
  );
}

function NavList({ config, pathname, onPick, compact }: { config: ConsoleConfig; pathname: string; onPick?: () => void; compact?: boolean }) {
  return (
    <ul className="flex flex-col gap-1">
      {config.nav.map((n) => {
        const on = isActive(pathname, config, n.href, n.icon);
        return (
          <li key={n.href}>
            <Link
              href={n.href}
              onClick={onPick}
              aria-current={on ? "page" : undefined}
              aria-label={compact ? n.label : undefined}
              title={compact ? n.label : undefined}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium lg:min-h-10",
                compact && "justify-center px-0",
                on ? "bg-primary text-white" : "text-foreground hover:bg-panel",
              )}
            >
              <Icon name={n.icon} />
              {!compact && n.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

const MENU_BUTTON = "grid h-11 w-11 place-items-center rounded-lg border border-panel-border text-primary lg:hidden";

/** The phone menu: a button in the top bar and a panel under it. Reads the pathname, so it renders inside Suspense. */
function MobileMenu({ config }: { config: ConsoleConfig }) {
  const pathname = usePathname();
  // The menu is open for the page it was opened on; navigating closes it.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpenAt(open ? null : pathname)}
        aria-expanded={open}
        aria-controls="console-menu"
        className={MENU_BUTTON}
        aria-label={open ? "Close menu" : "Open menu"}
      >
        <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
          {open ? <path d="M5 5l10 10M15 5L5 15" /> : <path d="M3 6h14M3 10h14M3 14h14" />}
        </svg>
      </button>
      {open && (
        <div id="console-menu" className="absolute inset-x-0 top-full border-b border-panel-border bg-white p-3 shadow-md lg:hidden">
          {!config.hideModeSwitch && <ModeSwitch config={config} className="mb-3 w-fit" />}
          <NavList config={config} pathname={pathname} onPick={() => setOpenAt(null)} />
          <ClinicSwitcher className="mt-3" />
        </div>
      )}
    </>
  );
}

/** The player and interactive pages need the width: the left nav shrinks to icons there. */
function SideNav({ config }: { config: ConsoleConfig }) {
  const pathname = usePathname();
  const compact = pathname.startsWith(`${config.base}/replay/`) || pathname.startsWith(`${config.base}/interactive`);
  return (
    <aside
      className={cn("sticky top-14 hidden h-[calc(100dvh-3.5rem)] shrink-0 border-r border-panel-border bg-white p-3 lg:block", compact ? "w-16 px-2" : "w-52")}
      aria-label="Console"
    >
      <NavList config={config} pathname={pathname} compact={compact} />
    </aside>
  );
}

function Frame({ config, children }: { config: ConsoleConfig; children: ReactNode }) {
  const { mode } = useOps();
  return (
    <div className="flex min-h-dvh flex-1 flex-col bg-[#f6f8f8]">
      <header className="sticky top-0 z-30 border-b border-panel-border bg-white">
        <div className="flex h-14 items-center gap-3 px-3 sm:px-4">
          <Link href={config.home ?? config.base} className="flex min-h-11 min-w-0 items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary text-sm font-bold text-white" aria-hidden>
              L
            </span>
            <span className="truncate text-base font-semibold text-primary">{config.product}</span>
          </Link>
          <div className="ml-auto flex items-center gap-3">
            <Suspense fallback={null}>
              {!config.hideModeSwitch && <ModeSwitch config={config} className="max-sm:hidden" />}
            </Suspense>
            <ClinicSwitcher className="max-lg:hidden" />
            <ModeBadge mode={mode} />
            <Suspense fallback={<span className={MENU_BUTTON} aria-hidden />}>
              <MobileMenu config={config} />
            </Suspense>
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <Suspense fallback={<aside className="hidden w-52 shrink-0 border-r border-panel-border bg-white lg:block" aria-hidden />}>
          <SideNav config={config} />
        </Suspense>
        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </div>
  );
}

/** Product console chrome shared by every page of a route: left nav, top bar, site switcher, mode badge. */
export function ConsoleShell({
  config,
  runs,
  flows,
  children,
}: {
  config: ConsoleConfig;
  runs: RecordedRun[];
  flows: Flow[];
  children: ReactNode;
}) {
  return (
    <OpsProvider config={config} runs={runs} flows={flows}>
      <Frame config={config}>{children}</Frame>
    </OpsProvider>
  );
}
