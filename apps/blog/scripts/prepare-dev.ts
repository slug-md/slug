import {copyPublicationAssets} from './copy-assets'
import {buildSearchIndex, writeSearchFiles} from '../src/build/search-index'
import {resolveBuildConfig} from './build-config'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {compilePublication} from '../src/build/compile-publication'
import {normalizeBasePath} from '../src/lib/href'

const APP_ROOT = path.resolve(import.meta.dirname, '..')
const MODEL_PATH = path.join(APP_ROOT, '.slug-build', 'publication.json')
export async function prepareDevPublication(
  env: Record<string, string | undefined> = process.env,
  useCanonicalPath = false,
): Promise<{
  contentDir: string
  warnings: string[]
  basePath: string
}> {
  const config = resolveBuildConfig(env, 'dev')
  const {contentDir} = config
  const compiled = await compilePublication(config, {
    allowLoopbackComments: true,
    runtimeBasePath: useCanonicalPath ? undefined : normalizeBasePath(env.SLUG_BASE_PATH),
  })

  fs.mkdirSync(path.dirname(MODEL_PATH), {recursive: true})
  for (const warning of compiled.warnings) console.warn('[slug] ' + warning)
  const publicDir = path.join(APP_ROOT, '.slug-build', 'dev-public')
  const stagingPublicDir = path.join(APP_ROOT, '.slug-build', `dev-public-staging-${process.pid}`)
  fs.rmSync(stagingPublicDir, {recursive: true, force: true})
  fs.mkdirSync(stagingPublicDir, {recursive: true})
  copyPublicationAssets(compiled.model, contentDir, stagingPublicDir)
  const search = await buildSearchIndex(compiled.model)
  compiled.model.searchCacheTag = search.cacheTag
  writeSearchFiles(search.files, stagingPublicDir)
  fs.rmSync(publicDir, {recursive: true, force: true})
  fs.renameSync(stagingPublicDir, publicDir)

  const tempModelPath = `${MODEL_PATH}.tmp-${process.pid}`
  fs.writeFileSync(tempModelPath, JSON.stringify(compiled.model), 'utf-8')
  fs.renameSync(tempModelPath, MODEL_PATH)

  return {contentDir, warnings: compiled.warnings, basePath: compiled.model.site.encodedBasePath}
}

function isDirectExecution(metaUrl: string): boolean {
  if (!process.argv[1]) return false
  try {
    return fs.realpathSync(fileURLToPath(metaUrl)) === fs.realpathSync(process.argv[1])
  } catch {
    return false
  }
}

if (isDirectExecution(import.meta.url)) {
  prepareDevPublication().catch(err => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
