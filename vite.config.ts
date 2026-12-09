import { defineConfig } from 'vite';
import { randomUUID } from 'node:crypto';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig(({ command }) => {
  const version = command === 'build' ? randomUUID() : 'development';
  return {
    define: { __MJV_BUILD_VERSION__: JSON.stringify(version) },
    plugins: [react(), {
      name: 'mjv-build-version',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'mjv-build-version.json', source: JSON.stringify({ version }) });
      },
    }],
  };
});
