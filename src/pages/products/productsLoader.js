import { queryClient } from "@/lib/queryClient";
import { productQueries } from "@/hooks/useProductsQuery";

export const productsLoader = async () => {
  try {
    await Promise.all([
      queryClient.ensureQueryData(productQueries.products()),
      queryClient.ensureQueryData(productQueries.categories()),
    ]);
  } catch (err) {
    // Don't block navigation; the page components will retry via their own hooks
    console.warn("productsLoader prefetch error (non-blocking):", err.message);
  }
  return null;
};
