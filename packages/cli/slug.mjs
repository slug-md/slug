#!/usr/bin/env node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import manifest from './package.json' with {type: 'json'}

const help = `Slug ${manifest.version} · Run in your Markdown repository

  slug init [--pages]                         Create a post and optional Pages workflow
  slug dev [--drafts] [--port N]              Watch content and serve locally
  slug check [--routes] [--drafts]            Validate without exporting
  slug build [--out-dir DIR] [--drafts]       Export and verify dist/ or dist-drafts/
  slug preview [--port N]                     Serve the last successful build

Use --base-url URL with dev, check or build to override the public URL.`

const flag = {type: 'boolean'}
const value = {type: 'string'}
const port = {...value, short: 'p'}
const common = {drafts: flag, 'base-url': value}
const commands = {
  init: {pages: flag},
  dev: {...common, port},
  check: {...common, routes: flag},
  build: {...common, 'out-dir': value},
  preview: {port},
}

function init(pages) {
  const today = new Date().toISOString().slice(0, 10)
  const files = {
    'posts/hello-world.md': `---\npublished: ${today}\nmodified: ${today}\n---\n\n# Hello, world!\n\nWelcome to my blog.\n`,
  }
  if (!fs.lstatSync('.gitignore', {throwIfNoEntry: false})) {
    files['.gitignore'] = '/.slug-build/\n/dist/\n/dist-drafts/\n/node_modules/\n'
  }
  if (pages) files['.github/workflows/pages.yml'] = fs.readFileSync(new URL('./pages.yml', import.meta.url))
  for (const file of Object.keys(files)) {
    for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) {
      const stat = fs.lstatSync(dir, {throwIfNoEntry: false})
      if (stat && !stat.isDirectory()) throw new Error('Expected a directory at ' + dir)
    }
    if (fs.lstatSync(file, {throwIfNoEntry: false})) throw new Error('File already exists: ' + file)
  }
  for (const [file, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, data, {flag: 'wx'})
    console.log('Created ' + file)
  }
  if (!files['.gitignore']) console.log('Keep .slug-build/, dist/ and dist-drafts/ out of version control.')
  if (pages) console.log('Select GitHub Actions in Settings → Pages before pushing to main.')
  console.log('Run slug dev to preview your blog.')
}

// Vinext expects a writable app root outside node_modules. Give each invocation
// its own renderer and link only the dependencies declared by the package.
function renderer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slug-'))
  const original = process.cwd()
  process.on('exit', () => {
    process.chdir(original)
    fs.rmSync(root, {recursive: true, force: true})
  })
  const app = path.join(root, 'blog')
  fs.cpSync(path.join(import.meta.dirname, 'renderer'), app, {recursive: true})
  fs.cpSync(path.join(import.meta.dirname, 'contract'), path.join(root, 'contract'), {recursive: true})
  fs.writeFileSync(
    path.join(app, 'package.json'),
    JSON.stringify({type: 'module', dependencies: manifest.dependencies}),
  )
  const require = createRequire(import.meta.url)
  for (const name of [...Object.keys(manifest.dependencies), '@slug/contract']) {
    const target =
      name === '@slug/contract'
        ? path.join(root, 'contract')
        : require.resolve
            .paths(name)
            .map(dir => path.join(dir, name))
            .find(dir => fs.existsSync(path.join(dir, 'package.json')))
    if (!target) throw new Error('Missing Slug dependency: ' + name)
    const link = path.join(app, 'node_modules', name)
    fs.mkdirSync(path.dirname(link), {recursive: true})
    fs.symlinkSync(fs.realpathSync(target), link, 'junction')
  }
  process.chdir(app)
  return name => import(pathToFileURL(path.join(app, 'scripts', name + '.ts')).href)
}

async function main([command, ...args]) {
  if (!command || command === '--help' || command === '-h') return console.log(help)
  if (command === '--version' || command === '-v') return console.log(manifest.version)
  if (!Object.hasOwn(commands, command)) throw new Error('Unknown command: ' + command + '\n' + help)
  const {values} = parseArgs({args, options: {...commands[command], help: {...flag, short: 'h'}}})
  if (values.help) return console.log(help)
  if (command === 'init') return init(values.pages)
  const port = values.port ?? process.env.PORT ?? '3000'
  if (commands[command].port && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
    throw new Error('--port must be an integer between 1 and 65535')
  }
  for (const key of ['out-dir', 'base-url']) {
    if (values[key] !== undefined && !values[key].trim()) throw new Error('--' + key + ' cannot be empty')
  }

  const env = process.env
  const content = path.resolve(env.SLUG_CONTENT_DIR || '.')
  const state = path.join(content, '.slug-build')
  if (!fs.statSync(content, {throwIfNoEntry: false})?.isDirectory())
    throw new Error('Missing content directory: ' + content)
  env.SLUG_CLI = '1'
  env.SLUG_CONTENT_DIR = content
  if (values['base-url']) env.SLUG_BASE_URL = values['base-url']
  if (values.drafts) env.SLUG_DRAFTS = 'true'
  if (env.SLUG_PROFILE_FIXTURE) env.SLUG_PROFILE_FIXTURE = path.resolve(env.SLUG_PROFILE_FIXTURE)
  if (command === 'build') {
    env.SLUG_OUTPUT_DIR = path.resolve(values['out-dir'] || env.SLUG_OUTPUT_DIR || path.join(content, 'dist'))
    const output = env.SLUG_OUTPUT_DIR
    if (output === state || output.startsWith(state + path.sep))
      throw new Error('Choose an output directory outside .slug-build')
    fs.mkdirSync(state, {recursive: true})
    if (!fs.lstatSync(state).isDirectory()) throw new Error('Expected a directory at ' + state)
  }

  const load = renderer()
  const {register} = await import('tsx/esm/api')
  register()
  if (command === 'check') return (await load('check')).runCheck(env, values.routes ? ['--routes'] : [])
  if (command === 'build') return (await load('build-site')).runCli(state)
  if (command === 'preview') {
    const close = await (await load('preview')).servePreview(state, Number(port))
    return closeOnSignal(close)
  }
  const {basePath} = await (await load('prepare-dev')).prepareDevPublication(env, true)
  env.SLUG_BASE_PATH = basePath
  const {createServer} = await import('vite')
  const server = await createServer({server: {host: '127.0.0.1', port: Number(port), strictPort: true}})
  try {
    await server.listen()
  } catch (error) {
    await server.close()
    throw error
  }
  console.log('Serving at http://127.0.0.1:' + port + basePath + '/')
  closeOnSignal(() => server.close())
}

function closeOnSignal(close) {
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      await close()
      process.exit()
    })
}

main(process.argv.slice(2)).catch(error => {
  console.error('[slug] ' + error.message)
  process.exitCode = 1
})
