import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = `http://127.0.0.1:${Number(env.PORT) || 4100}`;
  return {
    plugins: [react()],
    root: '.',
    server: {
      port: 5174,
      host: '127.0.0.1',
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
        '/uploads': { target: apiTarget, changeOrigin: true },
      },
    },
    build: { outDir: 'dist/client', emptyOutDir: true },
  };
});
