import {BuildDiagnosticsError, type BuildDiagnostic} from '../src/build/types'

export function escapeWorkflowCommandData(value: string): string {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
}

export function escapeWorkflowCommandProperty(value: string): string {
  return value
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A')
    .replace(/:/g, '%3A')
    .replace(/,/g, '%2C')
}

export function formatDiagnosticAnnotation(diagnostic: BuildDiagnostic): string {
  const level = diagnostic.severity === 'warning' ? 'warning' : 'error'
  const props: string[] = [`title=${escapeWorkflowCommandProperty(diagnostic.code)}`]

  if (diagnostic.file) {
    props.push(`file=${escapeWorkflowCommandProperty(diagnostic.file)}`)
  }
  if (diagnostic.line !== undefined) {
    props.push(`line=${diagnostic.line}`)
  }
  if (diagnostic.endLine !== undefined) {
    props.push(`endLine=${diagnostic.endLine}`)
  }
  if (diagnostic.column !== undefined) {
    props.push(`col=${diagnostic.column}`)
  }
  if (diagnostic.endColumn !== undefined) {
    props.push(`endColumn=${diagnostic.endColumn}`)
  }

  const body = diagnostic.field ? `${diagnostic.field}: ${diagnostic.message}` : diagnostic.message
  return `::${level} ${props.join(',')}::${escapeWorkflowCommandData(body)}`
}

export function emitGitHubActionsWarnings(
  diagnostics: readonly BuildDiagnostic[],
  writeLine: (line: string) => void = line => console.log(line),
): void {
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === 'warning') {
      writeLine(formatDiagnosticAnnotation(diagnostic))
    }
  }
}

export function emitGitHubActionsDiagnostics(
  err: unknown,
  writeLine: (line: string) => void = line => console.log(line),
): boolean {
  if (!(err instanceof BuildDiagnosticsError)) {
    return false
  }
  for (const diagnostic of err.diagnostics) {
    writeLine(formatDiagnosticAnnotation(diagnostic))
  }
  return true
}
