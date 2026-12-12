import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
      '@foliate': path.resolve(__dirname, 'packages/foliate-js'),
      '@pdfjs/pdf.min.mjs': path.resolve(__dirname, 'packages/foliate-js/vendor/pdfjs/pdf.mjs'),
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
    target: 'es2022',
    sourcemap: false,
    cssCodeSplit: true,
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'react-vendor';
          }
          if (id.includes('packages/foliate-js')) {
            if (id.includes('pdf.js') || id.includes('vendor/pdfjs')) return 'reader-pdf';
            if (id.includes('mobi.js') || id.includes('fb2.js') || id.includes('comic-book.js')) {
              return 'reader-formats';
            }
            return 'reader-core';
          }
          if (id.includes('lucide-react')) {
            return 'icons';
          }
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['packages/foliate-js'],
  },
});
