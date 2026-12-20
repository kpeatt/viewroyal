// Social preview images are drawn ahead of time by the pipeline
// (apps/pipeline/pipeline/og_images.py) and stored in R2. Drawing them here
// took 10 to 380 ms of CPU, and the Workers free plan allows 10 ms.
//
// The route finds an image by a key made from the same (type, title,
// subtitle) that a page passes to ogImageUrl(). This must match
// og_image_key() in og_images.py exactly.

export interface OgImageParams {
  type: string;
  title: string;
  subtitle: string;
}

export const OG_IMAGE_KEY_PREFIX = "og/v1/";

function norm(text: string | null): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

function param(url: URL, name: string): string | null {
  // Some crawlers copy the og:image URL with its HTML escaping left in
  // ("&amp;subtitle=..."), which turns the name into "amp;subtitle".
  return url.searchParams.get(name) ?? url.searchParams.get(`amp;${name}`);
}

/** Reads type, title and subtitle from the og-image URL's query string. */
export function readOgImageParams(url: URL): OgImageParams {
  return {
    type: norm(param(url, "type")) || "default",
    title: norm(param(url, "title")) || "ViewRoyal.ai",
    subtitle: norm(param(url, "subtitle")),
  };
}

/** R2 object key for a page's preview image. */
export async function ogImageKey({ type, title, subtitle }: OgImageParams): Promise<string> {
  const data = new TextEncoder().encode(`${type}\n${title}\n${subtitle}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const hex = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${OG_IMAGE_KEY_PREFIX}${hex.slice(0, 32)}.png`;
}
