import { Injectable } from '@nestjs/common';
import { PresenceService } from '../presence/presence.service';
import { PrismaService } from '../prisma/prisma.service';

export interface DiscoveredUser {
  id: string;
  name: string;
  email: string;
  isOnline: boolean;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly presenceService: PresenceService,
  ) {}

  async findAll(currentUserId: string, search?: string): Promise<DiscoveredUser[]> {
    const query = search?.trim();

    const users = await this.prisma.user.findMany({
      where: {
        id: { not: currentUserId },
        ...(query
          ? {
              OR: [
                { name: { contains: query, mode: 'insensitive' } },
                { email: { contains: query, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
      },
      orderBy: { name: 'asc' },
    });

    return users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      isOnline: this.presenceService.isOnline(u.id),
    }));
  }
}
