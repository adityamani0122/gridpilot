import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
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
