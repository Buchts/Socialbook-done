import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api/feed': 'http://127.0.0.1:5000',
      '/api/shelf': 'http://127.0.0.1:5000',
      '/api/recommendations': 'http://127.0.0.1:5000',
      '/api/reviews': 'http://127.0.0.1:5000',
      '/api/books': 'http://127.0.0.1:5000',
      '/api/comments': 'http://127.0.0.1:5000',
      '/api/imports': 'http://127.0.0.1:5000',
      '/api/health': 'http://127.0.0.1:5000',

      '/api/signup': 'http://127.0.0.1:5001',
      '/api/login': 'http://127.0.0.1:5001',
      '/api/profile': 'http://127.0.0.1:5001',
      '/api/users': 'http://127.0.0.1:5001',
      '/api/admin': 'http://127.0.0.1:5001',

      '/api/friends': 'http://127.0.0.1:5002',
      '/api/social': 'http://127.0.0.1:5002',
      '/api/booklists': 'http://127.0.0.1:5003',
      '/api/notifications': 'http://127.0.0.1:5004',
    },
  },
});
