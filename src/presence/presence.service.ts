import { Injectable } from '@nestjs/common';

/**
 * Tracks active Socket.IO connections per user in memory to support multi-tab presence.
 */
@Injectable()
export class PresenceService {
  private readonly connections = new Map<string, Set<string>>();

  addConnection(userId: string, socketId: string): { becameOnline: boolean } {
    let sockets = this.connections.get(userId);
    const wasOffline = !sockets || sockets.size === 0;

    if (!sockets) {
      sockets = new Set<string>();
      this.connections.set(userId, sockets);
    }
    sockets.add(socketId);

    return { becameOnline: wasOffline };
  }

  removeConnection(userId: string, socketId: string): { becameOffline: boolean } {
    const sockets = this.connections.get(userId);
    if (!sockets) {
      return { becameOffline: false };
    }

    sockets.delete(socketId);
    if (sockets.size === 0) {
      this.connections.delete(userId);
      return { becameOffline: true };
    }

    return { becameOffline: false };
  }

  isOnline(userId: string): boolean {
    const sockets = this.connections.get(userId);
    return Boolean(sockets && sockets.size > 0);
  }

  getOnlineUserIds(): string[] {
    return Array.from(this.connections.keys());
  }
}
