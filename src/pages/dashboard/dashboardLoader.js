import { queryClient } from "@/lib/queryClient";
import { dashboardQueries } from "@/hooks/useDashboardQuery";

export const dashboardLoader = async () => {
  try {
    await queryClient.prefetchQuery(dashboardQueries.stats());
  } catch (err) {
    console.warn("dashboardLoader prefetch warning:", err.message);
  }
  return null;
};
