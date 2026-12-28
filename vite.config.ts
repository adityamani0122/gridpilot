import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    exclude: ['@duckdb/duckdb-wasm'],
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'duckdb-vendor',
              test: /node_modules[\\/](@duckdb|apache-arrow)/,
              priority: 25,
            },
            {
              name: 'xlsx-vendor',
              test: /node_modules[\\/]xlsx/,
              priority: 22,
            },
            {
              name: 'charts-vendor',
              test: /node_modules[\\/](recharts|d3-|victory-vendor)/,
              priority: 20,
            },
            {
              name: 'motion-vendor',
              test: /node_modules[\\/](framer-motion|motion-)/,
              priority: 15,
            },
            {
              name: 'table-vendor',
              test: /node_modules[\\/]@tanstack/,
              priority: 12,
            },
            {
              name: 'react-vendor',
              test: /node_modules[\\/](react|react-dom|scheduler|zustand|zod)/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
})
