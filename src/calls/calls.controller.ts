import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { AgoraService, AgoraTokenResult } from './agora.service';
import { CallHistoryResult, CallsService } from './calls.service';

@Controller('calls')
@UseGuards(JwtAuthGuard)
export class CallsController {
  constructor(
    private readonly agoraService: AgoraService,
    private readonly callsService: CallsService,
  ) {}

  @Get('history')
  async getHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<CallHistoryResult> {
    return this.callsService.getCallHistory(
      user.id,
      page ? Number(page) : 1,
      limit ? Number(limit) : 20,
    );
  }

  @Post(':id/agora-token')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async getAgoraToken(
    @Param('id', new ParseUUIDPipe()) callId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AgoraTokenResult> {
    return this.agoraService.generateTokenForCall(callId, user.id);
  }
}
