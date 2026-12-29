import '@solidjs/web'

declare module '@solidjs/web' {
  namespace JSX {
    interface IntrinsicElements {
      'relative-time': {lang: string; datetime: string}
    }
  }
}
