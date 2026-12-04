// The portal's page and legal drafts are bundled as strings by the webpack
// `asset/source` rule in next.config.ts.
declare module '*.html' {
  const source: string
  export default source
}
declare module '*.md' {
  const source: string
  export default source
}
