import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const MANIFEST = '.vite/manifest.json'
const PUBLIC_FILES = [
  '/manifest.webmanifest', '/favicon.svg', '/icons/apple-touch-icon.png',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-192.png', '/icons/maskable-512.png',
]

export function pwaAssets(publicDirectory) {
  return {
    name: 'moraplates-pwa-assets',
    apply: 'build',
    config: () => ({ build: { manifest: MANIFEST } }),
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const manifest = JSON.parse(bundle[MANIFEST].source)
        const index = bundle['index.html']
        const visited = new Set()
        const boot = new Set(['/', ...PUBLIC_FILES])

        function addEntry(key) {
          if (visited.has(key)) return
          visited.add(key)
          const { file, css = [], imports = [], assets = [] } = manifest[key]
          for (const path of [file, ...css, ...assets]) boot.add(`/${path}`)
          for (const dependency of imports) addEntry(dependency)
        }
        addEntry('index.html')
        // Best-effort: keep common lazy routes in the boot shell so shortcuts degrade less offline.
        for (const key of Object.keys(manifest)) {
          if (/(?:^|\/)(?:Canteens|Canteen|Top|Profile|PeoplePage)\.[jt]sx?$/.test(key)) addEntry(key)
        }

        const assets = Object.keys(bundle).filter(path => path.startsWith('assets/')).sort().map(path => `/${path}`)
        const template = await readFile(resolve(publicDirectory, 'sw.js'), 'utf8')
        const publicFiles = await Promise.all(PUBLIC_FILES.map(path => readFile(resolve(publicDirectory, `.${path}`))))
        const hash = createHash('sha256').update(index.source).update(template).update(JSON.stringify(assets))
        for (const file of publicFiles) hash.update(file)
        const id = hash.digest('hex').slice(0, 16)

        index.source = index.source.replace('</head>', `<meta name="moraplates-build" content="${id}">\n</head>`)
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: template.replace('/* @moraplates-build */ null', JSON.stringify({ id, boot: [...boot], assets })),
        })
        delete bundle[MANIFEST]
      },
    },
  }
}
