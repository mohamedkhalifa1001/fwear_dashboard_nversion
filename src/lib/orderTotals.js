import { SHIPPING_RATES, getShippingRate, getRejectionFee } from "./shippingRates.js";

/**
 * Parses a saved customer_address string into { street, selectedGovernorate, customGovernorate, selectedCity, customCity }
 * Supports 1-part ("الفيوم"), 2-part ("شبين الكوم, المنوفية"), and 3+-part ("شارع البحر, الفيوم مركز, الفيوم") addresses,
 * as well as "Governorate - Street" ("الفيوم - المسلة") formats.
 */
export function parseSavedAddress(rawAddress = "") {
  const trimmed = String(rawAddress || "").trim();
  if (!trimmed) {
    return {
      street: "",
      selectedGovernorate: "",
      customGovernorate: "",
      selectedCity: "",
      customCity: "",
      governorate: "",
      detailedAddress: "",
    };
  }

  // Handle "Governorate - Detailed Address" format if no commas are used
  if (!trimmed.includes(",") && trimmed.includes(" - ")) {
    const dashParts = trimmed.split(" - ").map((s) => s.trim()).filter(Boolean);
    const matchedDashGov = SHIPPING_RATES.find((r) => r.governorate === dashParts[0]);
    if (matchedDashGov) {
      const detailedAddress = dashParts.slice(1).join(" - ");
      return {
        street: detailedAddress,
        selectedGovernorate: matchedDashGov.governorate,
        customGovernorate: "",
        selectedCity: "",
        customCity: "",
        governorate: matchedDashGov.governorate,
        detailedAddress,
      };
    }
  }

  const parts = trimmed
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  let street = "";
  let rawCity = "";
  let rawGov = "";

  if (parts.length >= 3) {
    rawGov = parts[parts.length - 1];
    rawCity = parts[parts.length - 2];
    street = parts.slice(0, parts.length - 2).join(", ");
  } else if (parts.length === 2) {
    rawGov = parts[1];
    const matchedGovForTwo = SHIPPING_RATES.find((r) => r.governorate === rawGov);
    const isFirstPartKnownCity = matchedGovForTwo?.cities?.some((c) => c.city === parts[0]);
    if (isFirstPartKnownCity) {
      rawCity = parts[0];
      street = "";
    } else {
      street = parts[0];
      rawCity = "";
    }
  } else {
    // 1 part: check if it matches a known governorate
    const matchedSingleGov = SHIPPING_RATES.find((r) => r.governorate === parts[0]);
    if (matchedSingleGov) {
      rawGov = parts[0];
    } else {
      // Check if any known governorate name is contained in the string
      const containedGov = SHIPPING_RATES.find((r) => parts[0].includes(r.governorate));
      if (containedGov) {
        rawGov = containedGov.governorate;
        street = parts[0];
      } else {
        street = parts[0];
      }
    }
  }

  const matchedGov = rawGov
    ? SHIPPING_RATES.find((r) => r.governorate === rawGov)
    : null;

  const selectedGovernorate = matchedGov ? rawGov : rawGov ? "أخرى" : "";
  const customGovernorate =
    selectedGovernorate === "أخرى" && rawGov !== "أخرى" ? rawGov : "";

  const matchedCity =
    matchedGov && rawCity
      ? matchedGov.cities.find((c) => c.city === rawCity)
      : null;

  const selectedCity = matchedCity ? rawCity : rawCity ? "أخرى" : "";
  const customCity =
    selectedCity === "أخرى" && rawCity !== "أخرى" ? rawCity : "";

  return {
    street,
    selectedGovernorate,
    customGovernorate,
    selectedCity,
    customCity,
    governorate: matchedGov ? matchedGov.governorate : rawGov,
    detailedAddress: street,
  };
}

/**
 * Deterministically computes an order's financial breakdown from saved order data
 * and saved order_items.unit_price — NEVER from live catalog prices or live offer configs.
 */
