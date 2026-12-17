import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { CallStatus, CallType } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Call History API (e2e)', () => {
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

  it('returns isolated call history with accurate direction and peer', async () => {
    await request(app.getHttpServer()).get('/api/calls/history').expect(401);

    const ts = Date.now();
    const u1 = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Hist 1', email: `h1-${ts}@example.com`, password: 'password123' })
      .expect(201);
    const u2 = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Hist 2', email: `h2-${ts}@example.com`, password: 'password123' })
      .expect(201);
    const u3 = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Hist 3', email: `h3-${ts}@example.com`, password: 'password123' })
      .expect(201);

    userIds.push(u1.body.user.id, u2.body.user.id, u3.body.user.id);

    await prisma.call.create({
      data: {
        callerId: u1.body.user.id,
        receiverId: u2.body.user.id,
        channelName: `call_hist_${ts}`,
        callType: CallType.AUDIO,
        status: CallStatus.ENDED,
        acceptedAt: new Date(Date.now() - 10_000),
        endedAt: new Date(),
        duration: 10,
      },
    });

    const res1 = await request(app.getHttpServer())
      .get('/api/calls/history?page=1&limit=10')
      .set('Authorization', `Bearer ${u1.body.accessToken}`)
      .expect(200);

    expect(res1.body.total).toBe(1);
    expect(res1.body.items[0].direction).toBe('CALLER');
    expect(res1.body.items[0].peer.id).toBe(u2.body.user.id);
    expect(res1.body.items[0].duration).toBe(10);

    const res2 = await request(app.getHttpServer())
      .get('/api/calls/history')
      .set('Authorization', `Bearer ${u2.body.accessToken}`)
      .expect(200);

    expect(res2.body.total).toBe(1);
    expect(res2.body.items[0].direction).toBe('RECIPIENT');
    expect(res2.body.items[0].peer.id).toBe(u1.body.user.id);

    // User 3 isolation
    const res3 = await request(app.getHttpServer())
      .get('/api/calls/history')
      .set('Authorization', `Bearer ${u3.body.accessToken}`)
      .expect(200);

    expect(res3.body.total).toBe(0);
    expect(res3.body.items).toHaveLength(0);
  });
});
