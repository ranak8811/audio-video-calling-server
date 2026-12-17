import { CallStatus, CallType } from '@prisma/client';
import { PresenceService } from '../presence/presence.service';
import { PrismaService } from '../prisma/prisma.service';
import { CallsService } from './calls.service';

describe('CallsService', () => {
  let service: CallsService;
  let prismaMock: {
    user: { findUnique: jest.Mock };
    call: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      updateMany: jest.Mock;
    };
  };
  let presenceMock: { isOnline: jest.Mock };

  beforeEach(() => {
    prismaMock = {
      user: { findUnique: jest.fn() },
      call: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    presenceMock = { isOnline: jest.fn() };
    service = new CallsService(
      prismaMock as unknown as PrismaService,
      presenceMock as unknown as PresenceService,
    );
  });

  afterEach(() => {
    service.onModuleDestroy();
  });

  it('rejects self-calling', async () => {
    const res = await service.initiateCall('u1', 'u1', CallType.AUDIO, jest.fn());
    expect(res).toEqual({
      ok: false,
      code: 'SELF_CALL_NOT_ALLOWED',
      message: 'You cannot initiate a call to yourself',
    });
  });

  it('rejects calling an offline user without creating a DB call', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: 'u2' });
    presenceMock.isOnline.mockReturnValue(false);

    const res = await service.initiateCall('u1', 'u2', CallType.VIDEO, jest.fn());
    expect(res).toEqual({
      ok: false,
      code: 'RECIPIENT_OFFLINE',
      message: 'Recipient is currently offline',
    });
    expect(prismaMock.call.create).not.toHaveBeenCalled();
  });

  it('accepts a ringing call and rejects non-recipient accept', async () => {
    prismaMock.call.findUnique.mockResolvedValue({
      id: 'c1',
      callerId: 'u1',
      receiverId: 'u2',
      status: CallStatus.RINGING,
    });
    prismaMock.call.updateMany.mockResolvedValue({ count: 1 });

    const forbidden = await service.acceptCall('u1', 'c1');
    expect(forbidden.ok).toBe(false);
    if (!forbidden.ok) expect(forbidden.code).toBe('FORBIDDEN');

    const accepted = await service.acceptCall('u2', 'c1');
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.data.status).toBe(CallStatus.ACCEPTED);
  });

  it('prevents non-participant from ending a call and computes duration on end', async () => {
    const acceptedAt = new Date(Date.now() - 5000);
    prismaMock.call.findUnique.mockResolvedValue({
      id: 'c1',
      callerId: 'u1',
      receiverId: 'u2',
      status: CallStatus.ACCEPTED,
      acceptedAt,
    });
    prismaMock.call.updateMany.mockResolvedValue({ count: 1 });

    const forbidden = await service.endCall('u3', 'c1');
    expect(forbidden.ok).toBe(false);
    if (!forbidden.ok) expect(forbidden.code).toBe('FORBIDDEN');

    const ended = await service.endCall('u1', 'c1');
    expect(ended.ok).toBe(true);
    if (ended.ok) {
      expect(ended.data.status).toBe(CallStatus.ENDED);
      expect(ended.data.duration).toBeGreaterThanOrEqual(4);
    }
  });

  it('clamps limit and maps direction and peer in getCallHistory', async () => {
    prismaMock.call.findMany.mockResolvedValue([
      {
        id: 'c1',
        callerId: 'u1',
        receiverId: 'u2',
        callType: CallType.VIDEO,
        status: CallStatus.ENDED,
        startedAt: new Date('2026-12-17T00:00:00Z'),
        acceptedAt: new Date('2026-12-17T00:00:02Z'),
        endedAt: new Date('2026-12-17T00:01:02Z'),
        duration: 60,
        caller: { id: 'u1', name: 'One', email: 'one@example.com' },
        receiver: { id: 'u2', name: 'Two', email: 'two@example.com' },
      },
    ]);
    prismaMock.call.count.mockResolvedValue(1);

    const res = await service.getCallHistory('u1', 1, 999);
    expect(res.limit).toBe(50);
    expect(res.total).toBe(1);
    expect(res.items[0].direction).toBe('CALLER');
    expect(res.items[0].peer.id).toBe('u2');
  });
});
