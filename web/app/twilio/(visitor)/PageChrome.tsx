"use client";

import { useLayoutEffect } from "react";

/**
 * Marks the shared visitor shell (.cl-root) with the page that is showing, so a page can restyle the shell
 * without leaking into the next page: a page left behind in the client cache is hidden and its effect is cleaned up.
 */
export function PageChrome({ page }: { page: "land" | "game" | "app" | "dev" }) {
  useLayoutEffect(() => {
    const root = document.querySelector<HTMLElement>(".cl-root");
    if (!root) return;
    root.dataset.page = page;
    return () => {
      if (root.dataset.page === page) delete root.dataset.page;
    };
  }, [page]);
  return null;
}
