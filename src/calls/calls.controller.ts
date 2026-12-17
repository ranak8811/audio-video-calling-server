import { Controller, Header, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { AgoraService, AgoraTokenResult } from './agora.service';

@Controller('calls')
@UseGuards(JwtAuthGuard)
export class CallsController {
  constructor(private readonly agoraService: AgoraService) {}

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
