import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    // Shared code takes these from here: the repository's own packages may not be installed.
    dedupe: ['tweetnacl', '@iconify-icons/simple-icons', '@iconify-icons/vscode-icons'],
    alias: {
      zod: at('./node_modules/zod'),
      '@frink/shared': at('../src/shared'),
    },
  },
  test: {
    maxWorkers: 1,
    projects: [
      {
        extends: true,
        test: {
          name: 'rules',
          include: ['src/**/*.test.ts', 'modules/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        // Tests that show a part of the screen draw it as the app's browser build does.
        extends: true,
        define: { __DEV__: 'false', 'process.env.EXPO_OS': '"web"' },
        resolve: {
          mainFields: ['browser', 'module', 'main'],
          extensions: ['.web.tsx', '.web.ts', '.web.js', '.tsx', '.ts', '.js', '.mjs', '.json'],
          alias: [
            { find: /^react-native$/, replacement: at('./node_modules/react-native-web') },
            // The full package also sets up Metro's reloading, which a test has none of.
            { find: /^expo$/, replacement: at('./node_modules/expo-modules-core') },
          ],
        },
        test: {
          name: 'screens',
          include: ['src/**/*.test.tsx'],
          environment: 'happy-dom',
          server: { deps: { inline: [/react-native/, /expo/, /@react-navigation/] } },
          deps: {
            optimizer: {
              client: {
                enabled: true,
                // Thousands of small files, read as one.
                include: ['lucide-react-native'],
                exclude: ['react-native-svg', 'react-native'],
              },
            },
          },
        },
      },
    ],
  },
});
