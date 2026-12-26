import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const isAndroid = mode === 'android';

  return {
    build: {
      outDir: isAndroid ? 'dist' : 'dist-web',
      emptyOutDir: true,
    },
    define: {
      __ARC_BOOM_TARGET__: JSON.stringify(isAndroid ? 'android' : 'web'),
    },
    server: {
      host: '0.0.0.0',
      port: 5173,
    },
  };
});
