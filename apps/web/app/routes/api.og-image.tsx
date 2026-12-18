import { ImageResponse, loadGoogleFont } from "workers-og";
import { buildOgImageElement, readOgImageInput } from "../lib/og-image-template";

// The font is fetched from Google Fonts once per Worker instance and reused,
// instead of on every render (workers-og's default does a css2 lookup plus a
// .ttf download each time). Same font and weight workers-og used before, so the
// images look the same.
let fontPromise: Promise<ArrayBuffer> | null = null;

function loadFont(): Promise<ArrayBuffer> {
  if (!fontPromise) {
    fontPromise = loadGoogleFont({ family: "Bitter", weight: 600 }).catch(
      (err) => {
        fontPromise = null; // try again on the next request
        throw err;
      },
    );
  }
  return fontPromise;
}

/** Static fallback image, served from public/ without running the Worker. */
const FALLBACK_IMAGE_PATH = "/og-image.png";

export async function loader({ request }: { request: Request }) {
  const url = new URL(request.url);
  const element = buildOgImageElement(readOgImageInput(url));

  try {
    const fontData = await loadFont();
    // workers-og draws the PNG inside the response stream, so a failure would
    // only surface after a 200 was sent. Read it fully here so errors can be
    // caught, and so the edge cache gets a complete image to store.
    const png = await new ImageResponse(element as never, {
      width: 1200,
      height: 630,
      fonts: [{ name: "Bitter", data: fontData, weight: 500, style: "normal" }],
    }).arrayBuffer();

    return new Response(png, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=86400, s-maxage=604800",
      },
    });
  } catch (err) {
    console.warn(`[og-image] render failed, using fallback: ${err}`);
    return new Response(null, {
      status: 302,
      headers: {
        Location: new URL(FALLBACK_IMAGE_PATH, url.origin).toString(),
        "Cache-Control": "public, max-age=300",
      },
    });
  }
}
