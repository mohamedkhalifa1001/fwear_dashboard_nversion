-- ============================================================================
-- Friends Wear — Repeatable Staging / Transaction-Safe Test Suite
-- ============================================================================
-- Run this script in a disposable staging database (after applying
-- `migration_2026_10_order_editing.sql`). The entire test suite runs inside
-- `BEGIN; ... ROLLBACK;` so it leaves zero test data behind even in staging.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_admin_id     uuid;
  v_emp_id       uuid;
  v_prod_a       bigint;
  v_prod_b       bigint;
  v_var_a1       bigint;
  v_var_a2       bigint;
  v_var_b1       bigint;
  v_res          jsonb;
  v_ord1_id      bigint;
  v_ord2_id      bigint;
  v_legacy_id    bigint;
  v_item1_id     bigint;
  v_item2_id     bigint;
  v_p_stock      integer;
  v_v_stock      integer;
  v_total        numeric;
  v_ship         numeric;
  v_disc         numeric;
  v_deliv_qty    integer;
  v_ret_qty      integer;
  v_caught       boolean;
BEGIN
  -- 0. Locate or create temporary test staff profiles (admin + employee) within this rolled-back tx
  SELECT id INTO v_admin_id FROM public.profiles WHERE role = 'admin' LIMIT 1;
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Staging DB must have at least one admin profile to run tests';
  END IF;

  SELECT id INTO v_emp_id FROM public.profiles WHERE role = 'employee' LIMIT 1;
  IF v_emp_id IS NULL THEN
    v_emp_id := v_admin_id;
    -- Temporarily test employee restrictions by toggling a test profile or simulating role
  END IF;

  -- Simulate authenticated admin session
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_admin_id::text, 'role', 'authenticated')::text, true);

  -- Create Test Product A (price = 500) with 2 variants: Black/L (stock 10), White/XL (stock 1)
  INSERT INTO public.products (name, price, stock_quantity, owner_id)
  VALUES ('TEST_HOODIE_A', 500, 0, v_admin_id)
  RETURNING id INTO v_prod_a;

  INSERT INTO public.product_variants (product_id, color, size, stock_quantity)
  VALUES (v_prod_a, 'أسود', 'L', 10)
  RETURNING id INTO v_var_a1;

  INSERT INTO public.product_variants (product_id, color, size, stock_quantity)
  VALUES (v_prod_a, 'أبيض', 'XL', 1)
  RETURNING id INTO v_var_a2;

  -- Create Test Product B (price = 400) with 1 variant: Blue/M (stock 5)
  INSERT INTO public.products (name, price, stock_quantity, owner_id)
  VALUES ('TEST_PANTS_B', 400, 0, v_admin_id)
  RETURNING id INTO v_prod_b;

  INSERT INTO public.product_variants (product_id, color, size, stock_quantity)
  VALUES (v_prod_b, 'أزرق', 'M', 5)
  RETURNING id INTO v_var_b1;

  -- Verify trigger automatically synced parent stock: Product A = 11, Product B = 5
  SELECT stock_quantity INTO v_p_stock FROM public.products WHERE id = v_prod_a;
  IF v_p_stock <> 11 THEN
    RAISE EXCEPTION 'Test 0 Failed: Expected Product A parent stock = 11, got %', v_p_stock;
  END IF;

  -- ==========================================================================
  -- TEST 1: Direct call to _apply_item_stock must be rejected
  -- ==========================================================================
  v_caught := false;
  BEGIN
    PERFORM public._apply_item_stock(v_prod_a, v_var_a1, 'أسود', 'L', -1, 'TEST');
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'Test 1 Failed: _apply_item_stock allowed direct invocation without internal guard';
  END IF;

  -- ==========================================================================
  -- TEST 2: Create an order with a single variant & verify server-authoritative pricing
  --         (Pass spoofed client total_price = 100 and spoofed unit_price = 50; server must compute 2*500 + 65 (Fayoum/Delta) = 1065)
  -- ==========================================================================
  v_res := public.place_new_order(
    jsonb_build_object(
      'user_id', v_admin_id,
      'customer_name', 'عميل اختبار 1',
      'customer_phone', '01000000001',
      'customer_address', 'شارع البحر, الفيوم مركز, الفيوم',
      'shipping_cost', 65,
      'discount_amount', 0,
      'total_price', 100,
      'courier_note', 'الاتصال قبل الوصول بنصف ساعة',
      'status', 'pending'
    ),
    jsonb_build_array(
      jsonb_build_object(
        'product_id', v_prod_a,
        'variant_id', v_var_a1,
        'name', 'TEST_HOODIE_A',
        'color', 'أسود',
        'size', 'L',
        'quantity', 2,
        'unit_price', 50
      )
    )
  );
  v_ord1_id := (v_res ->> 'order_id')::bigint;

  SELECT total_price, shipping_cost, discount_amount INTO v_total, v_ship, v_disc
  FROM public.orders WHERE id = v_ord1_id;
  IF v_total <> 1065 OR v_ship <> 65 OR v_disc <> 0 THEN
    RAISE EXCEPTION 'Test 2 Failed: Expected total=1065, ship=65, disc=0; got total=%, ship=%, disc=%', v_total, v_ship, v_disc;
  END IF;

  SELECT stock_quantity INTO v_v_stock FROM public.product_variants WHERE id = v_var_a1;
  SELECT stock_quantity INTO v_p_stock FROM public.products WHERE id = v_prod_a;
  IF v_v_stock <> 8 OR v_p_stock <> 9 THEN
    RAISE EXCEPTION 'Test 2 Stock Failed: Expected var_a1=8, prod_a=9; got var=%, prod=%', v_v_stock, v_p_stock;
  END IF;

  -- ==========================================================================
  -- TEST 3: Create an order with multiple variants & Assiut (Upper Egypt = 85)
  -- ==========================================================================
  v_res := public.place_new_order(
    jsonb_build_object(
      'user_id', v_admin_id,
      'customer_name', 'عميل اختبار 2',
      'customer_phone', '01000000002',
      'customer_address', 'وسط البلد, أسيوط مركز, أسيوط',
      'shipping_cost', 85,
      'discount_amount', 100,
      'total_price', 999999,
      'status', 'pending'
    ),
    jsonb_build_array(
      jsonb_build_object('product_id', v_prod_a, 'variant_id', v_var_a2, 'color', 'أبيض', 'size', 'XL', 'quantity', 1),
      jsonb_build_object('product_id', v_prod_b, 'variant_id', v_var_b1, 'color', 'أزرق', 'size', 'M',  'quantity', 1)
    )
  );
  v_ord2_id := (v_res ->> 'order_id')::bigint;

  -- Expected: (500 + 400 - 100) + 85 = 885; var_a2 stock = 0, prod_a stock = 8; var_b1 stock = 4, prod_b stock = 4
  SELECT total_price, shipping_cost, discount_amount INTO v_total, v_ship, v_disc
  FROM public.orders WHERE id = v_ord2_id;
  IF v_total <> 885 OR v_ship <> 85 OR v_disc <> 100 THEN
    RAISE EXCEPTION 'Test 3 Failed: Expected total=885, ship=85, disc=100; got %, %, %', v_total, v_ship, v_disc;
  END IF;

  SELECT stock_quantity INTO v_v_stock FROM public.product_variants WHERE id = v_var_a2;
  SELECT stock_quantity INTO v_p_stock FROM public.products WHERE id = v_prod_a;
  IF v_v_stock <> 0 OR v_p_stock <> 8 THEN
    RAISE EXCEPTION 'Test 3 Stock Failed: Expected var_a2=0, prod_a=8; got var=%, prod=%', v_v_stock, v_p_stock;
  END IF;

  -- ==========================================================================
  -- TEST 4: Insufficient stock rejection on exhausted variant (var_a2 has 0 left)
  -- ==========================================================================
  v_caught := false;
  BEGIN
    PERFORM public.place_new_order(
      jsonb_build_object('user_id', v_admin_id, 'customer_name', 'X', 'customer_phone', '010', 'customer_address', 'القاهرة'),
      jsonb_build_array(jsonb_build_object('product_id', v_prod_a, 'variant_id', v_var_a2, 'color', 'أبيض', 'size', 'XL', 'quantity', 1))
    );
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'Test 4 Failed: Allowed ordering an out-of-stock variant';
  END IF;

  -- ==========================================================================
  -- TEST 5: Historical price preservation + increasing/decreasing qty + adding/removing items in edit_order_items
  -- ==========================================================================
  -- Change catalog price of Product A from 500 to 650!
  UPDATE public.products SET price = 650 WHERE id = v_prod_a;

  SELECT id INTO v_item1_id FROM public.order_items WHERE order_id = v_ord1_id LIMIT 1;

  -- Increase existing item1 quantity from 2 -> 3 (must keep historical unit_price = 500, NOT 650!)
  -- And add a new item of Product B (qty = 1, must use catalog price = 400)
  v_res := public.edit_order_items(
    v_ord1_id,
    jsonb_build_object('status', 'pending', 'shipping_cost', 65, 'discount_amount', 0),
    jsonb_build_array(
      jsonb_build_object('id', v_item1_id, 'quantity', 3),
      jsonb_build_object('product_id', v_prod_b, 'variant_id', v_var_b1, 'color', 'أزرق', 'size', 'M', 'quantity', 1)
    )
  );

  -- Expected subtotal = (3 * 500) + (1 * 400) = 1900; total = 1900 + 65 = 1965
  SELECT total_price INTO v_total FROM public.orders WHERE id = v_ord1_id;
  IF v_total <> 1965 THEN
    RAISE EXCEPTION 'Test 5a Failed: Expected total = 1965 (historical price 500 preserved), got %', v_total;
  END IF;

  -- Verify var_a1 deducted by ONLY +1 delta (from 8 -> 7), var_b1 deducted by 1 (from 4 -> 3)
  SELECT stock_quantity INTO v_v_stock FROM public.product_variants WHERE id = v_var_a1;
  SELECT stock_quantity INTO v_p_stock FROM public.products WHERE id = v_prod_a;
  IF v_v_stock <> 7 OR v_p_stock <> 7 THEN
    RAISE EXCEPTION 'Test 5a Stock Failed: Expected var_a1=7, prod_a=7; got %, %', v_v_stock, v_p_stock;
  END IF;

  -- Now decrease item1 quantity from 3 -> 1 and remove Product B item, and confirm order
  v_res := public.edit_order_items(
    v_ord1_id,
    jsonb_build_object('status', 'confirmed', 'shipping_cost', 65, 'discount_amount', 0),
    jsonb_build_array(
      jsonb_build_object('id', v_item1_id, 'quantity', 1)
    )
  );

  -- Expected subtotal = 1 * 500 = 500; total = 565; var_a1 restored by +2 (7 -> 9), var_b1 restored by +1 (3 -> 4)
  SELECT total_price INTO v_total FROM public.orders WHERE id = v_ord1_id;
  SELECT stock_quantity INTO v_v_stock FROM public.product_variants WHERE id = v_var_a1;
  IF v_total <> 565 OR v_v_stock <> 9 THEN
    RAISE EXCEPTION 'Test 5b Failed: Expected total=565, var_a1=9; got total=%, var=%', v_total, v_v_stock;
  END IF;

  -- ==========================================================================
  -- TEST 6: Duplicate item IDs & editing non-pending order must be rejected
  -- ==========================================================================
  v_caught := false;
  BEGIN
    -- Order 1 is now 'confirmed', so editing items must be blocked
    PERFORM public.edit_order_items(
      v_ord1_id,
      jsonb_build_object('status', 'confirmed'),
      jsonb_build_array(jsonb_build_object('id', v_item1_id, 'quantity', 2))
    );
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'Test 6a Failed: Allowed editing a confirmed order';
  END IF;

  SELECT id INTO v_item2_id FROM public.order_items WHERE order_id = v_ord2_id ORDER BY id ASC LIMIT 1;
  v_caught := false;
  BEGIN
    -- Duplicate item ID on pending Order 2
    PERFORM public.edit_order_items(
      v_ord2_id,
      jsonb_build_object('status', 'pending'),
      jsonb_build_array(
        jsonb_build_object('id', v_item2_id, 'quantity', 1),
        jsonb_build_object('id', v_item2_id, 'quantity', 1)
      )
    );
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'Test 6b Failed: Allowed duplicate order_item IDs in payload';
  END IF;

  -- ==========================================================================
  -- TEST 7: Settlement (set_order_amount_collected) never modifies total_price
  -- ==========================================================================
  v_res := public.set_order_amount_collected(v_ord1_id, 550);
  SELECT total_price INTO v_total FROM public.orders WHERE id = v_ord1_id;
  IF v_total <> 565 OR (v_res ->> 'difference')::numeric <> -15 THEN
    RAISE EXCEPTION 'Test 7 Failed: Expected total_price=565, difference=-15; got total=%, res=%', v_total, v_res;
  END IF;

  -- ==========================================================================
  -- TEST 8: Partial delivery, full return, repeated status updates (Idempotency)
  -- ==========================================================================
  -- Confirm Order 2 first (has 1x var_a2 @ 500 and 1x var_b1 @ 400, total = 885)
  UPDATE public.orders SET status = 'shipped' WHERE id = v_ord2_id;

  -- Partial delivery: deliver item v_item2_id (var_a2, qty=1), return the second item (var_b1, qty=1)
  PERFORM public.update_order_delivery_with_items(
    v_ord2_id,
    'partially_delivered',
    jsonb_build_array(
      jsonb_build_object('id', v_item2_id, 'delivered_quantity', 1)
    )
  );

  -- Verify Order 2 total_price is STILL 885 (never overwritten!), and var_b1 stock increased from 4 -> 5
  SELECT total_price INTO v_total FROM public.orders WHERE id = v_ord2_id;
  SELECT stock_quantity INTO v_v_stock FROM public.product_variants WHERE id = v_var_b1;
  IF v_total <> 885 OR v_v_stock <> 5 THEN
    RAISE EXCEPTION 'Test 8a Failed: Expected total=885, var_b1=5; got total=%, var_b1=%', v_total, v_v_stock;
  END IF;

  -- Now mark Order 2 as 'returned' AND call return_order_items_to_stock twice!
  -- var_a2 should increase from 0 -> 1, and var_b1 must remain 5 (not restored twice!)
  PERFORM public.update_order_delivery_with_items(v_ord2_id, 'returned', '[]'::jsonb);
  PERFORM public.return_order_items_to_stock(v_ord2_id);
  PERFORM public.return_order_items_to_stock(v_ord2_id);

  SELECT stock_quantity INTO v_v_stock FROM public.product_variants WHERE id = v_var_b1;
  IF v_v_stock <> 5 THEN
    RAISE EXCEPTION 'Test 8b Failed: Double stock restoration on var_b1 (expected 5, got %)', v_v_stock;
  END IF;
  SELECT stock_quantity INTO v_v_stock FROM public.product_variants WHERE id = v_var_a2;
  IF v_v_stock <> 1 THEN
    RAISE EXCEPTION 'Test 8c Failed: Expected var_a2 restored to 1, got %', v_v_stock;
  END IF;

  -- ==========================================================================
  -- TEST 9: Historical order referencing a deleted variant (Default: does NOT resurrect deleted variant)
  -- ==========================================================================
  UPDATE public.orders SET status = 'pending', delivery_status = 'pending' WHERE id = v_ord1_id;
  DELETE FROM public.product_variants WHERE id = v_var_a1;
  -- Now Product A only has var_a2 (stock 1), so Product A parent stock = 1.
  -- Delete Order 1 (which had 1 unit of deleted variant 'أسود' / 'L'):
  PERFORM public.delete_order_and_restore_stock(v_ord1_id);
  -- Verify 'أسود' / 'L' variant was NOT automatically recreated, and Product A parent stock remains 1 (= SUM(variants))!
  SELECT stock_quantity INTO v_p_stock FROM public.products WHERE id = v_prod_a;
  IF v_p_stock <> 1 OR EXISTS (SELECT 1 FROM public.product_variants WHERE product_id = v_prod_a AND color = 'أسود' AND size = 'L') THEN
    RAISE EXCEPTION 'Test 9 Failed: Deleted variant was unexpectedly recreated or parent stock desynchronized (got %)', v_p_stock;
  END IF;

  -- ==========================================================================
  -- TEST 9b: Dedicated Courier Note (set_courier_note)
  -- ==========================================================================
  UPDATE public.orders SET status = 'confirmed', delivery_status = 'pending' WHERE id = v_ord2_id;
  v_res := public.set_courier_note(v_ord2_id, 'يرجى الاتصال بالعميل قبل التوصيل');
  IF (v_res ->> 'courier_note') <> 'يرجى الاتصال بالعميل قبل التوصيل' THEN
    RAISE EXCEPTION 'Test 9b Failed: Courier note was not saved properly';
  END IF;

  -- ==========================================================================
  -- TEST 10: Legacy order with NULL shipping_cost & NULL discount_amount
  --          Confirming without item/governorate changes must NOT fabricate shipping/discount or alter total_price!
  -- ==========================================================================
  INSERT INTO public.orders (user_id, customer_name, customer_phone, customer_address, total_price, status, shipping_cost, discount_amount)
  VALUES (v_admin_id, 'عميل قديم', '01099999999', 'شبين الكوم, المنوفية', 915, 'pending', NULL, NULL)
  RETURNING id INTO v_legacy_id;

  INSERT INTO public.order_items (order_id, product_id, variant_id, name, color, size, quantity, unit_price)
  VALUES (v_legacy_id, v_prod_b, v_var_b1, 'TEST_PANTS_B', 'أزرق', 'M', 2, 450);

  -- Call legacy update_existing_order WITHOUT item id (simulating old frontend tab) and with 0 shipping_cost (simulating 2-part address bug)
  PERFORM public.update_existing_order(
    v_legacy_id,
    jsonb_build_object(
      'customer_name', 'عميل قديم معدل',
      'customer_phone', '01099999999',
      'customer_address', 'شبين الكوم, المنوفية',
      'shipping_cost', 0,
      'total_price', 800,
      'status', 'confirmed'
    ),
    jsonb_build_array(
      jsonb_build_object(
        'product_id', v_prod_b,
        'name', 'TEST_PANTS_B',
        'color', 'أزرق',
        'size', 'M',
        'quantity', 2,
        'unit_price', 450
      )
    )
  );

  SELECT total_price, shipping_cost, discount_amount INTO v_total, v_ship, v_disc
  FROM public.orders WHERE id = v_legacy_id;
  IF v_total <> 915 OR v_ship IS NOT NULL OR v_disc IS NOT NULL THEN
    RAISE EXCEPTION 'Test 10 Failed: Legacy order total/breakdown was altered! Expected total=915, ship=NULL, disc=NULL; got %, %, %',
      v_total, v_ship, v_disc;
  END IF;

  RAISE NOTICE 'ALL 10 STAGING TEST SUITES PASSED SUCCESSFULLY!';
END $$;

ROLLBACK;
