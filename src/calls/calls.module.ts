import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CallsService } from './calls.service';

@Module({
  imports: [AuthModule],
  providers: [CallsService],
  exports: [CallsService],
})
export class CallsModule {}
