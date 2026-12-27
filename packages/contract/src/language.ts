// Stable identifiers for the UI catalogs shared by the blog and comments widget.
// Document language tags and canonical article URLs are independent of this list.
export const INTERFACE_LANGUAGES = ['en', 'zh-Hans', 'zh-Hant', 'ja', 'ko', 'fr', 'de', 'es'] as const
export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number]

export function isInterfaceLanguage(value: unknown): value is InterfaceLanguage {
  return INTERFACE_LANGUAGES.some(language => language === value)
}
