import { defineConfig } from 'tsdown'

/**
 * Emit the loader artifact: a CommonJS body wrapped in the
 * `window.__ModuleLoader__.load({ id, factory })` call the Web client expects.
 * React stays external because the shell seeds it in the module table.
 */
export default defineConfig({
  entry: { client: 'src/client/index.tsx' },
  outDir: 'lib',
  format: ['cjs'],
  platform: 'browser',
  target: 'es2022',
  dts: false,
  clean: false,
  deps: { neverBundle: ['react', 'react/jsx-runtime'] },
  outputOptions: {
    banner: 'window.__ModuleLoader__.load({id:`dsh-google-ai-ultra`,factory:require=>{var module={exports:{}};var exports=module.exports;',
    footer: 'return module.exports}})',
  },
  outExtensions: () => ({ js: '.js' }),
})
