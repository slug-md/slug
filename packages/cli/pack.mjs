// Build a self-contained npm package from the renderer used by the Action.
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'

const root = path.resolve(import.meta.dirname, '../..')
const blog = path.join(root, 'apps/blog')
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const {version, description, license} = read(path.join(root, 'package.json'))
const deps = Object.keys(read(path.join(blog, 'package.json')).dependencies).filter(name => name !== '@slug/contract')
deps.push('vite', 'tsx')
const dependencies = Object.fromEntries(
  deps.sort().map(name => [name, read(path.join(blog, 'node_modules', name, 'package.json')).version]),
)
const dist = path.join(root, 'dist')
fs.mkdirSync(dist, {recursive: true})
const stage = fs.mkdtempSync(path.join(dist, 'cli-'))
try {
  function copy(src, dest) {
    fs.cpSync(src, path.join(stage, dest), {recursive: true, filter: file => !path.basename(file).startsWith('.')})
  }
  for (const name of ['LICENSE', 'README.md']) copy(path.join(root, name), name)
  for (const name of ['solid', 'src']) {
    copy(path.join(blog, name), 'renderer/' + name)
  }
  // Ship the renderer settings without workspace test paths or catalog dependencies.
  const {compilerOptions} = read(path.join(blog, 'tsconfig.json'))
  fs.writeFileSync(path.join(stage, 'renderer/tsconfig.json'), JSON.stringify({compilerOptions}))
  for (const name of [
    'assemble-pages',
    'build-config',
    'build-site',
    'build-solid',
    'check',
    'comment-settings',
    'copy-assets',
    'github-actions-diagnostics',
    'github-context',
    'pages-server',
    'prepare-dev',
    'preview',
  ]) {
    copy(path.join(blog, 'scripts', name + '.ts'), 'renderer/scripts/' + name + '.ts')
  }
  copy(path.join(root, 'packages/contract/src'), 'contract/src')
  const contract = read(path.join(root, 'packages/contract/package.json'))
  delete contract.devDependencies
  delete contract.scripts
  fs.writeFileSync(path.join(stage, 'contract/package.json'), JSON.stringify(contract, null, 2))
  copy(path.join(import.meta.dirname, 'slug.mjs'), 'slug.mjs')
  copy(path.join(import.meta.dirname, 'pages.yml'), 'pages.yml')
  const manifest = {
    name: '@slug-md/cli',
    version,
    description,
    license,
    type: 'module',
    engines: {node: '>=24'},
    bin: {slug: 'slug.mjs'},
    dependencies,
  }
  fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2))
  execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', dist], {cwd: stage, stdio: 'inherit'})
} finally {
  fs.rmSync(stage, {recursive: true, force: true})
}
