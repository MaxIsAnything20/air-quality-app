// Plain Node.js server used by the Docker image: serves the built frontend
// from dist/ and sends /api/* through the same handlers Vercel runs.
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { dispatch } from './routes'

const PORT = Number(process.env.PORT ?? 8080)
const STATIC_DIR = process.env.STATIC_DIR ?? join(process.cwd(), 'dist')

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
}

async function serveStatic(pathname: string) {
  // Resolve the requested file and refuse anything outside STATIC_DIR, so a
  // request like /../../etc/passwd can never read files from the container.
  const root = resolve(STATIC_DIR)
  let file = resolve(root, '.' + decodeURIComponent(pathname))
  if (file !== root && !file.startsWith(root + sep)) file = join(root, 'index.html')
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html')
  } catch {
    file = join(STATIC_DIR, 'index.html') // single-page app fallback
  }
  return { body: await readFile(file), type: TYPES[extname(file)] ?? 'application/octet-stream' }
}

const server = createServer(async (req, res) => {
  const url = req.url ?? '/'
  try {
    if (url.startsWith('/api/')) {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      const headers = Object.fromEntries(
        Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v ?? ''])
      )
      const out = await dispatch(req.method ?? 'GET', url, headers, Buffer.concat(chunks).toString('utf8'))
      res.writeHead(out.statusCode, out.headers)
      res.end(out.body)
      return
    }
    if (url === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('ok')
      return
    }
    const { body, type } = await serveStatic(new URL(url, 'http://localhost').pathname)
    res.writeHead(200, { 'content-type': type })
    res.end(body)
  } catch (err) {
    console.error(err)
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end('Internal server error')
  }
})

server.listen(PORT, () => console.log(`Mframapa listening on :${PORT}`))
