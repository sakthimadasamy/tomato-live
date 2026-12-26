export type Role = 'CUSTOMER' | 'RESTAURANT' | 'RIDER' | 'ADMIN';

export interface User {
  id: string;
  role: Role;
  name?: string;
  email?: string;
  capacity?: number;
  active?: number;
  token?: string;
  restaurant?: Restaurant;
}

export interface MenuItem {
  id: string;
  restaurant_id?: string;
  name: string;
  description?: string;
  category?: string;
  price: string | number;
  badge?: string | null;
  available?: boolean;
  accent?: string;
}

export interface Restaurant {
  id: string;
  name: string;
  cuisine?: string;
  description?: string;
  address?: string;
  lat: number;
  lng: number;
  accent?: string;
  rating?: string | number;
  prep_minutes?: number;
  distance_km?: number;
  estimated_minutes?: number;
  menu?: MenuItem[];
}

export interface OrderItem {
  menu_item_id?: string | null;
  name: string;
  unit_price: string | number;
  quantity: number;
  accent?: string;
}

export interface RoutePoint {
  label: string;
  lat: number;
  lng: number;
}

export interface TimelineEvent {
  status: string;
  label: string;
  at?: string;
  lat?: number;
  lng?: number;
  eta_minutes?: number;
  note?: string;
}

export interface Order {
  id: string;
  customer_id: string;
  customer_name?: string;
  restaurant_id: string;
  restaurant_name?: string;
  restaurant_accent?: string;
  rider_id?: string | null;
  rider_name?: string | null;
  status: string;
  payment_status: string;
  total: string | number;
  created_at?: string;
  updated_at?: string;
  eta_minutes?: number;
  remaining_km?: number;
  delayed?: boolean;
  delay_reason?: string;
  delay_reason_label?: string;
  delivery_address?: string | null;
  delivery_lat?: number;
  delivery_lng?: number;
  rider_lat?: number;
  rider_lng?: number;
  notes?: string | null;
  items?: OrderItem[];
  route?: RoutePoint[];
  timeline?: TimelineEvent[];
}

export interface Offer {
  offer_id: string;
  order_id: string;
  expires_at: string;
  created_at: string;
  status: string;
  total: string | number;
  restaurant_name: string;
  restaurant_address?: string;
  restaurant_accent?: string;
  pickup_lat: number;
  pickup_lng: number;
  delivery_lat: number;
  delivery_lng: number;
  delivery_address?: string;
  eta_minutes?: number;
  seconds_left: number;
  items?: Array<{ name: string; quantity: number; unit_price: string | number }>;
}

export interface ChatResult {
  reply: string;
  intent: string;
  escalated: boolean;
  ticket_id?: string | null;
  order_id?: string | null;
  suggestions: string[];
}

export interface TicketMessage {
  id: number;
  sender: string;
  body: string;
  created_at?: string;
}

export interface Ticket {
  id: string;
  user_id: string;
  role: string;
  order_id?: string | null;
  category: string;
  subject: string;
  status: string;
  priority?: string;
  created_at?: string;
  updated_at?: string;
  messages?: TicketMessage[];
}

export interface AdminOverview {
  orders: { total: number; by_status: Record<string, number> };
  deliveries: { active: number; unassigned: number; delivered: number; cancelled: number };
  payments: { paid_orders: number; paid_volume: string | number; pending_orders: number };
  users: {
    by_role: Record<Role, number>;
    riders_online: number;
    riders_active: number;
    rider_capacity: number;
  };
  tickets: { by_status: Record<string, number>; open: number };
  generated_at?: string;
}

export interface AdminUser {
  id: string;
  role: Role;
  name?: string;
  email?: string;
  capacity?: number;
  active?: number;
  created_at?: string;
  restaurant_name?: string;
  restaurant_cuisine?: string;
  restaurant_rating?: string | number;
  deliveries?: number;
  earnings?: string | number;
  online?: boolean;
}
