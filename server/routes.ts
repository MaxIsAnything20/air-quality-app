// One routing table shared by the Docker server and the Lambda function, so
// both behave exactly like the Vercel deployment (including the vercel.json
// rewrites that turn /api/airnow/<anything> into /api/airnow?upstreamPath=...).
import airnow from '../api/airnow'
import purpleair from '../api/purpleair'
import smoke from '../api/smoke'
import fire from '../api/fire'
import summary from '../api/summary'
import routesApi from '../api/routes'
import events from '../api/events'
import groups from '../api/groups'
import pushCheck from '../api/push/check'
import pushSubscribe from '../api/push/subscribe'
import pushUnsubscribe from '../api/push/unsubscribe'
import { buildRequest, ShimResponse } from './shim'

export type Handler = (req: any, res: any) => unknown | Promise<unknown>

// Proxies that forward everything after their prefix to an upstream API.
export const PROXY_ROUTES: Record<string, Handler> = {
  '/api/airnow': airnow,
  '/api/purpleair': purpleair,
  '/api/smoke': smoke,
  '/api/fire': fire
}

export const EXACT_ROUTES: Record<string, Handler> = {
  '/api/summary': summary,
  '/api/routes': routesApi,
  '/api/events': events,
  '/api/groups': groups,
  '/api/push/check': pushCheck,
  '/api/push/subscribe': pushSubscribe,
  '/api/push/unsubscribe': pushUnsubscribe
}

export interface Resolved {
  handler: Handler
  url: string
}

// Returns the handler for a path plus the URL it should see, or null.
export function resolve(
  url: string,
  table: { proxy: Record<string, Handler>; exact: Record<string, Handler> } = {
    proxy: PROXY_ROUTES,
    exact: EXACT_ROUTES
  }
): Resolved | null {
  const parsed = new URL(url, 'http://localhost')
  const path = parsed.pathname.replace(/\/+$/, '') || '/'

  if (table.exact[path]) return { handler: table.exact[path], url: parsed.pathname + parsed.search }

  for (const [prefix, handler] of Object.entries(table.proxy)) {
    if (path === prefix || parsed.pathname.startsWith(prefix + '/')) {
      // Same as the vercel.json rewrite: keep the trailing slash AirNow needs.
      const upstreamPath = parsed.pathname.slice(prefix.length)
      if (upstreamPath) parsed.searchParams.set('upstreamPath', upstreamPath)
      return { handler, url: prefix + parsed.search }
    }
  }
  return null
}

// Runs a request through the matching handler and returns the finished
// response. Used by both entry points (server/node.ts, server/lambda.ts).
export async function dispatch(
  method: string,
  url: string,
  headers: Record<string, string>,
  rawBody?: string,
  table?: Parameters<typeof resolve>[1]
): Promise<ShimResponse> {
  const res = new ShimResponse()
  const match = resolve(url, table)
  if (!match) {
    res.status(404).json({ error: 'Not found' })
    return res
  }
  try {
    await match.handler(buildRequest(method, match.url, headers, rawBody), res)
  } catch (err) {
    console.error('Handler error', err)
    if (!res.finished) res.status(500).json({ error: 'Internal server error' })
  }
  return res
}
