import { supabase } from "@/lib/supabase";

export const DEFAULT_OFFERS_CONFIG = {
  enabled: true,
  tiers: [
    { id: "tier-1", minQuantity: 2, discount: 100, label: "عرض القطعتين" },
    { id: "tier-2", minQuantity: 3, discount: 150, label: "عرض 3 قطع" },
  ],
  categoryOffers: {},
};

const LOCAL_STORAGE_KEY = "friends_quantity_offers_config";

/**
 * Loads offers config from localStorage if available, else defaults
 */
export function getLocalOffersConfig() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return {
          enabled: parsed.enabled !== false,
          tiers: Array.isArray(parsed.tiers) ? parsed.tiers : DEFAULT_OFFERS_CONFIG.tiers,
          categoryOffers: parsed.categoryOffers && typeof parsed.categoryOffers === "object" ? parsed.categoryOffers : {},
        };
      }
    }
  } catch {}
  return DEFAULT_OFFERS_CONFIG;
}

/**
 * Saves offers config to localStorage
 */
export function setLocalOffersConfig(config) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(config));
  } catch {}
}

/**
 * Fetches offers config from Supabase 'shipping_rates' (row zone='offers_config')
 * Falls back to localStorage and default values.
 */
export async function fetchOffersConfig() {
  try {
    const { data, error } = await supabase
      .from("shipping_rates")
      .select("*")
      .eq("zone", "offers_config")
      .maybeSingle();

    if (!error && data) {
      let tiers = DEFAULT_OFFERS_CONFIG.tiers;
      let categoryOffers = {};
      try {
        if (data.zone_name_ar) {
          const parsed = JSON.parse(data.zone_name_ar);
          if (Array.isArray(parsed)) {
            // Legacy format: zone_name_ar was simply an array of tiers
            tiers = parsed;
          } else if (parsed && typeof parsed === "object") {
            if (Array.isArray(parsed.tiers)) tiers = parsed.tiers;
            if (parsed.categoryOffers && typeof parsed.categoryOffers === "object") {
              categoryOffers = parsed.categoryOffers;
            }
          }
        }
      } catch {}

      const config = {
        enabled: data.shipping_price !== 0,
        tiers,
        categoryOffers,
      };

      setLocalOffersConfig(config);
      return config;
    }
  } catch (err) {
    console.warn("Could not fetch offers config from database, using local fallback:", err);
  }

  return getLocalOffersConfig();
}

/**
 * Saves offers config to Supabase 'shipping_rates' and local storage
 */
export async function saveOffersConfigToDb(config) {
  setLocalOffersConfig(config);

  const payload = {
    zone: "offers_config",
    zone_name_ar: JSON.stringify({
      tiers: config.tiers || [],
      categoryOffers: config.categoryOffers || {},
    }),
    shipping_price: config.enabled ? 1 : 0,
    rejection_fee: 0,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from("shipping_rates")
    .upsert(payload, { onConflict: "zone" })
    .select();

  if (error) {
    throw error;
  }
  return data;
}

/**
 * Helper to match highest eligible tier for a given count of pieces against a list of tiers
 */
function matchBestTier(count, tiers) {
  const validPieces = Number(count) || 0;
  if (validPieces <= 0 || !Array.isArray(tiers)) return null;

  const eligible = [...tiers]
    .filter((t) => Number(t.minQuantity) > 0 && validPieces >= Number(t.minQuantity) && Number(t.discount) > 0)
    .sort((a, b) => Number(b.minQuantity) - Number(a.minQuantity));

  return eligible.length > 0 ? eligible[0] : null;
}

/**
 * Calculates discount and finds matched tier(s).
 * Supports:
 *  - calculateQuantityDiscount(totalPiecesNumber, offersConfig) -> uses global tiers
 *  - calculateQuantityDiscount(itemsArray, offersConfig, productsMap) -> category-aware calculation
 */
export function calculateQuantityDiscount(itemsOrPieces, offersConfig, productsMap = null) {
  if (!offersConfig || !offersConfig.enabled) {
    return { discount: 0, matchedTier: null, matchedTiers: [] };
  }

  // Case 1: Called with a simple number (backwards compatibility)
  if (typeof itemsOrPieces === "number" || typeof itemsOrPieces === "string") {
    const matched = matchBestTier(Number(itemsOrPieces), offersConfig.tiers);
    return {
      discount: matched ? Number(matched.discount) || 0 : 0,
      matchedTier: matched,
      matchedTiers: matched ? [matched] : [],
    };
  }

  // Case 2: Called with an array of items (Cart items or Order items)
  if (Array.isArray(itemsOrPieces)) {
    if (itemsOrPieces.length === 0) {
      return { discount: 0, matchedTier: null, matchedTiers: [] };
    }

    // Group item pieces by category_id
    const categoryPieces = {};
    let grandTotalPieces = 0;

    itemsOrPieces.forEach((item) => {
      const qty = Number(item.quantity ?? item.pieces?.length ?? 1) || 0;
      if (qty <= 0) return;
      grandTotalPieces += qty;

      let catId = item.category_id;
      if (!catId && item.product_id && productsMap) {
        const prod = productsMap instanceof Map ? productsMap.get(item.product_id) : productsMap[item.product_id];
        catId = prod?.category_id;
      }

      const key = catId ? String(catId) : "general";
      categoryPieces[key] = (categoryPieces[key] || 0) + qty;
    });

    const categoryOffers = offersConfig.categoryOffers || {};
    const categoryKeys = Object.keys(categoryPieces);

    // Check if any active category has custom offers
    const hasAnyCustomOffer = categoryKeys.some(
      (k) => categoryOffers[k]?.useCustom && Array.isArray(categoryOffers[k]?.tiers) && categoryOffers[k]?.tiers.length > 0
    );

    // If NO categories have custom offers, evaluate as a single global pool
    if (!hasAnyCustomOffer) {
      const matched = matchBestTier(grandTotalPieces, offersConfig.tiers);
      return {
        discount: matched ? Number(matched.discount) || 0 : 0,
        matchedTier: matched,
        matchedTiers: matched ? [matched] : [],
      };
    }

    // Evaluate per-category discounts
    let totalDiscount = 0;
    const matchedTiers = [];

    categoryKeys.forEach((catKey) => {
      const pieces = categoryPieces[catKey];
      const catConfig = categoryOffers[catKey];
      const useCustom = catConfig?.useCustom && Array.isArray(catConfig?.tiers) && catConfig.tiers.length > 0;

      const activeTiers = useCustom ? catConfig.tiers : offersConfig.tiers;
      const matched = matchBestTier(pieces, activeTiers);

      if (matched) {
        totalDiscount += Number(matched.discount) || 0;
        matchedTiers.push({
          ...matched,
          categoryKey: catKey,
          pieces,
        });
      }
    });

    return {
      discount: totalDiscount,
      matchedTier: matchedTiers.length > 0 ? matchedTiers[0] : null,
      matchedTiers,
    };
  }

  return { discount: 0, matchedTier: null, matchedTiers: [] };
}
