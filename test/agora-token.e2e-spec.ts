import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { CallStatus, CallType } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Agora Token Endpoint (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];

  beforeAll(async () => {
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
    await app.init();

    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (userIds.length > 0) {
      await prisma.call.deleteMany({
        where: { OR: [{ callerId: { in: userIds } }, { receiverId: { in: userIds } }] },
      });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await app.close();
  });

  it('issues token for ACCEPTED participant, rejects non-participant (403) and ENDED call (409)', async () => {
    const ts = Date.now();
    const u1 = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Agora 1', email: `ag1-${ts}@example.com`, password: 'password123' })
      .expect(201);
    const u2 = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Agora 2', email: `ag2-${ts}@example.com`, password: 'password123' })
      .expect(201);
    const u3 = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Agora 3', email: `ag3-${ts}@example.com`, password: 'password123' })
      .expect(201);

    userIds.push(u1.body.user.id, u2.body.user.id, u3.body.user.id);

    const activeCall = await prisma.call.create({
      data: {
        callerId: u1.body.user.id,
        receiverId: u2.body.user.id,
        channelName: `call_ag_active_${ts}`,
        callType: CallType.VIDEO,
        status: CallStatus.ACCEPTED,
        acceptedAt: new Date(),
      },
    });

    const endedCall = await prisma.call.create({
      data: {
        callerId: u1.body.user.id,
        receiverId: u2.body.user.id,
        channelName: `call_ag_ended_${ts}`,
        callType: CallType.AUDIO,
        status: CallStatus.ENDED,
        endedAt: new Date(),
      },
    });

    // Participant -> 200
    const tokenRes = await request(app.getHttpServer())
      .post(`/api/calls/${activeCall.id}/agora-token`)
      .set('Authorization', `Bearer ${u1.body.accessToken}`)
      .expect(200);

    expect(tokenRes.headers['cache-control']).toBe('no-store');
    expect(tokenRes.body.channelName).toBe(activeCall.channelName);
    expect(tokenRes.body.token).toBeTruthy();
    expect(tokenRes.body.role).toBe('publisher');

    // Non-participant -> 403
    const forbiddenRes = await request(app.getHttpServer())
      .post(`/api/calls/${activeCall.id}/agora-token`)
      .set('Authorization', `Bearer ${u3.body.accessToken}`)
      .expect(403);
    expect(forbiddenRes.body.code).toBe('NOT_CALL_PARTICIPANT');

    // Ended call -> 409
    const conflictRes = await request(app.getHttpServer())
      .post(`/api/calls/${endedCall.id}/agora-token`)
      .set('Authorization', `Bearer ${u1.body.accessToken}`)
      .expect(409);
    expect(conflictRes.body.code).toBe('CALL_NOT_ACTIVE');
  });
});
