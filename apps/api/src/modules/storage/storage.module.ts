import { Module, Global } from '@nestjs/common';
import { StorageService } from './storage.service';
import { PrivateStorageService } from './private-storage.service';

@Global()
@Module({
  providers: [StorageService, PrivateStorageService],
  exports: [StorageService, PrivateStorageService],
})
export class StorageModule {}
