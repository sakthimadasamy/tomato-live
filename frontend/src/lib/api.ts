import type { AdminOverview, AdminUser, ChatResult, MenuItem, Offer, Order, Restaurant, Ticket, User } from './types';

const TOKEN_KEY = 'tomato_token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token: string | null) => {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
};

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && init.body != null) headers.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(path, { ...init, headers });
  if (res.status === 204) return undefined as T;
  let data: any = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const reason = data?.message || data?.error || `Request failed (${res.status})`;
    throw new ApiError(res.status, String(reason));
  }
  return data as T;
}

const post = <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers });
const patch = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body) });
const get = <T>(path: string) => request<T>(path);

export const api = {
  login: (email: string, password: string) => post<User & { token: string }>('/api/auth/login', { email, password }),
  register: (body: Record<string, unknown>) => post<User & { token: string }>('/api/auth/register', body),
  me: () => get<User>('/api/auth/me'),
  health: () => get<{ status: string; db: string; redis: string }>('/api/health'),

  catalog: (lat?: number, lng?: number, q?: string) => {
    const p = new URLSearchParams();
    if (lat != null) p.set('lat', String(lat));
    if (lng != null) p.set('lng', String(lng));
    if (q) p.set('q', q);
    return get<{ restaurants: Restaurant[] }>(`/api/catalog/restaurants?${p}`);
  },
  restaurant: (id: string) => get<Restaurant>(`/api/catalog/restaurants/${encodeURIComponent(id)}`),
  myMenu: () => get<{ menu: MenuItem[] }>('/api/catalog/menu'),
  addMenuItem: (body: Record<string, unknown>) => post<MenuItem>('/api/catalog/menu', body),
  setMenuAvailable: (id: string, available: boolean) =>
    patch<MenuItem>(`/api/catalog/menu/${encodeURIComponent(id)}`, { available }),

  orders: (status?: string) => get<Order[]>(`/api/orders${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  order: (id: string) => get<Order>(`/api/orders/${encodeURIComponent(id)}`),
  tracking: (id: string) => get<Order>(`/api/orders/${encodeURIComponent(id)}/tracking`),
  createOrder: (body: Record<string, unknown>, idempotencyKey: string) =>
    post<Order>('/api/orders', body, { 'Idempotency-Key': idempotencyKey }),
  orderStatus: (id: string, status: string, note?: string) =>
    post<Order>(`/api/orders/${encodeURIComponent(id)}/status`, { status, note }),
  demoPay: (id: string) => post<{ status: string; order_id: string }>(`/api/orders/${encodeURIComponent(id)}/pay`),

  offers: (riderId: string) => get<{ offers: Offer[] }>(`/api/riders/${encodeURIComponent(riderId)}/offers`),
  acceptOffer: (riderId: string, offerId: string) =>
    post<{ offer_id: string; order_id: string }>(
      `/api/riders/${encodeURIComponent(riderId)}/offers/${encodeURIComponent(offerId)}/accept`),
  riderStatus: (riderId: string) => get<{
    online: boolean; capacity: number; active: number; name?: string;
    deliveries: number; earnings: string | number;
  }>(`/api/riders/${encodeURIComponent(riderId)}/status`),
  location: (riderId: string, lat: number, lng: number) =>
    post<{ status: string; active_order_id?: string | null; lat: number; lng: number }>(
      `/api/riders/${encodeURIComponent(riderId)}/location`, { lat, lng }),

  chat: (message: string, orderId?: string | null) =>
    post<ChatResult>('/api/support/chat', { message, order_id: orderId || undefined }),
  tickets: () => get<Ticket[]>('/api/support/tickets'),
  ticket: (id: string) => get<Ticket>(`/api/support/tickets/${encodeURIComponent(id)}`),
  replyTicket: (id: string, body: string) =>
    post<Ticket>(`/api/support/tickets/${encodeURIComponent(id)}/messages`, { body }),
  ticketStatus: (id: string, status: string) =>
    patch<Ticket>(`/api/support/tickets/${encodeURIComponent(id)}`, { status }),

  /** ADMIN-only operations views (see /api/admin/** in Spring Security). */
  adminOverview: () => get<AdminOverview>('/api/admin/overview'),
  adminUsers: (role?: string, q?: string) => {
    const p = new URLSearchParams();
    if (role) p.set('role', role);
    if (q) p.set('q', q);
    const qs = p.toString();
    return get<{ users: AdminUser[] }>(`/api/admin/users${qs ? `?${qs}` : ''}`);
  },
  adminDeliveries: () => get<Order[]>('/api/admin/deliveries'),
};

export type SseHandlers = Record<string, (data: any) => void>;

/** Opens an authenticated EventSource and returns a cleanup function. */
export function subscribeSse(path: string, handlers: SseHandlers): () => void {
  const token = getToken();
  const sep = path.includes('?') ? '&' : '?';
  const source = new EventSource(`${path}${sep}token=${encodeURIComponent(token || '')}`);
  for (const [event, handler] of Object.entries(handlers)) {
    source.addEventListener(event, (e) => {
      try { handler(JSON.parse((e as MessageEvent).data)); } catch { /* ignore malformed */ }
    });
  }
  return () => source.close();
}
