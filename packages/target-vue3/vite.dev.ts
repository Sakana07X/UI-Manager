import vue from '@vitejs/plugin-vue'
import {defineConfig} from 'vite'
import {uiManager} from './dist/plugin.js'

export default defineConfig({plugins:[vue(),uiManager()], server:{host:'127.0.0.1'}})
