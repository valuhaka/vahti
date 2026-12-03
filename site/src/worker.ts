/**
 * The Cloudflare Worker in front of the static site (site/wrangler.jsonc).
 *
 * Cloudflare serves every file in dist/ itself; this Worker runs only for an
 * address that has no file. If the address is a meeting or person page
 * whose input the build put in a shard (src/pages.ts), it reads the shard
 * from the site's own files and renders the page with the same functions
 * the build uses. Anything else goes back to the static files, which answer
 * with the right language's 404 page. An old address (src/render/layout.ts
 * redirectOf) is sent to its new one.
 *
 * The same handler serves `npm run serve` and `npm run dev` locally
 * (scripts/serve.ts), with dist/ standing in for the ASSETS binding.
 */
import { pausedRedirectOf } from './render/layout.ts';
import { renderMeeting, type MeetingData } from './render/meeting.ts';
import { renderPerson, type PersonData } from './render/person.ts';
import { routeOf, shardFileOf, type PageRoute } from './pages.ts';
import { HSTS, SITE_ORIGIN, redirectOf } from './render/layout.ts';
import { SITE_HOST } from './origin.ts';

export interface Env {
  ASSETS: { fetch(request: Request | URL | string): Promise<Response> };
}

/**
 * Static pages are revalidated by Cloudflare on every deploy; a rendered
 * page is cached by browsers and the edge for a few minutes, so a deploy
 * shows within that time.
 */
const CACHE_CONTROL = 'public, max-age=300';


/** Parsed shards, kept while the Worker instance lives (they change only with a deploy). */
const shards = new Map<string, Promise<Record<string, unknown> | null>>();
const MAX_CACHED_SHARDS = 64;

async function loadShard(env: Env, origin: string, file: string): Promise<Record<string, unknown> | null> {
  let shard = shards.get(file);
  if (!shard) {
    shard = env.ASSETS.fetch(new URL(`/${file}`, origin)).then(async (res) =>
      res.ok ? ((await res.json()) as Record<string, unknown>) : null,
    );
    if (shards.size >= MAX_CACHED_SHARDS) shards.delete(shards.keys().next().value!);
    shards.set(file, shard);
    shard.catch(() => shards.delete(file));
  }
  return shard;
}

function renderRoute(route: PageRoute, input: unknown): string {
  return route.kind === 'meeting'
    ? renderMeeting(route.locale, input as MeetingData)
    : renderPerson(route.locale, input as PersonData);
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  // Static files never reach the Worker, so Cloudflare's "Always Use HTTPS"
  // does the redirect for them (docs/deploy.md); this covers the rendered
  // pages should that setting be off.
  if (url.protocol === 'http:' && url.host === SITE_HOST) {
    return Response.redirect(`${SITE_ORIGIN}${url.pathname}${url.search}`, 301);
  }
  // A Swedish or English data page while the language has none (DATA_LOCALES): the Finnish one.
  const paused = pausedRedirectOf(url.pathname);
  if (paused) return Response.redirect(`${url.origin}${paused}${url.search.replace('?', '&')}`, 302);
  // Old addresses (/meetings/12/, /party/kok/), should one get past dist/_redirects.
  const moved = redirectOf(url.pathname);
  if (moved) return Response.redirect(`${url.origin}${moved}${url.search}`, 301);
  const route = request.method === 'GET' || request.method === 'HEAD' ? routeOf(url.pathname) : null;
  if (route) {
    const shard = await loadShard(env, url.origin, shardFileOf(route));
    const key = route.kind === 'meeting' ? String(route.id) : route.slug;
    const input = shard?.[key];
    if (input) {
      // The same trailing-slash rule as the static pages (wrangler.jsonc).
      if (!route.slash) return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 307);
      const body = renderRoute(route, input);
      return new Response(request.method === 'HEAD' ? null : body, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': CACHE_CONTROL,
          ...(url.protocol === 'https:' ? { 'strict-transport-security': HSTS } : {}),
        },
      });
    }
  }
  return env.ASSETS.fetch(request);
}

export default { fetch: handle };
