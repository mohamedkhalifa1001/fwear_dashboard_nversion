import { supabase, getProducts, getFreshSession } from "@/lib/supabase";
import { useQuery } from "@tanstack/react-query";

const monthNames = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function getOrderEffectiveDeliveryStatus(order) {
  const ds = order.delivery_status;
  const s = order.status;

  if (ds === "delivered" || s === "delivered") return "delivered";
  if (ds === "partially_delivered") return "partially_delivered";
  if (ds === "recycled") return "recycled";
  if (ds === "refused" || ds === "refused_and_paid" || ds === "refused_refused") return "refused";
  if (ds === "returned" || s === "returned") return "returned";
  if (s === "shipped" || s === "in_delivery" || ds === "pending") return "in_delivery";
  if (s === "preparing") return "preparing";
  if (s === "confirmed") return "confirmed";
  if (s === "pending") return "pending";
  if (s === "cancelled") return "cancelled";
  return "other";
}

async function fetchDashboardStats() {
  const currentMonthIndex = new Date().getMonth();
  const lastMonthIndex = currentMonthIndex - 1;

  try {
    await getFreshSession();

    // 1. Fetch all orders with full status and delivery details (only existing columns)
    const { data: allOrdersRaw = [], error: ordersError } = await supabase
      .from("orders")
      .select("id, invoice, total_price, status, delivery_status, user_id, customer_name, customer_phone, customer_address, created_at, batch_id")
      .order("id", { ascending: false });

    if (ordersError) {
      console.warn("Error fetching all orders:", ordersError.message);
    }

    // 2. Fetch profiles safely for employee mapping
    const { data: profilesRaw = [] } = await supabase
      .from("profiles")
      .select("id, full_name");

    const profileMap = {};
    (profilesRaw || []).forEach((p) => {
      profileMap[p.id] = p.full_name;
    });

    // 3. Best selling products
    const { data: bestSellersRaw = [], error: itemsError } = await supabase
      .from("order_items")
      .select("product_id, name, quantity, image_url");

    if (itemsError) {
      console.warn("Error fetching best sellers:", itemsError.message);
    }

    // 4. Low stock products (using resilient getProducts helper)
    const productsRaw = await getProducts();

    const lowStockProducts = [];
    (productsRaw || []).forEach((p) => {
      const variants = p.product_variants || [];
      variants.forEach((v) => {
        if ((v.stock_quantity || 0) < 5) {
          lowStockProducts.push({
            id: p.id,
            variant_id: v.id,
            name: p.name,
            stock_quantity: v.stock_quantity || 0,
            size: v.size,
            color: v.color,
            barcode: v.barcode,
            image_url: p.image_url,
          });
        }
      });
    });

    // 5. Calculate delivery status metrics (Delivered, Returned, Recycled, Partial, Refused, In-Delivery)
    const deliveryStats = {
      delivered: { count: 0, totalAmount: 0 },
      partially_delivered: { count: 0, totalAmount: 0 },
      returned: { count: 0, totalAmount: 0 },
      recycled: { count: 0, totalAmount: 0 },
      refused: { count: 0, totalAmount: 0 },
      in_delivery: { count: 0, totalAmount: 0 },
      totalOrders: (allOrdersRaw || []).length,
      totalSales: 0,
    };

    (allOrdersRaw || []).forEach((order) => {
      const eff = getOrderEffectiveDeliveryStatus(order);
      const price = Number(order.total_price || 0);

      if (deliveryStats[eff]) {
        deliveryStats[eff].count += 1;
        deliveryStats[eff].totalAmount += price;
      }
      if (eff === "delivered" || eff === "partially_delivered") {
        deliveryStats.totalSales += price;
      }
    });

    const deliveryBreakdown = [
      { key: "delivered", name: "تم التسليم", count: deliveryStats.delivered.count, value: deliveryStats.delivered.totalAmount, fill: "#10b981" },
      { key: "partially_delivered", name: "تسليم جزئي", count: deliveryStats.partially_delivered.count, value: deliveryStats.partially_delivered.totalAmount, fill: "#3b82f6" },
      { key: "returned", name: "مرتجع", count: deliveryStats.returned.count, value: deliveryStats.returned.totalAmount, fill: "#f97316" },
      { key: "recycled", name: "تم تدويرها", count: deliveryStats.recycled.count, value: deliveryStats.recycled.totalAmount, fill: "#a855f7" },
      { key: "refused", name: "رفض الاستلام", count: deliveryStats.refused.count, value: deliveryStats.refused.totalAmount, fill: "#ef4444" },
      { key: "in_delivery", name: "قيد التوصيل", count: deliveryStats.in_delivery.count, value: deliveryStats.in_delivery.totalAmount, fill: "#f59e0b" },
    ];

    // Build monthly stats (initialize with zeros)
    const monthlyStats = {};
    monthNames.forEach((m) => {
      monthlyStats[m] = { month: m, orderCount: 0, totalSales: 0 };
    });

    const employeeMap = {};

    // Orders for sales calculations: completed (delivered/partially) or active
    const completedOrders = (allOrdersRaw || []).filter(
      (o) => o.delivery_status === "delivered" || o.status === "delivered" || o.delivery_status === "partially_delivered"
    );
    const salesOrders = completedOrders.length > 0 ? completedOrders : (allOrdersRaw || []).filter((o) => o.status !== "cancelled");

    salesOrders.forEach((order) => {
      let orderMonthIndex = currentMonthIndex;
      if (order.created_at) {
        const d = new Date(order.created_at);
        if (!isNaN(d.getTime())) {
          orderMonthIndex = d.getMonth();
        }
      }

      const monthName = monthNames[orderMonthIndex];
      if (monthlyStats[monthName]) {
        monthlyStats[monthName].orderCount += 1;
        monthlyStats[monthName].totalSales += Number(order.total_price || 0);
      }

      const empName = profileMap[order.user_id] || "المسؤول";
      if (!employeeMap[empName]) {
        employeeMap[empName] = { name: empName, visitors: 0, totalSales: 0 };
      }
      employeeMap[empName].visitors += 1;
      employeeMap[empName].totalSales += Number(order.total_price || 0);
    });

    const currentMonthData = monthlyStats[monthNames[currentMonthIndex]];
    const lastMonthData =
      lastMonthIndex >= 0 ? monthlyStats[monthNames[lastMonthIndex]] : { totalSales: 0 };

    let growthRate = 0;
    if (lastMonthData.totalSales > 0) {
      growthRate =
        ((currentMonthData.totalSales - lastMonthData.totalSales) /
          lastMonthData.totalSales) *
        100;
    }

    // Aggregate best sellers
    const bestSellerMap = {};
    (bestSellersRaw || []).forEach((item) => {
      const key = item.product_id || item.name;
      if (!bestSellerMap[key]) {
        bestSellerMap[key] = {
          name: item.name,
          totalQty: 0,
          image_url: item.image_url || "",
        };
      }
      bestSellerMap[key].totalQty += item.quantity || 1;
    });

    const bestSellers = Object.values(bestSellerMap)
      .sort((a, b) => b.totalQty - a.totalQty)
      .slice(0, 10);

    const totalAllSales = salesOrders.reduce(
      (sum, o) => sum + Number(o.total_price || 0),
      0
    );

    return {
      summary: {
        currentMonthSales: currentMonthData.totalSales,
        totalAllSales,
        currentMonthOrders: currentMonthData.orderCount,
        growthRate: growthRate.toFixed(2),
        totalOrdersCount: (allOrdersRaw || []).length,
      },
      yearlyBreakdown: Object.values(monthlyStats),
      employeeStats: Object.values(employeeMap),
      bestSellers,
      lowStockProducts,
      lowStockCount: lowStockProducts.length,
      deliveryStats,
      deliveryBreakdown,
      allOrders: (allOrdersRaw || []).map((o) => ({
        ...o,
        effectiveDeliveryStatus: getOrderEffectiveDeliveryStatus(o),
        employeeName: profileMap[o.user_id] || "—",
      })),
    };
  } catch (err) {
    console.error("fetchDashboardStats exception:", err);
    return {
      summary: { currentMonthSales: 0, currentMonthOrders: 0, growthRate: "0.00", totalOrdersCount: 0 },
      yearlyBreakdown: monthNames.map((m) => ({ month: m, orderCount: 0, totalSales: 0 })),
      employeeStats: [],
      bestSellers: [],
      lowStockProducts: [],
      lowStockCount: 0,
      deliveryStats: {
        delivered: { count: 0, totalAmount: 0 },
        partially_delivered: { count: 0, totalAmount: 0 },
        returned: { count: 0, totalAmount: 0 },
        recycled: { count: 0, totalAmount: 0 },
        refused: { count: 0, totalAmount: 0 },
        in_delivery: { count: 0, totalAmount: 0 },
        totalOrders: 0,
        totalSales: 0,
      },
      deliveryBreakdown: [],
      allOrders: [],
    };
  }
}

export const dashboardKeys = {
  stats: () => ["dashboard", "stats"],
};

export const dashboardQueries = {
  stats: () => ({
    queryKey: dashboardKeys.stats(),
    queryFn: fetchDashboardStats,
    staleTime: 1000 * 60 * 2,
  }),
};

export const useDashboardStats = () => {
  return useQuery(dashboardQueries.stats());
};
