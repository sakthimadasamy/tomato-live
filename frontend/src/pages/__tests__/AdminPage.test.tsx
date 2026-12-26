// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminPage } from '../AdminPage';

const mocks = vi.hoisted(() => ({
  orders: vi.fn(),
  tickets: vi.fn(),
  catalog: vi.fn(),
  health: vi.fn(),
  adminOverview: vi.fn(),
  adminUsers: vi.fn(),
  adminDeliveries: vi.fn(),
  orderStatus: vi.fn(),
  ticket: vi.fn(),
  replyTicket: vi.fn(),
  ticketStatus: vi.fn(),
  subscribeSse: vi.fn(() => () => {}),
}));

vi.mock('../../lib/api', () => ({
  api: {
    orders: mocks.orders,
    tickets: mocks.tickets,
    catalog: mocks.catalog,
    health: mocks.health,
    adminOverview: mocks.adminOverview,
    adminUsers: mocks.adminUsers,
    adminDeliveries: mocks.adminDeliveries,
    orderStatus: mocks.orderStatus,
    ticket: mocks.ticket,
    replyTicket: mocks.replyTicket,
    ticketStatus: mocks.ticketStatus,
  },
  subscribeSse: mocks.subscribeSse,
}));

vi.mock('../../lib/auth', () => ({
  useAuth: () => ({ user: { id: 'demo_admin', role: 'ADMIN', name: 'Ops Lead' }, logout: () => {} }),
}));

const ORDERS = [
  { id: 'ord_1', customer_id: 'cust_1', customer_name: 'Maya', restaurant_id: 'res_1',
    restaurant_name: 'Red Tomato Kitchen', rider_id: null, status: 'PLACED',
    payment_status: 'PENDING', total: 320, eta_minutes: 24 },
  { id: 'ord_2', customer_id: 'cust_2', customer_name: 'Leo', restaurant_id: 'res_1',
    restaurant_name: 'Red Tomato Kitchen', rider_id: 'rider_1', rider_name: 'Arjun', status: 'PICKED_UP',
    payment_status: 'PAID', total: 480, eta_minutes: 8 },
];

const OVERVIEW = {
  orders: { total: 12, by_status: { PLACED: 1, READY: 2, PICKED_UP: 3, DELIVERED: 6 } },
  deliveries: { active: 5, unassigned: 1, delivered: 6, cancelled: 0 },
  payments: { paid_orders: 6, paid_volume: 2880, pending_orders: 1 },
  users: { by_role: { CUSTOMER: 20, RESTAURANT: 3, RIDER: 4, ADMIN: 1 },
    riders_online: 2, riders_active: 3, rider_capacity: 12 },
  tickets: { by_status: { OPEN: 1, RESOLVED: 2 }, open: 1 },
};

const DELIVERIES = [
  { id: 'ord_2', status: 'PICKED_UP', restaurant_name: 'Red Tomato Kitchen',
    customer_name: 'Leo', rider_name: 'Arjun', eta_minutes: 8, remaining_km: 1.6,
    delayed: true, delay_reason_label: 'Traffic' },
];

const USERS = [
  { id: 'rider_1', role: 'RIDER', name: 'Arjun', email: 'rider@tomato.demo',
    capacity: 3, active: 1, online: true, deliveries: 42, earnings: 8420 },
  { id: 'cust_1', role: 'CUSTOMER', name: 'Maya', email: 'maya@tomato.demo' },
  { id: 'res_1', role: 'RESTAURANT', name: 'Red Tomato Kitchen', restaurant_cuisine: 'Italian' },
];

const TICKETS = [
  { id: 'tk_1', user_id: 'cust_1', role: 'CUSTOMER', category: 'ORDER_STATUS',
    subject: 'Where is my order?', status: 'OPEN', created_at: '2026-12-26T10:00:00Z',
    messages: [{ id: 1, sender: 'CUSTOMER', body: 'Waiting for delivery' }] },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.orders.mockResolvedValue(ORDERS);
  mocks.tickets.mockResolvedValue(TICKETS);
  mocks.catalog.mockResolvedValue({ restaurants: [] });
  mocks.health.mockResolvedValue({ status: 'UP', db: 'UP', redis: 'UP' });
  mocks.adminOverview.mockResolvedValue(OVERVIEW);
  mocks.adminUsers.mockResolvedValue({ users: USERS });
  mocks.adminDeliveries.mockResolvedValue(DELIVERIES);
  mocks.orderStatus.mockResolvedValue({ ...ORDERS[0], status: 'CANCELLED' });
  mocks.ticket.mockResolvedValue(TICKETS[0]);
  mocks.replyTicket.mockResolvedValue(TICKETS[0]);
  mocks.ticketStatus.mockResolvedValue({ ...TICKETS[0], status: 'RESOLVED' });
});

afterEach(cleanup);

describe('AdminPage', () => {
  it('loads all orders and aggregate admin statistics', async () => {
    render(<AdminPage />);
    await screen.findByText('ord_1');
    expect(screen.getByText('ord_2')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('Riders online')).toBeTruthy();
    expect(screen.getByText((_, el) => el?.textContent === '2 / 4')).toBeTruthy();
    expect(mocks.adminOverview).toHaveBeenCalledTimes(1);
    expect(mocks.adminDeliveries).toHaveBeenCalledTimes(1);
    expect(mocks.adminUsers).toHaveBeenCalledTimes(1);
  });

  it('filters orders by status and cancels a placed order', async () => {
    render(<AdminPage />);
    await screen.findByText('ord_1');
    fireEvent.change(screen.getByLabelText('Filter orders by status'), { target: { value: 'PICKED_UP' } });
    expect(screen.queryByText('ord_1')).toBeNull();
    expect(screen.getByText('ord_2')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Filter orders by status'), { target: { value: '' } });
    fireEvent.click(screen.getByText('Cancel'));
    await waitFor(() => expect(mocks.orderStatus).toHaveBeenCalledWith('ord_1', 'CANCELLED'));
  });

  it('shows active deliveries with ETA and delay diagnosis', async () => {
    render(<AdminPage />);
    fireEvent.click(await screen.findByRole('tab', { name: /Active deliveries/ }));
    expect(await screen.findByText('Traffic')).toBeTruthy();
    expect(screen.getByText('Arjun')).toBeTruthy();
    expect(screen.getByText(/8 min · 1.6 km/)).toBeTruthy();
  });

  it('lists people with rider availability and delivery statistics', async () => {
    render(<AdminPage />);
    fireEvent.click(await screen.findByRole('tab', { name: /People/ }));
    expect(await screen.findByText('rider@tomato.demo')).toBeTruthy();
    expect(screen.getByText('Online')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('₹8,420')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Filter people by role'), { target: { value: 'RIDER' } });
    await waitFor(() => expect(mocks.adminUsers).toHaveBeenCalledWith('RIDER', undefined));
  });

  it('opens a support ticket and replies', async () => {
    render(<AdminPage />);
    fireEvent.click(await screen.findByRole('tab', { name: /Support/ }));
    fireEvent.click(screen.getByText('Open thread'));
    expect(await screen.findByText('Waiting for delivery')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Write a reply…'), { target: { value: 'Rider is on the way' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    await waitFor(() => expect(mocks.replyTicket).toHaveBeenCalledWith('tk_1', 'Rider is on the way'));
  });
});
