import fs from 'node:fs'
import path from 'node:path'
import {ports} from '../../../scripts/worktree-ports'
import {buildStaticSite} from '../scripts/build-site'
import type {RawGitHubProfilePayload, RawGitHubRepoNode} from '../src/build/github-profile'
import {startPagesLikeServer} from '../scripts/pages-server'

const APP_ROOT = path.resolve(import.meta.dirname, '..')
const FIXTURE_CONTENT_DIR = path.join(APP_ROOT, '.slug-build', 'e2e-content')
const FIXTURE_OUTPUT_DIR = path.join(APP_ROOT, '.slug-build', 'e2e-pages')

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

function buildFixtureProfile(): RawGitHubProfilePayload {
  const repos: RawGitHubRepoNode[] = Array.from({length: 12}, (_, idx) => {
    const num = idx + 1
    return {
      __typename: 'Repository',
      id: `e2e-repo-${num}`,
      name: `awesome-project-${String(num).padStart(2, '0')}`,
      url: `https://github.com/octo/awesome-project-${String(num).padStart(2, '0')}`,
      isPrivate: false,
      isFork: num === 2,
      parent: num === 2 ? {nameWithOwner: 'upstream/core', url: 'https://github.com/upstream/core'} : null,
      description: `Public repository number ${num} with concise description.`,
      primaryLanguage: {name: num % 2 === 0 ? 'Rust' : 'TypeScript', color: num % 2 === 0 ? '#dea584' : '#3178c6'},
      stargazerCount: 120 - num * 5,
      forkCount: num,
      licenseInfo:
        num % 2 === 1 ? {name: 'MIT License', spdxId: 'MIT', url: 'https://opensource.org/licenses/MIT'} : null,
      repositoryTopics: {nodes: [{topic: {name: 'primer'}}, {topic: {name: 'blog'}}]},
      updatedAt: '2026-05-01T00:00:00Z',
    }
  })

  return {
    user: {
      login: 'octo',
      name: 'Octo Blogger',
      pronouns: 'they/them',
      avatarUrl: '/journal/assets/avatar.png',
      bio: 'Building static Primer blogs with Vinext and GitHub Discussions.',
      url: 'https://github.com/octo',
      company: '@slug-org',
      location: 'Shanghai',
      websiteUrl: 'octo.example.com',
      email: 'octo@example.com',
      status: {
        emoji: ':dart:',
        message: 'Focusing on static blogs :rocket:',
        indicatesLimitedAvailability: true,
      },
      socialAccounts: {
        nodes: [
          {
            provider: 'BLUESKY',
            displayName: '@octo.bsky.social',
            url: 'https://bsky.app/profile/octo.bsky.social',
          },
          {
            provider: 'MASTODON',
            displayName: '@octo@fosstodon.org',
            url: 'https://fosstodon.org/@octo',
          },
          {
            provider: 'TWITTER',
            displayName: '@octo',
            url: 'https://x.com/octo',
          },
          {
            provider: 'LINKEDIN',
            displayName: 'in/octo',
            url: 'https://www.linkedin.com/in/octo',
          },
        ],
      },
    },
    pinnedItems: repos.slice(0, 4),
    repositories: repos,
    repositoryLicense: {
      name: 'CC BY-NC-SA 4.0 (unless otherwise stated)',
      spdxId: 'CC-BY-NC-SA-4.0',
      url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
    },
    profileReadme: {
      repo: 'octo',
      isPrivate: false,
      defaultBranch: 'main',
      filename: 'README.md',
      url: 'https://github.com/octo/octo/blob/main/README.md',
      markdown: `### Hi, I'm Octo :wave:

Welcome to my GitHub profile README! Read my [notes](./notes.md).

![Light theme emblem](http://127.0.0.1:${ports.blogTest}/journal/assets/diagram.png#gh-light-mode-only)
![Dark theme emblem](http://127.0.0.1:${ports.blogTest}/journal/assets/avatar.png#gh-dark-mode-only)
`,
    },
  }
}

