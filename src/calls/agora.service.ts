import {
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { CallStatus } from '@prisma/client';
import { RtcRole, RtcTokenBuilder } from 'agora-token';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

export interface AgoraTokenResult {
  appId: string;
  channelName: string;
  token: string;
  uid: number;
  role: 'publisher';
  expiresAt: number;
}

@Injectable()
export class AgoraService {
  constructor(private readonly prisma: PrismaService) {}

  async generateTokenForCall(callId: string, userId: string): Promise<AgoraTokenResult> {
    const call = await this.prisma.call.findUnique({ where: { id: callId } });
    if (!call) {
      throw new NotFoundException({
        code: 'CALL_NOT_FOUND',
        message: 'Call session not found',
      });
    }

    if (call.callerId !== userId && call.receiverId !== userId) {
      throw new ForbiddenException({
        code: 'NOT_CALL_PARTICIPANT',
        message: 'You are not a participant of this call',
      });
    }

    if (call.status !== CallStatus.ACCEPTED) {
      throw new ConflictException({
        code: 'CALL_NOT_ACTIVE',
        message: `Cannot issue Agora token for call in status ${call.status}`,
      });
    }

    const appId = process.env.AGORA_APP_ID;
    const appCertificate = process.env.AGORA_APP_CERTIFICATE;
    if (!appId || !appCertificate) {
      throw new InternalServerErrorException({
        code: 'AGORA_NOT_CONFIGURED',
        message: 'Agora credentials are not configured on the server',
      });
    }

    const uid = this.deriveNumericUid(userId);
    const expirationTimeInSeconds = 3600;
    const currentTimestamp = Math.floor(Date.now() / 1000);
    const privilegeExpiredTs = currentTimestamp + expirationTimeInSeconds;

    const token = RtcTokenBuilder.buildTokenWithUid(
      appId,
      appCertificate,
      call.channelName,
      uid,
      RtcRole.PUBLISHER,
      privilegeExpiredTs,
      privilegeExpiredTs,
    );

    return {
      appId,
      channelName: call.channelName,
      token,
      uid,
      role: 'publisher',
      expiresAt: privilegeExpiredTs,
    };
  }

  deriveNumericUid(userId: string): number {
    const hash = crypto.createHash('sha256').update(userId).digest();
    // Positive 31-bit integer (1 .. 2^31 - 1)
    const raw = hash.readUInt32BE(0) & 0x7fffffff;
    return raw === 0 ? 1 : raw;
  }
}
