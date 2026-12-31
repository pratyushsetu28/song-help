import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

/**
 * Receives diagnostic batches from the running app and appends them to
 * `logs/session.jsonl`, so the audio pipeline can be tuned against what the
 * browser actually heard rather than by guesswork. Dev only.
 */
function audioLogSink() {
  const file = resolve(import.meta.dirname, 'logs/session.jsonl')

  return {
    name: 'audio-log-sink',
    configureServer(server: {
      middlewares: {
        use: (
          path: string,
          handler: (
            req: { method?: string; on: (e: string, cb: (c?: unknown) => void) => void },
            res: { statusCode: number; end: (body?: string) => void },
          ) => void,
        ) => void
      }
    }) {
      mkdirSync(dirname(file), { recursive: true })

      server.middlewares.use('/__audio-log', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }

        let body = ''
        req.on('data', (chunk) => {
          body += String(chunk)
        })
        req.on('end', () => {
          try {
            // One JSON object per line, so the file stays appendable and is
            // readable with tail/grep while a session is in progress.
            appendFileSync(file, body.trim() + '\n')
          } catch {
            // Never let logging break the app.
          }
          res.statusCode = 204
          res.end()
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), audioLogSink()],
})