function seedFixtureContent(): void {
  fs.rmSync(FIXTURE_CONTENT_DIR, {recursive: true, force: true})
  fs.mkdirSync(path.join(FIXTURE_CONTENT_DIR, 'posts'), {recursive: true})
  fs.mkdirSync(path.join(FIXTURE_CONTENT_DIR, 'assets'), {recursive: true})
  fs.writeFileSync(path.join(FIXTURE_CONTENT_DIR, 'assets', 'avatar.png'), TINY_PNG)
  fs.writeFileSync(path.join(FIXTURE_CONTENT_DIR, 'assets', 'diagram.png'), TINY_PNG)

  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'README.md'),
    `# Octo's Staging Blog

Welcome to the Slug Milestone 1 staging fixture!

![Local avatar banner](./assets/avatar.png)

\`\`\`mermaid
graph LR
  Repo[Git Repo] --> Build[Static Export] --> Pages[GitHub Pages]
\`\`\`
`,
  )

  // 1. 2023 post (creates an intervening empty year 2024!)
  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'posts', '2023-retro.md'),
    `---
title: Retro from 2023
published: 2023-09-14T10:00:00+08:00
modified: 2023-09-14T10:00:00+08:00
tags:
  - Archive
---
# Retro from 2023

Looking back at 2023 before the empty year 2024.
`,
  )

  // 2 & 3. Two posts on the SAME site-local day (2025-05-10 in Asia/Shanghai)
  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'posts', 'same-day-morning.md'),
    `---
title: Morning Note
published: 2025-05-10T09:00:00+08:00
modified: 2025-05-10T09:00:00+08:00
tags:
  - Daily
---
# Morning Note

First post on May 10, 2025.
`,
  )
  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'posts', 'same-day-evening.md'),
    `---
title: Evening Note
published: 2025-05-10T21:00:00+08:00
modified: 2025-05-11T12:00:00+08:00
tags:
  - Daily
---
# Evening Note

Second post on May 10, 2025 with a later update date.
`,
  )

  // 4 & 5. Two posts straddling midnight in Asia/Shanghai (UTC+8):
  // 2025-05-11T15:30:00Z -> 2025-05-11 23:30 +08:00 (May 11)
  // 2025-05-11T16:30:00Z -> 2025-05-12 00:30 +08:00 (May 12)
  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'posts', 'before-midnight.md'),
    `---
title: Before Midnight Shanghai
published: 2025-05-11T15:30:00Z
modified: 2025-05-11T15:30:00Z
---
# Before Midnight Shanghai

Published at 23:30 Asia/Shanghai on May 11.
`,
  )
  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'posts', 'after-midnight.md'),
    `---
title: After Midnight Shanghai
published: 2025-05-11T16:30:00Z
modified: 2025-05-11T16:30:00Z
---
# After Midnight Shanghai

Published at 00:30 Asia/Shanghai on May 12.
`,
  )

  // 6. Tricky Unicode + space + percent slug with rich Markdown, Mermaid, MathJax, wide code, local image
  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'posts', 'rich-article.MD'),
    `---
lang: ja
slug: "猫 100%"
title: "猫 100% Rich Article"
description: 'Authored "quoted" & Unicode 猫 description'
published: 2026-06-15T12:00:00+08:00
modified: 2026-06-16T12:00:00+08:00
tags:
  - Unicode
  - Mermaid
---
# 猫 100% Rich Article

Inline math $a^2 + b^2 = c^2$ and emoji :rocket: and ref #12 and color \`#0969da\`.

> [!NOTE]
> Static alert callout for E2E verification.

| Column One | Column Two | Column Three | Column Four |
| --- | --- | --- | --- |
| VeryLongUnbreakableIdentifierValueForResponsiveOverflowCheck0001 | Alpha | Beta | Gamma |

![Exact Diagram Alt](../assets/diagram.png)

\`\`\`ts
export const veryLongConstantNameForHorizontalScrollContainmentCheck = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
\`\`\`

\`\`\`mermaid
graph TD
  Client[Browser] --> Pages[Static Pages]
\`\`\`
`,
  )

  // 7, 8, 9. Literal %2F, %41, and A slugs
  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'posts', '%2F.md'),
    `---\npublished: 2026-08-01T10:00:00+08:00\nmodified: 2026-08-01T10:00:00+08:00\n---\n# Literal Slash Stem\n\nDistinct %2F post.\n`,
  )
  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'posts', '%41.md'),
    `---\npublished: 2026-08-02T10:00:00+08:00\nmodified: 2026-08-02T10:00:00+08:00\n---\n# Literal Percent41\n\nDistinct %41 post.\n`,
  )
  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'posts', 'A.md'),
    `---\npublished: 2026-08-03T10:00:00+08:00\nmodified: 2026-08-03T10:00:00+08:00\n---\n# Plain Letter A\n\nDistinct A post.\n`,
  )

  // 10. Future-dated post (after current date 2026-11-25) -> admitted, accessible, outside rolling count until its day
  fs.writeFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'posts', 'future-post.md'),
    `---\ntitle: Future Dispatch\npublished: 2027-06-15T10:00:00+08:00\nmodified: 2027-06-15T10:00:00+08:00\n---\n# Future Dispatch\n\nScheduled for 2027.\n`,
  )
}

