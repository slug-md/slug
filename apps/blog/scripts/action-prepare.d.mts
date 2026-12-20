export interface PreparedActionOutputs {
  pnpm_version: string
  lockfile_hash: string
  content_dir: string
  output_dir: string
  should_upload: 'true' | 'false'
  should_configure_pages: 'true' | 'false'
  drafts: 'true' | 'false' | ''
}

export function assertDraftPolicy(drafts: boolean, upload: boolean): void
export function parseActionBoolean(raw: string | undefined | null, defaultValue: boolean, label: string): boolean
export function writeGitHubOutput(outputFilePath: string | undefined, entries: Record<string, string | number>): void
export function extractPnpmVersion(packageJsonPath: string): string
export function hashFileSha256(filePath: string): string
export function prepareActionEnvironment(env?: Record<string, string | undefined>): PreparedActionOutputs
