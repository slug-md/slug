// Defined together for the local Worker and the browser by pnpm dev:comments.
declare const SLUG_PREVIEW_PORT: number

// Only a loopback Worker can accept the local Vite preview as the parent.
// The article URL still identifies the published Pages opt-in record.
export function embedOrigin(widget: URL, article: string, referrer: string | null): string {
  if (referrer && ['localhost', '127.0.0.1', '[::1]'].includes(widget.hostname)) {
    const preview = new URL(widget.origin)
    preview.port = typeof SLUG_PREVIEW_PORT === 'number' ? String(SLUG_PREVIEW_PORT) : '5173'
    try {
      if (new URL(referrer).origin === preview.origin) return preview.origin
    } catch {
      // Fall back to the published origin when the referrer is unusable.
    }
  }
  return new URL(article).origin
}
