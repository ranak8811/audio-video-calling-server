import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

describe('UsersService', () => {
  let service: UsersService;
  let prismaMock: { user: { findMany: jest.Mock } };

  beforeEach(async () => {
    prismaMock = {
      user: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'u-2', name: 'Alice', email: 'alice@example.com' },
        ]),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('excludes current user and returns safe fields with isOnline', async () => {
    const users = await service.findAll('u-1');

    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { not: 'u-1' } },
        select: { id: true, name: true, email: true },
      }),
    );
    expect(users).toEqual([
      { id: 'u-2', name: 'Alice', email: 'alice@example.com', isOnline: false },
    ]);
  });

  it('applies case-insensitive search filter on name and email', async () => {
    await service.findAll('u-1', '  alice ');

    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: { not: 'u-1' },
          OR: [
            { name: { contains: 'alice', mode: 'insensitive' } },
            { email: { contains: 'alice', mode: 'insensitive' } },
          ],
        },
      }),
    );
  });
});
