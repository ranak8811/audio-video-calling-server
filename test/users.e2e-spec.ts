import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Users API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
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
    await app.init();

    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    for (const id of createdIds) {
      await prisma.user.delete({ where: { id } }).catch(() => undefined);
    }
    await app.close();
  });

  it('requires auth, excludes self, omits passwordHash, and filters by search', async () => {
    await request(app.getHttpServer()).get('/api/users').expect(401);

    const ts = Date.now();
    const resA = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Caller One', email: `caller-${ts}@example.com`, password: 'password123' })
      .expect(201);
    createdIds.push(resA.body.user.id);

    const resB = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'Alice Search', email: `alice-${ts}@example.com`, password: 'password123' })
      .expect(201);
    createdIds.push(resB.body.user.id);

    const listRes = await request(app.getHttpServer())
      .get('/api/users')
      .set('Authorization', `Bearer ${resA.body.accessToken}`)
      .expect(200);

    const ids = (listRes.body.users as Array<{ id: string; passwordHash?: string }>).map((u) => u.id);
    expect(ids).not.toContain(resA.body.user.id);
    expect(ids).toContain(resB.body.user.id);
    for (const u of listRes.body.users) {
      expect(u.passwordHash).toBeUndefined();
    }

    const searchRes = await request(app.getHttpServer())
      .get('/api/users?search=ALICE')
      .set('Authorization', `Bearer ${resA.body.accessToken}`)
      .expect(200);

    expect(searchRes.body.users.some((u: { id: string }) => u.id === resB.body.user.id)).toBe(true);
  });
});
