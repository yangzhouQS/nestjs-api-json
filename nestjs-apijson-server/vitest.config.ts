import { defineConfig } from 'vitest/config';
import { resolve } from 'path';
import swc from 'unplugin-swc';

export default defineConfig({
  // SWC 提供 emitDecoratorMetadata（esbuild 不支持），NestJS 构造器注入依赖此元数据
  plugins: [swc.vite({ tsconfigFile: resolve(__dirname, 'tsconfig.json') })],
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    // MySQL 集成测试需要真实数据库，改由 npm run test:mysql 显式运行
    exclude: ['node_modules', 'dist', '.idea', '.git', '.cache', 'coverage', 'src/test/mysql/**'],
    testTimeout: 10000,
    hookTimeout: 10000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      exclude: [
        'node_modules/',
        'dist/',
        '**/*.d.ts',
        '**/*.spec.ts',
        '**/*.test.ts',
        '**/index.ts',
        '**/main.ts',
      ],
    },
    reporters: ['default'],
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
    },
  },
});
