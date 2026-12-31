import { resolve } from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// One configuration for the Bun host's in-memory build and the standalone dist.
// A fresh Vue plugin instance is required for each build (SFC descriptor cache).
export function webConfig() {
  return defineConfig({
    root: resolve(import.meta.dirname, 'web'),
    publicDir: false,
    envDir: false,
    plugins: [vue()],
    build: {
      target: 'es2022',
      outDir: resolve(import.meta.dirname, 'dist/web'),
      emptyOutDir: false,
      assetsInlineLimit: 0,
      cssCodeSplit: false,
      sourcemap: false,
      rolldownOptions: {
        output: {
          entryFileNames: 'app.js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: '[name][extname]',
        },
      },
    },
  });
}

export default webConfig;
