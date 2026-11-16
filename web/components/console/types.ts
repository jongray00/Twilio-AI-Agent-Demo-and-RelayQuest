export type ConsoleIcon = "operations" | "conversations" | "architecture" | "tests" | "brief" | "portal" | "live" | "guide" | "quest";

export type ConsoleConfig = {
  /** Product name shown in the top bar. */
  product: string;
  /** Route root, e.g. "/route". */
  base: string;
  /** Where the top-bar title links; defaults to base. */
  home?: string;
  /** Hide the Presentation / Interactive switch for routes that have neither page. */
  hideModeSwitch?: boolean;
  /** Operations endpoints root on the backend, e.g. "/route/ops". */
  opsPath: string;
  /** Channel shown for a live conversation whose events do not say (tool calls only). */
  liveChannel: string;
  /** Names of the route's flows, for the Flow column of live rows. */
  flowNames: { text: string; voice: string };
  nav: { label: string; href: string; icon: ConsoleIcon }[];
};

export type Tile = { label: string; value: string };
export type RangeView = {
  tiles: Tile[];
  chart: {
    title: string;
    subtitle: string;
    labels: string[];
    series: { name: string; values: number[] }[];
    unit?: string;
    yMin?: number;
  };
};
/** Illustrative pilot data for the longer ranges, keyed by number of days. */
export type PilotRanges = { 7: RangeView; 30: RangeView };
