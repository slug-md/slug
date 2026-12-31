import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/atom+xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.csv': 'text/csv; charset=utf-8',
  '.pdf': 'application/pdf',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain; charset=utf-8',
}

function getMimeType(filePath: string): string {
  return MIME_BY_EXT[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

/**
 * Local static HTTP server replicating GitHub Pages serving behavior:
 * - Strips configured `basePath` (e.g. "/journal")
 * - Single URL-decode per path segment
 * - 301 redirect from directory without trailing slash (e.g. /journal/posts -> /journal/posts/)
 * - Direct 200 extensionless leaf `.html` resolution (e.g. /journal/posts/{stem} -> posts/{stem}.html)
 * - Custom 404.html with HTTP 404 status on missing routes
 */
export function startPagesLikeServer(params: {
  rootDir: string
  basePath: string
  liveReload?: boolean
  host?: string
  port: number
}): Promise<{server: http.Server; reload: () => void; close: () => Promise<void>}> {
  const rootReal = fs.realpathSync(params.rootDir)
  const prefix = params.basePath.replace(/\/+$/, '')

  const clients = new Set<http.ServerResponse>()
  const server = http.createServer((req, res) => {
    if (
      (!params.host || params.host === '127.0.0.1' || params.host === 'localhost') &&
      !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? '')
    ) {
      res.writeHead(403).end()
      return
    }
    const rawUrl = req.url ?? '/'
    const qIdx = rawUrl.indexOf('?')
    const rawPath = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx)

    if (params.liveReload && rawPath === '/__slug_dev') {
      res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store'})
      res.write(': connected\n\n')
      clients.add(res)
      res.on('close', () => clients.delete(res))
      return
    }

    function sendFile(file: string) {
      if (!fs.realpathSync(file).startsWith(rootReal + path.sep)) {
        res.writeHead(404).end()
        return
      }
      if (params.liveReload && file.endsWith('.html')) {
        const script = `<script>new EventSource('/__slug_dev').onmessage=()=>location.reload()</script>`
        res.end(fs.readFileSync(file, 'utf8').replace('</head>', script + '</head>'))
      } else res.end(fs.readFileSync(file))
    }

    const send404 = () => {
      const notFoundPath = path.join(rootReal, '404.html')
      res.statusCode = 404
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      if (fs.existsSync(notFoundPath)) {
        sendFile(notFoundPath)
      } else {
        res.end('404 Not Found')
      }
    }

    if (prefix && rawPath === prefix) {
      res.statusCode = 301
      res.setHeader('Location', `${prefix}/`)
      res.end()
      return
    }

    let subPath = rawPath
    if (prefix) {
      if (!rawPath.startsWith(`${prefix}/`)) {
        send404()
        return
      }
      subPath = rawPath.slice(prefix.length)
    }

    let decodedSubPath: string
    try {
      if (/%(?:2f|5c)/i.test(subPath)) return send404()
      decodedSubPath = decodeURIComponent(subPath).normalize('NFC')
    } catch {
      send404()
      return
    }

    if (decodedSubPath.includes('\0') || rawPath.startsWith('//') || rawPath.includes('\\')) {
      send404()
      return
    }
    const cleanRel = decodedSubPath.replace(/^\/+/, '')
    const candidate = path.resolve(rootReal, cleanRel)
    if (candidate !== rootReal && !candidate.startsWith(`${rootReal}${path.sep}`)) {
      send404()
      return
    }

    // 1. Directory handling: redirect if missing trailing slash, else serve index.html
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      if (!rawPath.endsWith('/')) {
        res.statusCode = 301
        res.setHeader('Location', rawPath + '/' + (qIdx === -1 ? '' : rawUrl.slice(qIdx)))
        res.end()
        return
      }
      const indexFile = path.join(candidate, 'index.html')
      if (fs.existsSync(indexFile) && fs.statSync(indexFile).isFile()) {
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        sendFile(indexFile)
        return
      }
      send404()
      return
    }

    // 2. Exact file match
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      res.statusCode = 200
      res.setHeader('Content-Type', getMimeType(candidate))
      sendFile(candidate)
      return
    }

    // 3. Extensionless leaf HTML lookup (GitHub Pages serves `foo.html` at `/foo` with 200, no redirect)
    if (!rawPath.endsWith('/')) {
      const htmlCandidate = `${candidate}.html`
      if (fs.existsSync(htmlCandidate) && fs.statSync(htmlCandidate).isFile()) {
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        sendFile(htmlCandidate)
        return
      }
    }

    send404()
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(params.port, params.host ?? '127.0.0.1', () => {
      resolve({
        server,
        reload() {
          for (const client of clients) client.write('data: reload\n\n')
        },
        close: () =>
          new Promise<void>((resClose, rejClose) => {
            for (const client of clients) client.end()
            server.close(err => (err ? rejClose(err) : resClose()))
          }),
      })
    })
  })
}
