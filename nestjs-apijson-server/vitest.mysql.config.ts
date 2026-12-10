import { resolve } from 'path';
import { defineConfig } from 'vitest/config';
import swc from 'unplugin-swc';

// MySQL 集成测试专用配置：不并入默认的 vitest run，通过 npm run test:mysql 显式运行。
// 需要环境变量 APIJSON_TEST_MYSQL_PORT（以及可选的 APIJSON_TEST_MYSQL_HOST / _USER / _PASSWORD）指向一个可读写的 MySQL。
export default defineConfig({
  plugins: [swc.vite({ tsconfigFile: resolve(__dirname, 'tsconfig.json') })],
  test: {
    globals: true,
    environment: 'node',
    include: [
      'src/test/mysql/**/*.spec.ts',
      // 这三份接口用例通过 createSqliteTestApp 建应用，在 MySQL 配置下会自动切到 MySQL 镜像模式
      'src/test/apijson/read-endpoints.spec.ts',
      'src/test/apijson/write-endpoints.spec.ts',
      'src/test/apijson/access-and-http.spec.ts',
    ],
    testTimeout: 60000,
    hookTimeout: 120000,
    fileParallelism: false,
    reporters: ['default'],
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
    },
  },
});
