import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Load .env file into process.env (for running outside Docker)
try {
  const envPath = path.join(__dirname, '.env')
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^\s*([^#=\s][^=]*?)\s*=\s*(.*)\s*$/)
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
} catch { /* ignore */ }
const DIST_DIR = path.join(__dirname, 'dist')
const EXPORTS_DIR = path.join(DIST_DIR, 'exports')
const PROXY_ALLOWED = ['https://imgen.x.ai/', 'https://vidgen.x.ai/']
const PORT = process.env.PORT || 3000

// Headers that must not be forwarded — either hop-by-hop or already handled
const DROP_RES_HEADERS = new Set([
  'transfer-encoding', 'content-encoding', 'connection',
  'keep-alive', 'te', 'trailers', 'upgrade',
])

/** Build safe response headers from a fetch() Response.
 *  - Drops hop-by-hop / encoding headers (fetch() already decompresses the body)
 *  - Skips values with control characters that Node's http module rejects
 *  - Sets content-length from the actual buffer to avoid mismatches
 */
function safeResponseHeaders(upstreamHeaders, buf) {
  const out = {}
  upstreamHeaders.forEach((v, k) => {
    if (DROP_RES_HEADERS.has(k)) return
    if (/[\r\n\0]/.test(v)) return
    out[k] = v
  })
  out['content-length'] = String(buf.byteLength)
  return out
}

function getDeletedSet() {
  const p = path.join(EXPORTS_DIR, 'deleted.json')
  try { return new Set(JSON.parse(fs.readFileSync(p, 'utf8'))) }
  catch { return new Set() }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

async function handleRequest(req, res) {
  const url = new URL(req.url, `http://localhost`)

  // Proxy /api/xai/* → https://api.x.ai/v1/*  (keeps API key server-side)
  if (url.pathname.startsWith('/api/xai')) {
    const apiKey = process.env.GROK_API_KEY
    if (!apiKey) { res.writeHead(500); res.end('GROK_API_KEY not set'); return }
    const xaiPath = url.pathname.replace('/api/xai', '')
    const xaiUrl = `https://api.x.ai/v1${xaiPath}${url.search}`
    // Only forward headers the xAI API actually needs — forwarding browser headers
    // (sec-ch-ua, sec-fetch-*, priority, etc.) causes Node's undici to throw on invalid chars
    const headers = {
      'authorization': `Bearer ${apiKey}`,
      'content-type': req.headers['content-type'] || 'application/json',
      'accept': req.headers['accept'] || 'application/json',
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? Buffer.concat(chunks) : undefined
    try {
      const upstream = await fetch(xaiUrl, { method: req.method, headers, body, duplex: 'half' })
      const buf = Buffer.from(await upstream.arrayBuffer())
      res.writeHead(upstream.status, safeResponseHeaders(upstream.headers, buf))
      res.end(buf)
    } catch { res.writeHead(502); res.end() }
    return
  }

  // GET /api/proxy-image?url=<xai-cdn-url>
  if (url.pathname === '/api/proxy-image') {
    const target = url.searchParams.get('url')
    if (!target || !PROXY_ALLOWED.some(o => target.startsWith(o))) {
      res.writeHead(400); res.end(); return
    }
    try {
      const upstream = await fetch(target)
      const buf = Buffer.from(await upstream.arrayBuffer())
      res.writeHead(upstream.status, safeResponseHeaders(upstream.headers, buf))
      res.end(buf)
    } catch { res.writeHead(502); res.end() }
    return
  }

  // GET /api/list-exports
  if (url.pathname === '/api/list-exports') {
    const deleted = getDeletedSet()
    const files = fs.existsSync(EXPORTS_DIR)
      ? fs.readdirSync(EXPORTS_DIR).filter(f => /\.(jpg|jpeg|png|webp|mp4|webm)$/i.test(f) && !deleted.has(f))
      : []
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(files))
    return
  }

  // POST /api/delete-image
  if (req.method === 'POST' && url.pathname === '/api/delete-image') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    let payload
    try { payload = JSON.parse(Buffer.concat(chunks).toString()) }
    catch { res.writeHead(400); res.end(); return }
    const { filename } = payload
    if (!filename || typeof filename !== 'string') { res.writeHead(400); res.end(); return }
    try {
      fs.mkdirSync(EXPORTS_DIR, { recursive: true })
      const deleted = getDeletedSet()
      deleted.add(path.basename(filename))
      fs.writeFileSync(path.join(EXPORTS_DIR, 'deleted.json'), JSON.stringify([...deleted]))
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ success: true }))
    } catch { res.writeHead(500); res.end() }
    return
  }

  // POST /api/save-image
  if (req.method === 'POST' && url.pathname === '/api/save-image') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    let payload
    try { payload = JSON.parse(Buffer.concat(chunks).toString()) }
    catch { res.writeHead(400); res.end(); return }

    const { dataUrl, type, sessionId } = payload
    if (!dataUrl || !type) { res.writeHead(400); res.end(); return }

    try {
      fs.mkdirSync(EXPORTS_DIR, { recursive: true })
      const ts = new Date().toISOString().replace(/[:.]/g, '-')
      const sessionSuffix = sessionId ? `-${sessionId}` : ''
      let filename, fileBuffer

      if (dataUrl.startsWith('data:')) {
        const [header, b64] = dataUrl.split(',', 2)
        const mime = header.split(';')[0].split(':')[1]
        const ext = mime.includes('jpeg') ? 'jpg' : mime.split('/')[1] ?? 'png'
        filename = `${ts}-${type}${sessionSuffix}.${ext}`
        fileBuffer = Buffer.from(b64, 'base64')
      } else {
        // proxy URL (image-to-video): fetch from our own proxy endpoint
        const mediaRes = await fetch(`http://localhost:${PORT}/api/proxy-image?url=${encodeURIComponent(
          new URL(dataUrl, `http://localhost`).searchParams.get('url') || dataUrl
        )}`)
        const ct = mediaRes.headers.get('content-type') ?? 'video/mp4'
        const ext = ct.includes('webm') ? 'webm' : 'mp4'
        filename = `${ts}-${type}${sessionSuffix}.${ext}`
        fileBuffer = Buffer.from(await mediaRes.arrayBuffer())
      }

      fs.writeFileSync(path.join(EXPORTS_DIR, filename), fileBuffer)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ success: true, filename }))
    } catch (e) { console.error(e); res.writeHead(500); res.end() }
    return
  }

  // GET /exports/<filename>
  if (url.pathname.startsWith('/exports/')) {
    const filename = path.basename(url.pathname)
    const filepath = path.join(EXPORTS_DIR, filename)
    if (fs.existsSync(filepath)) {
      const ext = path.extname(filename).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
      res.end(fs.readFileSync(filepath))
    } else {
      res.writeHead(404); res.end()
    }
    return
  }

  // Static files — SPA fallback to index.html
  let filepath = path.join(DIST_DIR, url.pathname)
  if (!fs.existsSync(filepath) || fs.statSync(filepath).isDirectory()) {
    filepath = path.join(DIST_DIR, 'index.html')
  }
  const ext = path.extname(filepath).toLowerCase()
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
  res.end(fs.readFileSync(filepath))
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(e => {
    console.error(e)
    if (!res.headersSent) { res.writeHead(500); res.end() }
  })
})

server.listen(PORT, () => console.log(`Server listening on port ${PORT}`))
