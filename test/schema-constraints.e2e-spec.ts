import { PrismaService } from '../src/prisma/prisma.service';

describe('Database Schema & Constraints (e2e)', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('verifies users, refresh_tokens, and calls tables exist', async () => {
    const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    `;
    const names = tables.map((t) => t.tablename);
    expect(names).toEqual(expect.arrayContaining(['users', 'refresh_tokens', 'calls']));
  });

  it('rejects self-call via ck_calls_no_self_call check constraint', async () => {
    const user = await prisma.user.create({
      data: {
        name: 'Constraint Test User',
        email: `constraint-${Date.now()}@example.com`,
        passwordHash: 'hashed',
      },
    });

    try {
      await expect(
        prisma.call.create({
          data: {
            callerId: user.id,
            receiverId: user.id,
            channelName: `call_self_${Date.now()}`,
            callType: 'AUDIO',
          },
        }),
      ).rejects.toThrow(/ck_calls_no_self_call/i);
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }
  });
});
