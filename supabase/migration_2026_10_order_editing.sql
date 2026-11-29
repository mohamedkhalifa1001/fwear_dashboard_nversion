-- ============================================================================
-- Friends Wear — Production-Safe Migration: Order Editing, Settlement, Notes & Stock Sync
-- ============================================================================
-- CRITICAL SAFETY GUARANTEES:
-- 1. Purely additive schema changes (ADD COLUMN IF NOT EXISTS, nullable, no defaults
--    that rewrite historical rows, no DROP TABLE / TRUNCATE / DELETE of order data).
-- 2. Strict SECURITY DEFINER hardening:
--    - Every SECURITY DEFINER function has a fixed `SET search_path = public, pg_temp`.
--    - Every public RPC verifies both authentication (`auth.uid() IS NOT NULL`) AND
--      staff authorization via `public.profiles` (`role IN ('admin', 'manager', 'employee')`),
--      with role-specific restrictions (`admin`/`manager` for settlement, price overrides,
--      order deletion, and shipping batch deletion).
--    - Internal helper `public._apply_item_stock` has all privileges revoked from
--      `PUBLIC, anon, authenticated` AND enforces a transaction-local guard
--      (`current_setting('friends.internal_stock_call', true) = '1'`).
-- 3. Atomic, deadlock-free stock synchronization:
--    - Canonical lock ordering across all RPCs:
--      `shipment_batches` -> `orders` -> `order_items (ORDER BY id ASC)` ->
--      `products (ORDER BY id ASC)` -> `product_variants (ORDER BY id ASC)`.
--    - `products.stock_quantity` is continuously maintained equal to
--      `SUM(product_variants.stock_quantity)` both inside `_apply_item_stock` and via an
--      `AFTER INSERT OR UPDATE OR DELETE` trigger on `public.product_variants`.
--    - Historical orders referencing a deleted variant do NOT resurrect the variant by default
--      (opt-in only via `friends.recreate_deleted_variants = '1'`); if the product still has
--      variants the restore is skipped with a NOTICE so parent and variant totals stay consistent.
-- 4. Server-authoritative pricing & legacy order total preservation:
--    - `place_new_order` computes subtotal and total_price on the server from locked
--      `products.price` rows and never trusts client-supplied `total_price`.
--    - Legacy orders (`shipping_cost IS NULL AND discount_amount IS NULL`) never
--      fabricate historical shipping or discount values and strictly preserve their
--      original `total_price` when items and governorate are unchanged.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. ADDITIVE COLUMNS, CONSTRAINTS, VARIANT BACKFILL & STOCK TRIGGER
-- ============================================================================
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS shipping_cost        numeric;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount_amount      numeric;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS courier_note         text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS amount_collected     numeric;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS amount_collected_at  timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS amount_collected_by  uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS variant_id      bigint REFERENCES public.product_variants(id) ON DELETE SET NULL;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS notes           text;

CREATE INDEX IF NOT EXISTS idx_order_items_variant ON public.order_items(variant_id);

-- Drop unsafe public variant stock helper if it ever existed in a test/staging environment
DROP FUNCTION IF EXISTS public.adjust_variant_stock(bigint, integer);

-- Ensure orders.status and orders.delivery_status CHECK constraints support all application states
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN (
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) LIKE '%delivery_status%'
        OR pg_get_constraintdef(oid) LIKE '%status%'
      )
  ) LOOP
    EXECUTE 'ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS ' || quote_ident(r.conname);
  END LOOP;
END $$;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_status_check
  CHECK (status IN (
    'pending',
    'confirmed',
    'preparing',
    'in_delivery',
    'shipped',
    'delivered',
    'cancelled',
    'returned'
  )) NOT VALID;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_delivery_status_check
  CHECK (delivery_status IS NULL OR delivery_status IN (
    'pending',
    'delivered',
    'partially_delivered',
    'not_delivered',
    'returned',
    'refused',
    'refused_and_paid',
    'refused_refused',
    'recycled'
  )) NOT VALID;

-- Backfill order_items.variant_id for existing rows where a unique matching variant exists
UPDATE public.order_items oi
SET variant_id = pv.id
FROM public.product_variants pv
WHERE oi.variant_id IS NULL
  AND oi.product_id IS NOT NULL
  AND pv.product_id = oi.product_id
  AND LOWER(BTRIM(COALESCE(pv.color, ''))) = LOWER(BTRIM(COALESCE(oi.color, '')))
  AND LOWER(BTRIM(COALESCE(pv.size, '')))  = LOWER(BTRIM(COALESCE(oi.size, '')));

-- Trigger to keep products.stock_quantity strictly equal to SUM(product_variants.stock_quantity)
-- even when variants are inserted/updated/deleted directly via productActions.js
CREATE OR REPLACE FUNCTION public.sync_parent_product_stock_from_variants()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pid bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_pid := OLD.product_id;
  ELSE
    v_pid := NEW.product_id;
  END IF;

  IF v_pid IS NOT NULL THEN
    UPDATE public.products p
    SET stock_quantity = COALESCE((
      SELECT SUM(pv.stock_quantity)
      FROM public.product_variants pv
      WHERE pv.product_id = v_pid
    ), 0)
    WHERE p.id = v_pid;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.product_id IS DISTINCT FROM NEW.product_id AND OLD.product_id IS NOT NULL THEN
    UPDATE public.products p
    SET stock_quantity = COALESCE((
      SELECT SUM(pv.stock_quantity)
      FROM public.product_variants pv
      WHERE pv.product_id = OLD.product_id
    ), 0)
    WHERE p.id = OLD.product_id;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_parent_product_stock ON public.product_variants;
CREATE TRIGGER trg_sync_parent_product_stock
  AFTER INSERT OR UPDATE OF stock_quantity, product_id OR DELETE
  ON public.product_variants
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_parent_product_stock_from_variants();

-- NOTE: Automatic bulk reconciliation of existing `products.stock_quantity` against
-- `SUM(product_variants.stock_quantity)` is intentionally omitted from this migration.
-- Run `supabase/diagnostic_stock_discrepancies.sql` first to inspect the before/after
-- discrepancy report and approve any stock reconciliation explicitly.

-- ============================================================================
-- 2. AUTHORIZATION & SHIPPING ZONE HELPERS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_caller_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role
  FROM public.profiles
  WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_manager()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'manager')
  );
$$;

-- Restrict direct table DELETE on public.orders to admin/manager so employees cannot bypass delete_order_and_restore_stock
DROP POLICY IF EXISTS "Authenticated can delete orders" ON public.orders;
CREATE POLICY "Authenticated can delete orders"
  ON public.orders
  FOR DELETE
  TO authenticated
  USING (public.is_admin_or_manager());

