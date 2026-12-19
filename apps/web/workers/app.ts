/// <reference types="@cloudflare/workers-types" />
import { createRequestHandler } from "react-router";
import apiApp from "../app/api";

interface Env {
  API_RATE_LIMITER: RateLimit;
  /** Pre-drawn social preview images (og/v1/...), uploaded by the pipeline. */
  OG_IMAGES?: R2Bucket;
  [key: string]: unknown;
}

declare module "react-router" {
  export interface AppLoadContext {
    cloudflare: {
      env: Env;
      ctx: ExecutionContext;
    };
  }
}

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

// ---------------------------------------------------------------------------
// Edge cache for anonymous page renders
//
// Server rendering a page costs more CPU
// than the Workers free plan allows per request. Most traffic is anonymous
// (visitors and crawlers), and those pages are the same for everyone, so we
// keep a copy in Cloudflare's cache and serve it without rendering again.
//
// Uses the Cache API (caches.default), which works on any Workers plan. It
// only works on the custom domain route (viewroyal.ai), not on workers.dev,
// and each Cloudflare data centre keeps its own copy.
// ---------------------------------------------------------------------------

/** How long a cached page stays fresh, in seconds. */
const PAGE_TTL_SECONDS = 60 * 60; // 1 hour
/** How long a cached social preview image stays fresh, in seconds. */
const OG_IMAGE_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

/** Paths that depend on who is signed in, or change data. Never cached. */
const UNCACHED_PREFIXES = [
  "/login",
  "/signup",
  "/logout",
  "/settings",
  "/admin",
  "/onboarding",
  "/speaker-alias",
  "/voice-fingerprints",
];

/** Tracking query params that don't change the page. Dropped from the key. */
const IGNORED_PARAMS = [/^utm_/i, /^fbclid$/i, /^gclid$/i, /^mc_(cid|eid)$/i];

function hasAuthCookie(request: Request): boolean {
  const cookie = request.headers.get("Cookie");
  if (!cookie) return false;
  // Supabase SSR stores the session as sb-<project-ref>-auth-token
  // (sometimes split into .0, .1 chunks).
  return /(?:^|;\s*)sb-[^=]*-auth-token[^=]*=/.test(cookie);
}

function isCacheablePath(pathname: string): boolean {
  if (pathname === "/api/og-image") return true;
  if (pathname.startsWith("/api/") || pathname === "/api") return false;
  return !UNCACHED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`) ||
      pathname.startsWith(`${prefix}.`),
  );
}

function cacheKeyFor(url: URL): Request {
  const keyUrl = new URL(url.toString());
  for (const name of [...keyUrl.searchParams.keys()]) {
    if (IGNORED_PARAMS.some((pattern) => pattern.test(name))) {
      keyUrl.searchParams.delete(name);
    }
  }
  keyUrl.searchParams.sort();
  keyUrl.hash = "";
  return new Request(keyUrl.toString(), { method: "GET" });
}

function isCacheableResponse(response: Response): boolean {
  if (response.status !== 200) return false;
  if (response.headers.has("Set-Cookie")) return false;
  const cacheControl = response.headers.get("Cache-Control") ?? "";
  if (/no-store|private|no-cache/i.test(cacheControl)) return false;
  const vary = response.headers.get("Vary") ?? "";
  if (vary.includes("*")) return false;
  const type = response.headers.get("Content-Type") ?? "";
  // HTML pages, React Router client navigation data (.data), and preview PNGs.
  return (
    type.startsWith("text/html") ||
    type.startsWith("text/x-script") ||
    type.startsWith("image/png")
  );
}

async function handleWithEdgeCache(
  request: Request,
  url: URL,
  ctx: ExecutionContext,
  render: () => Promise<Response>,
): Promise<Response> {
  const shouldUseCache =
    request.method === "GET" &&
    !hasAuthCookie(request) &&
    !request.headers.has("Authorization") &&
    isCacheablePath(url.pathname);

  if (!shouldUseCache) {
    return render();
  }

  const cache = caches.default;
  const cacheKey = cacheKeyFor(url);

  const cached = await cache.match(cacheKey);
  if (cached) {
    const hit = new Response(cached.body, cached);
    hit.headers.set("X-Edge-Cache", "HIT");
    return hit;
  }

  const response = await render();
  if (!isCacheableResponse(response)) {
    return response;
  }

  const ttl =
    url.pathname === "/api/og-image" ? OG_IMAGE_TTL_SECONDS : PAGE_TTL_SECONDS;

  // Stored copy: tell Cloudflare's cache how long to keep it. The copy sent to
  // the browser keeps the app's own headers.
  const toStore = new Response(response.clone().body, response);
  toStore.headers.set("Cache-Control", `public, max-age=${ttl}`);
  toStore.headers.delete("X-Edge-Cache");
  ctx.waitUntil(
    cache.put(cacheKey, toStore).catch((err) => {
      console.warn(`[EdgeCache] put failed for ${url.pathname}: ${err}`);
    }),
  );

  const miss = new Response(response.body, response);
  miss.headers.set("X-Edge-Cache", "MISS");
  return miss;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);

    // Route API requests to Hono (public API with key auth, never cached)
    if (
      url.pathname.startsWith("/api/v1/") ||
      url.pathname === "/api/v1" ||
      url.pathname.startsWith("/api/ocd/") ||
      url.pathname === "/api/ocd"
    ) {
      return apiApp.fetch(request, env, ctx);
    }

    // Everything else goes to React Router, through the edge cache
    return handleWithEdgeCache(request, url, ctx, () =>
      requestHandler(request, { cloudflare: { env, ctx } }),
    );
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ) {
    const baseUrl =
      (env.VIMEO_PROXY_FALLBACK_URL as string) ||
      "https://vimeo-proxy.onrender.com";
    const url = `${baseUrl}/health`;
    console.log(`[Cron] Pinging Render fallback: ${url}`);
    ctx.waitUntil(
      fetch(url)
        .then((res) => console.log(`[Cron] Render responded: ${res.status}`))
        .catch((err) => console.warn(`[Cron] Render ping failed: ${err}`)),
    );
  },
} satisfies ExportedHandler<Env>;
