import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

function parseList(value = '') {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const allowedHosts = parseList(env.VITE_ALLOWED_HOSTS || env.PROMPT_ROUTER_ALLOWED_HOSTS);
  const apiUrl = env.PROMPT_ROUTER_API_URL || 'http://127.0.0.1:4310';

  return {
    plugins: [react()],
    root: 'client',
    publicDir: 'static',
    build: {
      assetsDir: 'assets',
      emptyOutDir: true,
      outDir: '../public'
    },
    server: {
      allowedHosts: allowedHosts.length ? allowedHosts : undefined,
      proxy: {
        '/api': apiUrl
      }
    }
  };
});
