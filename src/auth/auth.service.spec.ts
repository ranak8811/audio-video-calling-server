import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';

describe('AuthService', () => {
  let service: AuthService;
  let prismaMock: {
    user: { findUnique: jest.Mock; create: jest.Mock };
    refreshToken: { findUnique: jest.Mock; create: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
  };
  let jwtMock: { signAsync: jest.Mock };

  beforeEach(async () => {
    prismaMock = {
      user: { findUnique: jest.fn(), create: jest.fn() },
      refreshToken: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    jwtMock = { signAsync: jest.fn().mockResolvedValue('mock-access-jwt') };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: JwtService, useValue: jwtMock },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('registers a new user with bcrypt hash and issues tokens', async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);
    prismaMock.user.create.mockResolvedValue({
      id: 'u-1',
      name: 'Alice',
      email: 'alice@example.com',
    });
    prismaMock.refreshToken.create.mockResolvedValue({ id: 'rt-1' });

    const res = await service.register({
      name: 'Alice',
      email: 'Alice@Example.com',
      password: 'password123',
    });

    expect(res.user.email).toBe('alice@example.com');
    expect(res.accessToken).toBe('mock-access-jwt');
    expect(res.refreshToken).toBeTruthy();

    const createCall = prismaMock.user.create.mock.calls[0][0] as {
      data: { passwordHash: string };
    };
    expect(createCall.data.passwordHash).not.toBe('password123');
    expect(await bcrypt.compare('password123', createCall.data.passwordHash)).toBe(true);
  });

  it('throws ConflictException when registering duplicate email', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: 'existing' });

    await expect(
      service.register({ name: 'Bob', email: 'bob@example.com', password: 'password123' }),
    ).rejects.toThrow(ConflictException);
  });

  it('throws UnauthorizedException on invalid login password', async () => {
    const hash = await bcrypt.hash('correct-pass', 10);
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'u-1',
      name: 'Alice',
      email: 'alice@example.com',
      passwordHash: hash,
    });

    await expect(
      service.login({ email: 'alice@example.com', password: 'wrong-pass' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException when reusing a revoked refresh token', async () => {
    prismaMock.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-1',
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      user: { id: 'u-1', name: 'Alice', email: 'alice@example.com' },
    });

    await expect(service.refresh('some-token')).rejects.toThrow(UnauthorizedException);
  });
});
