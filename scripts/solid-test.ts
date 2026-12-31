import {captureArtifact, expectNoDiagnostics} from '@solidjs/diagnostics'
import {cleanup} from '@solidjs/testing-library'
import '@testing-library/jest-dom/vitest'
import {aroundEach} from 'vitest'

// Keep the capture open through disposal so cleanup problems fail the same test.
aroundEach(async (runTest, {task}) => {
  const {artifact} = await captureArtifact(() => runTest().finally(cleanup), {
    scenario: task.name,
    attribution: false,
  })
  expectNoDiagnostics(artifact)
})
