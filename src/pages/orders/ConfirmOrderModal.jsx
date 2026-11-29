import { useState, useMemo, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import {
  Trash2,
  ShoppingCart,
  User,
  MapPin,
  Truck,
  Plus,
  Minus,
  PackagePlus,
  FileText,
} from "lucide-react";

import { SHIPPING_RATES, getShippingRate, getShippingZone } from "@/lib/shippingRates";
import { parseSavedAddress, getSavedOrderTotals } from "@/lib/orderTotals";
import { useShippingRates } from "@/hooks/useShippingRatesQuery";
import { useOffers } from "@/hooks/useOffersQuery";
import { useProducts } from "@/hooks/useProductsQuery";
import { calculateQuantityDiscount } from "@/lib/offers";
import { useOrdersItems } from "@/hooks/useOrdersQuery";
import { editOrderItems } from "./ordersActions";
import { useQueryClient } from "@tanstack/react-query";

const formatNumeric = (val) =>
  val != null ? Number(val).toLocaleString("en-US") : "0";

export function ConfirmOrderModal({ isOpen, onClose, order }) {
  const queryClient = useQueryClient();
  const { data: dbShippingRates = [] } = useShippingRates();
  const { data: dbOffersConfig } = useOffers();
  const { data: products = [] } = useProducts();
  const { data: allItems = [] } = useOrdersItems();

  const [isSubmitting, setIsSubmitting] = useState(false);

  // Customer & shipping state
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [selectedGovernorate, setSelectedGovernorate] = useState("");
  const [selectedCity, setSelectedCity] = useState("");
  const [customGovernorate, setCustomGovernorate] = useState("");
  const [customCity, setCustomCity] = useState("");
  const [courierNote, setCourierNote] = useState("");

  // Order items state
  const [initialItemsSnapshot, setInitialItemsSnapshot] = useState([]);
  const [editItems, setEditItems] = useState([]);

  // Add new item state
  const [selectedProductId, setSelectedProductId] = useState("");
  const [selectedColor, setSelectedColor] = useState("");
  const [selectedVariantId, setSelectedVariantId] = useState("");
  const [addQuantity, setAddQuantity] = useState(1);
  const [addItemNote, setAddItemNote] = useState("");

  const productsMap = useMemo(() => {
    const map = new Map();
    products.forEach((p) => map.set(Number(p.id), p));
    return map;
  }, [products]);

  // Initialize modal state from order
  useEffect(() => {
    if (isOpen && order) {
      setCustomerName(order.customer_name || "");
      setCustomerPhone(order.customer_phone || "");
      setCourierNote(order.courier_note || "");

      const parsedAddr = parseSavedAddress(order.customer_address || "");
      setCustomerAddress(parsedAddr.street);
      setSelectedGovernorate(parsedAddr.selectedGovernorate);
      setCustomGovernorate(parsedAddr.customGovernorate);
      setSelectedCity(parsedAddr.selectedCity);
      setCustomCity(parsedAddr.customCity);

      const orderSpecificItems =
        order.order_items || allItems.filter((i) => i.order_id === order.id);

      const mappedItems = orderSpecificItems.map((item) => ({
        id: item.id,
        order_id: item.order_id,
        product_id: item.product_id,
        variant_id: item.variant_id || null,
        name: item.name || "منتج",
        color: item.color || "",
        size: item.size || "",
        quantity: Number(item.quantity) || 1,
        original_quantity: Number(item.quantity) || 1,
        unit_price: Number(item.unit_price) || 0,
        image_url: item.image_url || null,
        notes: item.notes || "",
        is_new: false,
      }));

      setInitialItemsSnapshot(mappedItems.map((i) => ({ ...i })));
      setEditItems(mappedItems);

      setSelectedProductId("");
      setSelectedColor("");
      setSelectedVariantId("");
      setAddQuantity(1);
      setAddItemNote("");
    }
  }, [isOpen, order, allItems]);

  const governorates = useMemo(() => {
    const names = SHIPPING_RATES.map((r) => r.governorate);
    return [...names, "أخرى"];
  }, []);

  const availableCities = useMemo(() => {
    if (!selectedGovernorate || selectedGovernorate === "أخرى") return [];
    const gov = SHIPPING_RATES.find((r) => r.governorate === selectedGovernorate);
    return gov ? gov.cities : [];
  }, [selectedGovernorate]);

  // Selected product & variant options for adding a new item
  const selectedProduct = useMemo(() => {
    if (!selectedProductId) return null;
    return productsMap.get(Number(selectedProductId)) || null;
  }, [selectedProductId, productsMap]);

  const productVariants = useMemo(() => {
    return selectedProduct?.product_variants || [];
  }, [selectedProduct]);

  const availableColors = useMemo(() => {
    const colors = new Set();
    productVariants.forEach((v) => {
      if ((Number(v.stock_quantity) || 0) > 0) {
        colors.add(v.color || "افتراضي");
      }
    });
    return Array.from(colors);
  }, [productVariants]);

  const availableSizeVariants = useMemo(() => {
    if (!selectedProduct) return [];
    return productVariants.filter((v) => {
      const varColor = v.color || "افتراضي";
      const colorMatches = !selectedColor || varColor === selectedColor;
      return colorMatches && (Number(v.stock_quantity) || 0) > 0;
    });
  }, [selectedProduct, productVariants, selectedColor]);

  const selectedVariantObj = useMemo(() => {
    if (!selectedVariantId) return null;
    return (
      productVariants.find((v) => String(v.id) === String(selectedVariantId)) ||
      null
    );
  }, [productVariants, selectedVariantId]);

  // Helper to resolve available stock for an item in editItems
  const getMaxAllowedQuantityForItem = (item) => {
    const prod = productsMap.get(Number(item.product_id));
    if (!prod) return item.original_quantity || 999;

    const variants = prod.product_variants || [];
    if (variants.length > 0) {
      const matchedVar = variants.find(
        (v) =>
          (item.variant_id && String(v.id) === String(item.variant_id)) ||
          (String(v.color || "").trim().toLowerCase() ===
            String(item.color || "").trim().toLowerCase() &&
            String(v.size || "").trim().toLowerCase() ===
              String(item.size || "").trim().toLowerCase())
      );
      if (matchedVar) {
        const currentStock = Number(matchedVar.stock_quantity) || 0;
        const alreadyReservedInOrder = item.is_new
          ? 0
          : Number(item.original_quantity) || 0;
        return currentStock + alreadyReservedInOrder;
      }
    }

    const parentStock = Number(prod.stock_quantity) || 0;
    const alreadyReserved = item.is_new ? 0 : Number(item.original_quantity) || 0;
    return Math.max(1, parentStock + alreadyReserved);
  };

  // Detect whether items or shipping governorate were modified
  const hasItemsChanged = useMemo(() => {
    if (editItems.length !== initialItemsSnapshot.length) return true;
    return editItems.some((item, idx) => {
      const orig = initialItemsSnapshot[idx];
      if (!orig) return true;
      return (
        item.is_new ||
        item.id !== orig.id ||
        Number(item.quantity) !== Number(orig.quantity) ||
        Number(item.unit_price) !== Number(orig.unit_price)
      );
    });
  }, [editItems, initialItemsSnapshot]);

  const finalAddress = useMemo(() => {
    return [
      customerAddress.trim(),
      selectedCity === "أخرى" ? customCity.trim() : selectedCity,
      selectedGovernorate === "أخرى"
        ? customGovernorate.trim()
        : selectedGovernorate,
    ]
      .filter(Boolean)
      .join(", ");
  }, [
    customerAddress,
    selectedCity,
    customCity,
    selectedGovernorate,
    customGovernorate,
  ]);

  const hasGovernorateChanged = useMemo(() => {
    if (!order) return false;
    const origParsed = parseSavedAddress(order.customer_address || "");
    const origGov =
      origParsed.selectedGovernorate === "أخرى"
        ? origParsed.customGovernorate
        : origParsed.selectedGovernorate;
    const currentGov =
      selectedGovernorate === "أخرى" ? customGovernorate : selectedGovernorate;

    if (!currentGov || currentGov === origGov) return false;
    return (
      getShippingZone(currentGov) !== getShippingZone(origGov || order.customer_address)
    );
  }, [order, selectedGovernorate, customGovernorate]);

  // Saved totals baseline (for untouched legacy/modern orders)
  const savedTotalsBaseline = useMemo(() => {
    return getSavedOrderTotals(order, initialItemsSnapshot, dbShippingRates);
  }, [order, initialItemsSnapshot, dbShippingRates]);

  // Live calculated shipping, subtotal, discount, and grandTotal
  const shippingCost = useMemo(() => {
    if (!hasGovernorateChanged && order?.shipping_cost != null && Number(order.shipping_cost) > 0) {
      return Number(order.shipping_cost);
    }
    if (!hasGovernorateChanged && !hasItemsChanged) {
      return savedTotalsBaseline.shippingCost;
    }
    if (!selectedGovernorate) {
      return savedTotalsBaseline.shippingCost;
    }
    const govName =
      selectedGovernorate === "أخرى"
        ? customGovernorate || "أخرى"
        : selectedGovernorate;
    return getShippingRate(govName, dbShippingRates);
  }, [
    hasGovernorateChanged,
    hasItemsChanged,
    order,
    selectedGovernorate,
    customGovernorate,
    dbShippingRates,
    savedTotalsBaseline.shippingCost,
  ]);

  const totalPieces = useMemo(() => {
    return editItems.reduce((acc, item) => acc + (Number(item.quantity) || 0), 0);
  }, [editItems]);

  const itemsSubtotal = useMemo(() => {
    return editItems.reduce(
      (acc, item) =>
        acc + (Number(item.unit_price) || 0) * (Number(item.quantity) || 0),
      0
    );
  }, [editItems]);

  const { discount: liveOfferDiscount, matchedTier } = useMemo(() => {
    return calculateQuantityDiscount(editItems, dbOffersConfig, productsMap);
  }, [editItems, dbOffersConfig, productsMap]);

  const discountAmount = useMemo(() => {
    if (!hasItemsChanged) {
      return savedTotalsBaseline.discountAmount;
    }
    return Math.min(itemsSubtotal, Math.max(0, Number(liveOfferDiscount) || 0));
  }, [hasItemsChanged, savedTotalsBaseline.discountAmount, itemsSubtotal, liveOfferDiscount]);

  const grandTotal = useMemo(() => {
    if (!hasItemsChanged && !hasGovernorateChanged) {
      return savedTotalsBaseline.expectedTotal;
    }
    return Math.max(0, itemsSubtotal - discountAmount) + shippingCost;
  }, [
    hasItemsChanged,
    hasGovernorateChanged,
    savedTotalsBaseline.expectedTotal,
    itemsSubtotal,
    discountAmount,
    shippingCost,
  ]);

  // Handlers for adding/modifying/removing items
  const handleSelectProduct = (prodId) => {
    setSelectedProductId(prodId);
    setSelectedColor("");
    setSelectedVariantId("");
    setAddQuantity(1);

    const prod = productsMap.get(Number(prodId));
    const vars = (prod?.product_variants || []).filter(
      (v) => (Number(v.stock_quantity) || 0) > 0
    );
    if (vars.length === 1) {
      setSelectedColor(vars[0].color || "افتراضي");
      setSelectedVariantId(String(vars[0].id));
    }
  };

  const handleSelectColor = (colorVal) => {
    setSelectedColor(colorVal);
    const matchingVars = productVariants.filter(
      (v) =>
        (v.color || "افتراضي") === colorVal &&
        (Number(v.stock_quantity) || 0) > 0
    );
    if (matchingVars.length === 1) {
      setSelectedVariantId(String(matchingVars[0].id));
    } else {
      setSelectedVariantId("");
    }
  };

  const handleAddItemToOrder = () => {
    if (!selectedProduct) {
      toast.warning("يرجى اختيار المنتج أولاً");
      return;
    }

    const hasVariants = productVariants.length > 0;
    if (hasVariants && !selectedVariantObj) {
      toast.warning("يرجى اختيار اللون والمقاس");
      return;
    }

    const qtyToAdd = Math.max(1, parseInt(addQuantity, 10) || 1);
    const catalogPrice = Number(selectedProduct.price) || 0;
    const varColor = selectedVariantObj ? selectedVariantObj.color || "" : "";
    const varSize = selectedVariantObj ? selectedVariantObj.size || "" : "";
    const varId = selectedVariantObj ? Number(selectedVariantObj.id) : null;
    const availStock = selectedVariantObj
      ? Number(selectedVariantObj.stock_quantity) || 0
      : Number(selectedProduct.stock_quantity) || 0;

    // Check if this variant is already in editItems
    const existingIdx = editItems.findIndex(
      (item) =>
        Number(item.product_id) === Number(selectedProduct.id) &&
        ((varId && Number(item.variant_id) === varId) ||
          (String(item.color || "").trim().toLowerCase() ===
            varColor.trim().toLowerCase() &&
            String(item.size || "").trim().toLowerCase() ===
              varSize.trim().toLowerCase())) &&
        // Only merge into an existing historical row if its saved unit_price matches current catalog price
        // (never overwrite or average historical prices!)
        Number(item.unit_price) === catalogPrice
    );

    if (existingIdx >= 0) {
      const targetItem = editItems[existingIdx];
      const maxAllowed = getMaxAllowedQuantityForItem(targetItem);
      if (targetItem.quantity + qtyToAdd > maxAllowed) {
        toast.error(
          `الكمية المطلوبة تتجاوز المخزون المتاح (${maxAllowed} قطعة كحد أقصى)`
        );
        return;
      }

      const updated = [...editItems];
      updated[existingIdx] = {
        ...targetItem,
        quantity: targetItem.quantity + qtyToAdd,
        notes: addItemNote.trim() || targetItem.notes || "",
      };
      setEditItems(updated);
    } else {
      if (qtyToAdd > availStock) {
        toast.error(`المخزون المتاح من هذا الخيار ${availStock} قطعة فقط`);
        return;
      }

      setEditItems((prev) => [
        ...prev,
        {
          id: null,
          product_id: Number(selectedProduct.id),
          variant_id: varId,
          name: selectedProduct.name,
          color: varColor,
          size: varSize,
          quantity: qtyToAdd,
          original_quantity: 0,
          unit_price: catalogPrice,
          image_url: selectedProduct.image_url || null,
          notes: addItemNote.trim() || "",
          is_new: true,
        },
      ]);
    }

    toast.success(`تمت إضافة "${selectedProduct.name}" إلى الطلب`);
    setAddQuantity(1);
    setAddItemNote("");
  };

  const handleQuantityChange = (idx, newQ) => {
    const item = editItems[idx];
    if (!item) return;
    const parsed = parseInt(newQ, 10);
    if (isNaN(parsed) || parsed < 1) return;

    const maxAllowed = getMaxAllowedQuantityForItem(item);
    if (parsed > maxAllowed) {
      toast.warning(`أقصى كمية متاحة في المخزون لهذا الصنف هي ${maxAllowed}`);
      return;
    }

    const updated = [...editItems];
    updated[idx] = { ...item, quantity: parsed };
    setEditItems(updated);
  };

  const handleRemoveItem = (idx) => {
    const updated = [...editItems];
    updated.splice(idx, 1);
    setEditItems(updated);
  };

  const handleSaveOrConfirm = async (targetStatus = "confirmed") => {
    if (editItems.length === 0) {
      toast.error("لا يمكن حفظ أو تأكيد طلب فارغ من المنتجات");
      return;
    }
    if (!customerName.trim() || !customerPhone.trim()) {
      toast.error("يرجى إكمال اسم ورقم هاتف العميل");
      return;
    }

    setIsSubmitting(true);

    const isUntouchedLegacy =
      savedTotalsBaseline.isLegacyOrder &&
      !hasItemsChanged &&
      !hasGovernorateChanged;

    const orderDataPayload = {
      customer_name: customerName.trim(),
      customer_phone: customerPhone.trim(),
      customer_address: finalAddress || order.customer_address || "",
      courier_note: courierNote.trim() || null,
      shipping_cost: isUntouchedLegacy ? null : shippingCost,
      discount_amount: isUntouchedLegacy ? null : discountAmount,
      total_price: grandTotal,
      status: targetStatus,
    };

    const itemsPayload = editItems.map((item) => ({
      id: item.is_new ? null : item.id,
      is_new: Boolean(item.is_new),
      product_id: Number(item.product_id),
      variant_id: item.variant_id ? Number(item.variant_id) : null,
      name: item.name || "منتج",
      size: item.size || null,
      color: item.color || null,
      quantity: Number(item.quantity) || 1,
      unit_price: Number(item.unit_price) || 0,
      image_url: item.image_url || null,
      notes: item.notes?.trim() || null,
    }));

    const { success, error } = await editOrderItems(
      order.id,
      orderDataPayload,
      itemsPayload
    );

    setIsSubmitting(false);

    if (!success) {
      toast.error("حدث خطأ أثناء حفظ التعديلات: " + error);
    } else {
      toast.success(
        targetStatus === "confirmed"
          ? "تم تأكيد الطلب وتحديث المخزون بنجاح"
          : "تم حفظ تعديلات الطلب بنجاح"
      );
      queryClient.invalidateQueries(["orders"]);
      queryClient.invalidateQueries(["orderItems"]);
      queryClient.invalidateQueries(["products"]);
      onClose();
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-5xl max-h-[92vh] flex flex-col" dir="rtl">
        <DialogHeader className="shrink-0 border-b pb-3">
          <DialogTitle className="text-xl md:text-2xl font-black flex items-center justify-between gap-2">
            <span>مراجعة وتعديل وتأكيد الطلب #{order?.invoice}</span>
            {hasItemsChanged && (
              <Badge className="bg-amber-100 text-amber-800 border-amber-300 text-xs">
                تم تعديل الأصناف — سيتم تحديث المخزون تلقائياً
              </Badge>
            )}
          </DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 py-3 flex-1 overflow-y-auto px-1">
          {/* Column 1: Customer, Shipping & Courier Note (5 cols) */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-card border rounded-xl p-4 space-y-3 shadow-xs">
              <h3 className="font-bold text-sm flex items-center gap-2 border-b pb-2">
                <User className="w-4 h-4 text-primary" /> بيانات العميل
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs font-bold">الاسم</Label>
                  <Input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="mt-1 h-9"
                  />
                </div>
                <div>
                  <Label className="text-xs font-bold">الهاتف</Label>
                  <Input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    dir="ltr"
                    className="mt-1 h-9 text-right font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="bg-card border rounded-xl p-4 space-y-3 shadow-xs">
              <h3 className="font-bold text-sm flex items-center gap-2 border-b pb-2">
                <MapPin className="w-4 h-4 text-primary" /> عنوان ومنطقة الشحن
              </h3>
              <div>
                <Label className="text-xs font-bold">العنوان التفصيلي</Label>
                <Input
                  value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                  placeholder="الشارع، رقم المبنى، علامة مميزة..."
                  className="mt-1 h-9"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs font-bold">المحافظة</Label>
                  <Select
                    value={selectedGovernorate}
                    onValueChange={(v) => {
                      setSelectedGovernorate(v);
                      setSelectedCity("");
                      setCustomGovernorate("");
                      setCustomCity("");
                    }}
                  >
                    <SelectTrigger className="mt-1 h-9">
                      <SelectValue placeholder="اختر المحافظة" />
                    </SelectTrigger>
                    <SelectContent>
                      {governorates.map((g) => (
                        <SelectItem key={g} value={g}>
                          {g}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {selectedGovernorate && selectedGovernorate !== "أخرى" ? (
                  <div>
                    <Label className="text-xs font-bold">المدينة / المركز</Label>
                    <Select value={selectedCity} onValueChange={setSelectedCity}>
                      <SelectTrigger className="mt-1 h-9">
                        <SelectValue placeholder="اختر المدينة" />
                      </SelectTrigger>
                      <SelectContent>
                        {availableCities.map((c) => (
                          <SelectItem key={c.city} value={c.city}>
                            {c.city}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : selectedGovernorate !== "أخرى" ? (
                  <div>
                    <Label className="text-xs font-bold">المدينة / المركز</Label>
                    <Select disabled>
                      <SelectTrigger className="mt-1 h-9">
                        <SelectValue placeholder="اختر المحافظة أولاً" />
                      </SelectTrigger>
                    </Select>
                  </div>
                ) : null}
              </div>

              {selectedGovernorate === "أخرى" && (
                <div className="bg-orange-50 border border-orange-300 rounded-lg p-3 space-y-2">
                  <p className="text-xs text-orange-700 font-semibold">
                    أدخل بيانات المنطقة يدوياً
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-xs">اسم المحافظة / المنطقة</Label>
                      <Input
                        value={customGovernorate}
                        onChange={(e) => setCustomGovernorate(e.target.value)}
                        placeholder="مثال: شرم الشيخ"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-xs">اسم المدينة / الحي</Label>
                      <Input
                        value={customCity}
                        onChange={(e) => setCustomCity(e.target.value)}
                        placeholder="مثال: النصر"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>
              )}

              {selectedCity === "أخرى" && selectedGovernorate !== "أخرى" && (
                <div className="bg-orange-50 border border-orange-300 rounded-lg p-3">
                  <Label className="text-xs text-orange-700 font-semibold">
                    اسم المدينة / المركز
                  </Label>
                  <Input
                    className="mt-1 h-8 text-xs"
                    value={customCity}
                    onChange={(e) => setCustomCity(e.target.value)}
                    placeholder="اكتب اسم المدينة أو المركز"
                  />
                </div>
              )}

              <div className="flex justify-between bg-blue-50 text-blue-800 border border-blue-200 p-2.5 rounded-lg items-center">
                <span className="flex items-center gap-2 text-xs font-bold">
                  <Truck className="w-4 h-4" /> تكلفة الشحن المقررة
                </span>
                <span className="font-black font-mono text-base">
                  {formatNumeric(shippingCost)}
                </span>
              </div>
            </div>

            {/* Dedicated Courier Note */}
            <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-4 space-y-2">
              <Label className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-amber-700" />
                ملاحظة المندوب (Courier Note — تظهر في الفاتورة والاستيكر وكشف الشحن)
              </Label>
              <Input
                value={courierNote}
                onChange={(e) => setCourierNote(e.target.value)}
                placeholder="مثال: الاتصال قبل الوصول، المعاينة متاحة، تسليم بعد الساعة 5..."
                className="bg-white border-amber-300 h-9 text-sm"
              />
            </div>
          </div>

          {/* Column 2: Add & Edit Order Items + Pre-Confirmation Summary (7 cols) */}
          <div className="lg:col-span-7 space-y-4 flex flex-col">
            {/* Add New Product / Variant Card */}
            <div className="bg-slate-50 dark:bg-slate-900 border border-primary/20 rounded-xl p-3.5 space-y-3">
              <h3 className="font-bold text-sm flex items-center gap-2 text-primary">
                <PackagePlus className="w-4 h-4" /> إضافة منتج جديد للطلب (بالسعر الحالي للكتالوج)
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                {/* Product Selector */}
                <div className="sm:col-span-5">
                  <Label className="text-xs font-semibold">المنتج</Label>
                  <Select
                    value={selectedProductId}
                    onValueChange={handleSelectProduct}
                  >
                    <SelectTrigger className="mt-1 h-9 bg-white text-xs font-semibold">
                      <SelectValue placeholder="اختر منتجاً لإضافته..." />
                    </SelectTrigger>
                    <SelectContent>
                      {products.map((p) => {
                        const varStock = (p.product_variants || []).reduce(
                          (s, v) => s + (Number(v.stock_quantity) || 0),
                          0
                        );
                        const effStock =
                          (p.product_variants || []).length > 0
                            ? varStock
                            : Number(p.stock_quantity) || 0;
                        return (
                          <SelectItem
                            key={p.id}
                            value={String(p.id)}
                            disabled={effStock <= 0}
                          >
                            {p.name} — {formatNumeric(p.price)} (متاح: {effStock})
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </div>

                {/* Color Selector */}
                <div className="sm:col-span-3">
                  <Label className="text-xs font-semibold">اللون</Label>
                  <Select
                    value={selectedColor}
                    onValueChange={handleSelectColor}
                    disabled={!selectedProduct || availableColors.length === 0}
                  >
                    <SelectTrigger className="mt-1 h-9 bg-white text-xs font-semibold">
                      <SelectValue placeholder="اللون" />
                    </SelectTrigger>
                    <SelectContent>
                      {availableColors.map((col) => (
                        <SelectItem key={col} value={col}>
                          {col}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Size / Variant Selector */}
                <div className="sm:col-span-4">
                  <Label className="text-xs font-semibold">المقاس (والمخزون)</Label>
                  <Select
                    value={selectedVariantId}
                    onValueChange={setSelectedVariantId}
                    disabled={
                      !selectedProduct || availableSizeVariants.length === 0
                    }
                  >
                    <SelectTrigger className="mt-1 h-9 bg-white text-xs font-semibold">
                      <SelectValue placeholder="اختر المقاس" />
                    </SelectTrigger>
                    <SelectContent>
                      {availableSizeVariants.map((v) => (
                        <SelectItem key={v.id} value={String(v.id)}>
                          {v.size || "افتراضي"} (متاح: {v.stock_quantity})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-1">
                <div className="w-24 shrink-0">
                  <Input
                    type="number"
                    min="1"
                    max={selectedVariantObj?.stock_quantity || 99}
                    value={addQuantity}
                    onChange={(e) => setAddQuantity(e.target.value)}
                    className="h-9 bg-white text-center font-bold text-sm"
                    placeholder="الكمية"
                  />
                </div>
                <div className="flex-1">
                  <Input
                    value={addItemNote}
                    onChange={(e) => setAddItemNote(e.target.value)}
                    placeholder="ملاحظة خاصة بالقطعة (اختياري)..."
                    className="h-9 bg-white text-xs"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleAddItemToOrder}
                  disabled={!selectedProduct}
                  className="h-9 px-4 font-bold gap-1 shrink-0"
                >
                  <Plus className="w-4 h-4" /> إضافة للطلب
                </Button>
              </div>
            </div>

            {/* Order Items List & Pre-Confirmation Summary Table */}
            <div className="bg-muted/30 p-4 rounded-xl border flex-1 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b pb-2">
                  <h3 className="font-bold text-sm flex items-center gap-2">
                    <ShoppingCart className="w-4 h-4 text-primary" /> أصناف الطلب الحالية ({totalPieces} قطعة)
                  </h3>
                  <span className="text-xs text-muted-foreground">
                    الأصناف المسجلة تحتفظ بسعرها التاريخي عند تعديل الكمية
                  </span>
                </div>

                <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                  {editItems.map((item, idx) => {
                    const maxQty = getMaxAllowedQuantityForItem(item);
                    const lineTotal =
                      (Number(item.unit_price) || 0) *
                      (Number(item.quantity) || 0);

                    return (
                      <div
                        key={item.id || `new-${idx}`}
                        className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 bg-white p-2.5 rounded-lg border shadow-xs"
                      >
                        <div className="flex-1 min-w-[140px]">
                          <div className="flex items-center gap-1.5">
                            <p className="font-bold text-sm truncate">
                              {item.name}
                            </p>
                            {item.is_new ? (
                              <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px] h-4 px-1.5">
                                جديد
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="text-[10px] h-4 px-1.5 text-slate-600"
                              >
                                سعر محفوظ: {formatNumeric(item.unit_price)}
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            اللون:{" "}
                            <span className="font-semibold text-foreground">
                              {item.color || "-"}
                            </span>{" "}
                            | المقاس:{" "}
                            <span className="font-semibold text-foreground">
                              {item.size || "-"}
                            </span>
                          </p>
                        </div>

                        {/* Quantity Controls (- / input / +) */}
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-7 w-7"
                            disabled={item.quantity <= 1}
                            onClick={() =>
                              handleQuantityChange(idx, item.quantity - 1)
                            }
                          >
                            <Minus className="w-3 h-3" />
                          </Button>
                          <Input
                            type="number"
                            min="1"
                            max={maxQty}
                            className="w-14 h-7 text-center font-bold text-xs px-1"
                            value={item.quantity}
                            onChange={(e) =>
                              handleQuantityChange(idx, e.target.value)
                            }
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-7 w-7"
                            disabled={item.quantity >= maxQty}
                            onClick={() =>
                              handleQuantityChange(idx, item.quantity + 1)
                            }
                          >
                            <Plus className="w-3 h-3" />
                          </Button>
                        </div>

                        <div className="w-24 text-left font-bold text-sm font-mono">
                          {formatNumeric(lineTotal)}
                        </div>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 h-7 w-7 shrink-0"
                          onClick={() => handleRemoveItem(idx)}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    );
                  })}

                  {editItems.length === 0 && (
                    <p className="text-center text-muted-foreground text-sm p-6 border border-dashed rounded-lg bg-white">
                      الطلب فارغ من المنتجات — يرجى إضافة منتج واحد على الأقل
                    </p>
                  )}
                </div>
              </div>

              {/* Financial Summary Before Confirmation */}
              <div className="border-t pt-3 space-y-1.5 bg-white p-3 rounded-lg border">
                <div className="flex justify-between text-muted-foreground text-xs font-semibold">
                  <span>إجمالي سعر القطع ({totalPieces} قطعة)</span>
                  <span className="font-mono font-bold text-foreground">
                    {formatNumeric(itemsSubtotal)}
                  </span>
                </div>
                {discountAmount > 0 && (
                  <div className="flex justify-between text-xs text-emerald-700 font-bold bg-emerald-50 p-1.5 rounded-md border border-emerald-200">
                    <span>
                      خصم العرض {matchedTier?.label ? `(${matchedTier.label})` : ""}:
                    </span>
                    <span className="font-mono">
                      -{formatNumeric(discountAmount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-muted-foreground text-xs font-semibold">
                  <span>مصاريف الشحن</span>
                  <span className="font-mono font-bold text-blue-700">
                    +{formatNumeric(shippingCost)}
                  </span>
                </div>
                <div className="flex justify-between font-black text-lg pt-1.5 border-t items-center">
                  <span>الإجمالي النهائي المطلوب</span>
                  <span className="text-primary font-mono text-xl">
                    {formatNumeric(grandTotal)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="shrink-0 gap-2 sm:justify-between border-t pt-3">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            إلغاء
          </Button>
          <div className="flex items-center gap-2">
            {hasItemsChanged && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleSaveOrConfirm("pending")}
                disabled={isSubmitting || editItems.length === 0}
              >
                {isSubmitting ? <Spinner className="mr-1" /> : null}
                حفظ التعديلات (قيد الانتظار)
              </Button>
            )}
            <Button
              type="button"
              onClick={() => handleSaveOrConfirm("confirmed")}
              disabled={isSubmitting || editItems.length === 0}
              className="font-bold px-6"
            >
              {isSubmitting ? <Spinner className="mr-1" /> : "تأكيد الطلب النهائي"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
