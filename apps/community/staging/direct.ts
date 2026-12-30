// Control for the staging comparison. Keep the 27124b2 delivery policy
// outside the deployable Community Worker. Pulls use the shared cron claim.
import {isJob, maxCopies, queueSpacing, refreshScheduled, type Delivery, type Source} from '../worker/blogs'
import type {Env} from '../worker'

export async function consumeDirect(message: Delivery, env: Env, onClaim?: (repoId: number) => Promise<void>) {
  try {
    if (!isJob(message.body)) return message.ack()
    const {repoId, revision} = message.body
    const source = await env.DB.prepare(
      'SELECT * FROM blog_sources WHERE repo_id=?1 AND revision=?2 AND retry_after<=?3 AND lease_until<=?3',
    )
      .bind(repoId, revision, Date.now())
      .first<Source>()
    if (source && !(await refreshScheduled(env, source, maxCopies, onClaim))) {
      const current = await env.DB.prepare(
        'SELECT 1 FROM blog_sources WHERE repo_id=?1 AND revision=?2 AND retry_after<=?3 AND lease_until<=?3',
      )
        .bind(repoId, revision, Date.now())
        .first()
      if (current) return message.retry({delaySeconds: queueSpacing / 1000})
    }
    message.ack()
  } catch {
    console.error('Could not process a blog continuation')
    message.retry({delaySeconds: 60})
  }
}
