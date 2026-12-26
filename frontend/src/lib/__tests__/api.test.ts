// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, getToken, setToken } from '../api';

afterEach(() => {
  vi.unstubAllGlobals();
  setToken(null);
});

function stubFetch(body: unknown = {}) {
  const mock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response(JSON.stringify(body), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }));
  vi.stubGlobal('fetch', mock);
  return mock;
}

describe('admin API client', () => {
  it('calls dedicated /api/admin endpoints with the bearer token', async () => {
    setToken('admin-jwt');
    const fetchMock = stubFetch({ users: [] });

    await Promise.all([api.adminOverview(), api.adminDeliveries(), api.adminUsers()]);

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      '/api/admin/overview', '/api/admin/deliveries', '/api/admin/users',
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect((init!.headers as Headers).get('Authorization')).toBe('Bearer admin-jwt');
    }
  });

  it('encodes role and search query parameters', async () => {
    const fetchMock = stubFetch({ users: [] });
    await api.adminUsers('RIDER', 'arjun & Co');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/users?role=RIDER&q=arjun+%26+Co');
  });

  it('surfaces HTTP error messages', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ message: 'Forbidden' }), { status: 403 })));
    await expect(api.adminOverview()).rejects.toThrow('Forbidden');
  });

  it('retains shared order/ticket endpoints for admin actions', async () => {
    const fetchMock = stubFetch({ id: 'o1', status: 'CANCELLED' });
    await api.orderStatus('o1', 'CANCELLED');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/orders/o1/status');
    expect(fetchMock.mock.calls[0][1]?.method).toBe('POST');
    expect(getToken()).toBeNull();
  });
});