export function getSavedOrderTotals(order, orderItems = [], dbShippingRates = null) {
  const safeItems = Array.isArray(orderItems) ? orderItems : [];

  const totalPieces = safeItems.reduce(
    (sum, item) => sum + (Number(item?.quantity) || 0),
    0
  );

  const itemsSubtotal = safeItems.reduce(
    (sum, item) =>
      sum + (Number(item?.unit_price) || 0) * (Number(item?.quantity) || 0),
    0
  );

  if (!order) {
    return {
      totalPieces,
      totalQuantity: totalPieces,
      itemsSubtotal,
      discountAmount: 0,
      orderNetPrice: itemsSubtotal,
      shippingCost: 0,
      expectedTotal: itemsSubtotal,
      grandTotal: itemsSubtotal,
      isLegacyOrder: true,
      hasSavedShipping: false,
      hasSavedDiscount: false,
      isAnomalousZeroTotal: false,
      hasZeroTotalAnomaly: false,
    };
  }

  const hasSavedShipping =
    order.shipping_cost !== null &&
    order.shipping_cost !== undefined &&
    order.shipping_cost !== "";
  const hasSavedDiscount =
    order.discount_amount !== null &&
    order.discount_amount !== undefined &&
    order.discount_amount !== "";
  const isLegacyOrder = !hasSavedShipping && !hasSavedDiscount;

  const rawSavedTotal = Number(order.total_price ?? 0);
  const isAnomalousZeroTotal = rawSavedTotal <= 0 && itemsSubtotal > 0;

  const addressShippingFallback = order.customer_address
    ? getShippingRate(order.customer_address, dbShippingRates)
    : 0;

  if (!isLegacyOrder) {
    // Modern order with explicitly saved shipping_cost and/or discount_amount
    const shippingCost = hasSavedShipping
      ? Math.max(0, Number(order.shipping_cost) || 0)
      : addressShippingFallback;
    const discountAmount = hasSavedDiscount
      ? Math.min(itemsSubtotal, Math.max(0, Number(order.discount_amount) || 0))
      : Math.max(
          0,
          itemsSubtotal +
            shippingCost -
            (isAnomalousZeroTotal ? itemsSubtotal + shippingCost : rawSavedTotal)
        );
    const orderNetPrice = Math.max(0, itemsSubtotal - discountAmount);
    const expectedTotal = isAnomalousZeroTotal
      ? orderNetPrice + shippingCost
      : rawSavedTotal > 0
      ? rawSavedTotal
      : orderNetPrice + shippingCost;

    return {
      totalPieces,
      totalQuantity: totalPieces,
      itemsSubtotal,
      discountAmount,
      orderNetPrice,
      shippingCost,
      expectedTotal,
      grandTotal: expectedTotal,
      isLegacyOrder: false,
      hasSavedShipping,
      hasSavedDiscount,
      isAnomalousZeroTotal,
      hasZeroTotalAnomaly: isAnomalousZeroTotal,
    };
  }

  // Legacy order (shipping_cost and discount_amount are both NULL in DB):
  // Preserve saved order.total_price as the authoritative expected total (unless wiped to 0 by the old return bug).
  if (isAnomalousZeroTotal) {
    const shippingCost = addressShippingFallback;
    const discountAmount = 0;
    const orderNetPrice = itemsSubtotal;
    const expectedTotal = orderNetPrice + shippingCost;

    return {
      totalPieces,
      totalQuantity: totalPieces,
      itemsSubtotal,
      discountAmount,
      orderNetPrice,
      shippingCost,
      expectedTotal,
      grandTotal: expectedTotal,
      isLegacyOrder: true,
      hasSavedShipping: false,
      hasSavedDiscount: false,
      isAnomalousZeroTotal: true,
      hasZeroTotalAnomaly: true,
    };
  }

  const expectedTotal = rawSavedTotal;
  let shippingCost = addressShippingFallback;
  let discountAmount = 0;

  if (shippingCost > 0 && itemsSubtotal + shippingCost >= expectedTotal) {
    discountAmount = Math.min(
      itemsSubtotal,
      Math.max(0, itemsSubtotal + shippingCost - expectedTotal)
    );
  } else if (expectedTotal >= itemsSubtotal) {
    shippingCost = expectedTotal - itemsSubtotal;
    discountAmount = 0;
  } else {
    shippingCost = 0;
    discountAmount = Math.max(0, itemsSubtotal - expectedTotal);
  }

  const orderNetPrice = Math.max(0, expectedTotal - shippingCost);

  return {
    totalPieces,
    totalQuantity: totalPieces,
    itemsSubtotal,
    discountAmount,
    orderNetPrice,
    shippingCost,
    expectedTotal,
    grandTotal: expectedTotal,
    isLegacyOrder: true,
    hasSavedShipping: false,
    hasSavedDiscount: false,
    isAnomalousZeroTotal: false,
    hasZeroTotalAnomaly: false,
  };
}