-- Resolve shipping zone from Arabic governorate in address (returns NULL if unknown/unmatched)
-- Corrected zones:
--   cairo       : القاهرة, الجيزة, القليوبية (60)
--   delta       : الإسكندرية, الشرقية, الدقهلية, الغربية, المنوفية, البحيرة, كفر الشيخ, دمياط,
--                 الإسماعيلية, السويس, بورسعيد, بني سويف, الفيوم (65)
--   upper_egypt : المنيا, أسيوط, سوهاج, قنا, الأقصر, أسوان, البحر الأحمر, الوادي الجديد,
--                 مطروح, شمال سيناء, جنوب سيناء (85)
CREATE OR REPLACE FUNCTION public.resolve_shipping_zone(p_address text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_addr text := translate(BTRIM(COALESCE(p_address, '')), 'أإآة', 'اااه');
  v_last text;
BEGIN
  IF v_addr = '' THEN
    RETURN NULL;
  END IF;

  -- Check the trailing comma-separated segment first (standard governorate position)
  v_last := BTRIM( regexp_replace(v_addr, '^.*,', '') );

  IF v_last IN ('القاهره', 'الجيزه', 'القليوبيه') THEN
    RETURN 'cairo';
  ELSIF v_last IN (
    'الفيوم', 'الاسكندريه', 'الشرقيه', 'الدقهليه', 'الغربيه', 'المنوفيه',
    'البحيره', 'كفر الشيخ', 'دمياط', 'الاسماعيليه', 'السويس', 'بورسعيد', 'بني سويف'
  ) THEN
    RETURN 'delta';
  ELSIF v_last IN (
    'اسيوط', 'المنيا', 'سوهاج', 'قنا', 'الاقصر', 'اسوان',
    'البحر الاحمر', 'الوادي الجديد', 'مطروح', 'شمال سيناء', 'جنوب سيناء'
  ) THEN
    RETURN 'upper_egypt';
  END IF;

  -- Fallback substring check across the full address
  IF v_addr LIKE '%القاهره%' OR v_addr LIKE '%الجيزه%' OR v_addr LIKE '%القليوبيه%' THEN
    RETURN 'cairo';
  ELSIF v_addr LIKE '%اسيوط%' OR v_addr LIKE '%المنيا%' OR v_addr LIKE '%سوهاج%'
     OR v_addr LIKE '%قنا%' OR v_addr LIKE '%الاقصر%' OR v_addr LIKE '%اسوان%'
     OR v_addr LIKE '%البحر الاحمر%' OR v_addr LIKE '%الوادي الجديد%'
     OR v_addr LIKE '%مطروح%' OR v_addr LIKE '%شمال سيناء%' OR v_addr LIKE '%جنوب سيناء%' THEN
    RETURN 'upper_egypt';
  ELSIF v_addr LIKE '%الفيوم%' OR v_addr LIKE '%الاسكندريه%' OR v_addr LIKE '%الشرقيه%'
     OR v_addr LIKE '%الدقهليه%' OR v_addr LIKE '%الغربيه%' OR v_addr LIKE '%المنوفيه%'
     OR v_addr LIKE '%البحيره%' OR v_addr LIKE '%كفر الشيخ%'
     OR v_addr LIKE '%دمياط%' OR v_addr LIKE '%الاسماعيليه%' OR v_addr LIKE '%السويس%'
     OR v_addr LIKE '%بورسعيد%' OR v_addr LIKE '%بني سويف%' THEN
    RETURN 'delta';
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_shipping_rate(p_address text)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_zone  text;
  v_price numeric;
BEGIN
  v_zone := public.resolve_shipping_zone(p_address);
  IF v_zone IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT shipping_price
  INTO v_price
  FROM public.shipping_rates
  WHERE zone = v_zone
  LIMIT 1;

  IF v_price IS NOT NULL AND v_price > 0 THEN
    RETURN v_price;
  END IF;

  RETURN CASE v_zone
    WHEN 'cairo' THEN 60
    WHEN 'delta' THEN 65
    WHEN 'upper_egypt' THEN 85
    ELSE NULL
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.get_caller_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin_or_manager() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.resolve_shipping_zone(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.resolve_shipping_rate(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_caller_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin_or_manager() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_shipping_zone(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_shipping_rate(text) TO authenticated, service_role;

-- ============================================================================
-- 3. INTERNAL ATOMIC STOCK HELPER (NOT CALLABLE BY BROWSER ROLES)
-- ============================================================================
-- p_delta < 0 : deduct stock (order creation, adding item, increasing quantity, reversing return)
-- p_delta > 0 : restore stock (removing item, decreasing quantity, return/cancel/delete)
-- Lock hierarchy: caller pre-locks `orders` -> `order_items` -> `products (ORDER BY id ASC)`,
-- and `_apply_item_stock` locks `products` then `product_variants`.
CREATE OR REPLACE FUNCTION public._apply_item_stock(
  p_product_id  bigint,
  p_variant_id  bigint,
  p_color       text,
  p_size        text,
  p_delta       integer,
  p_name        text
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prod_stock   integer;
  v_has_variants boolean;
  v_var_id       bigint;
  v_var_stock    integer;
  v_var_color    text;
  v_var_size     text;
  v_clean_color  text := BTRIM(COALESCE(p_color, ''));
  v_clean_size   text := BTRIM(COALESCE(p_size, ''));
BEGIN
  -- Defense-in-depth: block any direct call not originating from an authorized order RPC
  IF COALESCE(current_setting('friends.internal_stock_call', true), '') <> '1' THEN
    RAISE EXCEPTION 'Direct invocation of _apply_item_stock is forbidden';
  END IF;

  IF p_delta = 0 THEN
    RETURN p_variant_id;
  END IF;

  IF p_product_id IS NULL THEN
    IF p_delta < 0 THEN
      RAISE EXCEPTION 'Cannot deduct stock for item "%" because product_id is NULL', COALESCE(p_name, '');
    END IF;
    -- Historical item whose parent product was deleted (ON DELETE SET NULL): skip restoration safely
    RETURN NULL;
  END IF;

  -- 1. Lock parent product row
  SELECT stock_quantity
  INTO v_prod_stock
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    IF p_delta < 0 THEN
      RAISE EXCEPTION 'Product ID % ("%") not found', p_product_id, COALESCE(p_name, '');
    END IF;
    RETURN NULL;
  END IF;

  -- 2. Check whether this product uses variants
  SELECT EXISTS (
    SELECT 1 FROM public.product_variants WHERE product_id = p_product_id
  ) INTO v_has_variants;

  IF v_has_variants OR p_variant_id IS NOT NULL OR (p_delta > 0 AND (v_clean_color <> '' OR v_clean_size <> '')) THEN
    -- 2a. Resolve & lock the specific variant row
    IF p_variant_id IS NOT NULL THEN
      SELECT id, color, size, stock_quantity
      INTO v_var_id, v_var_color, v_var_size, v_var_stock
      FROM public.product_variants
      WHERE id = p_variant_id
        AND product_id = p_product_id
      FOR UPDATE;

      IF NOT FOUND AND p_delta < 0 THEN
        RAISE EXCEPTION 'Variant ID % does not belong to product "%" (ID %) or was deleted',
          p_variant_id, COALESCE(p_name, ''), p_product_id;
      END IF;

      -- Verify color/size compatibility if variant was found and color/size were provided
      IF v_var_id IS NOT NULL AND (
           (v_clean_color <> '' AND LOWER(v_clean_color) <> LOWER(BTRIM(COALESCE(v_var_color, ''))))
        OR (v_clean_size  <> '' AND LOWER(v_clean_size)  <> LOWER(BTRIM(COALESCE(v_var_size, ''))))
      ) THEN
        RAISE EXCEPTION 'Variant ID % (% / %) does not match requested color/size (% / %) for product "%"',
          p_variant_id, COALESCE(v_var_color, ''), COALESCE(v_var_size, ''),
          v_clean_color, v_clean_size, COALESCE(p_name, '');
      END IF;
    END IF;

    -- Fallback lookup by normalized (product_id, color, size) when p_variant_id is NULL or was deleted
    IF v_var_id IS NULL THEN
      SELECT id, color, size, stock_quantity
      INTO v_var_id, v_var_color, v_var_size, v_var_stock
      FROM public.product_variants
      WHERE product_id = p_product_id
        AND LOWER(BTRIM(COALESCE(color, ''))) = LOWER(v_clean_color)
        AND LOWER(BTRIM(COALESCE(size, '')))  = LOWER(v_clean_size)
      ORDER BY (COALESCE(color, '') = v_clean_color AND COALESCE(size, '') = v_clean_size) DESC, id ASC
      LIMIT 1
      FOR UPDATE;
    END IF;

    IF v_var_id IS NOT NULL THEN
      IF p_delta < 0 AND (v_var_stock + p_delta) < 0 THEN
        RAISE EXCEPTION 'Insufficient stock for product "%" (% / %). Available: %, Requested: %',
          COALESCE(p_name, ''), COALESCE(v_var_color, ''), COALESCE(v_var_size, ''), v_var_stock, -p_delta;
      END IF;

      UPDATE public.product_variants
      SET stock_quantity = stock_quantity + p_delta
      WHERE id = v_var_id;

      -- Keep parent products.stock_quantity synchronized as the exact aggregate of its variants
      UPDATE public.products
      SET stock_quantity = (
        SELECT COALESCE(SUM(stock_quantity), 0)
        FROM public.product_variants
        WHERE product_id = p_product_id
      )
      WHERE id = p_product_id;

      RETURN v_var_id;
    ELSE
      -- Variant row does not exist
      IF p_delta < 0 THEN
        RAISE EXCEPTION 'Variant (color: "%", size: "%") not found for product "%" (ID %)',
          v_clean_color, v_clean_size, COALESCE(p_name, ''), p_product_id;
      ELSE
        -- Restoring stock (p_delta > 0) for a historical order item whose variant was later deleted:
        -- Do NOT automatically recreate deleted product variants unless explicitly enabled via
        -- `friends.recreate_deleted_variants = '1'`, so discontinued variants do not silently
        -- reappear in active catalog sales.
        IF COALESCE(current_setting('friends.recreate_deleted_variants', true), '') = '1' THEN
          INSERT INTO public.product_variants (
            product_id,
            color,
            size,
            stock_quantity
          ) VALUES (
            p_product_id,
            v_clean_color,
            v_clean_size,
            p_delta
          )
          ON CONFLICT (product_id, color, size)
          DO UPDATE SET stock_quantity = public.product_variants.stock_quantity + EXCLUDED.stock_quantity
          RETURNING id INTO v_var_id;

          UPDATE public.products
          SET stock_quantity = (
            SELECT COALESCE(SUM(stock_quantity), 0)
            FROM public.product_variants
            WHERE product_id = p_product_id
          )
          WHERE id = p_product_id;

          RETURN v_var_id;
        ELSIF NOT v_has_variants THEN
          -- Product has no remaining variants at all: restore to flat parent product stock
          UPDATE public.products
          SET stock_quantity = stock_quantity + p_delta
          WHERE id = p_product_id;
          RETURN NULL;
        ELSE
          -- Product still uses active variants: do not resurrect the deleted variant and do not
          -- desynchronize products.stock_quantity from SUM(product_variants.stock_quantity).
          RAISE NOTICE 'Skipped restoring % units for deleted variant (% / %) on product "%" (ID %)',
            p_delta, v_clean_color, v_clean_size, COALESCE(p_name, ''), p_product_id;
          RETURN NULL;
        END IF;
      END IF;
    END IF;
  ELSE
    -- 2b. Legacy flat product without rows in product_variants and no variant attributes
    IF p_delta < 0 AND (v_prod_stock + p_delta) < 0 THEN
      RAISE EXCEPTION 'Insufficient stock for product "%". Available: %, Requested: %',
        COALESCE(p_name, ''), v_prod_stock, -p_delta;
    END IF;

    UPDATE public.products
    SET stock_quantity = stock_quantity + p_delta
    WHERE id = p_product_id;

    RETURN NULL;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._apply_item_stock(bigint, bigint, text, text, integer, text) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 4. RPC: place_new_order (Server-Authoritative Pricing & Atomic Variant Stock)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.place_new_order(
  order_data jsonb,
  items_data jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_role   text;
  v_user_id       uuid;
  new_order       public.orders%ROWTYPE;
  item            jsonb;
  v_pid           bigint;
  v_vid           bigint;
  v_resolved_vid  bigint;
  v_qty           integer;
  v_prod          record;
  v_unit_price    numeric;
  v_subtotal      numeric := 0;
  v_address       text;
  v_zone_rate     numeric;
  v_passed_ship   numeric;
  v_shipping      numeric;
  v_passed_disc   numeric;
  v_discount      numeric;
  v_total_price   numeric;
  v_status        text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_caller_role := public.get_caller_role();
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'Unauthorized: active staff profile required';
  END IF;

  IF items_data IS NULL OR jsonb_typeof(items_data) <> 'array' OR jsonb_array_length(items_data) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item';
  END IF;

  order_data := COALESCE(order_data, '{}'::jsonb);

  v_user_id := COALESCE(NULLIF(BTRIM(order_data ->> 'user_id'), '')::uuid, auth.uid());
  IF v_user_id <> auth.uid() AND v_caller_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Unauthorized: cannot place an order on behalf of another user';
  END IF;

  v_status := COALESCE(NULLIF(BTRIM(order_data ->> 'status'), ''), 'pending');
  IF v_status NOT IN ('pending', 'confirmed', 'preparing', 'shipped', 'delivered') THEN
    RAISE EXCEPTION 'Invalid initial order status "%"', v_status;
  END IF;

  PERFORM set_config('friends.internal_stock_call', '1', true);

  -- 1. Pre-lock all referenced products in deterministic ascending ID order to prevent deadlocks
  PERFORM 1
  FROM public.products
  WHERE id IN (
    SELECT DISTINCT NULLIF(BTRIM(elem ->> 'product_id'), '')::bigint
    FROM jsonb_array_elements(items_data) AS elem
    WHERE NULLIF(BTRIM(elem ->> 'product_id'), '') ~ '^\d+$'
  )
  ORDER BY id ASC
  FOR UPDATE;

  -- 2. Validate all items and compute server-authoritative subtotal from locked products
  FOR item IN SELECT * FROM jsonb_array_elements(items_data) LOOP
    IF NULLIF(BTRIM(item ->> 'product_id'), '') IS NULL OR (item ->> 'product_id') !~ '^\d+$' THEN
      RAISE EXCEPTION 'Invalid or missing product_id in order items';
    END IF;
    IF (item ->> 'quantity') IS NULL OR (item ->> 'quantity') !~ '^\d+$' THEN
      RAISE EXCEPTION 'Invalid item quantity "%" (must be a positive integer)', COALESCE(item ->> 'quantity', 'NULL');
    END IF;

    v_pid := (item ->> 'product_id')::bigint;
    v_qty := (item ->> 'quantity')::integer;

    IF v_qty <= 0 OR v_qty > 10000 THEN
      RAISE EXCEPTION 'Item quantity (%) must be between 1 and 10000', v_qty;
    END IF;

    SELECT id, name, price
    INTO v_prod
    FROM public.products
    WHERE id = v_pid;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product ID % not found', v_pid;
    END IF;

    v_subtotal := v_subtotal + (v_prod.price * v_qty);
  END LOOP;

  -- 3. Resolve & validate shipping_cost, discount_amount, and server-authoritative total_price
  v_address     := NULLIF(BTRIM(order_data ->> 'customer_address'), '');
  v_zone_rate   := public.resolve_shipping_rate(v_address);
  v_passed_ship := NULLIF(BTRIM(order_data ->> 'shipping_cost'), '')::numeric;
  v_passed_disc := NULLIF(BTRIM(order_data ->> 'discount_amount'), '')::numeric;

  IF v_passed_ship IS NOT NULL AND (v_passed_ship < 0 OR v_passed_ship > 100000) THEN
    RAISE EXCEPTION 'Invalid shipping_cost (%)', v_passed_ship;
  END IF;
  IF v_passed_disc IS NOT NULL AND v_passed_disc < 0 THEN
    RAISE EXCEPTION 'discount_amount cannot be negative';
  END IF;

  -- Use server-resolved zone rate when the governorate is recognized; otherwise fall back to validated client shipping_cost
  v_shipping := COALESCE(v_zone_rate, v_passed_ship, 0);

  IF v_passed_disc IS NOT NULL THEN
    IF v_passed_disc > v_subtotal THEN
      RAISE EXCEPTION 'discount_amount (%) cannot exceed items subtotal (%)', v_passed_disc, v_subtotal;
    END IF;
    v_discount := v_passed_disc;
  ELSIF NULLIF(BTRIM(order_data ->> 'total_price'), '') IS NOT NULL THEN
    -- Backward compatibility for legacy frontend callers that do not pass `discount_amount` explicitly:
    -- recover implied promotional discount from (v_subtotal + v_shipping - passed_total_price) bounded to [0, v_subtotal]
    v_discount := LEAST(
      GREATEST((v_subtotal + v_shipping) - (order_data ->> 'total_price')::numeric, 0),
      v_subtotal
    );
  ELSE
    v_discount := 0;
  END IF;

  v_total_price := GREATEST(0, v_subtotal - v_discount) + v_shipping;

  -- 4. Insert the order (invoice default and trg_order_barcode trigger remain intact)
  INSERT INTO public.orders (
    user_id,
    customer_id,
    customer_name,
    customer_phone,
    customer_address,
    total_price,
    status,
    shipping_cost,
    discount_amount,
    courier_note
  ) VALUES (
    v_user_id,
    NULLIF(BTRIM(order_data ->> 'customer_id'), '')::bigint,
    COALESCE(BTRIM(order_data ->> 'customer_name'), ''),
    COALESCE(BTRIM(order_data ->> 'customer_phone'), ''),
    v_address,
    v_total_price,
    v_status,
    v_shipping,
    v_discount,
    NULLIF(BTRIM(order_data ->> 'courier_note'), '')
  )
  RETURNING * INTO new_order;

  -- 5. Insert order items and deduct variant + parent stock atomically
  FOR item IN SELECT * FROM jsonb_array_elements(items_data) LOOP
    v_pid := (item ->> 'product_id')::bigint;
    v_vid := NULLIF(BTRIM(item ->> 'variant_id'), '')::bigint;
    v_qty := (item ->> 'quantity')::integer;

    SELECT id, name, price, image_url
    INTO v_prod
    FROM public.products
    WHERE id = v_pid;

    v_unit_price := v_prod.price;

    v_resolved_vid := public._apply_item_stock(
      v_pid,
      v_vid,
      item ->> 'color',
      item ->> 'size',
      -v_qty,
      COALESCE(NULLIF(BTRIM(item ->> 'name'), ''), v_prod.name)
    );

    INSERT INTO public.order_items (
      order_id,
      product_id,
      variant_id,
      name,
      size,
      color,
      quantity,
      unit_price,
      image_url,
      notes
    ) VALUES (
      new_order.id,
      v_pid,
      v_resolved_vid,
      COALESCE(NULLIF(BTRIM(item ->> 'name'), ''), v_prod.name),
      item ->> 'size',
      item ->> 'color',
      v_qty,
      v_unit_price,
      COALESCE(NULLIF(BTRIM(item ->> 'image_url'), ''), v_prod.image_url),
      NULLIF(BTRIM(item ->> 'notes'), '')
    );
  END LOOP;

  RETURN jsonb_build_object(
    'order_id', new_order.id,
    'invoice', new_order.invoice,
    'barcode', new_order.barcode,
    'subtotal', v_subtotal,
    'shipping_cost', v_shipping,
    'discount_amount', v_discount,
    'total_price', v_total_price
  );
END;
$$;

REVOKE ALL ON FUNCTION public.place_new_order(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_new_order(jsonb, jsonb) TO authenticated, service_role;

-- ============================================================================
-- 5. RPC: edit_order_items & update_existing_order (Diff-Based, Price-Preserving, Legacy-Safe)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.edit_order_items(
  p_order_id   bigint,
  p_order_data jsonb,
  p_items      jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_role       text;
  v_is_mgr            boolean;
  v_order             public.orders%ROWTYPE;
  v_old               public.order_items%ROWTYPE;
  v_item              jsonb;
  v_id                bigint;
  v_new_id            bigint;
  v_qty               integer;
  v_pid               bigint;
  v_vid               bigint;
  v_resolved_vid      bigint;
  v_prod              record;
  v_price             numeric;
  v_price_override    numeric;
  v_explicit_ids      bigint[] := '{}';
  v_seen_ids          bigint[] := '{}';
  v_keep_ids          bigint[] := '{}';
  v_items_changed     boolean := false;
  v_old_item_count    integer := 0;
  v_kept_existing_cnt integer := 0;
  v_old_subtotal      numeric := 0;
  v_new_subtotal      numeric := 0;
  v_passed_shipping   numeric;
  v_passed_discount   numeric;
  v_shipping          numeric;
  v_discount          numeric;
  v_total             numeric;
  v_new_address       text;
  v_old_zone          text;
  v_new_zone          text;
  v_old_zone_rate     numeric;
  v_new_zone_rate     numeric;
  v_gov_changed       boolean := false;
  v_status            text;
  v_restore_qty       integer;
BEGIN
  -- 1. Authenticate & authorize caller (Shared confirmation queue: admin, manager, employee)
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_caller_role := public.get_caller_role();
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'Unauthorized: active staff profile required';
  END IF;
  v_is_mgr := v_caller_role IN ('admin', 'manager');

  -- 2. Validate payload structure
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item';
  END IF;

  p_order_data := COALESCE(p_order_data, '{}'::jsonb);

  -- 3. Canonical Lock Step 1: Lock target order row
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  -- 4. Enforce allowed status rules
  IF v_order.status <> 'pending' THEN
    RAISE EXCEPTION 'Order items can only be edited while the order status is pending (current status: %)', v_order.status;
  END IF;

  IF COALESCE(v_order.delivery_status, 'pending') <> 'pending' THEN
    RAISE EXCEPTION 'Order items cannot be edited after delivery status has progressed (current delivery_status: %)', v_order.delivery_status;
  END IF;

  v_status := COALESCE(NULLIF(BTRIM(p_order_data ->> 'status'), ''), v_order.status);
  IF v_status NOT IN ('pending', 'confirmed') THEN
    RAISE EXCEPTION 'Invalid target status "%" in edit_order_items; only pending or confirmed allowed', v_status;
  END IF;

  -- 5. Canonical Lock Step 2: Pre-lock all existing order_items of this order in ascending ID order
  PERFORM 1
  FROM public.order_items
  WHERE order_id = p_order_id
  ORDER BY id ASC
  FOR UPDATE;

  SELECT COUNT(*), COALESCE(SUM(unit_price * quantity), 0)
  INTO v_old_item_count, v_old_subtotal
  FROM public.order_items
  WHERE order_id = p_order_id;

  PERFORM set_config('friends.internal_stock_call', '1', true);

  -- 6. Canonical Lock Step 3: Pre-lock all existing and newly requested products in ascending ID order
  PERFORM 1
  FROM public.products
  WHERE id IN (
    SELECT product_id FROM public.order_items WHERE order_id = p_order_id AND product_id IS NOT NULL
    UNION
    SELECT NULLIF(BTRIM(elem ->> 'product_id'), '')::bigint
    FROM jsonb_array_elements(p_items) AS elem
    WHERE NULLIF(BTRIM(elem ->> 'product_id'), '') ~ '^\d+$'
  )
  ORDER BY id ASC
  FOR UPDATE;

  -- Collect all explicitly supplied order_item IDs in the payload first
  SELECT COALESCE(array_agg((elem ->> 'id')::bigint), '{}')
  INTO v_explicit_ids
  FROM jsonb_array_elements(p_items) AS elem
  WHERE NULLIF(BTRIM(elem ->> 'id'), '') ~ '^\d+$';

  -- 7. Process each item in p_items
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF (v_item ->> 'quantity') IS NULL OR (v_item ->> 'quantity') !~ '^\d+$' THEN
      RAISE EXCEPTION 'Invalid item quantity "%" (must be a positive integer)', COALESCE(v_item ->> 'quantity', 'NULL');
    END IF;

    v_qty := (v_item ->> 'quantity')::integer;
    IF v_qty <= 0 OR v_qty > 10000 THEN
      RAISE EXCEPTION 'Item quantity (%) must be between 1 and 10000', v_qty;
    END IF;

    IF NULLIF(BTRIM(v_item ->> 'id'), '') IS NOT NULL AND (v_item ->> 'id') !~ '^\d+$' THEN
      RAISE EXCEPTION 'Invalid order_item id "%"', v_item ->> 'id';
    END IF;
    v_id := NULLIF(BTRIM(v_item ->> 'id'), '')::bigint;

    -- Backward-compatibility for legacy `update_existing_order` callers that omit `id` on existing items:
    -- if the payload item did not include an `id` key and is not marked `is_new`, match an unclaimed
    -- existing order_items row with the same (product_id, color, size) so historical unit_price is preserved.
    IF v_id IS NULL
       AND NOT (v_item ? 'id')
       AND COALESCE((v_item ->> 'is_new')::boolean, false) = false
       AND NULLIF(BTRIM(v_item ->> 'product_id'), '') ~ '^\d+$' THEN
      SELECT oi.id INTO v_id
      FROM public.order_items oi
      WHERE oi.order_id = p_order_id
        AND oi.product_id = (v_item ->> 'product_id')::bigint
        AND LOWER(BTRIM(COALESCE(oi.color, ''))) = LOWER(BTRIM(COALESCE(v_item ->> 'color', '')))
        AND LOWER(BTRIM(COALESCE(oi.size, '')))  = LOWER(BTRIM(COALESCE(v_item ->> 'size', '')))
        AND NOT (oi.id = ANY(v_seen_ids))
        AND NOT (oi.id = ANY(v_explicit_ids))
      ORDER BY oi.id ASC
      LIMIT 1;
    END IF;

    IF v_id IS NOT NULL THEN
      -- 7a. Existing order_item row
      IF v_id = ANY(v_seen_ids) THEN
        RAISE EXCEPTION 'Duplicate order_item id % in payload', v_id;
      END IF;
      v_seen_ids := array_append(v_seen_ids, v_id);

      SELECT * INTO v_old
      FROM public.order_items
      WHERE id = v_id
        AND order_id = p_order_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Order item % does not belong to order %', v_id, p_order_id;
      END IF;

      -- Prevent mutating product_id, color, or size in-place on an existing item row
      IF (NULLIF(BTRIM(v_item ->> 'product_id'), '') IS NOT NULL
          AND (v_item ->> 'product_id')::bigint IS DISTINCT FROM v_old.product_id)
         OR (v_item ? 'color' AND COALESCE(BTRIM(v_item ->> 'color'), '') IS DISTINCT FROM COALESCE(BTRIM(v_old.color), ''))
         OR (v_item ? 'size'  AND COALESCE(BTRIM(v_item ->> 'size'), '')  IS DISTINCT FROM COALESCE(BTRIM(v_old.size), '')) THEN
        RAISE EXCEPTION 'Cannot change product/color/size of existing order item % in-place; remove it and add a new item instead', v_id;
      END IF;

      v_keep_ids := array_append(v_keep_ids, v_id);
      v_kept_existing_cnt := v_kept_existing_cnt + 1;

      -- Apply stock delta ONLY if quantity changed (never double-deduct!)
      IF v_qty <> v_old.quantity THEN
        v_items_changed := true;
        v_resolved_vid := public._apply_item_stock(
          v_old.product_id,
          v_old.variant_id,
          v_old.color,
          v_old.size,
          -(v_qty - v_old.quantity),
          v_old.name
        );

        UPDATE public.order_items
        SET quantity   = v_qty,
            variant_id = COALESCE(v_old.variant_id, v_resolved_vid)
        WHERE id = v_id;
      END IF;

      -- Historical unit_price is strictly preserved unless an explicit price_override is passed by admin/manager
      IF NULLIF(BTRIM(v_item ->> 'price_override'), '') IS NOT NULL THEN
        IF NOT v_is_mgr THEN
          RAISE EXCEPTION 'Unauthorized: only admin or manager can override an item price';
        END IF;
        v_price_override := (v_item ->> 'price_override')::numeric;
        IF v_price_override <= 0 THEN
          RAISE EXCEPTION 'Invalid price_override (%): must be > 0', v_price_override;
        END IF;
        IF v_price_override <> v_old.unit_price THEN
          v_items_changed := true;
          UPDATE public.order_items
          SET unit_price = v_price_override
          WHERE id = v_id;
        END IF;
      END IF;

      IF v_item ? 'notes' THEN
        UPDATE public.order_items
        SET notes = NULLIF(BTRIM(v_item ->> 'notes'), '')
        WHERE id = v_id;
      END IF;

    ELSE
      -- 7b. Newly added item row: server determines unit_price from current catalog price
      v_items_changed := true;
      IF NULLIF(BTRIM(v_item ->> 'product_id'), '') IS NULL OR (v_item ->> 'product_id') !~ '^\d+$' THEN
        RAISE EXCEPTION 'New order item is missing a valid product_id';
      END IF;
      v_pid := (v_item ->> 'product_id')::bigint;
      v_vid := NULLIF(BTRIM(v_item ->> 'variant_id'), '')::bigint;

      SELECT id, name, price, image_url
      INTO v_prod
      FROM public.products
      WHERE id = v_pid
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Product ID % not found', v_pid;
      END IF;

      v_price := v_prod.price;
      IF NULLIF(BTRIM(v_item ->> 'price_override'), '') IS NOT NULL THEN
        IF NOT v_is_mgr THEN
          RAISE EXCEPTION 'Unauthorized: only admin or manager can override an item price';
        END IF;
        v_price := (v_item ->> 'price_override')::numeric;
        IF v_price <= 0 THEN
          RAISE EXCEPTION 'Invalid price_override (%): must be > 0', v_price;
        END IF;
      END IF;

      -- Validate product/variant compatibility and deduct stock atomically
      v_resolved_vid := public._apply_item_stock(
        v_pid,
        v_vid,
        v_item ->> 'color',
        v_item ->> 'size',
        -v_qty,
        COALESCE(NULLIF(BTRIM(v_item ->> 'name'), ''), v_prod.name)
      );

      INSERT INTO public.order_items (
        order_id,
        product_id,
        variant_id,
        name,
        size,
        color,
        quantity,
        unit_price,
        image_url,
        notes
      ) VALUES (
        p_order_id,
        v_pid,
        v_resolved_vid,
        COALESCE(NULLIF(BTRIM(v_item ->> 'name'), ''), v_prod.name),
        v_item ->> 'size',
        v_item ->> 'color',
        v_qty,
        v_price,
        COALESCE(NULLIF(BTRIM(v_item ->> 'image_url'), ''), v_prod.image_url),
        NULLIF(BTRIM(v_item ->> 'notes'), '')
      )
      RETURNING id INTO v_new_id;

      v_keep_ids := array_append(v_keep_ids, v_new_id);
    END IF;
  END LOOP;

  -- 8. Remove any existing items omitted from p_items and restore their unreturned stock
  IF v_kept_existing_cnt < v_old_item_count THEN
    v_items_changed := true;
  END IF;

  FOR v_old IN
    SELECT *
    FROM public.order_items
    WHERE order_id = p_order_id
      AND NOT (id = ANY(v_keep_ids))
    ORDER BY product_id ASC NULLS LAST, id ASC
    FOR UPDATE
  LOOP
    v_restore_qty := GREATEST(0, v_old.quantity - COALESCE(v_old.returned_quantity, 0));
    IF v_restore_qty > 0 THEN
      PERFORM public._apply_item_stock(
        v_old.product_id,
        v_old.variant_id,
        v_old.color,
        v_old.size,
        v_restore_qty,
        v_old.name
      );
    END IF;
    DELETE FROM public.order_items WHERE id = v_old.id;
  END LOOP;

  -- 9. Calculate new subtotal from saved order_items rows
  SELECT COALESCE(SUM(unit_price * quantity), 0)
  INTO v_new_subtotal
  FROM public.order_items
  WHERE order_id = p_order_id;

  -- 10. Determine shipping_cost, discount_amount, and total_price safely (protecting legacy orders)
  v_new_address     := COALESCE(NULLIF(BTRIM(p_order_data ->> 'customer_address'), ''), v_order.customer_address);
  v_old_zone        := public.resolve_shipping_zone(v_order.customer_address);
  v_new_zone        := public.resolve_shipping_zone(v_new_address);
  v_old_zone_rate   := public.resolve_shipping_rate(v_order.customer_address);
  v_new_zone_rate   := public.resolve_shipping_rate(v_new_address);
  v_passed_shipping := NULLIF(BTRIM(p_order_data ->> 'shipping_cost'), '')::numeric;
  v_passed_discount := NULLIF(BTRIM(p_order_data ->> 'discount_amount'), '')::numeric;

  IF v_passed_shipping IS NOT NULL AND (v_passed_shipping < 0 OR v_passed_shipping > 100000) THEN
    RAISE EXCEPTION 'Invalid shipping_cost (%)', v_passed_shipping;
  END IF;
  IF v_passed_discount IS NOT NULL AND v_passed_discount < 0 THEN
    RAISE EXCEPTION 'discount_amount cannot be negative';
  END IF;

  -- Shipping zone / governorate is considered changed when:
  -- 1. The new address resolves to a known shipping zone different from the old address's zone, OR
  -- 2. The new address is a custom ("أخرى") address that changed from the old address AND an explicit positive shipping_cost was supplied
  v_gov_changed := (v_new_zone IS NOT NULL AND v_new_zone IS DISTINCT FROM v_old_zone)
                OR (v_new_zone IS NULL AND v_passed_shipping IS NOT NULL AND v_passed_shipping > 0
                    AND COALESCE(BTRIM(v_new_address), '') IS DISTINCT FROM COALESCE(BTRIM(v_order.customer_address), ''));

  IF v_order.shipping_cost IS NULL AND v_order.discount_amount IS NULL THEN
    -- LEGACY ORDER (created before shipping_cost and discount_amount columns existed):
    -- Never fabricate historical shipping_cost or discount_amount!
    IF NOT v_items_changed AND NOT v_gov_changed THEN
      -- Neither items nor shipping zone changed: strictly preserve historical total_price and NULL breakdown
      v_shipping := NULL;
      v_discount := NULL;
      v_total    := v_order.total_price;
    ELSE
      -- Items or shipping zone changed on a legacy order:
      IF v_gov_changed AND (v_new_zone_rate IS NOT NULL OR (v_passed_shipping IS NOT NULL AND v_passed_shipping > 0)) THEN
        v_shipping := COALESCE(v_new_zone_rate, v_passed_shipping);
      ELSE
        v_shipping := NULL;
      END IF;

      IF v_items_changed AND v_passed_discount IS NOT NULL AND (v_shipping IS NOT NULL OR v_old_zone_rate IS NOT NULL OR v_passed_shipping > 0) THEN
        v_shipping := COALESCE(v_shipping, v_new_zone_rate, v_old_zone_rate, NULLIF(v_passed_shipping, 0));
        v_discount := LEAST(GREATEST(v_passed_discount, 0), v_new_subtotal);
        IF v_shipping IS NOT NULL THEN
          v_total := GREATEST(0, v_new_subtotal - v_discount) + v_shipping;
        ELSE
          v_discount := NULL;
          v_total    := GREATEST(0, v_order.total_price + (v_new_subtotal - v_old_subtotal));
        END IF;
      ELSE
        -- Unknown historical breakdown: preserve embedded historical shipping/discount offset and apply exact delta
        v_discount := NULL;
        v_total    := GREATEST(
          0,
          v_order.total_price
          + (v_new_subtotal - v_old_subtotal)
          + CASE
              WHEN v_gov_changed AND v_shipping IS NOT NULL AND v_old_zone_rate IS NOT NULL
              THEN (v_shipping - v_old_zone_rate)
              ELSE 0
            END
        );
      END IF;
    END IF;
  ELSE
    -- MODERN ORDER (shipping_cost / discount_amount stored on order)
    IF v_gov_changed THEN
      v_shipping := COALESCE(v_new_zone_rate, NULLIF(v_passed_shipping, 0), v_order.shipping_cost, 0);
    ELSE
      -- Prevent an unparsed 0 shipping_cost from overwriting a saved shipping_cost > 0 when governorate didn't change
      v_shipping := COALESCE(v_order.shipping_cost, v_new_zone_rate, v_passed_shipping, 0);
    END IF;

    IF v_items_changed THEN
      v_discount := LEAST(GREATEST(COALESCE(v_passed_discount, v_order.discount_amount, 0), 0), v_new_subtotal);
    ELSE
      -- Items did not change: keep original saved discount
      v_discount := LEAST(GREATEST(COALESCE(v_order.discount_amount, v_passed_discount, 0), 0), v_new_subtotal);
    END IF;

    v_total := GREATEST(0, v_new_subtotal - v_discount) + v_shipping;
  END IF;

  -- 11. Update order master record
  UPDATE public.orders
  SET
    customer_name    = COALESCE(NULLIF(BTRIM(p_order_data ->> 'customer_name'), ''), customer_name),
    customer_phone   = COALESCE(NULLIF(BTRIM(p_order_data ->> 'customer_phone'), ''), customer_phone),
    customer_address = v_new_address,
    courier_note     = CASE
                         WHEN p_order_data ? 'courier_note' THEN NULLIF(BTRIM(p_order_data ->> 'courier_note'), '')
                         ELSE courier_note
                       END,
    shipping_cost    = v_shipping,
    discount_amount  = v_discount,
    total_price      = v_total,
    status           = v_status
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'items_changed', v_items_changed,
    'subtotal', v_new_subtotal,
    'discount', v_discount,
    'shipping', v_shipping,
    'total', v_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.edit_order_items(bigint, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_order_items(bigint, jsonb, jsonb) TO authenticated, service_role;

-- Upgrade legacy `update_existing_order` to delegate directly to `edit_order_items`
-- so old browser tabs during deployment cannot bypass variant stock sync or legacy total protection.
CREATE OR REPLACE FUNCTION public.update_existing_order(
  p_order_id   bigint,
  p_order_data jsonb,
  p_items_data jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN public.edit_order_items(p_order_id, p_order_data, p_items_data);
END;
$$;

REVOKE ALL ON FUNCTION public.update_existing_order(bigint, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_existing_order(bigint, jsonb, jsonb) TO authenticated, service_role;

-- ============================================================================
-- 6. RPC: set_order_amount_collected (Admin / Manager Only; Never Modifies total_price)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_order_amount_collected(
  p_order_id bigint,
  p_amount   numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_expected numeric;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_admin_or_manager() THEN
    RAISE EXCEPTION 'Unauthorized: only admin or manager can record or edit the collected amount';
  END IF;

  IF p_amount IS NOT NULL AND (p_amount < 0 OR p_amount > 10000000) THEN
    RAISE EXCEPTION 'Amount collected must be between 0 and 10000000';
  END IF;

  UPDATE public.orders
  SET
    amount_collected    = p_amount,
    amount_collected_at = CASE WHEN p_amount IS NULL THEN NULL ELSE now() END,
    amount_collected_by = CASE WHEN p_amount IS NULL THEN NULL ELSE auth.uid() END
  WHERE id = p_order_id
  RETURNING total_price INTO v_expected;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'amount_collected', p_amount,
    'expected_total', v_expected,
    'difference', CASE WHEN p_amount IS NULL THEN NULL ELSE (p_amount - v_expected) END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_order_amount_collected(bigint, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_order_amount_collected(bigint, numeric) TO authenticated, service_role;

-- ============================================================================
-- 7. RPC: set_courier_note (Authorized Staff; Blocked on Closed Orders)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_courier_note(
  p_order_id bigint,
  p_note     text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_role text;
  v_order       public.orders%ROWTYPE;
  v_clean_note  text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_caller_role := public.get_caller_role();
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'Unauthorized: active staff profile required';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  IF v_order.status IN ('delivered', 'returned', 'cancelled')
     OR COALESCE(v_order.delivery_status, 'pending') IN ('delivered', 'returned', 'refused', 'refused_and_paid', 'refused_refused') THEN
    RAISE EXCEPTION 'Courier note cannot be modified on a finalized order (status: %, delivery_status: %)',
      v_order.status, COALESCE(v_order.delivery_status, 'pending');
  END IF;

  v_clean_note := NULLIF(BTRIM(p_note), '');
  IF v_clean_note IS NOT NULL AND char_length(v_clean_note) > 1000 THEN
    RAISE EXCEPTION 'Courier note cannot exceed 1000 characters';
  END IF;

  UPDATE public.orders
  SET courier_note = v_clean_note
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'courier_note', v_clean_note
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_courier_note(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_courier_note(bigint, text) TO authenticated, service_role;

-- ============================================================================
-- 8. DELIVERY, RETURNS, DELETION & BATCH RPCs
-- ============================================================================

-- 8a. return_order_items_to_stock (Idempotent stock restoration on returns/refusals)
CREATE OR REPLACE FUNCTION public.return_order_items_to_stock(p_order_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_role text;
  v_item        record;
  v_restore_qty integer;
  v_resolved_id bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_caller_role := public.get_caller_role();
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'Unauthorized: active staff profile required';
  END IF;

  -- Canonical Lock Step 1: Lock order
  PERFORM 1 FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  -- Canonical Lock Step 2: Lock order_items in ascending ID order
  PERFORM 1 FROM public.order_items WHERE order_id = p_order_id ORDER BY id ASC FOR UPDATE;

  -- Canonical Lock Step 3: Lock products in ascending ID order
  PERFORM 1
  FROM public.products
  WHERE id IN (
    SELECT product_id FROM public.order_items WHERE order_id = p_order_id AND product_id IS NOT NULL
  )
  ORDER BY id ASC
  FOR UPDATE;

  PERFORM set_config('friends.internal_stock_call', '1', true);

  FOR v_item IN
    SELECT id, product_id, variant_id, name, color, size, quantity, COALESCE(returned_quantity, 0) AS returned_qty
    FROM public.order_items
    WHERE order_id = p_order_id
    ORDER BY id ASC
  LOOP
    v_restore_qty := GREATEST(0, v_item.quantity - v_item.returned_qty);

    IF v_restore_qty > 0 AND v_item.product_id IS NOT NULL THEN
      v_resolved_id := public._apply_item_stock(
        v_item.product_id,
        v_item.variant_id,
        v_item.color,
        v_item.size,
        v_restore_qty,
        v_item.name
      );
    ELSE
      v_resolved_id := v_item.variant_id;
    END IF;

    UPDATE public.order_items
    SET
      returned_quantity  = quantity,
      delivered_quantity = 0,
      variant_id         = COALESCE(v_item.variant_id, v_resolved_id)
    WHERE id = v_item.id;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'order_id', p_order_id);
END;
$$;

REVOKE ALL ON FUNCTION public.return_order_items_to_stock(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_order_items_to_stock(bigint) TO authenticated, service_role;

-- 8b. update_order_delivery_with_items:
--     Validates p_delivery_status and p_items_json, syncs BOTH product_variants and products
--     stock via _apply_item_stock, and preserves orders.total_price untouched.
CREATE OR REPLACE FUNCTION public.update_order_delivery_with_items(
  p_order_id        bigint,
  p_delivery_status text,
  p_items_json      jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_role     text;
  v_order           public.orders%ROWTYPE;
  v_item            record;
  v_elem            jsonb;
  v_elem_id         bigint;
  v_elem_qty        integer;
  v_seen_item_ids   bigint[] := '{}';
  v_new_returned    integer;
  v_new_delivered   integer;
  v_diff_restore    integer;
  v_resolved_vid    bigint;
  v_delivered_total numeric := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_caller_role := public.get_caller_role();
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'manager', 'employee') THEN
    RAISE EXCEPTION 'Unauthorized: active staff profile required';
  END IF;

  -- Validate p_delivery_status against all supported statuses in the application
  IF p_delivery_status IS NULL OR p_delivery_status NOT IN (
    'pending',
    'delivered',
    'partially_delivered',
    'not_delivered',
    'returned',
    'refused',
    'refused_and_paid',
    'refused_refused',
    'recycled'
  ) THEN
    RAISE EXCEPTION 'Invalid delivery_status "%"', COALESCE(p_delivery_status, 'NULL');
  END IF;

  p_items_json := COALESCE(p_items_json, '[]'::jsonb);
  IF jsonb_typeof(p_items_json) <> 'array' THEN
    RAISE EXCEPTION 'p_items_json must be a JSON array';
  END IF;

  -- Canonical Lock Step 1: Lock order
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  IF v_order.status = 'cancelled' AND p_delivery_status NOT IN ('returned', 'not_delivered', 'refused', 'refused_and_paid', 'refused_refused') THEN
    RAISE EXCEPTION 'Cannot mark a cancelled order as "%"', p_delivery_status;
  END IF;

  -- Canonical Lock Step 2: Lock order_items in ascending ID order
  PERFORM 1
  FROM public.order_items
  WHERE order_id = p_order_id
  ORDER BY id ASC
  FOR UPDATE;

  -- Validate p_items_json contents when partially_delivered
  IF p_delivery_status = 'partially_delivered' THEN
    IF jsonb_array_length(p_items_json) = 0 THEN
      RAISE EXCEPTION 'p_items_json cannot be empty when p_delivery_status is partially_delivered';
    END IF;

    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items_json) LOOP
      IF NULLIF(BTRIM(v_elem ->> 'id'), '') IS NULL OR (v_elem ->> 'id') !~ '^\d+$' THEN
        RAISE EXCEPTION 'Invalid item id "%" in p_items_json', COALESCE(v_elem ->> 'id', 'NULL');
      END IF;
      IF (v_elem ->> 'delivered_quantity') IS NULL OR (v_elem ->> 'delivered_quantity') !~ '^\d+$' THEN
        RAISE EXCEPTION 'Invalid delivered_quantity "%" in p_items_json (must be a non-negative integer)',
          COALESCE(v_elem ->> 'delivered_quantity', 'NULL');
      END IF;

      v_elem_id  := (v_elem ->> 'id')::bigint;
      v_elem_qty := (v_elem ->> 'delivered_quantity')::integer;

      IF v_elem_id = ANY(v_seen_item_ids) THEN
        RAISE EXCEPTION 'Duplicate order_item id % in p_items_json', v_elem_id;
      END IF;
      v_seen_item_ids := array_append(v_seen_item_ids, v_elem_id);

      SELECT * INTO v_item
      FROM public.order_items
      WHERE id = v_elem_id
        AND order_id = p_order_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Order item % in p_items_json does not belong to order %', v_elem_id, p_order_id;
      END IF;

      IF v_elem_qty < 0 OR v_elem_qty > v_item.quantity THEN
        RAISE EXCEPTION 'delivered_quantity (%) for item % must be between 0 and %',
          v_elem_qty, v_elem_id, v_item.quantity;
      END IF;
    END LOOP;
  END IF;

  -- Canonical Lock Step 3: Lock products in ascending ID order
  PERFORM 1
  FROM public.products
  WHERE id IN (
    SELECT product_id FROM public.order_items WHERE order_id = p_order_id AND product_id IS NOT NULL
  )
  ORDER BY id ASC
  FOR UPDATE;

  PERFORM set_config('friends.internal_stock_call', '1', true);

  FOR v_item IN
    SELECT *
    FROM public.order_items
    WHERE order_id = p_order_id
    ORDER BY id ASC
  LOOP
    IF p_delivery_status IN ('returned', 'not_delivered', 'refused', 'refused_and_paid', 'refused_refused') THEN
      v_new_delivered := 0;
      v_new_returned  := v_item.quantity;
    ELSIF p_delivery_status = 'partially_delivered' THEN
      SELECT (elem ->> 'delivered_quantity')::integer
      INTO v_new_delivered
      FROM jsonb_array_elements(p_items_json) AS elem
      WHERE (elem ->> 'id')::bigint = v_item.id
      LIMIT 1;

      IF v_new_delivered IS NULL THEN
        v_new_delivered := 0;
      END IF;

      v_new_returned := v_item.quantity - v_new_delivered;
    ELSIF p_delivery_status IN ('pending', 'recycled') THEN
      v_new_delivered := 0;
      v_new_returned  := 0;
    ELSE
      -- 'delivered'
      v_new_delivered := v_item.quantity;
      v_new_returned  := 0;
    END IF;

    v_diff_restore := v_new_returned - COALESCE(v_item.returned_quantity, 0);

    IF v_diff_restore <> 0 AND v_item.product_id IS NOT NULL THEN
      v_resolved_vid := public._apply_item_stock(
        v_item.product_id,
        v_item.variant_id,
        v_item.color,
        v_item.size,
        v_diff_restore,
        v_item.name
      );
    ELSE
      v_resolved_vid := v_item.variant_id;
    END IF;

    IF v_new_delivered IS DISTINCT FROM v_item.delivered_quantity
       OR v_new_returned IS DISTINCT FROM v_item.returned_quantity
       OR (v_item.variant_id IS NULL AND v_resolved_vid IS NOT NULL) THEN
      UPDATE public.order_items
      SET
        delivered_quantity = v_new_delivered,
        returned_quantity  = v_new_returned,
        variant_id         = COALESCE(v_item.variant_id, v_resolved_vid)
      WHERE id = v_item.id;
    END IF;

    v_delivered_total := v_delivered_total + (v_new_delivered * v_item.unit_price);
  END LOOP;

  -- Preserve orders.total_price so historical expected order total is NEVER overwritten to 0 or stripped of shipping/discount
  UPDATE public.orders
  SET delivery_status = p_delivery_status
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'success', true,
    'new_total', v_delivered_total,
    'order_total_price', v_order.total_price,
    'status', p_delivery_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_order_delivery_with_items(bigint, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_order_delivery_with_items(bigint, text, jsonb) TO authenticated, service_role;

-- 8c. delete_order_and_restore_stock:
--     Restricted to admin/manager, blocks deleting delivered/in-transit orders,
--     and restores unreturned stock to BOTH product_variants and products.
CREATE OR REPLACE FUNCTION public.delete_order_and_restore_stock(p_order_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order       public.orders%ROWTYPE;
  v_item        record;
  v_restore_qty integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_admin_or_manager() THEN
    RAISE EXCEPTION 'Unauthorized: only admin or manager can delete orders';
  END IF;

  -- Canonical Lock Step 1: Lock order
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  -- Block deleting orders that are in active shipping batches or already delivered
  IF v_order.status IN ('in_delivery', 'shipped', 'delivered')
     OR COALESCE(v_order.delivery_status, 'pending') IN ('delivered', 'partially_delivered') THEN
    RAISE EXCEPTION 'Cannot delete an order with status "%" / delivery_status "%". Return or detach the order first.',
      v_order.status, COALESCE(v_order.delivery_status, 'pending');
  END IF;

  -- Canonical Lock Step 2: Lock order_items in ascending ID order
  PERFORM 1
  FROM public.order_items
  WHERE order_id = p_order_id
  ORDER BY id ASC
  FOR UPDATE;

  -- Canonical Lock Step 3: Lock products in ascending ID order
  PERFORM 1
  FROM public.products
  WHERE id IN (
    SELECT product_id FROM public.order_items WHERE order_id = p_order_id AND product_id IS NOT NULL
  )
  ORDER BY id ASC
  FOR UPDATE;

  PERFORM set_config('friends.internal_stock_call', '1', true);

  FOR v_item IN
    SELECT id, product_id, variant_id, name, color, size, quantity, COALESCE(returned_quantity, 0) AS returned_qty
    FROM public.order_items
    WHERE order_id = p_order_id
    ORDER BY id ASC
  LOOP
    v_restore_qty := GREATEST(0, v_item.quantity - v_item.returned_qty);

    IF v_restore_qty > 0 AND v_item.product_id IS NOT NULL THEN
      PERFORM public._apply_item_stock(
        v_item.product_id,
        v_item.variant_id,
        v_item.color,
        v_item.size,
        v_restore_qty,
        v_item.name
      );
    END IF;
  END LOOP;

  DELETE FROM public.orders WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Order deleted and stock restored successfully'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_order_and_restore_stock(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_order_and_restore_stock(bigint) TO authenticated, service_role;

-- 8d. delete_shipping_batch:
--     Upgrades the live batch-deletion RPC so it:
--     1. Enforces admin/manager authorization.
--     2. Blocks deleting batches that contain delivered/partially_delivered orders.
--     3. Re-deducts any previously returned stock (`returned_quantity > 0`) via `_apply_item_stock`
--        when resetting orders back to `status = 'preparing', delivery_status = 'pending'`,
--        preventing double stock restoration if those orders are later returned or deleted.
--     4. Preserves `orders.total_price` instead of overwriting it with `SUM(quantity * unit_price)`.
CREATE OR REPLACE FUNCTION public.delete_shipping_batch(
  p_batch_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order record;
  v_item  record;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_admin_or_manager() THEN
    RAISE EXCEPTION 'Unauthorized: only admin or manager can delete a shipping batch';
  END IF;

  PERFORM 1 FROM public.shipment_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipping batch % not found', p_batch_id;
  END IF;

  -- Canonical Lock Step 1: Lock all orders in the batch in ascending ID order
  PERFORM 1
  FROM public.orders
  WHERE batch_id = p_batch_id
  ORDER BY id ASC
  FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM public.orders
    WHERE batch_id = p_batch_id
      AND COALESCE(delivery_status, 'pending') IN ('delivered', 'partially_delivered')
  ) THEN
    RAISE EXCEPTION 'Cannot delete a shipping batch that contains delivered or partially delivered orders';
  END IF;

  -- Canonical Lock Step 2: Lock all order_items for orders in this batch in ascending ID order
  PERFORM 1
  FROM public.order_items
  WHERE order_id IN (SELECT id FROM public.orders WHERE batch_id = p_batch_id)
  ORDER BY id ASC
  FOR UPDATE;

  -- Canonical Lock Step 3: Lock all referenced products in ascending ID order
  PERFORM 1
  FROM public.products
  WHERE id IN (
    SELECT oi.product_id
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    WHERE o.batch_id = p_batch_id
      AND oi.product_id IS NOT NULL
  )
  ORDER BY id ASC
  FOR UPDATE;

  PERFORM set_config('friends.internal_stock_call', '1', true);

  FOR v_order IN
    SELECT id
    FROM public.orders
    WHERE batch_id = p_batch_id
    ORDER BY id ASC
  LOOP
    FOR v_item IN
      SELECT id, product_id, variant_id, name, color, size, quantity, COALESCE(returned_quantity, 0) AS returned_qty
      FROM public.order_items
      WHERE order_id = v_order.id
      ORDER BY id ASC
    LOOP
      -- If items were returned to stock while in this batch, re-deduct them before resetting returned_quantity to 0
      -- because the order is returning to active 'preparing' status.
      IF v_item.returned_qty > 0 AND v_item.product_id IS NOT NULL THEN
        PERFORM public._apply_item_stock(
          v_item.product_id,
          v_item.variant_id,
          v_item.color,
          v_item.size,
          -v_item.returned_qty,
          v_item.name
        );
      END IF;

      UPDATE public.order_items
      SET
        delivered_quantity = 0,
        returned_quantity  = 0
      WHERE id = v_item.id;
    END LOOP;

    -- Reset order to 'preparing' / 'pending' WITHOUT overwriting historical total_price
    UPDATE public.orders
    SET
      batch_id        = NULL,
      status          = 'preparing',
      delivery_status = 'pending'
    WHERE id = v_order.id;
  END LOOP;

  DELETE FROM public.shipment_batches
  WHERE id = p_batch_id;

  RETURN jsonb_build_object(
    'success', true,
    'message', 'Shipping batch deleted and orders reset safely'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_shipping_batch(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_shipping_batch(uuid) TO authenticated, service_role;

COMMIT;
