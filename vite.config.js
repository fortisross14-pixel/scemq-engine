import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const repositoryName = process.env.GITHUB_REPOSITORY?.split('/')[1];
const githubPagesBase = repositoryName
  ? repositoryName.endsWith('.github.io')
    ? '/'
    : `/${repositoryName}/`
  : '/';

export default defineConfig({
  base: process.env.SCEMQ_BASE || (process.env.GITHUB_ACTIONS === 'true' ? githubPagesBase : '/'),
  server: { port: 5173 },
  build: {
    rollupOptions: {
      input: {
        editor: resolve(import.meta.dirname, 'index.html'),
        play: resolve(import.meta.dirname, 'play.html'),
      },
    },
  },
});
