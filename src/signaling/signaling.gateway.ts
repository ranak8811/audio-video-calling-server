import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Call, CallType } from '@prisma/client';
import { Server, Socket } from 'socket.io';
import { CallsService } from '../calls/calls.service';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PresenceService } from '../presence/presence.service';

interface JwtPayload {
  sub: string;
  email: string;
  name: string;
}

@WebSocketGateway({
  cors: {
    origin: process.env.FRONTEND_URL ?? 'http://localhost:3000',
    credentials: true,
  },
})
export class SignalingGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(SignalingGateway.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly presenceService: PresenceService,
    private readonly callsService: CallsService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const token = this.extractToken(client);
    if (!token) {
      client.disconnect(true);
      return;
    }

    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret: process.env.JWT_ACCESS_SECRET,
      });

      const user: AuthenticatedUser = {
        id: payload.sub,
        email: payload.email,
        name: payload.name,
      };
      client.data.user = user;

      await client.join(`user:${user.id}`);
      this.callsService.cancelOfflineGrace(user.id);

      const { becameOnline } = this.presenceService.addConnection(user.id, client.id);
      if (becameOnline) {
        this.server.emit('presence:update', { userId: user.id, isOnline: true });
      }
    } catch {
      this.logger.warn(`Rejected unauthenticated socket ${client.id}`);
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    const user = client.data.user as AuthenticatedUser | undefined;
    if (!user) return;

    const { becameOffline } = this.presenceService.removeConnection(user.id, client.id);
    if (becameOffline) {
      this.server.emit('presence:update', { userId: user.id, isOnline: false });
      this.callsService.scheduleOfflineGrace(user.id, (endedCall) => {
        this.emitCallEnded(endedCall, user.id);
      });
    }
  }

  @SubscribeMessage('call:initiate')
  async handleInitiate(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { receiverId: string; callType: CallType },
  ) {
    const user = client.data.user as AuthenticatedUser | undefined;
    if (!user) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Not authenticated' };
    }

    const result = await this.callsService.initiateCall(
      user.id,
      payload?.receiverId,
      payload?.callType,
      (missedCall) => this.emitCallMissed(missedCall),
    );

    if (!result.ok) {
      return result;
    }

    const call = result.data;
    this.server.to(`user:${call.receiverId}`).emit('call:incoming', {
      callId: call.id,
      caller: call.caller,
      callType: call.callType,
      channelName: call.channelName,
      startedAt: call.startedAt,
    });

    this.server.to(`user:${call.callerId}`).emit('call:ringing', {
      callId: call.id,
      receiverId: call.receiverId,
      callType: call.callType,
      channelName: call.channelName,
      status: call.status,
    });

    return {
      ok: true,
      callId: call.id,
      channelName: call.channelName,
    };
  }

  @SubscribeMessage('call:accept')
  async handleAccept(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { callId: string },
  ) {
    const user = client.data.user as AuthenticatedUser | undefined;
    if (!user) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Not authenticated' };
    }

    const result = await this.callsService.acceptCall(user.id, payload?.callId);
    if (!result.ok) {
      return result;
    }

    const call = result.data;
    const eventPayload = {
      callId: call.id,
      status: 'ACCEPTED' as const,
      acceptedAt: call.acceptedAt,
      channelName: call.channelName,
    };

    this.server.to(`user:${call.callerId}`).to(`user:${call.receiverId}`).emit('call:accepted', eventPayload);

    return { ok: true, callId: call.id, status: 'ACCEPTED' };
  }

  @SubscribeMessage('call:reject')
  async handleReject(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { callId: string },
  ) {
    const user = client.data.user as AuthenticatedUser | undefined;
    if (!user) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Not authenticated' };
    }

    const result = await this.callsService.rejectCall(user.id, payload?.callId);
    if (!result.ok) {
      return result;
    }

    const call = result.data;
    this.server.to(`user:${call.callerId}`).to(`user:${call.receiverId}`).emit('call:rejected', {
      callId: call.id,
      status: 'REJECTED',
      endedAt: call.endedAt,
    });

    return { ok: true, callId: call.id, status: 'REJECTED' };
  }

  @SubscribeMessage('call:end')
  async handleEnd(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { callId: string },
  ) {
    const user = client.data.user as AuthenticatedUser | undefined;
    if (!user) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Not authenticated' };
    }

    const result = await this.callsService.endCall(user.id, payload?.callId);
    if (!result.ok) {
      return result;
    }

    this.emitCallEnded(result.data, user.id);

    return {
      ok: true,
      callId: result.data.id,
      status: 'ENDED',
      duration: result.data.duration,
    };
  }

  private emitCallEnded(call: Call, endedBy: string): void {
    this.server.to(`user:${call.callerId}`).to(`user:${call.receiverId}`).emit('call:ended', {
      callId: call.id,
      status: 'ENDED',
      endedAt: call.endedAt,
      duration: call.duration,
      endedBy,
    });
  }

  private emitCallMissed(call: Call): void {
    this.server.to(`user:${call.callerId}`).to(`user:${call.receiverId}`).emit('call:missed', {
      callId: call.id,
      status: 'MISSED',
      endedAt: call.endedAt,
    });
  }

  private extractToken(client: Socket): string | null {
    const authToken = client.handshake.auth?.token;
    if (typeof authToken === 'string' && authToken.trim()) {
      return authToken.trim();
    }

    const header = client.handshake.headers?.authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      return header.slice(7).trim();
    }

    return null;
  }
}
