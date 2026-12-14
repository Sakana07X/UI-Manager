import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'

// Production deliberately has no UI-Manager dependency or preview plugin.
export default defineConfig({plugins:[vue()],base:'./'})
