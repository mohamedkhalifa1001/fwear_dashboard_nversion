-- ============================================================================
-- Friends Wear — Non-Destructive Rollback / Recovery Plan
-- ============================================================================
-- PURPOSE:
-- Safely rolls back the functions, triggers, and policy changes introduced by
-- `migration_2026_10_order_editing.sql` WITHOUT:
--   1. Dropping additive columns (`shipping_cost`, `discount_amount`, `courier_note`,
--      `amount_collected`, `amount_collected_at`, `amount_collected_by`, `variant_id`, `notes`)
--   2. Deleting or reverting legitimate orders, order items, or stock movements
--   3. Automatically overwriting `products.stock_quantity` or `orders.total_price`
-- ============================================================================

BEGIN;

-- 1. Drop trigger and trigger function added by the migration
DROP TRIGGER IF EXISTS trg_sync_parent_product_stock ON public.product_variants;
DROP FUNCTION IF EXISTS public.sync_parent_product_stock_from_variants();

-- 2. Restore previous RLS DELETE policy on public.orders FIRST (so it no longer depends on is_admin_or_manager())
DROP POLICY IF EXISTS "Authenticated can delete orders" ON public.orders;
CREATE POLICY "Authenticated can delete orders"
  ON public.orders
  FOR DELETE
  TO authenticated
  USING (true);

