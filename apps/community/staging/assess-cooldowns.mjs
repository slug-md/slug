// Check the caller-visible result independently from the actual GitHub
// transport calls. A local rejection should have no upstream work.
import assert from 'node:assert/strict'

export function assessCooldowns({cooldown, faults, records, sites}) {
  assert.equal(faults.length, 3, 'Missing injected failure')
  assert.equal(cooldown.length, sites.length, 'Missing D1 cooldown snapshot')
  const byRepo = new Map(sites.map(s => [s.repoId, s]))
  const allCalls = records.flatMap(r => r.calls)
  const checks = records.flatMap(r => r.checks)
  const probes = records.filter(r => r.action === 'probeConnect' || r.action === 'probeSync')
  const statuses = {primary: 403, secondary: 429, unavailable: 503}
  return Object.entries(statuses).map(([kind, status]) => {
    const {owner, repo_id: repoId} = faults.find(f => f.kind === kind)
    const {installationId} = byRepo.get(repoId)
    const calls = allCalls.filter(c => c.installationId === installationId)
    const failures = calls.filter(c => c.status !== 200)
    assert.equal(failures.length, 1, 'Expected one failed transport request')
    const [error] = failures
    assert(error.kind === 'repo' && error.status === status && error.repoId === repoId)
    const check = checks.find(c => c.fault === kind && c.repoId === repoId)
    assert(check && check.status === (status === 503 ? 503 : 429), 'Unexpected Comments response')
    const rows = cooldown.filter(r => r.author_id === owner)
    assert.equal(rows.length, 3)
    const until = rows.find(r => r.repo_id === repoId).retry_after
    const requestedUntil = kind === 'primary' ? Math.ceil(error.at / 1000) * 1000 + 90000 : error.at + 75000
    const scoped = id => kind !== 'unavailable' || id === repoId
    const during = t => t > error.at && t < until
    const siblingCalls = calls.filter(c => c.repoId !== repoId && during(c.at))
    const earlyCalls = calls.filter(c => scoped(c.repoId) && during(c.at))
    const attempts = probes.filter(r => byRepo.get(r.repoId)?.owner === owner)
    assert.equal(attempts.length, status === 503 ? 2 : 3, 'Incomplete manual probes')
    const blocked = attempts.filter(r => r.status === 429 && !r.calls.length && during(r.startedAt))
    const resumed = checks
      .filter(c => c.repoId === repoId && c.status === 200 && c.slot >= until)
      .sort((a, b) => a.slot - b.slot)[0]
    const others = records
      .filter(r => during(r.finishedAt))
      .flatMap(r => r.completed)
      .filter(id => byRepo.get(id).owner > 3)
    const scopeMatches = rows.every(r => r.retry_after === (scoped(r.repo_id) ? until : 0))
    const protectedWindow =
      scopeMatches && until >= requestedUntil && earlyCalls.length === 0 && blocked.length === attempts.length
    return {
      kind,
      repoId,
      installationId,
      githubStatus: status,
      commentsStatus: check.status,
      retryAfter: check.retryAfter,
      errorAt: error.at,
      requestedUntil,
      until,
      cooldownMs: until - error.at,
      pausedSources: rows.filter(r => r.retry_after > 0).length,
      scopeMatches,
      probes: attempts.length,
      blockedProbes: blocked.length,
      earlyCalls: earlyCalls.length,
      siblingCalls: siblingCalls.length,
      otherCompletions: others.length,
      recoveryLagMs: resumed ? resumed.slot - until : null,
      protectedWindow,
    }
  })
}
