import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { MetadataService } from './metadata.service';
import { AccessVerifierService } from './access-verifier.service';

@Module({
  imports: [DatabaseModule],
  providers: [MetadataService, AccessVerifierService],
  exports: [MetadataService, AccessVerifierService],
})
export class MetadataModule {}
