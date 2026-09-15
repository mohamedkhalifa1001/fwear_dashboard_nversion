import { queryClient } from "@/lib/queryClient";
import { customerQueries } from "@/hooks/useCustomersQuery";

export const customersLoader = async () => {
  try {
    await queryClient.ensureQueryData(customerQueries.customers());
  } catch (err) {
    console.warn("customersLoader prefetch warning:", err.message);
  }
  return null;
};
