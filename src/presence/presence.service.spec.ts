import { PresenceService } from './presence.service';

describe('PresenceService', () => {
  let service: PresenceService;

  beforeEach(() => {
    service = new PresenceService();
  });

  it('tracks multi-tab connections and transitions 0->1 and 1->0 only', () => {
    expect(service.isOnline('u1')).toBe(false);

    expect(service.addConnection('u1', 's1')).toEqual({ becameOnline: true });
    expect(service.isOnline('u1')).toBe(true);

    expect(service.addConnection('u1', 's2')).toEqual({ becameOnline: false });
    expect(service.isOnline('u1')).toBe(true);

    expect(service.removeConnection('u1', 's1')).toEqual({ becameOffline: false });
    expect(service.isOnline('u1')).toBe(true);

    expect(service.removeConnection('u1', 's2')).toEqual({ becameOffline: true });
    expect(service.isOnline('u1')).toBe(false);
  });

  it('handles removing unknown socket safely', () => {
    expect(service.removeConnection('missing', 's1')).toEqual({ becameOffline: false });
  });
});
