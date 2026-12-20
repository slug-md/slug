export interface SearchEntry {
  title: string
  href: string
  text: string
}

function normalize(value: string) {
  return value.normalize('NFC').toLowerCase()
}

export function searchTree(index: SearchEntry[], query: string) {
  const phrase = normalize(query.trim())
  if (!phrase) return []
  const terms = [...new Set(phrase.split(/\s+/))]
  const results = []
  for (const entry of index) {
    const title = normalize(entry.title)
    const path = normalize(decodeURIComponent(entry.href))
    const body = normalize(entry.text)
    let score = title === phrase ? 100 : title.includes(phrase) ? 20 : 0
    let firstMatch = -1
    for (const term of terms) {
      const position = body.indexOf(term)
      if (position >= 0 && (firstMatch < 0 || position < firstMatch)) firstMatch = position
      if (title.includes(term)) score += 5
      else if (path.includes(term)) score += 2
      else if (position >= 0) score++
      else {
        score = 0
        break
      }
    }
    if (!score) continue
    const start = Math.max(0, firstMatch - 45)
    const excerpt = entry.text.slice(start, start + 150)
    results.push({
      score,
      title: entry.title,
      href: entry.href,
      snippet: (start ? '…' : '') + excerpt + (start + 150 < entry.text.length ? '…' : ''),
    })
  }
  return results.sort((a, b) => b.score - a.score)
}
