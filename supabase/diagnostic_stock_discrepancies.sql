-- ============================================================================
-- Friends Wear — Read-Only Stock Discrepancy Diagnostic Query
-- ============================================================================
-- Run this read-only query in Staging or Production SQL Editor BEFORE approving
-- any bulk reconciliation of `products.stock_quantity` against `SUM(product_variants.stock_quantity)`.
-- This script modifies ZERO data.
-- ============================================================================

SELECT
  p.id AS product_id,
  p.name AS product_name,
  p.stock_quantity AS current_parent_stock_before,
  COALESCE(SUM(pv.stock_quantity), 0)::integer AS sum_of_variants_stock_after,
  (COALESCE(SUM(pv.stock_quantity), 0)::integer - COALESCE(p.stock_quantity, 0)) AS stock_discrepancy_delta,
  COUNT(pv.id)::integer AS variant_count,
  jsonb_agg(
    jsonb_build_object(
      'variant_id', pv.id,
      'color', pv.color,
      'size', pv.size,
      'stock_quantity', pv.stock_quantity
    ) ORDER BY pv.id
  ) FILTER (WHERE pv.id IS NOT NULL) AS variants_breakdown
FROM public.products p
LEFT JOIN public.product_variants pv ON pv.product_id = p.id
GROUP BY p.id, p.name, p.stock_quantity
HAVING COUNT(pv.id) > 0
   AND COALESCE(p.stock_quantity, -1) <> COALESCE(SUM(pv.stock_quantity), 0)
ORDER BY ABS(COALESCE(SUM(pv.stock_quantity), 0) - COALESCE(p.stock_quantity, 0)) DESC, p.id ASC;
