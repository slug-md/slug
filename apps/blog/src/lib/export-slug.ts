import {createHash} from 'node:crypto'

// Vinext can collapse percent escapes while prerendering dynamic segments.
// Use an unambiguous build-only segment for those articles. Pages assembly
// publishes the HTML and RSC payload under the article's canonical filename.
export function exportSlug(article: {stem: string; decodedPath: string}): string {
  return /^[A-Za-z0-9_-]+$/.test(article.stem) && !article.stem.startsWith('__slug_')
    ? article.stem
    : '__slug_article_' + createHash('sha256').update(article.decodedPath).digest('hex')
}

export function exportSection(name: string) {
  return exportSlug({stem: name, decodedPath: '/' + name})
}
