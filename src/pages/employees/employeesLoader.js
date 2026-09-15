import { queryClient } from "@/lib/queryClient";
import { employeesQueries } from "@/hooks/useEmployeesQuery";

export const employeesLoader = async () => {
  try {
    await queryClient.ensureQueryData(employeesQueries.profiles());
  } catch (err) {
    console.warn("employeesLoader prefetch warning:", err.message);
  }
  return null;
};
