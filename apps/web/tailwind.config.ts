import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef6ff',
          100: '#d9ecff',
          500: '#3b82f6',
          600: '#2563eb',
          700: '#1d4ed8',
        },
        surface: {
          DEFAULT: '#0f172a',
          card: '#1e293b',
          hover: '#273549',
        },
      },
      boxShadow: {
        glow: '0 0 24px rgba(59, 130, 246, 0.25)',
      },
    },
  },
  plugins: [],
} satisfies Config;
