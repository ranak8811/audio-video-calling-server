import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { io, Socket } from 'socket.io-client';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Call Signaling & State Machine (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    process.env.CALL_RING_TIMEOUT_MS = '200';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0);

    const address = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    delete process.env.CALL_RING_TIMEOUT_MS;
    if (createdUserIds.length > 0) {
      await prisma.call.deleteMany({
        where: {
          OR: [
            { callerId: { in: createdUserIds } },
            { receiverId: { in: createdUserIds } },
          ],
        },
      });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
  });

  it('handles offline rejection, accept/end lifecycle, and missed call timeout', async () => {
    const ts = Date.now();
    const resA = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Sig A', email: `siga-${ts}@example.com`, password: 'password123' })
      .expect(201);
    createdUserIds.push(resA.body.user.id);

    const resB = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Sig B', email: `sigb-${ts}@example.com`, password: 'password123' })
      .expect(201);
    createdUserIds.push(resB.body.user.id);

    const socketA: Socket = io(baseUrl, {
      auth: { token: resA.body.accessToken },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((resolve) => socketA.on('connect', () => resolve()));

    // 1. Offline recipient rejection
    const offlineAck = await socketA.emitWithAck('call:initiate', {
      receiverId: resB.body.user.id,
      callType: 'AUDIO',
    });
    expect(offlineAck).toMatchObject({ ok: false, code: 'RECIPIENT_OFFLINE' });

    // 2. Connect B -> initiate -> accept -> end
    const socketB: Socket = io(baseUrl, {
      auth: { token: resB.body.accessToken },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((resolve) => socketB.on('connect', () => resolve()));

    const incomingPromise = new Promise<{ callId: string }>((resolve) => {
      socketB.once('call:incoming', resolve);
    });

    const initAck = await socketA.emitWithAck('call:initiate', {
      receiverId: resB.body.user.id,
      callType: 'VIDEO',
    });
    expect(initAck.ok).toBe(true);

    const incoming = await incomingPromise;
    expect(incoming.callId).toBe(initAck.callId);

    const acceptedPromise = new Promise<{ callId: string; status: string }>((resolve) => {
      socketA.once('call:accepted', resolve);
    });
    const acceptAck = await socketB.emitWithAck('call:accept', { callId: incoming.callId });
    expect(acceptAck).toMatchObject({ ok: true, status: 'ACCEPTED' });
    await acceptedPromise;

    const endedPromise = new Promise<{ callId: string; status: string }>((resolve) => {
      socketB.once('call:ended', resolve);
    });
    const endAck = await socketA.emitWithAck('call:end', { callId: incoming.callId });
    expect(endAck).toMatchObject({ ok: true, status: 'ENDED' });
    await endedPromise;

    // 3. Missed call timeout (200ms in test env)
    const missedPromise = new Promise<{ callId: string; status: string }>((resolve) => {
      socketA.once('call:missed', resolve);
    });
    const missInitAck = await socketA.emitWithAck('call:initiate', {
      receiverId: resB.body.user.id,
      callType: 'AUDIO',
    });
    expect(missInitAck.ok).toBe(true);

    const missed = await missedPromise;
    expect(missed).toMatchObject({ callId: missInitAck.callId, status: 'MISSED' });

    socketA.disconnect();
    socketB.disconnect();
  });
});
