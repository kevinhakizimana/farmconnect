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
