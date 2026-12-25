CREATE SEQUENCE seq_customer; CREATE SEQUENCE seq_restaurant; CREATE SEQUENCE seq_rider;
CREATE SEQUENCE seq_order; CREATE SEQUENCE seq_offer;
CREATE TABLE users(id text PRIMARY KEY, role text NOT NULL, capacity int NOT NULL DEFAULT 0,
  active int NOT NULL DEFAULT 0, CHECK (active >= 0 AND active <= capacity));
CREATE TABLE orders(id text PRIMARY KEY, customer_id text NOT NULL REFERENCES users,
  restaurant_id text NOT NULL REFERENCES users, rider_id text REFERENCES users,
  status text NOT NULL, payment_status text NOT NULL, total numeric(12,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX orders_waiting ON orders(created_at) WHERE status='READY' AND rider_id IS NULL;
CREATE TABLE idempotency_records(customer_id text, idem_key text, request_hash text NOT NULL,
  order_id text NOT NULL, PRIMARY KEY(customer_id, idem_key));
CREATE TABLE webhook_events(id text PRIMARY KEY, received_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE rider_offers(id text PRIMARY KEY, order_id text NOT NULL REFERENCES orders,
  rider_id text NOT NULL REFERENCES users, status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL);
CREATE UNIQUE INDEX one_pending_offer ON rider_offers(order_id) WHERE status='PENDING';
CREATE INDEX offers_rider ON rider_offers(rider_id, status);
