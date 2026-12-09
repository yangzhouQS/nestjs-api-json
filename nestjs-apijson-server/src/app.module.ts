import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import configuration, { databaseConfig, jwtConfig, cacheConfig } from './config/configuration';
import { DatabaseModule } from './modules/database/database.module';
import { CacheModule } from './modules/cache/cache.module';
import { MetadataModule } from './modules/metadata/metadata.module';
import { APIJSONModule } from './modules/apijson/apijson.module';
import { AdvancedModule } from './modules/advanced/advanced.module';
import { APIJSONController } from './controllers/apijson.controller';
import { HealthController } from './controllers/health.controller';
import { APIJSONExceptionFilter } from './common/filters/apijson-exception.filter';

/**
 * 应用主模块：官方对齐后的模块树
 * 双轨旧模块（parser/builder/executor/verifier/permission）已由 core + apijson + metadata 替代
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration, databaseConfig, jwtConfig, cacheConfig],
    }),
    JwtModule.registerAsync({
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('jwt.secret'),
        signOptions: {
          expiresIn: config.get<string>('jwt.expiresIn') as any,
          issuer: config.get<string>('jwt.issuer'),
          audience: config.get<string>('jwt.audience'),
        },
      }),
      inject: [ConfigService],
      global: true,
    }),
    DatabaseModule,
    CacheModule,
    MetadataModule,
    APIJSONModule,
    AdvancedModule,
  ],
  controllers: [APIJSONController, HealthController],
  providers: [APIJSONExceptionFilter],
})
export class AppModule {}
