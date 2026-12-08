import type { Config } from 'tailwindcss';
import sakuraPayTailwindPreset from '../../packages/ui/src/tailwind-preset';

const config: Config = {
  presets: [sakuraPayTailwindPreset],
  content: [
    './src/**/*.{ts,tsx}',
    '../../packages/ui/src/**/*.{ts,tsx}',
  ],
  plugins: [],
};

export default config;
