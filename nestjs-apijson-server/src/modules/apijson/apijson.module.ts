import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { CacheModule } from '../cache/cache.module';
import { MetadataModule } from '../metadata/metadata.module';
import { APIJSONService } from './apijson.service';

@Module({
  imports: [DatabaseModule, CacheModule, MetadataModule],
  providers: [APIJSONService],
  exports: [APIJSONService],
})
export class APIJSONModule {}
