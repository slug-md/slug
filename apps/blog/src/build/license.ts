import fs from 'node:fs'
import path from 'node:path'
import type { LicenseRecord } from './types'

interface KnownLicenseSpec {
  spdxId: string
  name: string
  url: string
  aliases: readonly string[]
}

const KNOWN_LICENSES: readonly KnownLicenseSpec[] = [
  {
    spdxId: 'CC-BY-NC-SA-4.0',
    name: 'CC BY-NC-SA 4.0',
    url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
    aliases: ['cc-by-nc-sa-4.0', 'cc by-nc-sa 4.0', 'cc-by-nc-sa', 'cc by nc sa 4.0'],
  },
  {
    spdxId: 'CC-BY-NC-ND-4.0',
    name: 'CC BY-NC-ND 4.0',
    url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/',
    aliases: ['cc-by-nc-nd-4.0', 'cc by-nc-nd 4.0', 'cc-by-nc-nd', 'cc by nc nd 4.0'],
  },
  {
    spdxId: 'CC-BY-NC-4.0',
    name: 'CC BY-NC 4.0',
    url: 'https://creativecommons.org/licenses/by-nc/4.0/',
    aliases: ['cc-by-nc-4.0', 'cc by-nc 4.0', 'cc-by-nc', 'cc by nc 4.0'],
  },
  {
    spdxId: 'CC-BY-SA-4.0',
    name: 'CC BY-SA 4.0',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    aliases: ['cc-by-sa-4.0', 'cc by-sa 4.0', 'cc-by-sa', 'cc by sa 4.0'],
  },
  {
    spdxId: 'CC-BY-ND-4.0',
    name: 'CC BY-ND 4.0',
    url: 'https://creativecommons.org/licenses/by-nd/4.0/',
    aliases: ['cc-by-nd-4.0', 'cc by-nd 4.0', 'cc-by-nd', 'cc by nd 4.0'],
  },
  {
    spdxId: 'CC-BY-4.0',
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    aliases: ['cc-by-4.0', 'cc by 4.0', 'cc-by'],
  },
  {
    spdxId: 'CC0-1.0',
    name: 'CC0 1.0',
    url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    aliases: ['cc0-1.0', 'cc0 1.0', 'cc0'],
  },
  {
    spdxId: 'MIT',
    name: 'MIT License',
    url: 'https://opensource.org/licenses/MIT',
    aliases: ['mit', 'mit license'],
  },
  {
    spdxId: 'Apache-2.0',
    name: 'Apache License 2.0',
    url: 'https://www.apache.org/licenses/LICENSE-2.0',
    aliases: ['apache-2.0', 'apache 2.0', 'apache license 2.0'],
  },
  {
    spdxId: 'BSD-3-Clause',
    name: 'BSD 3-Clause License',
    url: 'https://opensource.org/licenses/BSD-3-Clause',
    aliases: ['bsd-3-clause', 'bsd 3-clause'],
  },
  {
    spdxId: 'BSD-2-Clause',
    name: 'BSD 2-Clause License',
    url: 'https://opensource.org/licenses/BSD-2-Clause',
    aliases: ['bsd-2-clause', 'bsd 2-clause'],
  },
  {
    spdxId: 'GPL-3.0-only',
    name: 'GNU General Public License v3.0',
    url: 'https://www.gnu.org/licenses/gpl-3.0.html',
    aliases: ['gpl-3.0-only', 'gpl-3.0', 'gplv3'],
  },
  {
    spdxId: 'ISC',
    name: 'ISC License',
    url: 'https://opensource.org/licenses/ISC',
    aliases: ['isc', 'isc license'],
  },
  {
    spdxId: 'Unlicense',
    name: 'The Unlicense',
    url: 'https://unlicense.org/',
    aliases: ['unlicense', 'the unlicense'],
  },
]