-- 3. Drop new RPCs and internal helpers added by the migration
DROP FUNCTION IF EXISTS public.edit_order_items(bigint, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.set_order_amount_collected(bigint, numeric);
DROP FUNCTION IF EXISTS public.set_courier_note(bigint, text);
-- NOTE: return_order_items_to_stock PRE-EXISTED (supabase/migration_delivery_status.sql) and is
-- called by BatchTrackingPage.jsx, so it is RESTORED below (step 4f) instead of dropped.
DROP FUNCTION IF EXISTS public._apply_item_stock(bigint, bigint, text, text, integer, text);
DROP FUNCTION IF EXISTS public.resolve_shipping_rate(text);
DROP FUNCTION IF EXISTS public.resolve_shipping_zone(text);
DROP FUNCTION IF EXISTS public.is_admin_or_manager();
DROP FUNCTION IF EXISTS public.get_caller_role();

-- 4. Restore the pre-migration RPC definitions (preserving SET search_path and safe total_price behavior)

-- 4a. place_new_order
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
  new_order   public.orders%ROWTYPE;
  item        jsonb;
  stock_check integer;
BEGIN
  FOR item IN SELECT * FROM jsonb_array_elements(items_data) LOOP
    SELECT stock_quantity INTO stock_check
    FROM public.products
    WHERE id = (item ->> 'product_id')::bigint
    FOR UPDATE;

    IF stock_check IS NULL THEN
      RAISE EXCEPTION 'Product ID % not found', item ->> 'product_id';
    END IF;

    IF stock_check < (item ->> 'quantity')::integer THEN
      RAISE EXCEPTION 'Insufficient stock for product "%". Available: %, Requested: %',
        item ->> 'name', stock_check, item ->> 'quantity';
    END IF;
  END LOOP;

  INSERT INTO public.orders (
    user_id, customer_id, customer_name, customer_phone,
    customer_address, total_price, status
  ) VALUES (
    (order_data ->> 'user_id')::uuid,
    (order_data ->> 'customer_id')::bigint,
    COALESCE(order_data ->> 'customer_name', ''),
    COALESCE(order_data ->> 'customer_phone', ''),
    order_data ->> 'customer_address',
    (order_data ->> 'total_price')::numeric,
    COALESCE(order_data ->> 'status', 'pending')
  )
  RETURNING * INTO new_order;

  FOR item IN SELECT * FROM jsonb_array_elements(items_data) LOOP
    INSERT INTO public.order_items (
      order_id, product_id, name, size, color,
      quantity, unit_price, image_url
    ) VALUES (
      new_order.id,
      (item ->> 'product_id')::bigint,
      item ->> 'name',
      item ->> 'size',
      item ->> 'color',
      (item ->> 'quantity')::integer,
      (item ->> 'unit_price')::numeric,
      item ->> 'image_url'
    );

    UPDATE public.products
    SET stock_quantity = stock_quantity - (item ->> 'quantity')::integer
    WHERE id = (item ->> 'product_id')::bigint;
  END LOOP;

  RETURN jsonb_build_object(
    'order_id', new_order.id,
    'invoice', new_order.invoice,
    'barcode', new_order.barcode
  );
END;
$$;

REVOKE ALL ON FUNCTION public.place_new_order(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_new_order(jsonb, jsonb) TO authenticated, service_role;

-- 4b. update_existing_order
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
DECLARE
  old_item    record;
  new_item    jsonb;
  stock_check integer;
BEGIN
  FOR old_item IN SELECT * FROM public.order_items WHERE order_id = p_order_id LOOP
    IF old_item.product_id IS NOT NULL THEN
      UPDATE public.products
      SET stock_quantity = stock_quantity + old_item.quantity
      WHERE id = old_item.product_id;
    END IF;
  END LOOP;

  DELETE FROM public.order_items WHERE order_id = p_order_id;

  FOR new_item IN SELECT * FROM jsonb_array_elements(p_items_data) LOOP
    IF (new_item ->> 'product_id') IS NOT NULL THEN
      SELECT stock_quantity INTO stock_check
      FROM public.products
      WHERE id = (new_item ->> 'product_id')::bigint
      FOR UPDATE;

      IF stock_check IS NULL THEN
        RAISE EXCEPTION 'Product ID % not found', new_item ->> 'product_id';
      END IF;

      IF stock_check < (new_item ->> 'quantity')::integer THEN
        RAISE EXCEPTION 'Insufficient stock for product "%" (Requested: %)',
          new_item ->> 'name', new_item ->> 'quantity';
      END IF;

      UPDATE public.products
      SET stock_quantity = stock_quantity - (new_item ->> 'quantity')::integer
      WHERE id = (new_item ->> 'product_id')::bigint;
    END IF;
  END LOOP;

  FOR new_item IN SELECT * FROM jsonb_array_elements(p_items_data) LOOP
    INSERT INTO public.order_items (
      order_id, product_id, name, size, color,
      quantity, unit_price, image_url
    ) VALUES (
      p_order_id,
      (new_item ->> 'product_id')::bigint,
      new_item ->> 'name',
      new_item ->> 'size',
      new_item ->> 'color',
      (new_item ->> 'quantity')::integer,
      (new_item ->> 'unit_price')::numeric,
      new_item ->> 'image_url'
    );
  END LOOP;

  UPDATE public.orders
  SET
    customer_name    = COALESCE(p_order_data ->> 'customer_name', customer_name),
    customer_phone   = COALESCE(p_order_data ->> 'customer_phone', customer_phone),
    customer_address = COALESCE(p_order_data ->> 'customer_address', customer_address),
    total_price      = COALESCE((p_order_data ->> 'total_price')::numeric, total_price),
    status           = COALESCE(p_order_data ->> 'status', status)
  WHERE id = p_order_id;

  RETURN jsonb_build_object('success', true, 'order_id', p_order_id);
END;
$$;

REVOKE ALL ON FUNCTION public.update_existing_order(bigint, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_existing_order(bigint, jsonb, jsonb) TO authenticated, service_role;

-- 4c. update_order_delivery_with_items (keeps total_price preservation even on rollback)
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
  v_old_delivery_status text;
  v_item                record;
  v_new_returned_qty    integer;
  v_new_delivered_qty   integer;
  v_diff_restore        integer;
  v_new_total           numeric := 0;
BEGIN
  SELECT delivery_status INTO v_old_delivery_status
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  FOR v_item IN SELECT * FROM public.order_items WHERE order_id = p_order_id LOOP
    IF p_delivery_status = 'returned' OR p_delivery_status = 'not_delivered' THEN
      v_new_delivered_qty := 0;
      v_new_returned_qty  := v_item.quantity;
    ELSIF p_delivery_status = 'partially_delivered' THEN
      SELECT (elem ->> 'delivered_quantity')::integer
      INTO v_new_delivered_qty
      FROM jsonb_array_elements(p_items_json) AS elem
      WHERE (elem ->> 'id')::bigint = v_item.id
      LIMIT 1;

      IF v_new_delivered_qty IS NULL THEN v_new_delivered_qty := 0; END IF;
      IF v_new_delivered_qty < 0 THEN v_new_delivered_qty := 0; END IF;
      IF v_new_delivered_qty > v_item.quantity THEN v_new_delivered_qty := v_item.quantity; END IF;

      v_new_returned_qty := v_item.quantity - v_new_delivered_qty;
    ELSE
      v_new_delivered_qty := v_item.quantity;
      v_new_returned_qty  := 0;
    END IF;

    v_diff_restore := v_new_returned_qty - COALESCE(v_item.returned_quantity, 0);

    IF v_diff_restore <> 0 AND v_item.product_id IS NOT NULL THEN
      UPDATE public.products
      SET stock_quantity = stock_quantity + v_diff_restore
      WHERE id = v_item.product_id;
    END IF;

    IF v_new_delivered_qty IS DISTINCT FROM v_item.delivered_quantity
       OR v_new_returned_qty IS DISTINCT FROM v_item.returned_quantity THEN
      UPDATE public.order_items
      SET
        delivered_quantity = v_new_delivered_qty,
        returned_quantity  = v_new_returned_qty
      WHERE id = v_item.id;
    END IF;

    v_new_total := v_new_total + (v_new_delivered_qty * v_item.unit_price);
  END LOOP;

  -- Do not overwrite orders.total_price so rollback never corrupts historical order totals
  UPDATE public.orders
  SET delivery_status = p_delivery_status
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'success', true,
    'new_total', v_new_total,
    'status', p_delivery_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_order_delivery_with_items(bigint, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_order_delivery_with_items(bigint, text, jsonb) TO authenticated, service_role;

-- 4d. delete_order_and_restore_stock
CREATE OR REPLACE FUNCTION public.delete_order_and_restore_stock(
  p_order_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item        record;
  v_restore_qty integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = p_order_id) THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  FOR v_item IN
    SELECT id, product_id, quantity, COALESCE(returned_quantity, 0) AS returned_qty
    FROM public.order_items
    WHERE order_id = p_order_id
  LOOP
    v_restore_qty := v_item.quantity - v_item.returned_qty;

    IF v_restore_qty > 0 AND v_item.product_id IS NOT NULL THEN
      UPDATE public.products
      SET stock_quantity = stock_quantity + v_restore_qty
      WHERE id = v_item.product_id;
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

-- 4e. delete_shipping_batch (keeps total_price preservation even on rollback)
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
BEGIN
  FOR v_order IN SELECT id FROM public.orders WHERE batch_id = p_batch_id LOOP
    UPDATE public.order_items
    SET
      delivered_quantity = 0,
      returned_quantity  = 0
    WHERE order_id = v_order.id;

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
    'message', 'Shipping batch deleted and orders reset successfully'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_shipping_batch(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_shipping_batch(uuid) TO authenticated, service_role;

-- 4f. return_order_items_to_stock (restore ORIGINAL definition from migration_delivery_status.sql)
CREATE OR REPLACE FUNCTION public.return_order_items_to_stock(p_order_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_item record;
BEGIN
  FOR v_item IN
    SELECT oi.product_id, oi.quantity, oi.returned_quantity
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id
      AND oi.product_id IS NOT NULL
  LOOP
    UPDATE public.products
    SET stock_quantity = stock_quantity + (v_item.quantity - v_item.returned_quantity)
    WHERE id = v_item.product_id;

    UPDATE public.order_items
    SET
      returned_quantity  = quantity,
      delivered_quantity = 0
    WHERE order_id = p_order_id AND product_id = v_item.product_id;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'order_id', p_order_id);
END;
$$;

COMMIT;
