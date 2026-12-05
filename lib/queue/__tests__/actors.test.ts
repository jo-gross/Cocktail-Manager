import { describe, expect, it } from 'vitest';
import { QUEUE_ACTOR_COLORS, queueActorColor, queueActorKey, userQueueActor } from '../actors';

/** WCAG relative luminance of `#rrggbb`. */
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

describe('queue actors', () => {
  it('maps a user to a user actor without anything but id, name and colour', () => {
    const actor = userQueueActor({ id: 'u1', name: 'Anna', email: 'anna@example.com' } as { id: string; name: string });
    expect(actor).toEqual({ kind: 'user', id: 'u1', name: 'Anna', color: queueActorColor('user', 'u1') });
    expect(JSON.stringify(actor)).not.toContain('@');
  });

  it('maps a missing user to null and a nameless user to an empty name', () => {
    expect(userQueueActor(null)).toBeNull();
    expect(userQueueActor(undefined)).toBeNull();
    expect(userQueueActor({ id: 'u2', name: null })?.name).toBe('');
  });

  it('derives a stable colour from kind and id', () => {
    expect(queueActorColor('user', 'clxyz123')).toBe(queueActorColor('user', 'clxyz123'));
    expect(QUEUE_ACTOR_COLORS).toContain(queueActorColor('device', 'clxyz123'));
    const used = new Set(Array.from({ length: 200 }, (_, i) => queueActorColor('user', `user-${i}`)));
    expect(used.size).toBe(QUEUE_ACTOR_COLORS.length);
  });

  it('only uses colours with at least 4.5:1 contrast to white text', () => {
    for (const color of QUEUE_ACTOR_COLORS) {
      expect(1.05 / (luminance(color) + 0.05), color).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keys actors by kind and id', () => {
    expect(queueActorKey({ kind: 'user', id: 'a' })).toBe('user:a');
    expect(queueActorKey(null)).toBe('none');
  });
});