/**
 * Computes the manual collection / settlement summary without modifying expectedTotal.
 * Difference = Amount Collected - Expected Order Total
 */
export function getSettlementSummary(order, expectedTotal) {
  const safeExpected = Number(expectedTotal ?? order?.total_price ?? 0);
  const rawCollected = order?.amount_collected;

  if (rawCollected === null || rawCollected === undefined || rawCollected === "") {
    return {
      hasCollected: false,
      amountCollected: null,
      expectedTotal: safeExpected,
      difference: null,
      status: "unrecorded",
    };
  }

  const amountCollected = Number(rawCollected);
  const difference = amountCollected - safeExpected;
  const status =
    Math.abs(difference) < 0.01
      ? "exact"
      : difference > 0
      ? "overpaid"
      : "underpaid";

  return {
    hasCollected: true,
    amountCollected,
    expectedTotal: safeExpected,
    difference,
    status,
  };
}

/**
 * Single source of truth for a single order's net financial contribution inside
 * a shipping batch — shared between BatchTrackingPage and ShippingBatchesPage.
 */
export function computeBatchOrderNet(
  order,
  orderItems = [],
  dbShippingRates = null,
  dbOffersConfig = null,
  productsMap = null,
  calcDiscountFn = null
) {
  if (!order) return 0;

  // If admin/manager manually entered amount_collected, that value is authoritative
  if (
    order.amount_collected !== null &&
    order.amount_collected !== undefined &&
    order.amount_collected !== ""
  ) {
    return Number(order.amount_collected) || 0;
  }

  const status = order.delivery_status;
  const items = Array.isArray(orderItems) ? orderItems : [];
  const savedTotals = getSavedOrderTotals(order, items, dbShippingRates);

  if (status === "delivered") {
    return savedTotals.orderNetPrice;
  }

  if (status === "partially_delivered") {
    const deliveredItems = items.map((i) => ({
      ...i,
      quantity: i.delivered_quantity != null ? i.delivered_quantity : i.quantity,
    }));
    const deliveredVal = deliveredItems.reduce(
      (sum, i) => sum + (Number(i.quantity) || 0) * Number(i.unit_price || 0),
      0
    );
    if (order.discount_amount != null && Number(order.discount_amount) === 0) {
      return Math.max(0, deliveredVal);
    }
    const deliveredDiscount =
      typeof calcDiscountFn === "function"
        ? calcDiscountFn(deliveredItems, dbOffersConfig, productsMap)?.discount || 0
        : 0;
    return Math.max(0, deliveredVal - deliveredDiscount);
  }

  if (status === "refused_and_paid") {
    return 0;
  }

  if (status === "refused_refused") {
    const fee = getRejectionFee(order.customer_address, dbShippingRates);
    return -fee;
  }

  return 0;
}
