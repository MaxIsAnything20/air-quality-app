import { describe, expect, it } from 'vitest'
import { buildRequest, ShimResponse } from './shim'
import { dispatch, resolve, type Handler } from './routes'
import { handler as lambdaHandler } from './lambda'

const echo: Handler = (req, res) => res.status(200).json({ url: req.url, query: req.query, body: req.body, method: req.method })

const table = { proxy: { '/api/airnow': echo }, exact: { '/api/summary': echo } }

describe('ShimResponse', () => {
  it('supports chained status().json()', () => {
    const res = new ShimResponse()
    res.status(418).json({ ok: true })
    expect(res.statusCode).toBe(418)
    expect(res.headers['content-type']).toBe('application/json')
    expect(JSON.parse(res.body)).toEqual({ ok: true })
  })
})

describe('buildRequest', () => {
  it('parses query params and JSON bodies', () => {
    const req = buildRequest('post', '/api/groups?action=join', { 'Content-Type': 'application/json' }, '{"a":1}')
    expect(req.method).toBe('POST')
    expect(req.query).toEqual({ action: 'join' })
    expect(req.body).toEqual({ a: 1 })
  })
})

describe('resolve', () => {
  it('matches exact routes, ignoring a trailing slash', () => {
    expect(resolve('/api/summary/', table)?.handler).toBe(echo)
  })

  it('rewrites proxy sub-paths into upstreamPath like vercel.json does', () => {
    const match = resolve('/api/airnow/aq/observation/latLong/current/?format=json', table)
    const url = new URL(match!.url, 'http://x')
    expect(url.pathname).toBe('/api/airnow')
    expect(url.searchParams.get('upstreamPath')).toBe('/aq/observation/latLong/current/')
    expect(url.searchParams.get('format')).toBe('json')
  })

  it('returns null for unknown paths', () => {
    expect(resolve('/api/nope', table)).toBeNull()
  })
})

describe('dispatch', () => {
  it('404s unknown routes', async () => {
    const res = await dispatch('GET', '/api/nope', {}, undefined, table)
    expect(res.statusCode).toBe(404)
  })

  it('turns handler crashes into a 500', async () => {
    const boom: Handler = () => {
      throw new Error('boom')
    }
    const res = await dispatch('GET', '/api/summary', {}, undefined, { proxy: {}, exact: { '/api/summary': boom } })
    expect(res.statusCode).toBe(500)
  })
})

describe('lambda handler', () => {
  it('returns 404 JSON for an unknown path', async () => {
    const out = await lambdaHandler({ rawPath: '/api/does-not-exist', requestContext: { http: { method: 'GET' } } })
    expect(out.statusCode).toBe(404)
    expect(JSON.parse(out.body).error).toBe('Not found')
  })

  it('answers 501 for AirNow when no API key is configured', async () => {
    delete process.env.AIRNOW_API_KEY
    const out = await lambdaHandler({
      rawPath: '/api/airnow/aq/forecast/zipCode/',
      rawQueryString: 'zipCode=15213',
      requestContext: { http: { method: 'GET' } }
    })
    expect(out.statusCode).toBe(501)
  })
})
