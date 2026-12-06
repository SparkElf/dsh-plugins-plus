import type { UserConfig } from 'tsdown'

const config: UserConfig = {
  entry: {
    bin: 'src/bin.ts',
  },
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  deps: {
    neverBundle: [
      'yaml',
    ],
  },
}

export default config
