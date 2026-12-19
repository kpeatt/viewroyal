import type { Route } from "./+types/api.og-image";
import { ogImageKey, readOgImageParams } from "../lib/og-image-key";

// Serves a pre-drawn social preview image from R2 (see og-image-key.ts).
// Pages without one yet, such as a search for a typed query, get the site's
// static preview image instead.

const FALLBACK_IMAGE_PATH = "/og-image.png";

export async function loader({ request, context }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const bucket = context.cloudflare?.env?.OG_IMAGES;

  if (bucket) {
    const key = await ogImageKey(readOgImageParams(url));
    const object = await bucket.get(key);
    if (object) {
      return new Response(object.body, {
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=86400, s-maxage=604800",
          ETag: object.httpEtag,
        },
      });
    }
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: new URL(FALLBACK_IMAGE_PATH, url.origin).toString(),
      "Cache-Control": "public, max-age=3600",
    },
  });
}
