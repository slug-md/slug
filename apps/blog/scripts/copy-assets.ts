import fs from 'node:fs'
import path from 'node:path'
import {treeSearchFiles} from '../src/build/tree-search'
import {publicationAssetOutputPath} from '../src/build/assets'
import type {PublicationModel} from '../src/build/types'

function isBundleSourcePath(sourcePath: string): boolean {
  const parts = sourcePath.split('/')
  return parts.length === 3 && /^index\.md$/i.test(parts[2]!)
}

// Copy only files admitted by the Markdown asset resolver.
export function copyPublicationAssets(model: PublicationModel, contentDir: string, destination: string) {
  const referencedAssets = new Set<string>()
  const contentDirReal = fs.realpathSync(contentDir)
  const allowedRoots = [path.join(contentDirReal, 'assets')]

  for (const article of [...model.articles, ...model.pages]) {
    for (const a of article.assets) referencedAssets.add(a)
    if (('tree' in article && article.tree) || isBundleSourcePath(article.sourcePath)) {
      const bundleAbs = path.dirname(path.join(contentDirReal, ...article.sourcePath.split('/')))
      try {
        allowedRoots.push(fs.realpathSync(bundleAbs))
      } catch {
        // Ignore missing bundle dir; asset copy validation below will fail if referenced.
      }
    }
  }

  for (const relPosix of referencedAssets) {
    const srcPath = path.join(contentDirReal, ...relPosix.split('/'))
    const realSrc = fs.realpathSync(srcPath)
    const allowed = allowedRoots.some(root => realSrc.startsWith(root + path.sep))
    if (!allowed || /\.md$/i.test(realSrc))
      throw new Error('Asset outside allowed content asset directories: ' + relPosix)
    const outRelPosix = publicationAssetOutputPath(relPosix)
    const destPath = path.join(destination, ...outRelPosix.split('/'))
    fs.mkdirSync(path.dirname(destPath), {recursive: true})
    fs.copyFileSync(srcPath, destPath)
  }

  for (const {file, json} of treeSearchFiles(model)) {
    const target = path.join(destination, file)
    fs.mkdirSync(path.dirname(target), {recursive: true})
    fs.writeFileSync(target, json)
  }
  return referencedAssets.size
}
