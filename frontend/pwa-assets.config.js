import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config'

// The padded icons (Android maskable, iOS home screen) are filled with the
// icon's own dark background, not white, so the corners never show a frame.
const background = '#1a1a2e'

export default defineConfig({
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, resizeOptions: { background } },
    apple: { ...minimal2023Preset.apple, resizeOptions: { background } },
  },
  images: ['public/icons/source.svg'],
})
