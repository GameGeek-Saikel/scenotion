import * as fs from 'fs';
import {defineConfig} from 'vite';

export default defineConfig({
  oxc: {jsx: {runtime: 'automatic', importSource: 'preact'}},
  resolve: {
    alias: {
      // eslint-disable-next-line @typescript-eslint/naming-convention
      '@motion-canvas/ui': '/src/main.tsx',
      // eslint-disable-next-line @typescript-eslint/naming-convention
      '@motion-canvas/2d/editor': '@motion-canvas/2d/src/editor',
    },
  },
  build: {
    lib: {
      entry: 'src/main.tsx',
      formats: ['es'],
      fileName: 'main',
      cssFileName: 'style',
    },
    rolldownOptions: {
      external: [/^@motion-canvas\/core/, /^@?preact/],
    },
  },
  plugins: [
    {
      name: 'copy-files',
      async buildStart() {
        this.emitFile({
          type: 'asset',
          fileName: 'editor.html',
          source: await fs.promises.readFile('./editor.html'),
        });
      },
    },
  ],
});
