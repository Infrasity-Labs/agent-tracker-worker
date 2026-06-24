/**
 * @infrasity/agent-tracker — Cloudflare Worker (no-code reverse proxy)
 *
 * Sits on the user's docs domain, transparently proxies their real site
 * (ORIGIN_URL), and fires a fire-and-forget beacon to the Infrasity track
 * endpoint for requests that look like AI agents / crawlers.
 *
 * Designed for static / no-code docs sites (Framer, Carrd, Webflow, plain
 * static) where you can't drop in middleware. Point your domain at this Worker,
 * set two variables, done.
 *
 * The beacon NEVER blocks or alters the proxied response. If tracking fails for
 * any reason, the visitor still gets the site exactly as the origin served it.
 */

export interface Env {
  /** Infrasity API key (infra_live_…). Set as an encrypted secret. */
  INFRASITY_API_KEY: string;
  /** The real site to proxy, e.g. https://elastic.co */
  ORIGIN_URL: string;
  /** Optional override for the track endpoint (self-hosted setups). */
  TRACK_ENDPOINT?: string;
}

const DEFAULT_TRACK_ENDPOINT = 'https://app.infrasity.com/api/dev-intelligence/track';
const BEACON_TIMEOUT_MS = 2500;

/** Only page-like requests count — filters out assets, JSON APIs, XHR. */
const TRACKED_MIME = /text\/(html|markdown|plain)/i;

function shouldTrack(method: string, accept: string | null): boolean {
  if (method !== 'GET') return false;
  if (!accept) return false;
  return TRACKED_MIME.test(accept);
}

/**
 * Fire the beacon. Resolves quickly; caller wraps it in ctx.waitUntil so it
 * runs after the response is returned without delaying the visitor.
 */
async function sendBeacon(env: Env, request: Request, url: URL): Promise<void> {
  const apiKey = (env.INFRASITY_API_KEY ?? '').trim();
  // No key (or wrong key family) → nothing to track, but the proxy still works.
  if (!apiKey || !apiKey.startsWith('infra_')) return;

  const endpoint = env.TRACK_ENDPOINT?.trim() || DEFAULT_TRACK_ENDPOINT;
  // request.cf is Cloudflare-specific request metadata.
  const country = (request as Request & { cf?: { country?: string } }).cf?.country ?? null;

  const payload = {
    host: url.host, // the user's docs domain (this worker), not the origin
    path: url.pathname,
    user_agent: request.headers.get('user-agent') ?? '',
    accept: request.headers.get('accept') ?? '',
    country,
    referer: request.headers.get('referer'),
    api_key: apiKey,
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), BEACON_TIMEOUT_MS);
  try {
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
  } catch {
    // Swallow — tracking must never affect the visitor.
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const origin = (() => {
      try {
        return new URL(env.ORIGIN_URL);
      } catch {
        return null;
      }
    })();

    // Misconfigured ORIGIN_URL — fail loudly so the user fixes the variable,
    // rather than silently serving nothing.
    if (!origin) {
      return new Response(
        'agent-tracker: ORIGIN_URL is not set or invalid. Set it in Cloudflare → Workers → Settings → Variables.',
        { status: 502, headers: { 'content-type': 'text/plain' } },
      );
    }

    const url = new URL(request.url);

    // Fire tracking first (non-blocking) so a slow/failed origin never costs us
    // the beacon — it runs independently via waitUntil.
    if (shouldTrack(request.method, request.headers.get('accept'))) {
      ctx.waitUntil(sendBeacon(env, request, url));
    }

    // Build the upstream request: origin host + the incoming path/query.
    const upstream = new URL(url.pathname + url.search, origin.origin);

    const proxyHeaders = new Headers(request.headers);
    // Let fetch set the correct Host for the origin; forwarding the worker's
    // host can make some origins serve the wrong site or loop.
    proxyHeaders.delete('host');
    proxyHeaders.set('x-forwarded-host', url.host);
    proxyHeaders.set('x-forwarded-proto', url.protocol.replace(':', ''));

    let originResponse: Response;
    try {
      originResponse = await fetch(upstream.toString(), {
        method: request.method,
        headers: proxyHeaders,
        body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
        redirect: 'manual',
      });
    } catch {
      return new Response('agent-tracker: failed to reach origin.', {
        status: 502,
        headers: { 'content-type': 'text/plain' },
      });
    }

    // Rewrite redirect targets that point back at the origin host so visitors
    // stay on the worker domain instead of bouncing to the real origin.
    const response = new Response(originResponse.body, originResponse);
    const location = response.headers.get('location');
    if (location) {
      try {
        const loc = new URL(location, origin.origin);
        if (loc.host === origin.host) {
          loc.protocol = url.protocol;
          loc.host = url.host;
          response.headers.set('location', loc.toString());
        }
      } catch {
        // Non-absolute / unparseable Location — leave as-is.
      }
    }

    return response;
  },
};
