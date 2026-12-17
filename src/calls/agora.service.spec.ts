import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CallStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AgoraService } from './agora.service';

describe('AgoraService', () => {
  let service: AgoraService;
  let prismaMock: { call: { findUnique: jest.Mock } };
  const origAppId = process.env.AGORA_APP_ID;
  const origCert = process.env.AGORA_APP_CERTIFICATE;

  beforeEach(() => {
    process.env.AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
    process.env.AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';
    prismaMock = { call: { findUnique: jest.fn() } };
    service = new AgoraService(prismaMock as unknown as PrismaService);
  });

  afterAll(() => {
    process.env.AGORA_APP_ID = origAppId;
    process.env.AGORA_APP_CERTIFICATE = origCert;
  });

  it('generates a valid RTC token for an ACCEPTED call participant', async () => {
    prismaMock.call.findUnique.mockResolvedValue({
      id: 'c1',
      callerId: 'u1',
      receiverId: 'u2',
      channelName: 'call_c1',
      status: CallStatus.ACCEPTED,
    });

    const result = await service.generateTokenForCall('c1', 'u1');
    expect(result.appId).toBe(process.env.AGORA_APP_ID);
    expect(result.channelName).toBe('call_c1');
    expect(result.token).toBeTruthy();
    expect(result.uid).toBeGreaterThan(0);
    expect(result.role).toBe('publisher');
  });

  it('throws NotFoundException when call does not exist', async () => {
    prismaMock.call.findUnique.mockResolvedValue(null);
    await expect(service.generateTokenForCall('missing', 'u1')).rejects.toThrow(NotFoundException);
  });

  it('throws ForbiddenException when requester is not a participant', async () => {
    prismaMock.call.findUnique.mockResolvedValue({
      id: 'c1',
      callerId: 'u1',
      receiverId: 'u2',
      channelName: 'call_c1',
      status: CallStatus.ACCEPTED,
    });
    await expect(service.generateTokenForCall('c1', 'u3')).rejects.toThrow(ForbiddenException);
  });

  it('throws ConflictException when call is not ACCEPTED', async () => {
    prismaMock.call.findUnique.mockResolvedValue({
      id: 'c1',
      callerId: 'u1',
      receiverId: 'u2',
      channelName: 'call_c1',
      status: CallStatus.ENDED,
    });
    await expect(service.generateTokenForCall('c1', 'u1')).rejects.toThrow(ConflictException);
  });
});
