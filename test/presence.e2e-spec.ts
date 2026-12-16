import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import { io, Socket } from 'socket.io-client';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

describe('WebSocket Gateway & Multi-Tab Presence (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  const createdIds: string[] = [];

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
    await app.listen(0);

    const address = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    for (const id of createdIds) {
      await prisma.user.delete({ where: { id } }).catch(() => undefined);
    }
    await app.close();
  });

  it('disconnects unauthenticated sockets immediately', async () => {
    const client = io(baseUrl, { transports: ['websocket'], reconnection: false });
    await new Promise<void>((resolve) => {
      client.on('disconnect', () => resolve());
    });
    expect(client.connected).toBe(false);
    client.close();
  });

  it('supports multi-tab presence and updates GET /api/users isOnline', async () => {
    const ts = Date.now();
    const resA = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Pres A', email: `presa-${ts}@example.com`, password: 'password123' })
      .expect(201);
    createdIds.push(resA.body.user.id);

    const resB = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Pres B', email: `presb-${ts}@example.com`, password: 'password123' })
      .expect(201);
    createdIds.push(resB.body.user.id);

    const socketA: Socket = io(baseUrl, {
      auth: { token: resA.body.accessToken },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((resolve) => socketA.on('connect', () => resolve()));

    const events: Array<{ userId: string; isOnline: boolean }> = [];
    socketA.on('presence:update', (payload) => events.push(payload));

    // Tab 1 for B connects -> online
    const socketB1 = io(baseUrl, {
      auth: { token: resB.body.accessToken },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((resolve) => socketB1.on('connect', () => resolve()));

    // Tab 2 for B connects -> no duplicate online event
    const socketB2 = io(baseUrl, {
      auth: { token: resB.body.accessToken },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((resolve) => socketB2.on('connect', () => resolve()));
    await new Promise((r) => setTimeout(r, 100));

    // Check GET /api/users sees B online
    const usersRes = await request(app.getHttpServer())
      .get('/api/users')
      .set('Authorization', `Bearer ${resA.body.accessToken}`)
      .expect(200);
    const userB = usersRes.body.users.find((u: { id: string }) => u.id === resB.body.user.id);
    expect(userB?.isOnline).toBe(true);

    // Close Tab 1 -> still online
    socketB1.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    expect(events.filter((e) => e.userId === resB.body.user.id && !e.isOnline)).toHaveLength(0);

    // Close Tab 2 -> becomes offline
    socketB2.disconnect();
    await new Promise((r) => setTimeout(r, 150));
    expect(events.filter((e) => e.userId === resB.body.user.id && !e.isOnline)).toHaveLength(1);

    socketA.disconnect();
  });
});
