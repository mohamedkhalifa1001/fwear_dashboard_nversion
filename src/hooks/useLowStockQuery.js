import { useQuery } from "@tanstack/react-query";
import { getProducts } from "@/lib/supabase";

export const useLowStock = () =>
  useQuery({
    queryKey: ["low-stock"],
    queryFn: async () => {
      try {
        const data = await getProducts();
        if (!data || !Array.isArray(data)) return [];

        const lowStockVariants = [];
        data.forEach((p) => {
          const variants = p.product_variants || [];
          variants.forEach((v) => {
            if ((Number(v.stock_quantity) || 0) < 5) {
              lowStockVariants.push({
                product_id: p.id,
                name: p.name,
                color: v.color,
                size: v.size,
                stock_quantity: Number(v.stock_quantity) || 0,
              });
            }
          });
        });

        return lowStockVariants;
      } catch (err) {
        console.warn("useLowStock error:", err);
        return [];
      }
    },
    staleTime: 1000 * 60 * 5,
  });
