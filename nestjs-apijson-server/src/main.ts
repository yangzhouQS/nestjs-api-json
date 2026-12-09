import { NestFactory, Reflector } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import compression from 'compression';
import { AppModule } from './app.module';
import { APIJSONExceptionFilter } from './common/filters/apijson-exception.filter';
import process from 'node:process';

/**
 * 应用启动：全局前缀默认为空（对齐官方端点 /get /post ...）
 * 可通过 GLOBAL_PREFIX 环境变量配置前缀
 */
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const reflector = app.get(Reflector);

  app.enableCors({
    origin: true,
    credentials: true,
  });

  app.use(compression());
  app.use(helmet());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: false,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  app.useGlobalFilters(new APIJSONExceptionFilter());

  const globalPrefix = process.env.GLOBAL_PREFIX ?? '';
  if (globalPrefix) {
    app.setGlobalPrefix(globalPrefix);
  }

  const config = new DocumentBuilder()
    .setTitle('APIJSON Server API')
    .setDescription('基于 NestJS 的 APIJSON 官方对齐实现（/get /head /gets /heads /post /put /delete /crud）')
    .setVersion('2.0.0')
    .addTag('apijson', 'APIJSON 官方端点')
    .addBearerAuth()
    .build();

  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, documentFactory);

  const port = process.env.PORT || 3000;
  await app.listen(port, () => {
    console.log(`APIJSON server: http://127.0.0.1:${port}`);
  });

  console.log(`📚 API documentation: http://localhost:${port}/docs`);
}

bootstrap();
