import {describe, expect, it} from 'vitest'
import {
  fetchGitHubProfileAndProjects,
  normalizeGitHubProfilePayload,
  type OctokitLike,
  type RawGitHubRepoNode,
} from '../src/build/github-profile'
import {BuildDiagnosticsError} from '../src/build/types'

function makePublicRepo(index: number, overrides: Partial<RawGitHubRepoNode> = {}): RawGitHubRepoNode {
  return {
    __typename: 'Repository',
    id: `repo-${index}`,
    name: `project-${String(index).padStart(2, '0')}`,
    url: `https://github.com/octo/project-${String(index).padStart(2, '0')}`,
    isPrivate: false,
    isFork: false,
    parent: null,
    description: `Description for project ${index}`,
    primaryLanguage: {name: 'TypeScript', color: '#3178c6'},
    stargazerCount: 100 - index,
    forkCount: index % 5,
    licenseInfo:
      index % 2 === 0 ? {name: 'MIT License', spdxId: 'MIT', url: 'https://opensource.org/licenses/MIT'} : null,
    repositoryTopics: {nodes: [{topic: {name: 'blog'}}]},
    updatedAt: '2025-01-10T00:00:00Z',
    ...overrides,
  }
}

describe('B5 · Octokit profile & paginated repository adapter', () => {
  it('pages through 37 public repos, strips private nodes & non-repo pins, preserves forks & nullable fields', async () => {
    const page1 = Array.from({length: 20}, (_, i) => makePublicRepo(i + 1))
    const page2: RawGitHubRepoNode[] = [
      ...Array.from({length: 17}, (_, i) => makePublicRepo(i + 21)),
      makePublicRepo(1),
      makePublicRepo(99, {id: 'secret-1', name: 'top-secret-private', isPrivate: true}),
    ]
    page2[0] = makePublicRepo(21, {
      isFork: true,
      parent: {nameWithOwner: 'upstream/lib', url: 'https://github.com/upstream/lib'},
      licenseInfo: null,
    })

    const mockOctokit: OctokitLike = {
      graphql: async <T = unknown>(_query: string, vars?: Record<string, unknown>): Promise<T> => {
        expect(_query).toContain('repositoryOwner(login: $login)')
        if (!vars?.cursor) {
          expect(_query).toContain('... on Organization')
          expect(_query).toContain('... on User')
          return {
            user: {
              login: 'octo',
              name: null,
              avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
              bio: null,
              url: 'https://github.com/octo',
              company: null,
              location: null,
              websiteUrl: 'octo.example.com',
              email: null,
              pinnedItems: {
                nodes: [
                  {__typename: 'Gist', id: 'gist-1', name: 'not-a-repo'},
                  makePublicRepo(99, {id: 'secret-pin', name: 'private-pin', isPrivate: true}),
                  makePublicRepo(5),
                ],
              },
              repositories: {
                pageInfo: {hasNextPage: true, endCursor: 'cursor-2'},
                nodes: page1,
              },
            },
            repository: {licenseInfo: null},
          } as unknown as T
        }
        return {
          user: {
            repositories: {
              pageInfo: {hasNextPage: false, endCursor: null},
              nodes: page2,
            },
          },
        } as unknown as T
      },
      rest: {
        users: {getByUsername: async () => ({data: {}})},
        repos: {listForUser: async () => ({data: []}), get: async () => ({data: {}})},
      },
      paginate: async () => [],
    }

    const result = await fetchGitHubProfileAndProjects({
      owner: 'octo',
      repo: 'blog',
      octokit: mockOctokit,
    })

    expect(result.repositories).toHaveLength(37)
    expect(result.repositories.some(r => r.name.includes('secret'))).toBe(false)
    expect(result.showcase.mode).toBe('pinned')
    expect(result.showcase.items).toHaveLength(1)
    expect(result.showcase.items[0]!.name).toBe('project-05')
    expect(result.profile.websiteUrl).toBe('https://octo.example.com')
    expect(result.profile.name).toBeNull()
    expect(result.license).toBeNull()

    const fork = result.repositories.find(r => r.name === 'project-21')!
    expect(fork.isFork).toBe(true)
    expect(fork.parent?.nameWithOwner).toBe('upstream/lib')
    expect(fork.license).toBeNull()
  })

  it('falls back cleanly to REST popular repositories when GraphQL pinnedItems is unavailable', async () => {
    const restRepos = Array.from({length: 8}, (_, i) => ({
      id: i + 1,
      name: `rest-repo-${i + 1}`,
      html_url: `https://github.com/octo/rest-repo-${i + 1}`,
      private: i === 7,
      fork: false,
      description: `REST repo ${i + 1}`,
      language: 'Rust',
      stargazers_count: i * 10,
      forks_count: i,
      license: null,
      topics: ['cli'],
      updated_at: '2025-02-01T00:00:00Z',
    }))

    const mockOctokit: OctokitLike = {
      graphql: async () => {
        throw Object.assign(new Error('Resource not accessible by integration: pinnedItems'), {
          errors: [{path: ['user', 'pinnedItems'], message: 'Forbidden'}],
        })
      },
      rest: {
        users: {
          getByUsername: async () => ({
            data: {
              login: 'octo',
              name: 'Octo Fallback',
              avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4',
              html_url: 'https://github.com/octo',
            },
          }),
        },
        repos: {
          listForUser: async () => ({data: restRepos}),
          get: async () => ({data: {license: {name: 'Apache License 2.0', spdx_id: 'Apache-2.0', url: null}}}),
        },
      },
      paginate: async <T = unknown>(): Promise<T[]> => restRepos as unknown as T[],
    }

    const result = await fetchGitHubProfileAndProjects({
      owner: 'octo',
      repo: 'blog',
      octokit: mockOctokit,
    })

    expect(result.repositories).toHaveLength(7)
    expect(result.showcase.mode).toBe('popular')
    expect(result.showcase.items).toHaveLength(6)
    expect(result.showcase.items[0]!.name).toBe('rest-repo-7')
    expect(result.license?.name).toBe('Apache License 2.0')
  })

  it('fails closed on required GitHub read failure or quota exhaustion', async () => {
    const mockOctokit: OctokitLike = {
      graphql: async () => {
        throw new Error('API rate limit exceeded (403)')
      },
      rest: {
        users: {
          getByUsername: async () => {
            throw new Error('API rate limit exceeded')
          },
        },
        repos: {
          listForUser: async () => {
            throw new Error('API rate limit exceeded')
          },
          get: async () => {
            throw new Error('403')
          },
        },
      },
      paginate: async () => {
        throw new Error('API rate limit exceeded')
      },
    }

    await expect(
      fetchGitHubProfileAndProjects({
        owner: 'octo',
        repo: 'blog',
        octokit: mockOctokit,
      }),
    ).rejects.toThrow(BuildDiagnosticsError)
  })

  it('sorts tied star counts deterministically by repository name ascending', () => {
    const normalized = normalizeGitHubProfilePayload({
      user: {login: 'octo'},
      repositories: [
        makePublicRepo(1, {id: '1', name: 'zeta', stargazerCount: 5}),
        makePublicRepo(2, {id: '2', name: 'alpha', stargazerCount: 5}),
        makePublicRepo(3, {id: '3', name: 'beta', stargazerCount: 10}),
      ],
    })
    expect(normalized.repositories.map(r => r.name)).toEqual(['beta', 'alpha', 'zeta'])
  })

  it('normalizes pronouns, public/expired/org-private user status, emoji shortcodes, and GraphQL/REST social accounts', async () => {
    const fixedNow = new Date('2026-12-13T00:00:00Z')

    // 1. Active public status with shortcodes, pronouns, and ordered social accounts (+ unsafe scheme filtered & duplicate skipped)
    const active = normalizeGitHubProfilePayload(
      {
        user: {
          login: 'octo',
          name: 'Octo Blogger',
          pronouns: ' they/them ',
          twitterUsername: 'octo',
          status: {
            emoji: ':palm_tree:',
            message: 'Out on holiday :rocket:',
            indicatesLimitedAvailability: true,
            expiresAt: '2026-12-20T00:00:00Z',
            organization: null,
          },
          socialAccounts: {
            nodes: [
              {provider: 'BLUESKY', displayName: '@octo.bsky.social', url: 'https://bsky.app/profile/octo.bsky.social'},
              {provider: 'MASTODON', displayName: '@octo@fosstodon.org', url: 'https://fosstodon.org/@octo'},
              {provider: 'TWITTER', displayName: '@octo', url: 'https://twitter.com/octo'},
              {provider: 'TWITTER', displayName: '@octo', url: 'https://www.twitter.com/octo/'},
              {provider: 'GENERIC', displayName: 'bad', url: 'javascript:alert(1)'},
            ],
          },
        },
        repositories: [],
      },
      {now: fixedNow},
    )

    expect(active.profile.pronouns).toBe('they/them')
    expect(active.profile.status).toEqual({
      emoji: '🌴',
      message: 'Out on holiday 🚀',
      busy: true,
    })
    expect(active.profile.socialAccounts).toEqual([
      {provider: 'BLUESKY', displayName: '@octo.bsky.social', url: 'https://bsky.app/profile/octo.bsky.social'},
      {provider: 'MASTODON', displayName: '@octo@fosstodon.org', url: 'https://fosstodon.org/@octo'},
      {provider: 'TWITTER', displayName: '@octo', url: 'https://twitter.com/octo'},
    ])

    // 2. Organization-private status is excluded from public profile
    const orgPrivate = normalizeGitHubProfilePayload(
      {
        user: {
          login: 'octo',
          status: {
            emoji: ':house:',
            message: 'Internal sprint',
            indicatesLimitedAvailability: false,
            organization: {id: 'O_123'},
          },
        },
        repositories: [],
      },
      {now: fixedNow},
    )
    expect(orgPrivate.profile.status).toBeNull()

    // 3. Expired status is excluded; custom :octocat: preserved; emojiHTML fallback works
    const expired = normalizeGitHubProfilePayload(
      {
        user: {
          login: 'octo',
          status: {
            emoji: ':palm_tree:',
            message: 'Yesterday',
            expiresAt: '2026-12-12T23:59:59Z',
          },
        },
        repositories: [],
      },
      {now: fixedNow},
    )
    expect(expired.profile.status).toBeNull()

    const octocatStatus = normalizeGitHubProfilePayload({
      user: {
        login: 'octo',
        status: {
          emoji: ':octocat:',
          message: null,
          indicatesLimitedAvailability: false,
        },
      },
      repositories: [],
    })
    expect(octocatStatus.profile.status).toEqual({
      emoji: ':octocat:',
      message: null,
      busy: false,
    })

    const htmlFallbackStatus = normalizeGitHubProfilePayload({
      user: {
        login: 'octo',
        status: {
          emoji: ':custom_alias:',
          emojiHTML: '<div><g-emoji alias="house">🏠</g-emoji></div>',
          message: 'Working from home',
        },
      },
      repositories: [],
    })
    expect(htmlFallbackStatus.profile.status).toEqual({
      emoji: '🏠',
      message: 'Working from home',
      busy: false,
    })

    // 4. REST fallback populates social accounts from listSocialAccountsForUser + twitter_username fallback
    const mockRestOctokit: OctokitLike = {
      graphql: async () => {
        throw new Error('Resource not accessible by integration')
      },
      rest: {
        users: {
          getByUsername: async () => ({
            data: {
              login: 'octo',
              name: 'Octo REST',
              twitter_username: 'octo_x',
              html_url: 'https://github.com/octo',
            },
          }),
          listSocialAccountsForUser: async () => ({
            data: [
              {provider: 'linkedin', url: 'https://www.linkedin.com/in/octo/'},
              {provider: 'mastodon', url: 'https://fosstodon.org/@octo'},
              {provider: 'reddit', url: 'https://www.reddit.com/user/octo'},
              {provider: 'npm', url: 'https://www.npmjs.com/~octo'},
              {provider: 'generic', url: 'https://octo.social/me'},
            ],
          }),
        },
        repos: {
          listForUser: async () => ({data: []}),
          get: async () => ({data: {}}),
        },
      },
      paginate: async () => [],
    }

    const restResult = await fetchGitHubProfileAndProjects({
      owner: 'octo',
      repo: 'blog',
      octokit: mockRestOctokit,
    })

    expect(restResult.profile.socialAccounts).toEqual([
      {provider: 'LINKEDIN', displayName: 'in/octo', url: 'https://www.linkedin.com/in/octo/'},
      {provider: 'MASTODON', displayName: '@octo@fosstodon.org', url: 'https://fosstodon.org/@octo'},
      {provider: 'REDDIT', displayName: 'u/octo', url: 'https://www.reddit.com/user/octo'},
      {provider: 'NPM', displayName: '~octo', url: 'https://www.npmjs.com/~octo'},
      {provider: 'GENERIC', displayName: 'octo.social/me', url: 'https://octo.social/me'},
      {provider: 'TWITTER', displayName: '@octo_x', url: 'https://x.com/octo_x'},
    ])
  })

  it('fetches public <login>/<login> root README.md via GraphQL and REST fallback, and enforces GitHub profile README rules', async () => {
    // 1. GraphQL path: skips extra query when no <login>/<login> repo exists
    let graphqlCalls = 0
    const noProfileRepoOctokit: OctokitLike = {
      graphql: async <T = unknown>(): Promise<T> => {
        graphqlCalls += 1
        return {
          user: {
            login: 'octo',
            avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
            url: 'https://github.com/octo',
            pinnedItems: {nodes: []},
            repositories: {pageInfo: {hasNextPage: false, endCursor: null}, nodes: [makePublicRepo(1)]},
          },
          repository: {licenseInfo: null},
        } as unknown as T
      },
      rest: {
        users: {getByUsername: async () => ({data: {}})},
        repos: {listForUser: async () => ({data: []}), get: async () => ({data: {}})},
      },
      paginate: async () => [],
    }
    const withoutProfileReadme = await fetchGitHubProfileAndProjects({
      owner: 'octo',
      repo: 'octo.github.io',
      octokit: noProfileRepoOctokit,
    })
    expect(graphqlCalls).toBe(1)
    expect(withoutProfileReadme.profileReadme).toBeNull()

    // 2. GraphQL path: fetches root readme.md (case-insensitive) when public <login>/<login> repo exists
    const withProfileRepoOctokit: OctokitLike = {
      graphql: async <T = unknown>(query: string): Promise<T> => {
        if (query.includes('ProfileReadme')) {
          return {
            repository: {
              name: 'Octo',
              url: 'https://github.com/octo/Octo',
              isPrivate: false,
              defaultBranchRef: {name: 'main'},
              object: {
                entries: [
                  {name: 'LICENSE', type: 'blob', object: {text: 'MIT', isBinary: false}},
                  {name: 'readme.md', type: 'blob', object: {text: '### Hello from Octo\n', isBinary: false}},
                ],
              },
            },
          } as unknown as T
        }
        return {
          user: {
            login: 'octo',
            avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
            url: 'https://github.com/octo',
            pinnedItems: {nodes: []},
            repositories: {
              pageInfo: {hasNextPage: false, endCursor: null},
              nodes: [makePublicRepo(1, {id: 'profile-repo', name: 'Octo', url: 'https://github.com/octo/Octo'})],
            },
          },
          repository: {licenseInfo: null},
        } as unknown as T
      },
      rest: {
        users: {getByUsername: async () => ({data: {}})},
        repos: {listForUser: async () => ({data: []}), get: async () => ({data: {}})},
      },
      paginate: async () => [],
    }
    const gqlResult = await fetchGitHubProfileAndProjects({
      owner: 'octo',
      repo: 'octo.github.io',
      octokit: withProfileRepoOctokit,
    })
    expect(gqlResult.profileReadme).toEqual({
      owner: 'octo',
      repo: 'Octo',
      branch: 'main',
      filename: 'readme.md',
      url: 'https://github.com/octo/Octo/blob/main/readme.md',
      markdown: '### Hello from Octo\n',
    })

    // 3. REST fallback: decodes base64 README.md from repos.getReadme
    const restProfileRepos = [
      {
        id: 1,
        name: 'octo',
        html_url: 'https://github.com/octo/octo',
        private: false,
        fork: false,
        default_branch: 'trunk',
        stargazers_count: 3,
        forks_count: 0,
        updated_at: '2026-01-01T00:00:00Z',
      },
    ]
    const restOctokit: OctokitLike = {
      graphql: async () => {
        throw new Error('Resource not accessible by integration')
      },
      rest: {
        users: {
          getByUsername: async () => ({
            data: {login: 'octo', html_url: 'https://github.com/octo', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4'},
          }),
        },
        repos: {
          listForUser: async () => ({data: restProfileRepos}),
          get: async () => ({data: {}}),
          getReadme: async () => ({
            data: {
              name: 'README.md',
              path: 'README.md',
              encoding: 'base64',
              content: Buffer.from('# REST Profile README\n\nHi!\n', 'utf-8').toString('base64'),
              html_url: 'https://github.com/octo/octo/blob/trunk/README.md',
            },
          }),
        },
      },
      paginate: async <T = unknown>(): Promise<T[]> => restProfileRepos as unknown as T[],
    }
    const restProfileResult = await fetchGitHubProfileAndProjects({
      owner: 'octo',
      repo: 'octo.github.io',
      octokit: restOctokit,
    })
    expect(restProfileResult.profileReadme).toEqual({
      owner: 'octo',
      repo: 'octo',
      branch: 'trunk',
      filename: 'README.md',
      url: 'https://github.com/octo/octo/blob/trunk/README.md',
      markdown: '# REST Profile README\n\nHi!\n',
    })

    // 4. Normalization rules: reject private, mismatched repo name, nested path, and whitespace-only content
    expect(
      normalizeGitHubProfilePayload({
        user: {login: 'octo'},
        repositories: [],
        profileReadme: {repo: 'octo', isPrivate: true, filename: 'README.md', markdown: '# Secret'},
      }).profileReadme,
    ).toBeNull()

    expect(
      normalizeGitHubProfilePayload({
        user: {login: 'octo'},
        repositories: [],
        profileReadme: {repo: 'other-repo', filename: 'README.md', markdown: '# Wrong Repo'},
      }).profileReadme,
    ).toBeNull()

    expect(
      normalizeGitHubProfilePayload({
        user: {login: 'octo'},
        repositories: [],
        profileReadme: {repo: 'octo', path: 'docs/README.md', filename: 'README.md', markdown: '# Not Root'},
      }).profileReadme,
    ).toBeNull()

    expect(
      normalizeGitHubProfilePayload({
        user: {login: 'octo'},
        repositories: [],
        profileReadme: {repo: 'octo', filename: 'README.md', markdown: '   \n\t  '},
      }).profileReadme,
    ).toBeNull()
  })
})
