// AWS Lambda entry point. API Gateway (HTTP API, payload format 2.0) sends
// every /api/* request here; we translate the event into the same request
// shape the api/ handlers already use and translate the answer back.
import { dispatch } from './routes'

export interface HttpApiEvent {
  rawPath: string
  rawQueryString?: string
  headers?: Record<string, string>
  body?: string
  isBase64Encoded?: boolean
  requestContext: { http: { method: string } }
}

export interface HttpApiResult {
  statusCode: number
  headers: Record<string, string>
  body: string
}

export async function handler(event: HttpApiEvent): Promise<HttpApiResult> {
  const query = event.rawQueryString ? `?${event.rawQueryString}` : ''
  const body =
    event.body && event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body

  const res = await dispatch(event.requestContext.http.method, event.rawPath + query, event.headers ?? {}, body)
  return { statusCode: res.statusCode, headers: res.headers, body: res.body }
}
