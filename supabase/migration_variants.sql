-- ============================================================
-- Friends Wear — Migration: Product Variants & DB Shipping Setup
-- ============================================================

-- 1. Create product_variants table
CREATE TABLE IF NOT EXISTS public.product_variants (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id bigint NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  color text NOT NULL DEFAULT '',
  size text NOT NULL DEFAULT '',
  stock_quantity integer NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  barcode text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT unique_product_color_size UNIQUE (product_id, color, size)
);

CREATE INDEX IF NOT EXISTS idx_product_variants_product ON public.product_variants(product_id);
CREATE INDEX IF NOT EXISTS idx_product_variants_barcode ON public.product_variants(barcode);

-- RLS for product_variants
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Variants viewable" ON public.product_variants;
DROP POLICY IF EXISTS "Variants insert" ON public.product_variants;
DROP POLICY IF EXISTS "Variants update" ON public.product_variants;
DROP POLICY IF EXISTS "Variants delete" ON public.product_variants;

CREATE POLICY "Variants viewable" ON public.product_variants FOR SELECT TO authenticated USING (true);
CREATE POLICY "Variants insert" ON public.product_variants FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Variants update" ON public.product_variants FOR UPDATE TO authenticated USING (true);
CREATE POLICY "Variants delete" ON public.product_variants FOR DELETE TO authenticated USING (true);

-- 2. Add shipping_cost column to orders table if not present
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'shipping_cost'
  ) THEN
    ALTER TABLE public.orders ADD COLUMN shipping_cost numeric NOT NULL DEFAULT 0;
  END IF;
END $$;

-- 3. Upgrade / Ensure shipping_rates table structure
CREATE TABLE IF NOT EXISTS public.shipping_rates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  zone text NOT NULL UNIQUE,
  zone_name_ar text,
  shipping_price numeric NOT NULL DEFAULT 0,
  rejection_fee numeric NOT NULL DEFAULT 0,
  updated_at timestamptz DEFAULT now()
);

-- Make sure columns exist if shipping_rates existed previously with different schema
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='shipping_rates' AND column_name='zone') THEN
    ALTER TABLE public.shipping_rates ADD COLUMN zone text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='shipping_rates' AND column_name='zone_name_ar') THEN
    ALTER TABLE public.shipping_rates ADD COLUMN zone_name_ar text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='shipping_rates' AND column_name='shipping_price') THEN
    ALTER TABLE public.shipping_rates ADD COLUMN shipping_price numeric NOT NULL DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='shipping_rates' AND column_name='rejection_fee') THEN
    ALTER TABLE public.shipping_rates ADD COLUMN rejection_fee numeric NOT NULL DEFAULT 0;
  END IF;
END $$;

-- Insert / Update default shipping rates
INSERT INTO public.shipping_rates (zone, zone_name_ar, shipping_price, rejection_fee)
VALUES 
  ('cairo', 'القاهرة والجيزة', 60, 30),
  ('delta', 'الدلتا والقناة', 65, 35),
  ('upper_egypt', 'الصعيد والحدود', 85, 40)
ON CONFLICT (zone) DO UPDATE 
SET 
  zone_name_ar = EXCLUDED.zone_name_ar,
  shipping_price = EXCLUDED.shipping_price,
  rejection_fee = EXCLUDED.rejection_fee;

-- 4. Data Migration Function: Migrate existing flat products to Parent-Variant structure
DO $$
DECLARE
  prod_rec RECORD;
  canonical_id bigint;
  var_rec RECORD;
BEGIN
  -- Check if products still has old size/color columns to migrate
  IF EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'color'
  ) THEN
    -- Iterate over distinct product names
    FOR prod_rec IN SELECT DISTINCT name FROM public.products LOOP
      -- Find canonical parent product ID (prefer row with image or min ID)
      SELECT id INTO canonical_id
      FROM public.products
      WHERE name = prod_rec.name
      ORDER BY (image_url IS NOT NULL AND image_url <> '') DESC, id ASC
      LIMIT 1;

      -- Create variants for all rows sharing this product name
      FOR var_rec IN 
        SELECT id, color, size, stock_quantity, barcode 
        FROM public.products 
        WHERE name = prod_rec.name 
      LOOP
        INSERT INTO public.product_variants (product_id, color, size, stock_quantity, barcode)
        VALUES (
          canonical_id,
          COALESCE(var_rec.color, ''),
          COALESCE(var_rec.size, ''),
          COALESCE(var_rec.stock_quantity, 0),
          var_rec.barcode
        )
        ON CONFLICT (product_id, color, size) DO UPDATE
        SET stock_quantity = public.product_variants.stock_quantity + EXCLUDED.stock_quantity;

        -- Update historical order_items referencing non-canonical products to canonical_id
        IF var_rec.id <> canonical_id THEN
          UPDATE public.order_items 
          SET product_id = canonical_id 
          WHERE product_id = var_rec.id;
        END IF;
      END LOOP;

      -- Delete non-canonical product rows
      DELETE FROM public.products 
      WHERE name = prod_rec.name AND id <> canonical_id;
    END FOR;
  END IF;
END $$;
