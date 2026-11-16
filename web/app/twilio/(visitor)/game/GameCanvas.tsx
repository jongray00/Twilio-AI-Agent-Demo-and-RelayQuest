"use client";
// Mounts the Phaser town. Phaser is imported dynamically on the client only, and the game is destroyed on unmount.
import { useEffect, useRef } from "react";
import type { TownApi } from "./scenes/Town";

type Props = {
  zone: number;
  avatar: number;
  extrasDone: string[];
  fontFamily: string;
  onTalk(id: string): void;
  onPhone(): void;
  onReady(api: TownApi): void;
};

export function GameCanvas(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let cancelled = false;
    let game: { destroy(removeCanvas: boolean): void } | null = null;
    (async () => {
      const init = latest.current;
      try {
        await document.fonts?.load(`9px ${init.fontFamily}`);
      } catch {
        /* fall back to the next font in the stack */
      }
      const { createTownGame } = await import("./scenes/Town");
      if (cancelled) return;
      // Narrow screens see a smaller slice of town so the pixels stay large; zoom doubles on high-density screens.
      const compact = el.clientWidth < 640;
      const view = compact ? { w: 320, h: 180 } : { w: 480, h: 270 };
      const zoom = 2 * Math.min(2, Math.max(1, Math.round(window.devicePixelRatio || 1)));
      game = createTownGame(el, {
        zone: init.zone,
        avatar: init.avatar,
        extrasDone: init.extrasDone,
        fontFamily: init.fontFamily,
        zoom,
        onTalk: (id) => latest.current.onTalk(id),
        onPhone: () => latest.current.onPhone(),
        onReady: (api) => latest.current.onReady(api),
      }, view);
    })();
    return () => {
      cancelled = true;
      game?.destroy(true);
    };
    // Mount once; later changes reach the scene through the TownApi.
  }, []);

  return <div
      ref={host}
      className="lt-canvas"
      data-testid="town-canvas"
      tabIndex={0}
      role="application"
      aria-label="RelayQuest town map. Arrow keys or W A S D to walk, E or Space to talk."
      onPointerDown={() => host.current?.focus({ preventScroll: true })}
    />;
}
