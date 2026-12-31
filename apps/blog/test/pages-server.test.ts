import fs from 'node:fs'
import {get} from 'node:http'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {expect, it} from 'vitest'
import {startPagesLikeServer} from '../scripts/pages-server'

it('serves only local files under the mount point and injects reload only in dev HTML', async () => {
  const temp = fs.mkdtempSync(path.join(tmpdir(), 'slug-dev-'))
  const rootDir = path.join(temp, 'site')
  fs.mkdirSync(rootDir)
  const html = '<html><head></head><body>Content</body></html>'
  fs.writeFileSync(path.join(rootDir, 'index.html'), html)
  fs.writeFileSync(path.join(rootDir, '%41.txt'), 'Percent')
  fs.writeFileSync(path.join(temp, 'outside'), 'Private')
  fs.symlinkSync(path.join(temp, 'outside'), path.join(rootDir, '404.html'))
  try {
    for (const liveReload of [false, true]) {
      const site = await startPagesLikeServer({port: 0, rootDir, basePath: '/blog', liveReload})
      try {
        const address = site.server.address()
        if (typeof address !== 'object' || !address) throw new Error('Missing port')
        const origin = 'http://127.0.0.1:' + address.port
        const index = await (await fetch(origin + '/blog/')).text()
        if (liveReload) expect(index).toContain("new EventSource('/__slug_dev')")
        else expect(index).toBe(html)
        expect(await (await fetch(origin + '/blog/%2541.txt')).text()).toBe('Percent')
        for (const url of ['/', '/blog/missing', '/blog/404.html', '/blog/%2Foutside']) {
          const response = await fetch(origin + url)
          expect(response.status).toBe(404)
          expect(await response.text()).not.toContain('Private')
        }
        const status = await new Promise((resolve, reject) => {
          get(origin + '/blog/', {headers: {Host: 'other.example'}}, response => {
            response.resume()
            resolve(response.statusCode)
          }).on('error', reject)
        })
        expect(status).toBe(403)
      } finally {
        await site.close()
      }
    }
  } finally {
    fs.rmSync(temp, {recursive: true, force: true})
  }
})