function seedPaginationContent(root: string) {
  const posts = path.join(root, 'posts')
  fs.mkdirSync(posts, {recursive: true})
  // Two years longer than a page, with a translation on the opposite end
  // of the timeline from its original. Only the chronological archive splits them.
  for (let i = 1; i <= 54; i++) {
    const older = i > 28
    const date = (older ? '2023-01-' : '2025-01-') + String((older ? 55 : 29) - i).padStart(2, '0')
    fs.writeFileSync(
      path.join(posts, `entry-${i}.md`),
      `---
published: ${date}
modified: ${date}
tags: [${older ? 'Valley' : 'Forest'}]
description: Journal entry
${i === 54 ? 'translationKey: oldest\n' : ''}---
# Entry ${i}

A walk through the meadow${i === 53 ? ' near the limestone cliffs' : ''}.
`,
    )
  }
  fs.writeFileSync(
    path.join(posts, '%41.md'),
    '---\npublished: 2026-01-01\nmodified: 2026-01-01\ntranslationKey: oldest\nlang: zh-CN\n---\n# 散步\n',
  )
}

export default async function globalSetup() {
  const renderPages = process.env.SLUG_TEST_RENDERER === 'solid' ? (await import('../scripts/build-solid')).renderSolid : undefined
  seedFixtureContent()
  await buildStaticSite(
    {
      contentDir: FIXTURE_CONTENT_DIR,
      outputDir: FIXTURE_OUTPUT_DIR,
      baseUrl: 'https://octo.github.io/journal',
      owner: 'octo',
      repo: 'journal',
      repoId: 12345,
      sha: 'e2e-fixture-sha',
      timezone: 'Asia/Shanghai',
      comments: false,
    },
    {rawProfileFixture: buildFixtureProfile(), renderPages},
  )

  // Copy avatar asset so profile image loads locally with 200 OK
  fs.copyFileSync(
    path.join(FIXTURE_CONTENT_DIR, 'assets', 'avatar.png'),
    path.join(FIXTURE_OUTPUT_DIR, 'assets', 'avatar.png'),
  )

  const mixed = fs.mkdtempSync(path.join(APP_ROOT, '.slug-build', 'sections-'))
  fs.mkdirSync(path.join(mixed, 'posts'))
  fs.writeFileSync(
    path.join(mixed, 'posts/discussion.md'),
    '---\npublished: 2026-01-01\nmodified: 2026-01-01\n---\n# Discussion',
  )
  for (const [name, lang, slug, title, published, modified] of [
    ['walk', 'en', '%41', 'A walk by the lake', '2025-12-30', '2025-12-30'],
    ['lake', 'zh-CN', '湖边 100%', '湖边散步', '2026-02-12', '2026-03-01'],
  ] as const) {
    fs.writeFileSync(
      path.join(mixed, 'posts', name + '.md'),
      `---
translationKey: lakeside
lang: ${lang}
slug: "${slug}"
published: ${published}
modified: ${modified}
comments: false
---
# ${title}
`,
    )
  }
  fs.mkdirSync(path.join(mixed, 'blog'))
  fs.mkdirSync(path.join(mixed, 'assets'))
  fs.writeFileSync(path.join(mixed, 'assets/queue.csv'), 'title,minutes\nStory,12\n')
  fs.writeFileSync(path.join(mixed, 'assets/unlinked.csv'), 'ignored')
  fs.writeFileSync(
    path.join(mixed, 'slug.yml'),
    'sections: {blog: {kind: posts}, notes: posts, projects: {kind: projects}, docs: tree}\npages: [uses.md, uses-de.md, uses-fr.md, uses-ja.md, uses-zh.md, work.md]\nnav: [/, {path: /blog, label: Writing, icon: telescope}, /uses, /projects, /work, /posts]',
  )
  fs.writeFileSync(
    path.join(mixed, 'uses.md'),
    '---\ntranslationKey: uses\n---\n# Uses\n\n[Story](blog/story.md) · [Manual](docs/index.md) · [Notes](notes/index.md)',
  )
  for (const [lang, title] of Object.entries({de: 'Werkzeuge', fr: 'Outils', ja: '道具', zh: '工具'})) {
    fs.writeFileSync(
      path.join(mixed, 'uses-' + lang + '.md'),
      `---\ntranslationKey: uses\nlang: ${lang}\n---\n# ${title}`,
    )
  }
  fs.writeFileSync(
    path.join(mixed, 'blog/story.md'),
    '---\npublished: 2026-01-01\nmodified: 2026-01-01\ntags: [Hiking]\n---\n# First story\n\n[Tools](../uses.md) for the mountains.\n\n[Sample queue](../assets/queue.csv)',
  )
  fs.writeFileSync(path.join(mixed, 'blog/index.md'), '# Dispatches\n\nRecent stories from the field.')
  fs.mkdirSync(path.join(mixed, 'notes'))
  fs.writeFileSync(path.join(mixed, 'notes/index.md'), '# Notes')
  for (let i = 1; i <= 12; i++) {
    const date = (i <= 4 ? '2025-01-' : '2026-01-') + String(i).padStart(2, '0')
    fs.writeFileSync(
      path.join(mixed, `notes/piece-${i}.md`),
      `---
description: A note
published: ${date}
modified: ${date}
tags: [${i % 2 ? 'Walking' : 'Hiking'}]
---
# Note ${i}

First steps in the mountains.

I picked two short pieces and saved the longest article for later.
${i === 4 ? `
### Reading queue

> [!NOTE]
> On Saturday I start with the longest piece left in the queue.
` : ''}
`,
    )
  }
  fs.mkdirSync(path.join(mixed, 'docs/guides/tools'), {recursive: true})
  fs.writeFileSync(path.join(mixed, 'docs/index.md'), '# Manual')
  fs.writeFileSync(path.join(mixed, 'docs/guides/index.md'), '# Guides\n\nChoose a topic.')
  fs.writeFileSync(path.join(mixed, 'docs/guides/tools/start.md'), '# Setup\n\n## Install\n\nFirst steps.')
  fs.writeFileSync(path.join(mixed, 'docs/guides/tools/test.md'), `# Testing

Review the cache first.

## Troubleshooting

> Otherwise the short test fails. Clear the cache before trying again.

## Maintenance

Archive the cache after each release.
`)
  fs.mkdirSync(path.join(mixed, 'docs/参考 100%'))
  fs.writeFileSync(path.join(mixed, 'docs/参考 100%/%41.md'), '# 发布之前检查文档目录和永久链接的完整操作指南\n\n查找示例。')
  fs.writeFileSync(path.join(mixed, 'docs/参考 100%/A.md'), '# Letter A')
  fs.mkdirSync(path.join(mixed, 'projects'))
  fs.writeFileSync(
    path.join(mixed, 'projects/index.md'),
    `---
title: Projects
projects:
  - page: story.md
  - page: ../uses.md
  - repo: awesome-project-02
    title: Café tools
  - url: https://example.org/reference
    title: Reference
---
Selected work.`,
  )
  fs.writeFileSync(
    path.join(mixed, 'projects/story.md'),
    '---\nrepo: awesome-project-01\ndemo: https://example.org/preview\n---\n# Field report\n\nBehind the scenes.',
  )
  fs.writeFileSync(path.join(mixed, 'work.md'), '---\ntitle: Work\nprojects: [{repo: awesome-project-01}]\n---\n')
  const outputDir = path.join(mixed, 'out')
  await buildStaticSite(
    {
      contentDir: mixed,
      outputDir,
      baseUrl: 'https://octo.github.io/journal',
      owner: 'octo',
      repo: 'journal',
      sha: 'HEAD',
      timezone: 'UTC',
      comments: true,
      commentsOrigin: 'https://comments.example.org',
    },
    {rawProfileFixture: buildFixtureProfile(), renderPages},
  )
  const docsOutput = path.join(mixed, 'docs-site')
  await buildStaticSite({
    contentDir: path.join(APP_ROOT, 'fixtures/docs-content'),
    outputDir: docsOutput,
    baseUrl: 'https://octo.github.io',
    lang: 'zh-CN',
    owner: 'octo', repo: 'octo.github.io', sha: 'HEAD', timezone: 'UTC',
  }, {rawProfileFixture: buildFixtureProfile(), renderPages})
  if (renderPages) {
    // Mount the separate paginated publication under the root site's server.
    const contentDir = path.join(mixed, 'paginated')
    seedPaginationContent(contentDir)
    await buildStaticSite(
      {
        contentDir,
        outputDir: path.join(docsOutput, 'journal'),
        baseUrl: 'https://octo.github.io/journal',
        owner: 'octo',
        repo: 'journal',
        sha: 'HEAD',
        timezone: 'UTC',
        comments: false,
      },
      {rawProfileFixture: {user: {login: 'octo', avatarUrl: ''}, repositories: []}, renderPages},
    )
  }
  const docs = await startPagesLikeServer({rootDir: docsOutput, basePath: '', port: ports.docsTest})
  const sections = await startPagesLikeServer({rootDir: outputDir, basePath: '/journal', port: ports.sectionsTest})

  const handle = await startPagesLikeServer({
    rootDir: FIXTURE_OUTPUT_DIR,
    basePath: '/journal',
    port: ports.blogTest,
  })

  return async () => {
    await handle.close()
    await sections.close()
    await docs.close()
    fs.rmSync(mixed, {recursive: true, force: true})
  }
}
