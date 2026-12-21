import { API_URL } from "../lib/api.server";
import type { Route } from "./+types/show-audio";

/** Same-origin proxy for a show line's audio (show/1), so the player never needs CORS. */
export async function loader({ params, request }: Route.LoaderArgs) {
  const upstream = await fetch(
    `${API_URL}/api/v1/shows/${encodeURIComponent(params.slug)}/audio/${encodeURIComponent(params.line)}`,
    { headers: { range: request.headers.get("range") ?? "" } },
  );
  const headers = new Headers();
  for (const h of ["content-type", "content-length", "cache-control"]) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
