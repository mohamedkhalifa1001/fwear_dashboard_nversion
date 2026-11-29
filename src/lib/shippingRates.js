// Centralized Shipping & Rejection Rate Utilities for Egypt
// Source of truth: Database 'shipping_rates' table.
// Fallback defaults used only if DB rates are unavailable.

export const SHIPPING_ZONES = {
  CAIRO: "cairo",
  DELTA: "delta",
  UPPER_EGYPT: "upper_egypt",
};

export const DEFAULT_SHIPPING_RATES = {
  cairo: 60,
  delta: 65,
  upper_egypt: 85,
};

export const DEFAULT_REJECTION_FEES = {
  cairo: 30,
  delta: 35,
  upper_egypt: 40,
};

// Explicit Governorate to Zone Mapping
// CAIRO: القاهرة, الجيزة, القليوبية
// UPPER_EGYPT: المنيا, أسيوط, سوهاج, قنا, الأقصر, أسوان, البحر الأحمر, الوادي الجديد, مطروح, شمال سيناء, جنوب سيناء
// DELTA: الإسكندرية, الشرقية, الدقهلية, الغربية, المنوفية, البحيرة, كفر الشيخ, دمياط, الإسماعيلية, السويس, بورسعيد, بني سويف, الفيوم
export const GOVERNORATE_ZONE_MAP = {
  // Cairo & Giza (60 EGP)
  "القاهرة": SHIPPING_ZONES.CAIRO,
  "الجيزة": SHIPPING_ZONES.CAIRO,
  "القليوبية": SHIPPING_ZONES.CAIRO,

  // Upper Egypt / الصعيد والحدود (85 EGP) — يشمل أسيوط
  "المنيا": SHIPPING_ZONES.UPPER_EGYPT,
  "أسيوط": SHIPPING_ZONES.UPPER_EGYPT,
  "سوهاج": SHIPPING_ZONES.UPPER_EGYPT,
  "قنا": SHIPPING_ZONES.UPPER_EGYPT,
  "الأقصر": SHIPPING_ZONES.UPPER_EGYPT,
  "أسوان": SHIPPING_ZONES.UPPER_EGYPT,
  "البحر الأحمر": SHIPPING_ZONES.UPPER_EGYPT,
  "الوادي الجديد": SHIPPING_ZONES.UPPER_EGYPT,
  "مطروح": SHIPPING_ZONES.UPPER_EGYPT,
  "شمال سيناء": SHIPPING_ZONES.UPPER_EGYPT,
  "جنوب سيناء": SHIPPING_ZONES.UPPER_EGYPT,

  // Delta & Canal / الدلتا والقناة (65 EGP) — يشمل الفيوم وبني سويف
  "الإسكندرية": SHIPPING_ZONES.DELTA,
  "الشرقية": SHIPPING_ZONES.DELTA,
  "الدقهلية": SHIPPING_ZONES.DELTA,
  "الغربية": SHIPPING_ZONES.DELTA,
  "المنوفية": SHIPPING_ZONES.DELTA,
  "البحيرة": SHIPPING_ZONES.DELTA,
  "كفر الشيخ": SHIPPING_ZONES.DELTA,
  "دمياط": SHIPPING_ZONES.DELTA,
  "الإسماعيلية": SHIPPING_ZONES.DELTA,
  "السويس": SHIPPING_ZONES.DELTA,
  "بورسعيد": SHIPPING_ZONES.DELTA,
  "بني سويف": SHIPPING_ZONES.DELTA,
  "الفيوم": SHIPPING_ZONES.DELTA,
};

const normalizeArabic = (str = "") =>
  String(str)
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .trim();

/**
 * Returns the shipping zone key for a governorate name or address snippet
 */
export function getShippingZone(governorateOrAddress = "") {
  if (!governorateOrAddress) return SHIPPING_ZONES.DELTA;

  // Exact match first
  if (GOVERNORATE_ZONE_MAP[governorateOrAddress]) {
    return GOVERNORATE_ZONE_MAP[governorateOrAddress];
  }

  const normalizedInput = normalizeArabic(governorateOrAddress);

  // String inclusion match for raw address string (exact or Arabic-normalized)
  for (const [gov, zone] of Object.entries(GOVERNORATE_ZONE_MAP)) {
    if (
      governorateOrAddress.includes(gov) ||
      normalizedInput.includes(normalizeArabic(gov))
    ) {
      return zone;
    }
  }

  // Default fallback if unknown
  return SHIPPING_ZONES.DELTA;
}

/**
 * Returns shipping price for a governorate using DB rates if available, else fallback
 */
