CREATE TABLE IF NOT EXISTS product_mappings (
  tcgplayer_id BIGINT PRIMARY KEY,
  category_id INTEGER,
  title TEXT NOT NULL,
  set_name TEXT,
  product_type TEXT NOT NULL DEFAULT 'unknown',
  is_sealed BOOLEAN,
  language TEXT NOT NULL DEFAULT 'en',
  upc TEXT,
  alt_upcs TEXT[] NOT NULL DEFAULT '{}',
  asin TEXT,
  manapool_id TEXT,
  verified_urls JSONB NOT NULL DEFAULT '{}'::jsonb,
  verified_fields TEXT[] NOT NULL DEFAULT '{}',
  match_source TEXT NOT NULL DEFAULT 'auto',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_mappings_upc
  ON product_mappings (upc)
  WHERE upc IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_product_mappings_asin
  ON product_mappings (asin)
  WHERE asin IS NOT NULL;

CREATE TABLE IF NOT EXISTS mapping_audit_log (
  id BIGSERIAL PRIMARY KEY,
  tcgplayer_id BIGINT NOT NULL REFERENCES product_mappings(tcgplayer_id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  changed_fields JSONB NOT NULL,
  previous_values JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mapping_audit_log_tcgplayer_id
  ON mapping_audit_log (tcgplayer_id, created_at DESC);
