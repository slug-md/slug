// Run against the executable from an installed tarball, outside the generator checkout.
import assert from 'node:assert/strict'
import {spawn, execFileSync} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import manifest from '../../package.json' with {type: 'json'}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slug smoke-'))
const cwd = path.join(root, 'blog')
const install = path.join(root, 'install')
const bin = process.argv[2] ? path.resolve(process.argv[2]) : path.join(install, 'node_modules/.bin/slug')
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(SLUG_|GITHUB_|GIT_)/.test(key)))
const options = {cwd, env, encoding: 'utf8', stdio: 'pipe'}
const run = (...args) => execFileSync(bin, args, options)
const file = name => path.join(cwd, name)

async function serve(command, test) {
  const socket = net.createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const {port} = socket.address()
  await new Promise(resolve => socket.close(resolve))
  const child = spawn(bin, [command, '--port', String(port)], {...options, stdio: 'inherit'})
  const exited = once(child, 'exit')
  try {
    await test(async expected => {
      const url = 'http://127.0.0.1:' + port + '/journal/posts/hello-world'
      for (let attempt = 0; attempt < 100; attempt++) {
        if (child.exitCode !== null) throw new Error(command + ' exited early')
        const res = await fetch(url, {signal: AbortSignal.timeout(30000)}).catch(() => undefined)
        if (res?.ok && (await res.text()).includes(expected)) return
        await delay(200)
      }
      throw new Error('Missing ' + expected + ' at ' + url)
    })
  } finally {
    child.kill()
    await exited
  }
}

try {
  fs.mkdirSync(cwd)
  if (!process.argv[2]) {
    fs.mkdirSync(install)
    const tarball = path.resolve(import.meta.dirname, '../../dist/slug-md-cli-' + manifest.version + '.tgz')
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', tarball], {
      cwd: install,
      env,
      stdio: 'inherit',
    })
  }
  run('init', '--pages')
  assert.match(fs.readFileSync(file('.github/workflows/pages.yml'), 'utf8'), /uses: slug-md\/slug@/)
  assert.throws(() => run('init'), /already exists/)
  assert.throws(() => run('build', '--dratfs'), /Unknown option/)
  assert.throws(() => run('preview'), /slug build/)
  assert.throws(() => run('build', '--out-dir', '.slug-build'), /outside .slug-build/)
  const unrelated = fs.mkdtempSync(path.join(os.tmpdir(), 'slug external-'))
  try {
    const sentinel = path.join(unrelated, 'keep.txt')
    fs.writeFileSync(sentinel, 'keep')
    assert.throws(() => run('build', '--out-dir', unrelated), /Unsafe output directory/)
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep')
  } finally {
    fs.rmSync(unrelated, {recursive: true, force: true})
  }
  execFileSync('git', ['init', '-q'], options)
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:octo/journal.git'], options)
  const source = file('posts/hello-world.md')
  const post = fs.readFileSync(source, 'utf8')
  fs.writeFileSync(
    file('posts/private.md'),
    post.replace('published:', 'draft: true\npublished:').replace('Hello, world!', 'Draft text'),
  )
  const routes = run('check', '--routes')
  assert.match(routes, /https:\/\/octo.github.io\/journal\/posts\/hello-world/)
  assert.doesNotMatch(routes, /private/)
  assert.match(run('check', '--routes', '--drafts'), /private/)
  await serve('dev', async expectText => {
    await expectText('Hello, world!')
    fs.writeFileSync(source, post.replace('Hello, world!', 'Edited title'))
    await expectText('Edited title')
  })
  run('build', '--drafts', '--out-dir', 'site')
  assert.ok(fs.existsSync(file('site-drafts/posts/private.html')))
  assert.ok(!fs.existsSync(file('site')))
  run('build')
  assert.ok(!fs.existsSync(file('dist/posts/private.html')))
  assert.doesNotMatch(fs.readFileSync(file('dist/feed.xml'), 'utf8'), /Draft text/)
  fs.writeFileSync(source, '---\npublished: invalid\n---\n# Bad date')
  assert.throws(() => run('build'))
  await serve('preview', expectText => expectText('Edited title'))
  console.log('Slug package smoke test passed.')
} finally {
  fs.rmSync(root, {recursive: true, force: true})
}
