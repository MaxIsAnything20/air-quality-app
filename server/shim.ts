// A tiny stand-in for the Vercel request/response objects that every file in
// api/ is written against (res.status().json(), res.setHeader(), res.send(),
// req.query, req.body, ...). With this shim the exact same handlers run in
// three places without any changes:
//   - on Vercel (the original deploy target, uses Vercel's own objects)
//   - in the Docker container (server/node.ts)
//   - on AWS Lambda behind API Gateway (server/lambda.ts)

export interface ShimRequest {
  method: string
  url: string
  headers: Record<string, string>
  query: Record<string, string>
  body: unknown
}

export class ShimResponse {
  statusCode = 200
  headers: Record<string, string> = {}
  body = ''
  finished = false

  status(code: number) {
    this.statusCode = code
    return this
  }

  setHeader(name: string, value: string) {
    this.headers[name.toLowerCase()] = String(value)
    return this
  }

  json(data: unknown) {
    if (!this.headers['content-type']) this.setHeader('content-type', 'application/json')
    return this.send(JSON.stringify(data))
  }

  send(data: unknown) {
    this.body = typeof data === 'string' ? data : JSON.stringify(data)
    this.finished = true
    return this
  }

  end(data?: unknown) {
    return this.send(data ?? '')
  }
}

// Vercel parses JSON request bodies for you; the handlers rely on that but
// also accept raw strings, so we hand them parsed JSON when possible.
export function parseBody(raw: string | undefined, contentType = ''): unknown {
  if (!raw) return undefined
  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(raw)
    } catch {
      return raw
    }
  }
  return raw
}

export function buildRequest(
  method: string,
  url: string,
  headers: Record<string, string>,
  rawBody?: string
): ShimRequest {
  const parsed = new URL(url, 'http://localhost')
  const query: Record<string, string> = {}
  parsed.searchParams.forEach((v, k) => {
    query[k] = v
  })
  const lower: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v
  return {
    method: method.toUpperCase(),
    url: parsed.pathname + parsed.search,
    headers: lower,
    query,
    body: parseBody(rawBody, lower['content-type'] ?? '')
  }
}
