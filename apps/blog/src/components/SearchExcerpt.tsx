import styles from './SearchControls.module.css'

// Pagefind escapes angle brackets in the source and inserts <mark> around matches.
// Render only these delimiters as markup and let React escape all authored text.
export function SearchExcerpt({excerpt, fallback}: {excerpt: string; fallback?: string}) {
  const parts = excerpt.split(/<\/?mark>/)
  // Pagefind can put a match near the end of an excerpt. Keep it inside the
  // two visible lines even on a phone, preferring the start of the sentence.
  if (parts.length > 1 && parts[0].length > 32) {
    const context = Array.from(parts[0]).slice(-32).join('')
    parts[0] = '… ' + context.replace(/^.*[.!?。！？]\s*|^\S+\s+(?=\S)/u, '')
  }
  const highlighted = parts.map((part, index) => {
    const text = part.replaceAll('&lt;', '<').replaceAll('&gt;', '>')
    return index % 2 ? (
      <mark key={index} className={styles.match}>
        {text}
      </mark>
    ) : (
      text
    )
  })
  return <span className={styles.excerpt}>{highlighted.length === 1 && fallback ? fallback : highlighted}</span>
}
