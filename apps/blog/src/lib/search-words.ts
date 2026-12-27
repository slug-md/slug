// Pagefind segments Chinese, Japanese and Thai natively for sites in those languages.
// Keep those words discoverable in a mixed collection with e.g. an English site language.
const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]+/gu

const segmenters = new Map<string, Intl.Segmenter>()

function words(text: string) {
  const lang = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)
    ? 'ja'
    : /\p{Script=Thai}/u.test(text)
      ? 'th'
      : 'zh'
  let segmenter = segmenters.get(lang)
  if (!segmenter) {
    segmenter = new Intl.Segmenter(lang, {granularity: 'word'})
    segmenters.set(lang, segmenter)
  }
  return Array.from(segmenter.segment(text), part => part.segment)
}

export function searchKeywords(text: string) {
  return [...new Set((text.match(unspaced) ?? []).flatMap(words))].join(' ')
}

export function searchQuery(text: string) {
  const query = text.trim().normalize('NFC')
  return typeof Intl.Segmenter === 'function' ? query.replace(unspaced, run => words(run).join(' ')) : query
}