export function getShippingRate(governorateOrAddress, dbRates = null) {
  const zone = getShippingZone(governorateOrAddress);
  
  if (Array.isArray(dbRates) && dbRates.length > 0) {
    const rateObj = dbRates.find((r) => r.zone === zone);
    if (rateObj && rateObj.shipping_price != null && Number(rateObj.shipping_price) > 0) {
      return Number(rateObj.shipping_price);
    }
  }

  return DEFAULT_SHIPPING_RATES[zone] || 65;
}

/**
 * Returns rejection fee for a governorate using DB rates if available, else fallback
 */
export function getRejectionFee(governorateOrAddress, dbRates = null) {
  const zone = getShippingZone(governorateOrAddress);

  if (Array.isArray(dbRates) && dbRates.length > 0) {
    const rateObj = dbRates.find((r) => r.zone === zone);
    if (rateObj && rateObj.rejection_fee != null && Number(rateObj.rejection_fee) >= 0) {
      return Number(rateObj.rejection_fee);
    }
  }

  return DEFAULT_REJECTION_FEES[zone] || 35;
}

// Struct for UI dropdown selection of governorates & cities
export const SHIPPING_RATES = [
  {
    governorate: "القاهرة",
    cities: [
      { city: "مدينة نصر" }, { city: "المعادي" }, { city: "وسط البلد" },
      { city: "مصر الجديدة" }, { city: "حلوان" }, { city: "شبرا" },
      { city: "المقطم" }, { city: "التجمع الخامس" }, { city: "أخرى" }
    ],
  },
  {
    governorate: "الجيزة",
    cities: [
      { city: "الدقي" }, { city: "المهندسين" }, { city: "الهرم" },
      { city: "فيصل" }, { city: "6 أكتوبر" }, { city: "الشيخ زايد" }, { city: "أخرى" }
    ],
  },
  {
    governorate: "القليوبية",
    cities: [{ city: "بنها" }, { city: "شبرا الخيمة" }, { city: "القناطر الخيرية" }, { city: "أخرى" }],
  },
  {
    governorate: "الإسكندرية",
    cities: [{ city: "محطة الرمل" }, { city: "سموحة" }, { city: "المنتزه" }, { city: "العجمي" }, { city: "برج العرب" }, { city: "أخرى" }],
  },
  {
    governorate: "الشرقية",
    cities: [{ city: "الزقازيق" }, { city: "العاشر من رمضان" }, { city: "بلبيس" }, { city: "أخرى" }],
  },
  {
    governorate: "الدقهلية",
    cities: [{ city: "المنصورة" }, { city: "طلخا" }, { city: "أخرى" }],
  },
  {
    governorate: "الغربية",
    cities: [{ city: "طنطا" }, { city: "المحلة الكبرى" }, { city: "أخرى" }],
  },
  {
    governorate: "المنوفية",
    cities: [{ city: "شبين الكوم" }, { city: "منوف" }, { city: "أخرى" }],
  },
  {
    governorate: "البحيرة",
    cities: [{ city: "دمنهور" }, { city: "كفر الدوار" }, { city: "أخرى" }],
  },
  {
    governorate: "كفر الشيخ",
    cities: [{ city: "كفر الشيخ مركز" }, { city: "دسوق" }, { city: "أخرى" }],
  },
  {
    governorate: "دمياط",
    cities: [{ city: "دمياط مركز" }, { city: "رأس البر" }, { city: "أخرى" }],
  },
  {
    governorate: "الإسماعيلية",
    cities: [{ city: "الإسماعيلية مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "السويس",
    cities: [{ city: "السويس مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "بورسعيد",
    cities: [{ city: "بورسعيد مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "الفيوم",
    cities: [{ city: "الفيوم مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "بني سويف",
    cities: [{ city: "بني سويف مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "المنيا",
    cities: [{ city: "المنيا مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "أسيوط",
    cities: [{ city: "أسيوط مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "سوهاج",
    cities: [{ city: "سوهاج مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "قنا",
    cities: [{ city: "قنا مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "الأقصر",
    cities: [{ city: "الأقصر مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "أسوان",
    cities: [{ city: "أسوان مركز" }, { city: "أخرى" }],
  },
  {
    governorate: "شمال سيناء",
    cities: [{ city: "العريش" }, { city: "أخرى" }],
  },
  {
    governorate: "جنوب سيناء",
    cities: [{ city: "شرم الشيخ" }, { city: "دهب" }, { city: "أخرى" }],
  },
  {
    governorate: "البحر الأحمر",
    cities: [{ city: "الغردقة" }, { city: "سفاجا" }, { city: "أخرى" }],
  },
  {
    governorate: "الوادي الجديد",
    cities: [{ city: "الخارجة" }, { city: "أخرى" }],
  },
  {
    governorate: "مطروح",
    cities: [{ city: "مرسى مطروح" }, { city: "أخرى" }],
  },
];
