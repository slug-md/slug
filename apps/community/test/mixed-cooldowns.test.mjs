import {expect, it} from 'vitest'
import {assessCooldowns} from '../staging/assess-cooldowns.mjs'

function experiment() {
  const faults = ['primary', 'secondary', 'unavailable'].map((kind, i) => ({owner: i + 1, repo_id: (i + 1) * 10, kind}))
  const sites = faults.flatMap(({owner, repo_id}) =>
    [0, 1, 2].map(j => ({owner, repoId: repo_id + j, installationId: owner})),
  )
  const cooldown = sites.map(({owner, repoId}) => ({
    author_id: owner,
    repo_id: repoId,
    retry_after: owner === 1 ? 91000 : repoId > 30 ? 0 : 76000,
  }))
  const records = faults.flatMap(({owner, repo_id: repoId, kind}) => {
    const probe = (action, id) => ({
      action,
      repoId: id,
      startedAt: 2000,
      status: 429,
      checks: [],
      calls: [],
      completed: [],
    })
    return [
      {
        action: 'consumer',
        completed: [],
        repoId,
        startedAt: 900,
        checks: [{repoId, fault: kind, slot: 900, status: owner === 3 ? 503 : 429}],
        calls: [{installationId: owner, repoId, at: 1000, status: [403, 429, 503][owner - 1], kind: 'repo'}],
      },
      probe('probeConnect', repoId),
      probe('probeSync', repoId),
      ...(owner === 3 ? [] : [probe('probeSync', repoId + 1)]),
      {
        action: 'tick',
        repoId,
        startedAt: 100000,
        completed: [repoId],
        checks: [{repoId, slot: 100000, status: 200}],
        calls: [{installationId: owner, repoId, at: 100001, status: 200, kind: 'repo'}],
      },
    ]
  })
  return {faults, sites, cooldown, records}
}

it('checks the actual D1 deadline, installation scope and calls during cooldown', () => {
  const data = experiment()
  expect(assessCooldowns(data)).toMatchObject([
    {protectedWindow: true, pausedSources: 3, recoveryLagMs: 9000},
    {protectedWindow: true, pausedSources: 3, recoveryLagMs: 24000},
    {protectedWindow: true, pausedSources: 1, recoveryLagMs: 24000},
  ])
  for (const owner of [1, 2, 3]) {
    const repoId = owner * 10 + 1
    data.records.push({
      action: 'consumer',
      repoId,
      startedAt: 3000,
      completed: [],
      checks: [],
      calls: [{installationId: owner, repoId, at: 3010, status: 200, kind: 'installation'}],
    })
  }
  expect(assessCooldowns(data)).toMatchObject([
    {protectedWindow: false, earlyCalls: 1},
    {protectedWindow: false, earlyCalls: 1},
    {protectedWindow: true, earlyCalls: 0, siblingCalls: 1},
  ])
})

it('does not credit a short reset window, inconsistent deadline or upstream call from a blocked probe', () => {
  const data = experiment()
  for (const row of data.cooldown) if (row.author_id === 1) row.retry_after--
  data.cooldown[4].retry_after = 0
  data.records
    .find(r => r.action === 'probeSync' && r.repoId === 30)
    .calls.push({installationId: 3, repoId: 30, at: 2100, status: 200, kind: 'installation'})
  expect(assessCooldowns(data)).toMatchObject([
    {protectedWindow: false, scopeMatches: true},
    {protectedWindow: false, scopeMatches: false},
    {protectedWindow: false, blockedProbes: 1},
  ])
})
