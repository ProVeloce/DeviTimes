import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'path';

function precacheManifestPlugin(outDir: string): Plugin {
  return {
    name: 'devi-precache-manifest',
    closeBundle() {
      const resolvedOut = path.resolve(__dirname, outDir);
      if (!fs.existsSync(resolvedOut)) return;
      const assets: string[] = ['/', '/index.html'];
      const walk = (dir: string, prefix: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          const urlPath = `${prefix}/${entry.name}`;
          if (entry.isDirectory()) {
            walk(full, urlPath);
          } else if (/\.(js|css|png|svg|avif|jpg|jpeg|webp|ico|woff2?|webmanifest)$/i.test(entry.name)) {
            assets.push(urlPath);
          }
        }
      };
      walk(resolvedOut, '');
      fs.writeFileSync(
        path.join(resolvedOut, 'precache-manifest.json'),
        JSON.stringify([...new Set(assets)], null, 2)
      );
    },
  };
}

/**
 * Web deploy: base '/'
 * Electron production: base './' so file:// loads ./assets/* correctly
 */
export default defineConfig(({ mode }) => {
  loadEnv(mode, process.cwd(), '');
  const isElectronBuild = mode === 'electron';

  return {
    base: isElectronBuild ? './' : '/',
    plugins: [react(), tailwindcss(), ...(!isElectronBuild ? [precacheManifestPlugin('dist')] : [])],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8787',
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: !isElectronBuild,
      emptyOutDir: true,
      assetsDir: 'assets',
      rollupOptions: {
        output: {
          assetFileNames: 'assets/[name]-[hash][extname]',
          chunkFileNames: 'assets/[name]-[hash].js',
          entryFileNames: 'assets/[name]-[hash].js',
        },
      },
    },
    define: {
      __APP_MODE__: JSON.stringify(mode),
    },
    envPrefix: 'VITE_',
  };
});
