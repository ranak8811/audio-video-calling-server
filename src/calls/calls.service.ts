import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Call, CallStatus, CallType } from '@prisma/client';
import * as crypto from 'crypto';
import { PresenceService } from '../presence/presence.service';
import { PrismaService } from '../prisma/prisma.service';

export interface CallParticipantSummary {
  id: string;
  name: string;
  email: string;
}

export type CallWithCaller = Call & { caller: CallParticipantSummary };

export type ServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

export interface CallHistoryItem {
  id: string;
  peer: CallParticipantSummary;
  callType: CallType;
  status: CallStatus;
  direction: 'CALLER' | 'RECIPIENT';
  startedAt: Date;
  acceptedAt: Date | null;
  endedAt: Date | null;
  duration: number;
}

export interface CallHistoryResult {
  items: CallHistoryItem[];
  total: number;
  page: number;
  limit: number;
}

@Injectable()
export class CallsService implements OnModuleDestroy {
  private readonly ringTimers = new Map<string, NodeJS.Timeout>();
  private readonly disconnectTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly presenceService: PresenceService,
  ) {}

  onModuleDestroy(): void {
    for (const timer of this.ringTimers.values()) {
      clearTimeout(timer);
    }
    this.ringTimers.clear();

    for (const timer of this.disconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.disconnectTimers.clear();
  }

  async initiateCall(
    callerId: string,
    receiverId: string,
    callType: CallType,
    onMissed: (call: Call) => void,
  ): Promise<ServiceResult<CallWithCaller>> {
    if (!receiverId || (callType !== 'AUDIO' && callType !== 'VIDEO')) {
      return { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid receiverId or callType' };
    }

    if (callerId === receiverId) {
      return {
        ok: false,
        code: 'SELF_CALL_NOT_ALLOWED',
        message: 'You cannot initiate a call to yourself',
      };
    }

    const receiver = await this.prisma.user.findUnique({
      where: { id: receiverId },
      select: { id: true },
    });
    if (!receiver) {
      return { ok: false, code: 'RECIPIENT_NOT_FOUND', message: 'Recipient user does not exist' };
    }

    if (!this.presenceService.isOnline(receiverId)) {
      return {
        ok: false,
        code: 'RECIPIENT_OFFLINE',
        message: 'Recipient is currently offline',
      };
    }

    const activeCalls = await this.prisma.call.findMany({
      where: {
        status: { in: [CallStatus.RINGING, CallStatus.ACCEPTED] },
        OR: [
          { callerId },
          { receiverId: callerId },
          { callerId: receiverId },
          { receiverId },
        ],
      },
      select: { callerId: true, receiverId: true },
    });

    if (activeCalls.some((c) => c.callerId === callerId || c.receiverId === callerId)) {
      return { ok: false, code: 'CALLER_BUSY', message: 'You are already in another call' };
    }

    if (activeCalls.some((c) => c.callerId === receiverId || c.receiverId === receiverId)) {
      return { ok: false, code: 'RECIPIENT_BUSY', message: 'Recipient is currently in another call' };
    }

    const channelName = `call_${crypto.randomUUID()}`;
    const call = await this.prisma.call.create({
      data: {
        callerId,
        receiverId,
        channelName,
        callType,
        status: CallStatus.RINGING,
      },
      include: {
        caller: { select: { id: true, name: true, email: true } },
      },
    });

    const timeoutMs = Number(process.env.CALL_RING_TIMEOUT_MS ?? 30_000);
    const timer = setTimeout(() => {
      void this.handleRingTimeout(call.id, onMissed);
    }, timeoutMs);
    this.ringTimers.set(call.id, timer);

    return { ok: true, data: call };
  }

  async acceptCall(userId: string, callId: string): Promise<ServiceResult<Call>> {
    const call = await this.prisma.call.findUnique({ where: { id: callId } });
    if (!call) {
      return { ok: false, code: 'CALL_NOT_FOUND', message: 'Call session not found' };
    }

    if (call.receiverId !== userId) {
      return { ok: false, code: 'FORBIDDEN', message: 'Only the recipient can accept this call' };
    }

    if (call.status !== CallStatus.RINGING) {
      return {
        ok: false,
        code: 'INVALID_STATE_TRANSITION',
        message: `Cannot accept call in status ${call.status}`,
      };
    }

    this.clearRingTimer(callId);
    const acceptedAt = new Date();

    const updated = await this.prisma.call.updateMany({
      where: { id: callId, status: CallStatus.RINGING },
      data: { status: CallStatus.ACCEPTED, acceptedAt },
    });

    if (updated.count === 0) {
      return {
        ok: false,
        code: 'INVALID_STATE_TRANSITION',
        message: 'Call is no longer ringing',
      };
    }

    return {
      ok: true,
      data: { ...call, status: CallStatus.ACCEPTED, acceptedAt },
    };
  }

  async rejectCall(userId: string, callId: string): Promise<ServiceResult<Call>> {
    const call = await this.prisma.call.findUnique({ where: { id: callId } });
    if (!call) {
      return { ok: false, code: 'CALL_NOT_FOUND', message: 'Call session not found' };
    }

    if (call.receiverId !== userId) {
      return { ok: false, code: 'FORBIDDEN', message: 'Only the recipient can reject this call' };
    }

    if (call.status !== CallStatus.RINGING) {
      return {
        ok: false,
        code: 'INVALID_STATE_TRANSITION',
        message: `Cannot reject call in status ${call.status}`,
      };
    }

    this.clearRingTimer(callId);
    const endedAt = new Date();

    const updated = await this.prisma.call.updateMany({
      where: { id: callId, status: CallStatus.RINGING },
      data: { status: CallStatus.REJECTED, endedAt, duration: 0 },
    });

    if (updated.count === 0) {
      return {
        ok: false,
        code: 'INVALID_STATE_TRANSITION',
        message: 'Call is no longer ringing',
      };
    }

    return {
      ok: true,
      data: { ...call, status: CallStatus.REJECTED, endedAt, duration: 0 },
    };
  }

  async endCall(userId: string, callId: string): Promise<ServiceResult<Call>> {
    const call = await this.prisma.call.findUnique({ where: { id: callId } });
    if (!call) {
      return { ok: false, code: 'CALL_NOT_FOUND', message: 'Call session not found' };
    }

    if (call.callerId !== userId && call.receiverId !== userId) {
      return {
        ok: false,
        code: 'FORBIDDEN',
        message: 'Only call participants can end this call',
      };
    }

    if (call.status !== CallStatus.RINGING && call.status !== CallStatus.ACCEPTED) {
      return {
        ok: false,
        code: 'INVALID_STATE_TRANSITION',
        message: `Cannot end call in status ${call.status}`,
      };
    }

    this.clearRingTimer(callId);
    const endedAt = new Date();
    const duration =
      call.status === CallStatus.ACCEPTED && call.acceptedAt
        ? Math.max(0, Math.floor((endedAt.getTime() - call.acceptedAt.getTime()) / 1000))
        : 0;

    const updated = await this.prisma.call.updateMany({
      where: {
        id: callId,
        status: { in: [CallStatus.RINGING, CallStatus.ACCEPTED] },
      },
      data: { status: CallStatus.ENDED, endedAt, duration },
    });

    if (updated.count === 0) {
      return {
        ok: false,
        code: 'INVALID_STATE_TRANSITION',
        message: 'Call has already ended',
      };
    }

    return {
      ok: true,
      data: { ...call, status: CallStatus.ENDED, endedAt, duration },
    };
  }

  scheduleOfflineGrace(userId: string, onAutoEnded: (call: Call) => void): void {
    this.cancelOfflineGrace(userId);
    const graceMs = Number(process.env.CALL_DISCONNECT_GRACE_MS ?? 5_000);

    const timer = setTimeout(() => {
      void this.finalizeOfflineCall(userId, onAutoEnded);
    }, graceMs);
    this.disconnectTimers.set(userId, timer);
  }

  cancelOfflineGrace(userId: string): void {
    const existing = this.disconnectTimers.get(userId);
    if (existing) {
      clearTimeout(existing);
      this.disconnectTimers.delete(userId);
    }
  }

  async getCallHistory(userId: string, rawPage = 1, rawLimit = 20): Promise<CallHistoryResult> {
    const page = Math.max(1, Math.floor(rawPage) || 1);
    const limit = Math.min(50, Math.max(1, Math.floor(rawLimit) || 20));
    const skip = (page - 1) * limit;

    const where = {
      OR: [{ callerId: userId }, { receiverId: userId }],
    };

    const [calls, total] = await Promise.all([
      this.prisma.call.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          caller: { select: { id: true, name: true, email: true } },
          receiver: { select: { id: true, name: true, email: true } },
        },
      }),
      this.prisma.call.count({ where }),
    ]);

    const items: CallHistoryItem[] = calls.map((call) => {
      const isCaller = call.callerId === userId;
      return {
        id: call.id,
        peer: isCaller ? call.receiver : call.caller,
        callType: call.callType,
        status: call.status,
        direction: isCaller ? 'CALLER' : 'RECIPIENT',
        startedAt: call.startedAt,
        acceptedAt: call.acceptedAt,
        endedAt: call.endedAt,
        duration: call.duration,
      };
    });

    return { items, total, page, limit };
  }

  private async handleRingTimeout(callId: string, onMissed: (call: Call) => void): Promise<void> {
    this.ringTimers.delete(callId);
    const endedAt = new Date();

    const updated = await this.prisma.call.updateMany({
      where: { id: callId, status: CallStatus.RINGING },
      data: { status: CallStatus.MISSED, endedAt, duration: 0 },
    });

    if (updated.count > 0) {
      const call = await this.prisma.call.findUnique({ where: { id: callId } });
      if (call) {
        onMissed(call);
      }
    }
  }

  private async finalizeOfflineCall(
    userId: string,
    onAutoEnded: (call: Call) => void,
  ): Promise<void> {
    this.disconnectTimers.delete(userId);
    if (this.presenceService.isOnline(userId)) {
      return;
    }

    const activeCall = await this.prisma.call.findFirst({
      where: {
        status: { in: [CallStatus.RINGING, CallStatus.ACCEPTED] },
        OR: [{ callerId: userId }, { receiverId: userId }],
      },
    });

    if (!activeCall) return;

    const result = await this.endCall(userId, activeCall.id);
    if (result.ok) {
      onAutoEnded(result.data);
    }
  }

  private clearRingTimer(callId: string): void {
    const timer = this.ringTimers.get(callId);
    if (timer) {
      clearTimeout(timer);
      this.ringTimers.delete(callId);
    }
  }
}
