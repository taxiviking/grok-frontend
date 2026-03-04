import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const EXPORTS_DIR = path.join(__dirname, 'dist', 'exports')

const PROXY_ALLOWED = ['https://imgen.x.ai/', 'https://vidgen.x.ai/']

function getDeletedSet(): Set<string> {
  const p = path.join(EXPORTS_DIR, 'deleted.json')
  try { return new Set(JSON.parse(fs.readFileSync(p, 'utf8')) as string[]) }
  catch { return new Set() }
}

const DROP_RES_HEADERS = new Set([
  'transfer-encoding', 'content-encoding', 'connection',
  'keep-alive', 'te', 'trailers', 'upgrade',
])

function safeResponseHeaders(upstreamHeaders: Headers, buf: Buffer): Record<string, string> {
  const out: Record<string, string> = {}
  upstreamHeaders.forEach((v, k) => {
    if (DROP_RES_HEADERS.has(k)) return
    if (/[\r\n\0]/.test(v)) return
    out[k] = v
  })
  out['content-length'] = String(buf.byteLength)
  return out
}

export default defineConfig(({ mode }) => {
  // loadEnv with '' prefix loads ALL vars (not just VITE_) — lets server middleware read GROK_API_KEY
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [
      react(),
      {
        name: 'proxy-xai-api',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith('/api/xai')) { next(); return }
            const apiKey = env.GROK_API_KEY
            if (!apiKey) { res.statusCode = 500; res.end('GROK_API_KEY not set'); return }
            const xaiPath = req.url.replace('/api/xai', '')
            const xaiUrl = `https://api.x.ai/v1${xaiPath}`
            const headers: Record<string, string> = {
              'authorization': `Bearer ${apiKey}`,
              'content-type': (req.headers['content-type'] as string) || 'application/json',
              'accept': (req.headers['accept'] as string) || 'application/json',
            }
            const chunks: Buffer[] = []
            for await (const chunk of req) chunks.push(chunk as Buffer)
            const body = chunks.length ? Buffer.concat(chunks) : undefined
            try {
              const upstream = await fetch(xaiUrl, { method: req.method, headers, body, duplex: 'half' } as RequestInit)
              const buf = Buffer.from(await upstream.arrayBuffer())
              res.statusCode = upstream.status
              for (const [k, v] of Object.entries(safeResponseHeaders(upstream.headers, buf)))
                res.setHeader(k, v)
              res.end(buf)
            } catch { res.statusCode = 502; res.end() }
          })
        },
      },
      {
        name: 'proxy-xai-media',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (req.url?.startsWith('/api/proxy-image?')) {
              const url = new URL(req.url, 'http://localhost').searchParams.get('url')
              if (!url || !PROXY_ALLOWED.some(origin => url.startsWith(origin))) {
                res.statusCode = 400
                res.end()
                return
              }
              try {
                const proxyRes = await fetch(url)
                const buf = Buffer.from(await proxyRes.arrayBuffer())
                res.statusCode = proxyRes.status
                for (const [k, v] of Object.entries(safeResponseHeaders(proxyRes.headers, buf)))
                  res.setHeader(k, v)
                res.end(buf)
              } catch (e) {
                res.statusCode = 502
                res.end()
              }
              return
            }
            next()
          })
        },
      },
      {
        name: 'serve-exports',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (req.url === '/api/list-exports') {
              try {
                const deleted = getDeletedSet()
                const files = fs.existsSync(EXPORTS_DIR)
                  ? fs.readdirSync(EXPORTS_DIR).filter(f => /\.(jpg|jpeg|png|webp)$/i.test(f) && !deleted.has(f))
                  : []
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify(files))
              } catch {
                res.statusCode = 500; res.end()
              }
              return
            }

            if (req.method === 'POST' && req.url === '/api/delete-image') {
              const chunks: Buffer[] = []
              for await (const chunk of req) chunks.push(chunk as Buffer)
              let payload: { filename?: string }
              try { payload = JSON.parse(Buffer.concat(chunks).toString()) }
              catch { res.statusCode = 400; res.end(); return }
              const { filename } = payload
              if (!filename || typeof filename !== 'string') { res.statusCode = 400; res.end(); return }
              try {
                fs.mkdirSync(EXPORTS_DIR, { recursive: true })
                const deleted = getDeletedSet()
                deleted.add(path.basename(filename))
                fs.writeFileSync(path.join(EXPORTS_DIR, 'deleted.json'), JSON.stringify([...deleted]))
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify({ success: true }))
              } catch { res.statusCode = 500; res.end() }
              return
            }
            if (req.url?.startsWith('/exports/')) {
              const filename = path.basename(req.url.split('?')[0])
              const filepath = path.join(EXPORTS_DIR, filename)
              if (fs.existsSync(filepath)) {
                const ext = path.extname(filename).toLowerCase()
                const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
                  : ext === '.png' ? 'image/png'
                  : 'image/webp'
                res.setHeader('Content-Type', mime)
                res.end(fs.readFileSync(filepath))
                return
              }
              res.statusCode = 404; res.end()
              return
            }
            next()
          })
        },
      },
      {
        name: 'save-image-locally',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (req.method !== 'POST' || req.url !== '/api/save-image') {
              next()
              return
            }
            const chunks: Buffer[] = []
            for await (const chunk of req) chunks.push(chunk as Buffer)
            let payload: { dataUrl?: string; type?: string; sessionId?: string }
            try { payload = JSON.parse(Buffer.concat(chunks).toString()) }
            catch { res.statusCode = 400; res.end(); return }

            const { dataUrl, type, sessionId } = payload
            if (!dataUrl || !type) { res.statusCode = 400; res.end(); return }

            try {
              fs.mkdirSync(EXPORTS_DIR, { recursive: true })
              const ts = new Date().toISOString().replace(/[:.]/g, '-')
              const sessionSuffix = sessionId ? `-${sessionId}` : ''
              let filename: string, fileBuffer: Buffer

              if (dataUrl.startsWith('data:')) {
                const [header, b64] = dataUrl.split(',', 2)
                const mime = header.split(';')[0].split(':')[1]
                const ext = mime.includes('jpeg') ? 'jpg' : mime.split('/')[1] ?? 'png'
                filename = `${ts}-${type}${sessionSuffix}.${ext}`
                fileBuffer = Buffer.from(b64, 'base64')
              } else {
                const port = server.config.server.port ?? 5173
                const mediaRes = await fetch(`http://localhost:${port}${dataUrl}`)
                const ct = mediaRes.headers.get('content-type') ?? 'video/mp4'
                const ext = ct.includes('webm') ? 'webm' : 'mp4'
                filename = `${ts}-${type}${sessionSuffix}.${ext}`
                fileBuffer = Buffer.from(await mediaRes.arrayBuffer())
              }

              fs.writeFileSync(path.join(EXPORTS_DIR, filename), fileBuffer)
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ success: true, filename }))
            } catch {
              res.statusCode = 500; res.end()
            }
          })
        },
      },
    ],
  }
})
