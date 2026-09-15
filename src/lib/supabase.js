import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
  },
});

/**
 * Ensures the session token is valid and not expired before database/RPC operations.
 * If the access token is expired or expiring within 60s, it actively refreshes the session.
 * If the refresh fails (e.g. revoked/dead refresh token), it cleans up stale storage.
 */
export const getFreshSession = async () => {
  try {
    const {
      data: { session },
      error,
    } = await supabase.auth.getSession();

    if (error || !session) return null;

    const nowInSeconds = Math.floor(Date.now() / 1000);
    const isExpiredOrSoon =
      session.expires_at && session.expires_at <= nowInSeconds + 60;

    if (isExpiredOrSoon) {
      console.log(
        `[Auth] Token expired or expiring soon (expires_at: ${session.expires_at}, now: ${nowInSeconds}). Actively refreshing session...`,
      );
      const { data: refreshed, error: refreshError } =
        await supabase.auth.refreshSession();

      if (!refreshError && refreshed?.session) {
        console.log("[Auth] Session successfully refreshed with new JWT.");
        return refreshed.session;
      }

      if (refreshError) {
        console.warn("[Auth] Session refresh failed:", refreshError.message);
        // If the refresh token is completely invalid/expired, sign out to purge stale localStorage
        await supabase.auth.signOut();
        return null;
      }
    }

    return session;
  } catch (err) {
    console.error("[Auth] getFreshSession error:", err);
    return null;
  }
};

export const ensureValidSession = getFreshSession;

export const getCurrentUser = async () => {
  try {
    const session = await getFreshSession();
    if (!session?.user) return null;

    const { data: profile } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", session.user.id)
      .maybeSingle();

    return { ...session.user, ...(profile || {}) };
  } catch (err) {
    console.error("getCurrentUser error:", err);
    return null;
  }
};

const fetchData = async (
  table,
  errorMessage,
  sortColumn = "id",
  ascending = true,
) => {
  try {
    await getFreshSession();
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .order(sortColumn, { ascending });

    if (error) {
      console.warn(`Error fetching ${table} ordered:`, error.message);
      const { data: fallbackData, error: fallbackError } = await supabase
        .from(table)
        .select("*");

      if (fallbackError) {
        console.error(`Fallback fetch failed for ${table}:`, fallbackError.message);
        return [];
      }
      return fallbackData || [];
    }
    return data || [];
  } catch (err) {
    console.error(`fetchData exception on ${table}:`, err);
    return [];
  }
};

// Products with product_variants
export const getProducts = async () => {
  try {
    await getFreshSession();
    const { data, error } = await supabase
      .from("products")
      .select("*, product_variants(*)")
      .order("id", { ascending: false });

    if (!error && data) {
      return data;
    }

    console.warn(
      "product_variants relation fetch failed, using fallback:",
      error?.message,
    );

    const { data: products, error: prodErr } = await supabase
      .from("products")
      .select("*")
      .order("id", { ascending: false });

    if (prodErr) {
      console.error("Error fetching products:", prodErr.message);
      return [];
    }

    const { data: variants } = await supabase
      .from("product_variants")
      .select("*");

    const variantsByProduct = {};
    (variants || []).forEach((v) => {
      if (!variantsByProduct[v.product_id]) variantsByProduct[v.product_id] = [];
      variantsByProduct[v.product_id].push(v);
    });

    return (products || []).map((p) => ({
      ...p,
      product_variants: variantsByProduct[p.id] || [],
    }));
  } catch (err) {
    console.error("getProducts exception:", err);
    return [];
  }
};

export const getCategories = () =>
  fetchData("categories", "Failed to fetch categories");

// Paginated orders query
export const getOrdersPaginated = async ({ pageParam = 0, pageSize = 30 }) => {
  try {
    await getFreshSession();
    const from = pageParam * pageSize;
    const to = from + pageSize - 1;

    const { data, error, count } = await supabase
      .from("orders")
      .select("*, order_items(*)", { count: "exact" })
      .order("id", { ascending: false })
      .range(from, to);

    if (error) {
      console.error("Error fetching paginated orders:", error.message);
      return { orders: [], nextPage: undefined, totalCount: 0 };
    }

    return {
      orders: data || [],
      nextPage: (data || []).length === pageSize ? pageParam + 1 : undefined,
      totalCount: count || 0,
    };
  } catch (err) {
    console.error("getOrdersPaginated exception:", err);
    return { orders: [], nextPage: undefined, totalCount: 0 };
  }
};

// Single order fetch by invoice
export const getOrderByInvoice = async (invoiceNumber) => {
  if (!invoiceNumber) return null;

  try {
    await getFreshSession();
    const { data, error } = await supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("invoice", invoiceNumber)
      .maybeSingle();

    if (error) {
      console.error("Error fetching order by invoice:", error.message);
      return null;
    }

    return data;
  } catch (err) {
    console.error("getOrderByInvoice exception:", err);
    return null;
  }
};

export const getOrders = () =>
  fetchData("orders", "Failed to fetch orders", "id", false);

export const getOrderItems = () =>
  fetchData("order_items", "Failed to fetch order items");

export const getProfiles = () =>
  fetchData("profiles", "Failed to fetch profiles", "id", true);

export const getCustomers = () =>
  fetchData("customers", "Failed to fetch customers", "id", false);

export const getShipping = () =>
  fetchData("shipping", "Failed to fetch shipping data");

export const getShippingRates = async () => {
  try {
    await getFreshSession();
    const { data, error } = await supabase
      .from("shipping_rates")
      .select("*")
      .order("id", { ascending: true });

    if (error) {
      console.error("Error fetching shipping rates:", error.message);
      return [];
    }
    return data || [];
  } catch (err) {
    console.error("getShippingRates exception:", err);
    return [];
  }
};
