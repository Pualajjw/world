import { join } from 'node:path'
import { packagePlugin } from '../../project-tree/package-plugin.mjs'
await import('./build.mjs')
await packagePlugin(import.meta.dirname, { output: join(import.meta.dirname, 'dist'), platform: 'universal' })
