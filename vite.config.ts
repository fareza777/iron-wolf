import { defineConfig } from 'vite';

function platformHead(mode: string) {
  if (mode === 'gamepix') {
    return '<script>window.GamePixConfig = { lifecycle: \'manual\' };</script>\n  <script src="https://integration.gamepix.com/sdk/v3/gamepix.sdk.js"></script>';
  }
  if (mode === 'rookiegamers') return '<script src="https://rookiegamers.com/sdk/v1.js"></script>';
  if (mode === 'playgama') return '<script src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script>';
  return '';
}

export default defineConfig(({ mode }) => {
  const platform = mode === 'production' ? 'generic' : mode;
  return {
    base: './',
    define: { 'import.meta.env.VITE_PLATFORM': JSON.stringify(platform) },
    plugins: [{
      name: 'iron-wolf-platform-head',
      transformIndexHtml: (html) => html.replace('<!--PLATFORM_HEAD-->', platformHead(mode)),
    }],
    build: { target: 'es2022', chunkSizeWarningLimit: 2000, assetsInlineLimit: 0 },
    server: { port: 5173 },
  };
});
