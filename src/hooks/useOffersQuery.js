import { useQuery } from "@tanstack/react-query";
import { fetchOffersConfig, getLocalOffersConfig } from "@/lib/offers";

export const getOffersQueryKey = () => ["offers_config"];

export const useOffers = () => {
  return useQuery({
    queryKey: getOffersQueryKey(),
    queryFn: fetchOffersConfig,
    initialData: getLocalOffersConfig,
    staleTime: 1000 * 60 * 5, // 5 minutes cache
    refetchOnWindowFocus: false,
  });
};
