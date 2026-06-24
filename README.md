# Infrasity agent-tracker — Cloudflare Worker

No-code AI-agent traffic tracking for **static / no-code docs sites** — Framer, Carrd, Webflow, or any plain static site where you can't add middleware.

The Worker sits on your docs domain, transparently proxies your real site, and reports AI coding agents (Claude Code, Cursor, Codex…) and LLM crawlers (GPTBot, PerplexityBot, ClaudeBot…) to your Infrasity dashboard. It never alters or slows down what your visitors see.

---

## Deploy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Infrasity-Labs/agent-tracker-worker)

### 1. Deploy the Worker

Click the button above, then in Cloudflare:

1. **Connect your Git account** (GitHub)
2. Keep the **project name** as `agent-tracker`
3. Leave the **Build command** empty
4. Click **Create and deploy**

### 2. Configure environment variables

In **Cloudflare Dashboard → Workers → `agent-tracker` → Settings → Variables**, add:

| Variable | Type | Value |
| --- | --- | --- |
| `INFRASITY_API_KEY` | Secret (encrypt) | Your `infra_live_…` key from **Dev Intelligence → Agent Traffic** |
| `ORIGIN_URL` | Plaintext | The real site to proxy, e.g. `https://elastic.co` |

Redeploy (or just save — Workers picks up new variables on the next request).

### 3. Point your domain at the Worker

Add a route / custom domain for your docs hostname (e.g. `docs.acme.com`) to the `agent-tracker` Worker in **Settings → Domains & Routes**. Traffic to that hostname is now proxied and tracked.

---

## How it works

- Every request is proxied to `ORIGIN_URL` and returned unchanged.
- For page-like requests (`Accept: text/html` / `markdown` / `plain`, GET only), a fire-and-forget beacon is sent to the Infrasity track endpoint via `waitUntil` — after the response is already on its way to the visitor.
- The track endpoint classifies the User-Agent. Only AI agents / crawlers are stored; human page views are counted but never stored per-row.
- If `INFRASITY_API_KEY` is missing or the beacon fails, the proxy still serves your site normally.

## What's sent

Only request metadata — never page contents or cookies:

```jsonc
{
  "host": "docs.acme.com",
  "path": "/sdk/python/quickstart",
  "user_agent": "claude-code/0.5.2",
  "accept": "text/html",
  "country": "US",
  "referer": null
}
```

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `INFRASITY_API_KEY` | yes | `infra_live_…` key from your Infrasity dashboard. Set as a Secret. |
| `ORIGIN_URL` | yes | The site to proxy, e.g. `https://elastic.co`. |
| `TRACK_ENDPOINT` | no | Override the track endpoint. Defaults to `https://app.infrasity.com/api/dev-intelligence/track`. |

## Local development

```bash
npm install
# create .dev.vars with INFRASITY_API_KEY and ORIGIN_URL (gitignored)
npm run dev
```

## License

MIT
