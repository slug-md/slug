declare module 'virtual:slug-math-paths' {
  const fonts: Record<string, () => Promise<{default: string[]}>>
  export default fonts
}
