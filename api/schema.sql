CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY,
    name text NOT NULL CHECK (char_length(trim(name)) >= 2),
    email text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS farms (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(trim(name)) >= 2),
    country_code char(2),
    time_zone text NOT NULL DEFAULT 'UTC',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS farms_owner_created_idx ON farms(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS fields (
    id uuid PRIMARY KEY,
    farm_id uuid NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
    name text NOT NULL,
    area_hectares numeric(12, 3) NOT NULL CHECK (area_hectares > 0),
    soil_type text NOT NULL DEFAULT '',
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (farm_id, name)
);
CREATE INDEX IF NOT EXISTS fields_farm_active_idx ON fields(farm_id, active, name);

CREATE TABLE IF NOT EXISTS crop_cycles (
    id uuid PRIMARY KEY,
    field_id uuid NOT NULL REFERENCES fields(id) ON DELETE CASCADE,
    crop_name text NOT NULL,
    variety text NOT NULL DEFAULT '',
    season text NOT NULL,
    planted_on date NOT NULL,
    target_harvest_on date,
    status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'growing', 'harvesting', 'complete', 'cancelled')),
    notes text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (target_harvest_on IS NULL OR target_harvest_on >= planted_on)
);
CREATE INDEX IF NOT EXISTS crop_cycles_field_season_idx ON crop_cycles(field_id, season DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS harvest_lots (
    id uuid PRIMARY KEY,
    crop_cycle_id uuid NOT NULL REFERENCES crop_cycles(id) ON DELETE CASCADE,
    lot_code text NOT NULL UNIQUE,
    harvested_on date NOT NULL,
    quantity_kg numeric(14, 3) NOT NULL CHECK (quantity_kg > 0),
    grade text NOT NULL DEFAULT 'ungraded' CHECK (grade IN ('ungraded', 'premium', 'standard', 'processing')),
    storage_location text NOT NULL DEFAULT '',
    notes text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS harvest_lots_cycle_date_idx ON harvest_lots(crop_cycle_id, harvested_on DESC);

CREATE TABLE IF NOT EXISTS market_listings (
    id uuid PRIMARY KEY,
    farm_id uuid NOT NULL REFERENCES farms(id),
    harvest_id uuid NOT NULL UNIQUE REFERENCES harvest_lots(id),
    product_name varchar(120) NOT NULL,
    variety varchar(120) NOT NULL DEFAULT '',
    category varchar(80) NOT NULL,
    price_per_kg numeric(12,2) NOT NULL CHECK (price_per_kg > 0),
    min_order_kg numeric(14,3) NOT NULL CHECK (min_order_kg > 0),
    available_kg numeric(14,3) NOT NULL CHECK (available_kg >= 0),
    description text NOT NULL DEFAULT '',
    storage_requirements text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS market_orders (
    id uuid PRIMARY KEY,
    listing_id uuid NOT NULL REFERENCES market_listings(id),
    buyer_id uuid NOT NULL REFERENCES users(id),
    quantity_kg numeric(14,3) NOT NULL CHECK (quantity_kg > 0),
    price_per_kg numeric(12,2) NOT NULL CHECK (price_per_kg > 0),
    status varchar(24) NOT NULL DEFAULT 'submitted',
    delivery_address text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS order_activity (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES market_orders(id),
    actor_id uuid NOT NULL REFERENCES users(id),
    action varchar(40) NOT NULL,
    detail text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS order_payments (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES market_orders(id),
    method varchar(24) NOT NULL,
    reference varchar(120) NOT NULL,
    amount numeric(14,2) NOT NULL CHECK (amount > 0),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS order_offers (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES market_orders(id),
    quantity_kg numeric(14,3) NOT NULL CHECK (quantity_kg > 0),
    price_per_kg numeric(12,2) NOT NULL CHECK (price_per_kg > 0),
    status varchar(16) NOT NULL DEFAULT 'pending',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS order_offers_pending_idx ON order_offers(order_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS order_messages (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES market_orders(id),
    sender_id uuid NOT NULL REFERENCES users(id),
    message text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS order_deliveries (
    order_id uuid PRIMARY KEY REFERENCES market_orders(id),
    transporter varchar(160) NOT NULL,
    vehicle varchar(120) NOT NULL DEFAULT '',
    estimated_on date,
    proof_reference varchar(200) NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS order_reviews (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES market_orders(id),
    author_id uuid NOT NULL REFERENCES users(id),
    rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(order_id,author_id)
);
