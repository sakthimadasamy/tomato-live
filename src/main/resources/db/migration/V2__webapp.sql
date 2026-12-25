-- Stage 2: full web application (additive; V1 contracts stay intact)

ALTER TABLE users ADD COLUMN name text;
ALTER TABLE users ADD COLUMN email text UNIQUE;
ALTER TABLE users ADD COLUMN password_hash text;
ALTER TABLE users ADD COLUMN phone text;
ALTER TABLE users ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE restaurants(
  id text PRIMARY KEY REFERENCES users(id),
  name text NOT NULL,
  cuisine text NOT NULL DEFAULT 'Multi-cuisine',
  description text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  accent text NOT NULL DEFAULT '#D93B2B',
  rating numeric(2,1) NOT NULL DEFAULT 4.7,
  prep_minutes int NOT NULL DEFAULT 12,
  active boolean NOT NULL DEFAULT true
);

CREATE SEQUENCE seq_menu_item;
CREATE SEQUENCE seq_ticket;

CREATE TABLE menu_items(
  id text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'Mains',
  price numeric(12,2) NOT NULL CHECK (price > 0),
  badge text,
  available boolean NOT NULL DEFAULT true,
  accent text NOT NULL DEFAULT '#E8A33D',
  sort_order int NOT NULL DEFAULT 0
);
CREATE INDEX menu_restaurant ON menu_items(restaurant_id, sort_order);

ALTER TABLE orders ADD COLUMN items_json jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE orders ADD COLUMN delivery_address text;
ALTER TABLE orders ADD COLUMN delivery_lat double precision;
ALTER TABLE orders ADD COLUMN delivery_lng double precision;
ALTER TABLE orders ADD COLUMN notes text;
ALTER TABLE orders ADD COLUMN rider_lat double precision;
ALTER TABLE orders ADD COLUMN rider_lng double precision;
ALTER TABLE orders ADD COLUMN eta_minutes int;
ALTER TABLE orders ADD COLUMN prep_minutes int NOT NULL DEFAULT 12;

CREATE TABLE order_items(
  id bigserial PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id text,
  name text NOT NULL,
  unit_price numeric(12,2) NOT NULL,
  quantity int NOT NULL CHECK (quantity > 0),
  accent text NOT NULL DEFAULT '#E8A33D'
);
CREATE INDEX order_items_order ON order_items(order_id);

CREATE TABLE tracking_events(
  id bigserial PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status text NOT NULL,
  lat double precision,
  lng double precision,
  eta_minutes int,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tracking_events_order ON tracking_events(order_id, id);

CREATE TABLE support_tickets(
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id),
  role text NOT NULL,
  order_id text REFERENCES orders(id),
  category text NOT NULL DEFAULT 'general',
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  priority text NOT NULL DEFAULT 'NORMAL',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_tickets_user ON support_tickets(user_id, created_at DESC);

CREATE TABLE support_messages(
  id bigserial PRIMARY KEY,
  ticket_id text NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_messages_ticket ON support_messages(ticket_id, id);
