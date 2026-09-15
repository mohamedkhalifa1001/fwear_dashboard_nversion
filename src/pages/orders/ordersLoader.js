import { queryClient } from "@/lib/queryClient";
import { ordersQueries } from "@/hooks/useOrdersQuery";

export const ordersLoader = async () => {
  try {
    await Promise.all([
      queryClient.ensureInfiniteQueryData(ordersQueries.ordersInfinite()),
      queryClient.ensureQueryData(ordersQueries.profiles()),
    ]);
  } catch (err) {
    // Don't block navigation if the loader prefetch fails;
    // the page components will retry via their own useQuery hooks
    console.warn("ordersLoader prefetch error (non-blocking):", err.message);
  }
  return null;
};
