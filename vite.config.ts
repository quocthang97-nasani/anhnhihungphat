import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, Plugin } from 'vite';
import { injectSeoIntoHtml } from './backend/seoHtml.ts';
import { syncAudioDirs, syncImageDirs } from './backend/storage.ts';

function weddingSeoHtmlPlugin(): Plugin {
  return {
    name: 'wedding-seo-html',
    buildStart() {
      syncImageDirs();
      syncAudioDirs();
    },
    transformIndexHtml(html) {
      try {
        const configPath = path.resolve(process.cwd(), 'data', 'wedding-config.json');
        if (fs.existsSync(configPath)) {
          const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
          return injectSeoIntoHtml(html, config);
        }
      } catch {
        // Fallback to index.html as-is
      }
      return html;
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), weddingSeoHtmlPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname ?? process.cwd(), '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
