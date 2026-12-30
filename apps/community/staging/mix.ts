// Personal repositories hosted by one writer share one App installation.
// Keep the synthetic repository and installation ID spaces disjoint.
const sizes = {
  mixS: 100,
  mixM: 100,
  mixL: 1000,
  mixXL: 10000,
  mix1: 100,
  mix2: 100,
  mix3: 100,
  mix4: 100,
  mix5: 100,
  mix6: 100,
}
export function mixedSite(owner: string, repo: string) {
  const match = /^writer([1-9]\d{0,2})$/.exec(owner)
  if (!match || Number(match[1]) > 150 || !Object.hasOwn(sizes, repo)) return
  const id = Number(match[1])
  return {
    repoId: 100000 + id * 10 + Object.keys(sizes).indexOf(repo),
    installationId: 600000 + id,
    size: sizes[repo as keyof typeof sizes],
  }
}

export const groups = {
  shared10: 10,
  shared25: 25,
  shared50: 50,
  limited25: 25,
  limited50: 50,
  steady50: 50,
  single10: 10,
  faults: 6,
  hot: 3,
}
export type Scenario = keyof typeof groups

export function mixedSites(scenario: Scenario) {
  return Array.from({length: groups[scenario] * 3}, (_, i) => {
    const owner = scenario === 'hot' ? 1 : scenario === 'single10' ? i + 1 : Math.floor(i / 3) + 1
    const repo =
      scenario === 'hot'
        ? ['mixS', 'mixM', 'mix1', 'mix2', 'mix3', 'mix4', 'mix5', 'mix6', 'mixL'][i]
        : i === 2 && scenario !== 'faults'
          ? 'mixXL'
          : ['mixS', 'mixM', 'mixL'][i % 3]
    return {owner, repo, ...mixedSite('writer' + owner, repo)!}
  })
}
