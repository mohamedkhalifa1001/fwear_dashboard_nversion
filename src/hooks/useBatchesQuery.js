import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

export const useBatches = () => {
  return useQuery({
    queryKey: ["shipment_batches"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shipment_batches")
        .select(`
          *,
          profiles:created_by (full_name)
        `)
        .order("created_at", { ascending: false });

      if (error) {
        console.error("Error fetching batches:", error);
        throw error;
      }
      return data;
    },
  });
};

// Fetch all orders belonging to any shipping batch (paginated past PostgREST 1000-row cap)
// together with their order_items so ShippingBatchesPage computes the exact same stats &
// net totals (including manual amount_collected, discounts, partial deliveries, and rejection fees)
// as BatchTrackingPage.
export const useBatchesStats = () => {
  return useQuery({
    queryKey: ["shipment_batches_stats"],
    queryFn: async () => {
      const pageSize = 500;
      let from = 0;
      const allBatchedOrders = [];

      while (true) {
        const { data, error } = await supabase
          .from("orders")
          .select("*, order_items(*)")
          .not("batch_id", "is", null)
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);

        if (error) {
          console.error("Error fetching batched orders for stats:", error);
          throw error;
        }

        if (!data || data.length === 0) break;
        allBatchedOrders.push(...data);
        if (data.length < pageSize) break;
        from += pageSize;
      }

      const byBatch = new Map();
      allBatchedOrders.forEach((order) => {
        const bId = order.batch_id;
        if (!byBatch.has(bId)) {
          byBatch.set(bId, {
            batch_id: bId,
            total_orders: 0,
            total_items: 0,
            delivered_items: 0,
            returned_items: 0,
            orders: [],
          });
        }
        const entry = byBatch.get(bId);
        entry.total_orders += 1;
        entry.orders.push(order);

        const items = Array.isArray(order.order_items) ? order.order_items : [];
        items.forEach((item) => {
          entry.total_items += Number(item.quantity) || 0;
          entry.delivered_items += Number(item.delivered_quantity) || 0;
          entry.returned_items += Number(item.returned_quantity) || 0;
        });
      });

      return Array.from(byBatch.values());
    },
  });
};

export const useBatchOrders = (batchId) => {
  return useQuery({
    queryKey: ["batch_orders", batchId],
    queryFn: async () => {
      if (!batchId) return [];
      const { data, error } = await supabase
        .from("orders")
        .select("*, order_items(*)")
        .eq("batch_id", batchId)
        .order("created_at", { ascending: false });

      if (error) {
        console.error("Error fetching batch orders:", error);
        throw error;
      }
      return data || [];
    },
    enabled: !!batchId,
  });
};

export const usePreparingOrders = () => {
  return useQuery({
    queryKey: ["preparing_orders"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .eq("status", "preparing")
        .is("batch_id", null)
        .order("created_at", { ascending: true });

      if (error) {
        throw error;
      }
      return data;
    },
  });
};
