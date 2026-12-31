import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {COMMENTS_MANIFEST, COMMUNITY_MANIFEST, communityArticlePath, parseCommunityBody} from '@slug/contract'
import {afterEach, describe, expect, it} from 'vitest'
import {renderSolid} from '../scripts/build-solid'
import {buildStaticSite} from '../scripts/build-site'
import {verifyPagesArtifact} from '../src/build/verify-artifact'
import type {RawGitHubProfilePayload} from '../src/build/github-profile'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

const RICH_PROFILE: RawGitHubProfilePayload = {
  user: {
    login: 'octo',
    name: 'Octo Cat',
    avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
    bio: 'Static blog author',
    url: 'https://github.com/octo',
    company: '@github',
    location: 'San Francisco',
    websiteUrl: 'octo.example.com',
    email: 'octo@example.com',
  },
  pinnedItems: [
    {
      __typename: 'Repository',
      id: 'r-1',
      name: 'pinned-lib',
      url: 'https://github.com/octo/pinned-lib',
      isPrivate: false,
      isFork: false,
      description: 'Pinned public library',
      primaryLanguage: {name: 'TypeScript', color: '#3178c6'},
      stargazerCount: 42,
      forkCount: 7,
      licenseInfo: {name: 'MIT License', spdxId: 'MIT', url: 'https://opensource.org/licenses/MIT'},
      topics: ['typescript'],
      updatedAt: '2025-05-01T00:00:00Z',
    },
  ],
  repositories: [
    {
      __typename: 'Repository',
      id: 'r-1',
      name: 'pinned-lib',
      url: 'https://github.com/octo/pinned-lib',
      isPrivate: false,
      isFork: false,
      description: 'Pinned public library',
      primaryLanguage: {name: 'TypeScript', color: '#3178c6'},
      stargazerCount: 42,
      forkCount: 7,
      licenseInfo: {name: 'MIT License', spdxId: 'MIT', url: 'https://opensource.org/licenses/MIT'},
      topics: ['typescript'],
      updatedAt: '2025-05-01T00:00:00Z',
    },
  ],
  repositoryLicense: {
    name: 'CC BY-NC-SA 4.0',
    spdxId: 'CC-BY-NC-SA-4.0',
    url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  },
  profileReadme: {
    repo: 'octo',
    isPrivate: false,
    defaultBranch: 'main',
    filename: 'README.md',
    url: 'https://github.com/octo/octo/blob/main/README.md',
    markdown: '### Hello from Octo\n\nBuilding Primer static blogs.\n',
  },
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

describe('B1-build, B3, B4, B6 · End-to-end Solid static export & Pages artifact verification', () => {
  it('refuses to replace the content directory, its parent, symlink aliases, or populated source folders', async () => {
    const root = makeTempDir('slug-output-guard-')
    const contentDir = path.join(root, 'content')
    const posts = path.join(contentDir, 'posts')
    fs.mkdirSync(posts, {recursive: true})
    const file = path.join(posts, 'entry.md')
    const source = '---\npublished: 2025-01-01\nmodified: 2025-01-01\n---\n# Preserve me'
    fs.writeFileSync(file, source)
    const alias = path.join(root, 'alias')
    fs.symlinkSync(contentDir, alias, 'dir')
    for (const outputDir of [contentDir, root, alias, posts, path.join(alias, 'posts')]) {
      await expect(
        buildStaticSite(
          {contentDir, outputDir, owner: 'octo', repo: 'blog', sha: 'HEAD', baseUrl: 'https://octo.github.io'},
          {rawProfileFixture: RICH_PROFILE},
        ),
      ).rejects.toThrow(/Unsafe output directory/)
      expect(fs.readFileSync(file, 'utf8')).toBe(source)
    }
  })

  it('preserves the previous site under dist when an exported navigation payload is missing', async () => {
    const contentDir = makeTempDir('slug-missing-payload-')
    fs.mkdirSync(path.join(contentDir, 'posts'))
    fs.writeFileSync(
      path.join(contentDir, 'posts/story.md'),
      '---\npublished: 2025-01-01\nmodified: 2025-01-01\n---\n# Story',
    )
    const dist = path.resolve(import.meta.dirname, '../dist')
    fs.mkdirSync(dist, {recursive: true})
    const outputDir = fs.mkdtempSync(path.join(dist, 'previous-pages-'))
    tempDirs.push(outputDir)
    for (const file of ['.nojekyll', 'feed.xml', 'index.html']) fs.writeFileSync(path.join(outputDir, file), 'previous')

    await expect(
      buildStaticSite(
        {contentDir, outputDir, owner: 'octo', repo: 'blog', sha: 'HEAD', baseUrl: 'https://octo.github.io'},
        {
          rawProfileFixture: RICH_PROFILE,
          async renderPages(model, output) {
            await renderSolid(model, output)
            fs.unlinkSync(path.join(output, 'client/posts/story.txt'))
          },
        },
      ),
    ).rejects.toThrow(/MISSING_ARTIFACT_FILE.*story\.txt/)
    expect(fs.readFileSync(path.join(outputDir, 'index.html'), 'utf8')).toBe('previous')
  }, 60_000)

  it('builds a project site (/journal) with Unicode/percent stems, local assets, Atom feed, comments: false, and preserves prior artifact on invalid rebuild', async () => {
    const contentDir = makeTempDir('slug-e2e-proj-')
    const outDir = makeTempDir('slug-e2e-proj-out-')
    fs.writeFileSync(path.join(contentDir, 'slug.yml'), 'community: true')
    fs.mkdirSync(path.join(contentDir, 'posts'), {recursive: true})
    fs.mkdirSync(path.join(contentDir, 'assets'), {recursive: true})
    fs.writeFileSync(path.join(contentDir, 'assets', 'dot.png'), TINY_PNG)
    fs.writeFileSync(path.join(contentDir, 'README.md'), '# Welcome\n\nRoot README with ![dot](./assets/dot.png).\n')

    const trickyDesc = 'Quotes "a & b" · 猫 100% · preserved verbatim'
    fs.writeFileSync(
      path.join(contentDir, 'posts', '猫 100%.MD'),
      `---\ntitle: "猫 100% Post"\ndescription: '${trickyDesc}'\npublished: 2025-04-01T00:00:00Z\nmodified: 2025-04-02T00:00:00Z\ntags:\n  - Unicode\n---\n# 猫 100% Post\n\n![Pixel alt](../assets/dot.png)\n`,
    )
    fs.writeFileSync(
      path.join(contentDir, 'posts', '%2F.md'),
      `---\npublished: 2025-04-03T00:00:00Z\nmodified: 2025-04-03T00:00:00Z\n---\n# Literal %2F\n\nBody.\n`,
    )
    fs.writeFileSync(
      path.join(contentDir, 'posts', '%41.md'),
      `---\npublished: 2025-04-04T00:00:00Z\nmodified: 2025-04-04T00:00:00Z\n---\n# Literal %41\n\nBody.\n`,
    )
    fs.writeFileSync(
      path.join(contentDir, 'posts', 'A.md'),
      `---\npublished: 2025-04-05T00:00:00Z\nmodified: 2025-04-05T00:00:00Z\n---\n# Plain A\n\nBody.\n`,
    )

    const result = await buildStaticSite(
      {
        contentDir,
        outputDir: outDir,
        baseUrl: 'https://octo.github.io/journal',
        owner: 'octo',
        repo: 'journal',
        repoId: 777,
        sha: 'HEAD',
        timezone: 'UTC',
        comments: false,
      },
      {rawProfileFixture: RICH_PROFILE},
    )

    expect(result.summary.totalPosts).toBe(4)
    // Verify decoded NFC HTML filenames exist for GitHub Pages single-decode lookup
    expect(fs.existsSync(path.join(outDir, 'index.html'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'posts', 'index.html'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'posts', '猫 100%.html'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'posts', '%2F.html'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'posts', '%41.html'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'posts', 'A.html'))).toBe(true)
    for (const name of ['readme', 'repositories']) {
      for (const ext of ['html', 'txt']) expect(fs.existsSync(path.join(outDir, name + '.' + ext))).toBe(false)
      expect(fs.readFileSync(path.join(outDir, 'sitemap.xml'), 'utf8')).not.toContain('/' + name + '</loc>')
    }
    expect(fs.readFileSync(path.join(outDir, '404.html'), 'utf8')).toContain('name="robots" content="noindex"')
    expect(fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')).not.toContain('content="noindex"')
    expect(fs.existsSync(path.join(outDir, 'feed.xml'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, '.nojekyll'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'assets', 'dot.png'))).toBe(true)

    // Overview index.html renders the GitHub profile README card above Pinned repositories
    const overviewHtml = fs.readFileSync(path.join(outDir, 'index.html'), 'utf-8')
    expect(overviewHtml).toContain('data-profile-readme="true"')
    expect(overviewHtml).toContain('https://github.com/octo/octo/blob/main/README.md')
    expect(overviewHtml).toContain('Hello from Octo')
    expect(overviewHtml.indexOf('data-profile-readme="true"')).toBeLessThan(
      overviewHtml.indexOf('data-showcase-mode="pinned"'),
    )

    expect(fs.existsSync(path.join(outDir, COMMENTS_MANIFEST))).toBe(false)
    const file = path.join(outDir, COMMUNITY_MANIFEST)
    const json = fs.readFileSync(file, 'utf8')
    expect(JSON.parse(json)).toEqual({
      version: 1,
      owner: 'octo',
      repo: 'journal',
      baseUrl: 'https://octo.github.io/journal',
      articles: result.model.articles.map(({canonicalUrl, title, description, publishedAt, tags}) => ({
        canonicalUrl,
        title,
        description,
        publishedAt,
        bodyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        topics: tags.length ? ['unicode'] : [],
      })),
    })
    expect(json).toContain('/journal/posts/%2541')
    expect(json).toContain('/journal/posts/%E7%8C%AB%20100%25')
    for (const {bodyHash, canonicalUrl} of JSON.parse(json).articles) {
      const target = path.join(outDir, communityArticlePath(bodyHash))
      const bytes = fs.readFileSync(target)
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(bodyHash)
      const body = parseCommunityBody(JSON.parse(bytes.toString('utf8')))
      const article = result.model.articles.find(item => item.canonicalUrl === canonicalUrl)!
      expect(body).toEqual({
        version: 1,
        canonicalUrl,
        html: article.html,
        lang: result.model.site.lang,
        tags: article.tags,
        readingTime: article.readingTime,
        toc: article.toc ?? [],
        modifiedAt: article.modifiedAt,
        ...(article.assets.length && {
          images: [
            {
              url: 'https://octo.github.io/journal/assets/dot.png',
              hash: createHash('sha256').update(TINY_PNG).digest('hex'),
            },
          ],
        }),
      })
    }
    const imagePath = path.join(outDir, 'assets', 'dot.png')
    fs.appendFileSync(imagePath, 'changed after assembly')
    expect(() => verifyPagesArtifact(outDir, result.model)).toThrow(/INVALID_COMMUNITY_BODY/)
    fs.writeFileSync(imagePath, TINY_PNG)
    const bodyPath = path.join(outDir, communityArticlePath(JSON.parse(json).articles[0].bodyHash))
    const original = fs.readFileSync(bodyPath)
    fs.writeFileSync(bodyPath, '{}')
    expect(() => verifyPagesArtifact(outDir, result.model)).toThrow(/INVALID_COMMUNITY_BODY/)
    fs.writeFileSync(bodyPath, original)
    const stray = path.join(outDir, communityArticlePath('0'.repeat(64)))
    fs.writeFileSync(stray, original)
    expect(() => verifyPagesArtifact(outDir, result.model)).toThrow(/INVALID_COMMUNITY_BODY/)
    fs.unlinkSync(stray)
    fs.writeFileSync(file, '{}')
    expect(() => verifyPagesArtifact(outDir, result.model)).toThrow(/INVALID_MANIFEST.*community\.json/)
    fs.writeFileSync(file, json)
    const unicodeHtml = fs.readFileSync(path.join(outDir, 'posts', '猫 100%.html'), 'utf-8')
    expect(unicodeHtml).not.toContain('<iframe')
    expect(unicodeHtml).toContain('href="https://octo.github.io/journal/posts/%E7%8C%AB%20100%25"')

    // Atom feed uses slashless canonical entry URLs
    const feedXml = fs.readFileSync(path.join(outDir, 'feed.xml'), 'utf-8')
    expect(feedXml).toContain('<id>https://octo.github.io/journal/posts/%E7%8C%AB%20100%25</id>')
    expect(feedXml).toContain('<id>https://octo.github.io/journal/posts/%252F</id>')
    expect(feedXml).toContain('<id>https://octo.github.io/journal/posts/%2541</id>')
    expect(feedXml).toContain('<id>https://octo.github.io/journal/posts/A</id>')

    // B1 atomic preservation: introduce an invalid post and verify the failed rebuild leaves previous artifact readable
    fs.writeFileSync(
      path.join(contentDir, 'posts', 'broken.md'),
      '---\npublished: not-a-valid-date\nmodified: 2025-04-05\n---\n# Broken\n',
    )
    await expect(
      buildStaticSite(
        {
          contentDir,
          outputDir: outDir,
          baseUrl: 'https://octo.github.io/journal',
          owner: 'octo',
          repo: 'journal',
          repoId: 777,
          sha: 'HEAD',
          timezone: 'UTC',
          comments: false,
        },
        {rawProfileFixture: RICH_PROFILE},
      ),
    ).rejects.toThrow(/INVALID_DATE/)

    expect(fs.readFileSync(path.join(outDir, 'posts', '猫 100%.html'), 'utf-8')).toBe(unicodeHtml)
  }, 60_000)

  it('builds a custom-domain empty repository cleanly (B3) and a personal site with comments: true opt-in JSON', async () => {
    // 1. Empty site on custom domain
    const emptyDir = makeTempDir('slug-empty-')
    const emptyOut = makeTempDir('slug-empty-out-')
    const emptyResult = await buildStaticSite(
      {
        contentDir: emptyDir,
        outputDir: emptyOut,
        baseUrl: 'https://blog.example.com',
        owner: 'octo',
        repo: 'blog',
        repoId: 888,
        sha: 'HEAD',
        timezone: 'UTC',
        comments: false,
      },
      {
        rawProfileFixture: {
          user: {login: 'octo', avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4'},
          pinnedItems: [],
          repositories: [],
          repositoryLicense: null,
        },
      },
    )

    expect(emptyResult.summary.totalPosts).toBe(0)
    const emptyIndex = fs.readFileSync(path.join(emptyOut, 'index.html'), 'utf-8')
    expect(emptyIndex).toContain('No posts published yet.')
    expect(emptyIndex).not.toContain('data-license-footer')
    expect(emptyIndex).not.toContain('data-profile-readme')
    const emptyFeed = fs.readFileSync(path.join(emptyOut, 'feed.xml'), 'utf-8')
    expect(emptyFeed).toContain('<feed xmlns="http://www.w3.org/2005/Atom"')
    expect(emptyFeed).not.toContain('<entry>')

    // 2. Per-post embed control and site-wide category
    const optInDir = makeTempDir('slug-optin-')
    const optInOut = makeTempDir('slug-optin-out-')
    fs.mkdirSync(path.join(optInDir, 'posts'), {recursive: true})
    fs.writeFileSync(
      path.join(optInDir, 'posts', 'First.MD'),
      '---\nslug: "猫 %41"\ndescription: "Authored opt-in description & quotes"\npublished: 2025-06-01T00:00:00Z\nmodified: 2025-06-01T00:00:00Z\n---\n# First\n\nHello.\n',
    )

    fs.writeFileSync(
      path.join(optInDir, 'posts', 'Second.md'),
      '---\ncomments: false\npublished: 2025-06-01T00:00:00Z\nmodified: 2025-06-01T00:00:00Z\n---\n# Second\n',
    )
    await buildStaticSite(
      {
        contentDir: optInDir,
        outputDir: optInOut,
        baseUrl: 'https://octo.github.io',
        owner: 'octo',
        repo: 'octo.github.io',
        discussionCategory: 'blog-comments',
        sha: 'HEAD',
        timezone: 'UTC',
        comments: true,
        commentsOrigin: 'https://comments.example.org',
      },
      {rawProfileFixture: RICH_PROFILE},
    )

    const articleHtml = fs.readFileSync(path.join(optInOut, 'posts/猫 %41.html'), 'utf8')
    expect(fs.existsSync(path.join(optInOut, COMMUNITY_MANIFEST))).toBe(false)
    expect(fs.existsSync(path.join(optInOut, 'community'))).toBe(false)
    expect(articleHtml).toContain('<iframe')
    expect(articleHtml).toContain('https://comments.example.org/thread/')
    expect(articleHtml).toContain('Open the discussion')
    expect(articleHtml).toContain('category=blog-comments')
    expect(JSON.parse(fs.readFileSync(path.join(optInOut, COMMENTS_MANIFEST), 'utf8'))).toEqual({
      version: 1,
      category: 'blog-comments',
      articles: {'/posts/猫 %41': {title: 'First', description: 'Authored opt-in description & quotes'}},
    })
    expect(fs.readFileSync(path.join(optInOut, 'posts/Second.html'), 'utf8')).not.toContain('<iframe')
  }, 60_000)
})
