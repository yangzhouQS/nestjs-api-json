import { createServer } from './bootstrap/create-server';

/**
 * 应用启动：全局前缀默认为空（对齐官方端点 /get /post ...）
 * 可通过 GLOBAL_PREFIX 环境变量配置前缀；启动流水线见 bootstrap/create-server.ts
 */
async function bootstrap() {
  const server = await createServer();
  console.log(`APIJSON server: http://127.0.0.1:${server.port}`);
  console.log(`📚 API documentation: http://localhost:${server.port}/docs`);
}

bootstrap();
