import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// TEST MODE: site is served at <bertor-domain>/mada. For the real launch set base to '/'
// and outDir to './dist' (also set testMode=false in src/data/site.ts and "assets.directory" is unchanged).
export default defineConfig({
  site: 'https://madanursinghome.com',
  base: '/mada',
  outDir: './dist/mada',
  integrations: [sitemap()],
  build: { format: 'directory' },
});
