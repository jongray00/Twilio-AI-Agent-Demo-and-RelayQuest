import { NextResponse, type NextRequest } from "next/server";

// With Cache Components the prerendered shell is sent first, so notFound() inside a dynamic
// replay page keeps HTTP 200 for a never-seen slug. This check runs before the shell: a replay
// URL whose data folder does not exist is rewritten to a path under the same route, where the route's own 404 (with the console chrome) renders.
export async function proxy(request: NextRequest) {
  const [, route, , slug] = request.nextUrl.pathname.split("/");
  const probe = new URL(`/replays/${route}/${slug}/meta.json`, request.url);
  try {
    const res = await fetch(probe, { method: "HEAD", cache: "no-store" });
    if (res.ok) return NextResponse.next();
  } catch {
    // Fall through to the 404 below only when the probe itself fails; never block a valid page on a fetch error.
    return NextResponse.next();
  }
  return NextResponse.rewrite(new URL(`/${route}/not-found-replay`, request.url));
}

export const config = { matcher: "/:route/replay/:slug" };
