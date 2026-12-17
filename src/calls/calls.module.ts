import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AgoraService } from './agora.service';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';

@Module({
  imports: [AuthModule],
  controllers: [CallsController],
  providers: [CallsService, AgoraService],
  exports: [CallsService],
})
export class CallsModule {}
