import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Auth API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const testEmail = `auth-e2e-${Date.now()}@example.com`;
  let createdUserId: string;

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
    if (createdUserId) {
      await prisma.user.delete({ where: { id: createdUserId } }).catch(() => undefined);
    }
    await app.close();
  });

  it('registers, rejects duplicate, logs in, rotates refresh token, and logs out', async () => {
    // 1. Register
    const regRes = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'E2E User', email: testEmail, password: 'password123' })
      .expect(201);

    expect(regRes.body.user.email).toBe(testEmail);
    expect(regRes.body.user.passwordHash).toBeUndefined();
    expect(regRes.body.accessToken).toBeTruthy();
    createdUserId = regRes.body.user.id;

    // 2. Duplicate email -> 409
    const dupRes = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ name: 'E2E User', email: testEmail, password: 'password123' })
      .expect(409);
    expect(dupRes.body.code).toBe('EMAIL_ALREADY_EXISTS');

    // 3. Login -> 200 + refresh cookie
    const loginRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: testEmail, password: 'password123' })
      .expect(200);

    const cookies = loginRes.headers['set-cookie'] as unknown as string[];
    expect(cookies?.some((c) => c.startsWith('refreshToken='))).toBe(true);
    const firstCookie = cookies.find((c) => c.startsWith('refreshToken='))!.split(';')[0];

    // 4. GET /api/auth/me with accessToken -> 200; without -> 401
    await request(app.getHttpServer()).get('/api/auth/me').expect(401);
    const meRes = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
      .expect(200);
    expect(meRes.body.email).toBe(testEmail);

    // 5. Refresh rotates token
    const refreshRes = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', firstCookie)
      .expect(200);
    expect(refreshRes.body.accessToken).toBeTruthy();

    const rotatedCookies = refreshRes.headers['set-cookie'] as unknown as string[];
    const secondCookie = rotatedCookies.find((c) => c.startsWith('refreshToken='))!.split(';')[0];

    // 6. Reuse of old rotated cookie -> 401
    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', firstCookie)
      .expect(401);

    // 7. Logout revokes secondCookie -> subsequent refresh returns 401
    await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Cookie', secondCookie)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Cookie', secondCookie)
      .expect(401);
  });
});