export function resolveSpdxOrCustomLicense(
  licenseInput: string | undefined,
  licenseUrlInput?: string,
): LicenseRecord | null {
  const trimmed = licenseInput?.trim()
  if (!trimmed) return null

  const normalizedKey = trimmed.toLowerCase().replace(/\s+/g, ' ')
  const customUrl = licenseUrlInput?.trim() || null

  for (const spec of KNOWN_LICENSES) {
    if (spec.spdxId.toLowerCase() === normalizedKey || spec.aliases.includes(normalizedKey)) {
      return {
        name: spec.name,
        spdxId: spec.spdxId,
        url: customUrl ?? spec.url,
      }
    }
  }

  return {
    name: trimmed,
    spdxId: null,
    url: customUrl,
  }
}

const LICENSE_TEXT_PATTERNS: ReadonlyArray<{ pattern: RegExp; spdxId: string }> = [
  {
    pattern: /creativecommons\.org\/licenses\/by-nc-sa\/4\.0|Attribution-NonCommercial-ShareAlike\s+4\.0|\bCC[-\s]BY[-\s]NC[-\s]SA[-\s]4\.0\b/i,
    spdxId: 'CC-BY-NC-SA-4.0',
  },
  {
    pattern: /creativecommons\.org\/licenses\/by-nc-nd\/4\.0|Attribution-NonCommercial-NoDerivatives\s+4\.0|\bCC[-\s]BY[-\s]NC[-\s]ND[-\s]4\.0\b/i,
    spdxId: 'CC-BY-NC-ND-4.0',
  },
  {
    pattern: /creativecommons\.org\/licenses\/by-nc\/4\.0|Attribution-NonCommercial\s+4\.0|\bCC[-\s]BY[-\s]NC[-\s]4\.0\b/i,
    spdxId: 'CC-BY-NC-4.0',
  },
  {
    pattern: /creativecommons\.org\/licenses\/by-sa\/4\.0|Attribution-ShareAlike\s+4\.0|\bCC[-\s]BY[-\s]SA[-\s]4\.0\b/i,
    spdxId: 'CC-BY-SA-4.0',
  },
  {
    pattern: /creativecommons\.org\/licenses\/by-nd\/4\.0|Attribution-NoDerivatives\s+4\.0|\bCC[-\s]BY[-\s]ND[-\s]4\.0\b/i,
    spdxId: 'CC-BY-ND-4.0',
  },
  {
    pattern: /creativecommons\.org\/licenses\/by\/4\.0|Creative\s+Commons\s+Attribution\s+4\.0|\bCC[-\s]BY[-\s]4\.0\b/i,
    spdxId: 'CC-BY-4.0',
  },
  {
    pattern: /creativecommons\.org\/publicdomain\/zero\/1\.0|CC0\s+1\.0\s+Universal|\bCC0[-\s]1\.0\b/i,
    spdxId: 'CC0-1.0',
  },
]

export function detectLicenseFromContentDir(contentDir: string): LicenseRecord | null {
  if (!fs.existsSync(contentDir)) return null
  let rootReal: string
  try {
    rootReal = fs.realpathSync(contentDir)
  } catch {
    return null
  }

  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(contentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return null
  }

  for (const entry of entries) {
    if (!/^license(?:\.(?:md|txt))?$/i.test(entry.name)) continue
    const candidate = path.join(contentDir, entry.name)
    let realPath: string
    try {
      realPath = fs.realpathSync(candidate)
    } catch {
      continue
    }
    if (realPath !== rootReal && !realPath.startsWith(`${rootReal}${path.sep}`)) {
      continue
    }
    try {
      if (!fs.statSync(realPath).isFile()) continue
      const fd = fs.openSync(realPath, 'r')
      try {
        const buf = Buffer.alloc(8192)
        const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0)
        const snippet = buf.subarray(0, bytesRead).toString('utf-8')
        for (const rule of LICENSE_TEXT_PATTERNS) {
          if (rule.pattern.test(snippet)) {
            return resolveSpdxOrCustomLicense(rule.spdxId)
          }
        }
      } finally {
        fs.closeSync(fd)
      }
    } catch {
      continue
    }
  }

  return null
}
