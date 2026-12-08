import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** The demo build is published as a standalone page: describe it for search. */
const demoMeta: Plugin = {
  name: 'demo-meta',
  transformIndexHtml: (html) =>
    html.replace(/\s*<link rel="manifest"[^>]*>/, '').replace(
      '</title>',
      '</title>\n    <meta name="claude:search" content="Démo interactive d’une application web de gestion de pièces justificatives : liste des pièces, file de validation avec visionneuse, centre documentaire en dossiers, import de fichiers et import de paie. Données fictives simulées dans le navigateur. Ressemble à un outil de GED ou de dématérialisation de factures." />',
    ),
};

export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'demo' ? [demoMeta] : [])],
  base: mode === 'demo' ? './' : '/',
  build: mode === 'demo' ? { outDir: 'dist-demo' } : {},
  resolve: {
    alias: {
      '@core': new URL('../packages/core/src', import.meta.url).pathname,
      '@': new URL('./src', import.meta.url).pathname,
    },
  },
  server: { port: 5173, fs: { allow: ['..'] } },
}));
