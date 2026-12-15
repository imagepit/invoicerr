import { vi } from 'vitest';

vi.mock('@/prisma/prisma.service', () => ({
  __esModule: true,
  default: {
    documentArchive: {
      aggregate: vi.fn().mockResolvedValue({ _count: 2, _max: { retentionUntil: new Date('2098-01-01') } }),
    },
    pendingStorageErasure: {
      aggregate: vi.fn().mockResolvedValue({ _count: 1, _max: { retentionUntil: new Date('2099-01-01') } }),
    },
    company: { count: vi.fn().mockResolvedValue(3) },
    user: { count: vi.fn().mockResolvedValue(5) },
    documentInstance: { count: vi.fn().mockResolvedValue(120) },
  },
}));

import { InstancePreflightService } from './instance-preflight.service';

describe('instance/InstancePreflightService', () => {
  it('reports the counts of every table the reset screen warns about', async () => {
    const service = new InstancePreflightService();
    const view = await service.getPreflight();
    expect(view).toEqual({
      companies: 3,
      users: 5,
      documents: 120,
      retainedDocuments: 3,
      retentionUntil: '2099-01-01T00:00:00.000Z',
    });
  });
});
