import { readdirSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
const notes = new URL('./release-notes/', import.meta.url)
const macNotes = readdirSync(notes)
  .filter((name) => /^mac-.+\.json$/.test(name))
  .map((name) => JSON.parse(readFileSync(new URL(name, notes), 'utf8')))
export default defineConfig({
  base: './',
  define: { __MAC_RELEASE_NOTES__: JSON.stringify(macNotes) },
  plugins: [
    react(),
    {
      name: 'preload-inter-font',
      transformIndexHtml(_html, ctx) {
        if (!ctx.bundle) return
        const font = Object.values(ctx.bundle).find(
          (item) => item.fileName.includes('inter-latin-wght-normal') && item.fileName.endsWith('.woff2'),
        )
        if (!font) return
        return [
          {
            tag: 'link',
            attrs: {
              rel: 'preload',
              as: 'font',
              type: 'font/woff2',
              href: './' + font.fileName,
              crossorigin: '',
            },
            injectTo: 'head',
          },
        ]
      },
    },
  ],
  worker: {
    plugins: () => [
      {
        name: 'elk-in-diagram-worker',
        enforce: 'pre',
        transform(code, id) {
          const path = id.replaceAll('\\', '/')
          // ELK must export its in-process dispatcher. The chart library also
          // has a Bun workaround that assigns to the browser's read-only self.
          if (path.endsWith('/elkjs/lib/elk.bundled.js'))
            return code.replace('typeof document===', 'typeof null===')
          if (path.endsWith('/beautiful-mermaid/dist/index.js'))
            return code.replace('const hadSelf = "self" in g;', 'const hadSelf = false;')
        },
      },
    ],
  },
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
    target: 'chrome134',
    rolldownOptions: {
      input: ['index.html', 'tiles.html'],
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules\/(react|react-dom|scheduler)\//, priority: 20 },
            { name: 'icons', test: /node_modules\/lucide-react\//, priority: 15 },
            {
              name: 'rich-text',
              test: /node_modules\/(highlight\.js|react-markdown|remark-gfm)\//,
              priority: 10,
            },
          ],
        },
      },
    },
  },
})
