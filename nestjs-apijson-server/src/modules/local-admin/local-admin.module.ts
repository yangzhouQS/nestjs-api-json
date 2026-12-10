import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { CacheModule } from '../cache/cache.module';
import { MetadataModule } from '../metadata/metadata.module';
import { LocalAdminService } from './local-admin.service';

/**
 * 本地管理通道模块：始终注册（测试可直接从容器取用），
 * 是否对外暴露由 createServer 按 LOCAL_ADMIN 运行时决定
 */
@Module({
  imports: [DatabaseModule, CacheModule, MetadataModule],
  providers: [LocalAdminService],
  exports: [LocalAdminService],
})
export class LocalAdminModule {}
