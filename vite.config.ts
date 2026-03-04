import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const EXPORTS_DIR = path.join(__dirname, 'dist', 'exports')

// https://vite.dev/config/
// Proxy for imgen.x.ai and vidgen.x.ai when using `npm run dev` (vite).
const PROXY_ALLOWED = ['https://imgen.x.ai/', 'https://vidgen.x.ai/'];
export default defineConfig({
  plugins: [
    react(),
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
              res.statusCode = proxyRes.status
              proxyRes.headers.get('content-type') && res.setHeader('Content-Type', proxyRes.headers.get('content-type')!)
              const buf = await proxyRes.arrayBuffer()
              res.end(Buffer.from(buf))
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
        server.middlewares.use((req, res, next) => {
          if (req.url === '/api/list-exports') {
            try {
              const files = fs.existsSync(EXPORTS_DIR)
                ? fs.readdirSync(EXPORTS_DIR).filter(f => /\.(jpg|jpeg|png|webp)$/i.test(f))
                : []
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(files))
            } catch {
              res.statusCode = 500; res.end()
            }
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
          // Collect body
          const chunks: Buffer[] = []
          for await (const chunk of req) chunks.push(chunk as Buffer)
          let payload: { dataUrl?: string; type?: string }
          try { payload = JSON.parse(Buffer.concat(chunks).toString()) }
          catch { res.statusCode = 400; res.end(); return }

          const { dataUrl, type } = payload
          if (!dataUrl || !type) { res.statusCode = 400; res.end(); return }

          try {
            fs.mkdirSync(EXPORTS_DIR, { recursive: true })
            const ts = new Date().toISOString().replace(/[:.]/g, '-')
            let filename: string, fileBuffer: Buffer

            if (dataUrl.startsWith('data:')) {
              // base64 data URL
              const [header, b64] = dataUrl.split(',', 2)
              const mime = header.split(';')[0].split(':')[1]
              const ext = mime.includes('jpeg') ? 'jpg' : mime.split('/')[1] ?? 'png'
              filename = `${ts}-${type}.${ext}`
              fileBuffer = Buffer.from(b64, 'base64')
            } else {
              // proxy URL (image-to-video case)
              const port = server.config.server.port ?? 5173
              const mediaRes = await fetch(`http://localhost:${port}${dataUrl}`)
              const ct = mediaRes.headers.get('content-type') ?? 'video/mp4'
              const ext = ct.includes('webm') ? 'webm' : 'mp4'
              filename = `${ts}-${type}.${ext}`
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
})
