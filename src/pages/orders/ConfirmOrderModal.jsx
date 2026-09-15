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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { Trash2, ShoppingCart, User, MapPin, Truck } from "lucide-react";

import { SHIPPING_RATES, getShippingRate } from "@/lib/shippingRates";
import { useShippingRates } from "@/hooks/useShippingRatesQuery";
import { useOffers } from "@/hooks/useOffersQuery";
import { useProducts } from "@/hooks/useProductsQuery";
import { calculateQuantityDiscount } from "@/lib/offers";
import { useOrdersItems } from "@/hooks/useOrdersQuery";
import { supabase, ensureValidSession } from "@/lib/supabase";
import { useQueryClient } from "@tanstack/react-query";

const formatNumeric = (val) =>
  val != null ? Number(val).toLocaleString("en-US") : "0";

export function ConfirmOrderModal({ isOpen, onClose, order }) {
  const queryClient = useQueryClient();
  const { data: dbShippingRates = [] } = useShippingRates();
  const { data: dbOffersConfig } = useOffers();
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Customer info state
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [selectedGovernorate, setSelectedGovernorate] = useState("");
  const [selectedCity, setSelectedCity] = useState("");
  const [customGovernorate, setCustomGovernorate] = useState("");
  const [customCity, setCustomCity] = useState("");

  const { data: allItems = [] } = useOrdersItems();
  const [editItems, setEditItems] = useState([]);

  // Initialization
  useEffect(() => {
    if (isOpen && order) {
      setCustomerName(order.customer_name || "");
      setCustomerPhone(order.customer_phone || "");

      const parts = (order.customer_address || "").split(",").map((s) => s.trim());
      let addr = order.customer_address || "";
      let gov = "";
      let city = "";

      if (parts.length >= 3) {
        gov = parts[parts.length - 1];
        city = parts[parts.length - 2];
        addr = parts.slice(0, parts.length - 2).join(", ");
      }

      let matchedGov = SHIPPING_RATES.find((r) => r.governorate === gov);
      let finalGov = matchedGov ? gov : gov ? "أخرى" : "";
      setSelectedGovernorate(finalGov);
      if (finalGov === "أخرى" && gov && gov !== "أخرى") setCustomGovernorate(gov);

      let matchedCity = matchedGov
        ? matchedGov.cities.find((c) => c.city === city)
        : null;
      const finalCity = matchedCity ? city : city ? "أخرى" : "";
      setSelectedCity(finalCity);
      if (finalCity === "أخرى" && city && city !== "أخرى") setCustomCity(city);

      setCustomerAddress(addr);

      // Load Items for this order — use the historical unit_price from order_items
      const orderSpecificItems =
        order.order_items || allItems.filter((i) => i.order_id === order.id);
      setEditItems(orderSpecificItems.map((item) => ({ ...item })));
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

  // DB-driven shipping cost calculation
  const shippingCost = useMemo(() => {
    if (!selectedGovernorate) return 0;
    const govName =
      selectedGovernorate === "أخرى"
        ? customGovernorate || "أخرى"
        : selectedGovernorate;

    return getShippingRate(govName, dbShippingRates);
  }, [selectedGovernorate, customGovernorate, dbShippingRates]);

  const totalPieces = useMemo(() => {
    return editItems.reduce((acc, item) => acc + (item.quantity || 0), 0);
  }, [editItems]);

  const { data: products = [] } = useProducts();
  const productsMap = useMemo(() => {
    const map = new Map();
    products.forEach((p) => map.set(p.id, p));
    return map;
  }, [products]);

  // Use actual item prices (historical unit_price from order_items)
  const itemsSubtotal = useMemo(() => {
    return editItems.reduce(
      (acc, item) => acc + (Number(item.unit_price || 0) * (item.quantity || 0)),
      0
    );
  }, [editItems]);

  const { discount: discountAmount, matchedTier } = useMemo(() => {
    return calculateQuantityDiscount(editItems, dbOffersConfig, productsMap);
  }, [editItems, dbOffersConfig, productsMap]);

  const grandTotal = Math.max(0, itemsSubtotal - discountAmount) + shippingCost;

  const handleQuantityChange = (idx, newQ) => {
    const qty = parseInt(newQ) || 1;
    const newItems = [...editItems];
    newItems[idx].quantity = qty > 0 ? qty : 1;
    setEditItems(newItems);
  };

  const handleRemoveItem = (idx) => {
    const newItems = [...editItems];
    newItems.splice(idx, 1);
    setEditItems(newItems);
  };

  const handleConfirm = async () => {
    if (editItems.length === 0) {
      toast.error("لا يمكن تأكيد طلب فارغ");
      return;
    }
    if (!customerName || !customerPhone) {
      toast.error("يرجى إكمال بيانات العميل");
      return;
    }

    setIsSubmitting(true);

    await ensureValidSession();

    const finalAddress = [
      customerAddress,
      selectedCity === "أخرى" ? customCity : selectedCity,
      selectedGovernorate === "أخرى" ? customGovernorate : selectedGovernorate,
    ]
      .filter(Boolean)
      .join(", ");

    const { error } = await supabase.rpc("update_existing_order", {
      p_order_id: order.id,
      p_order_data: {
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_address: finalAddress,
        shipping_cost: shippingCost,
        total_price: grandTotal,
        status: "confirmed",
      },
      p_items_data: editItems.map((item) => ({
        product_id: item.product_id,
        name: item.name || "منتج",
        size: item.size || null,
        color: item.color || null,
        quantity: item.quantity,
        unit_price: Number(item.unit_price) || 0,
        image_url: item.image_url || null,
      })),
    });

    setIsSubmitting(false);

    if (error) {
      toast.error("حدث خطأ أثناء التأكيد: " + error.message);
    } else {
      toast.success("تم تأكيد الطلب بنجاح");
      queryClient.invalidateQueries(["orders"]);
      queryClient.invalidateQueries(["orderItems"]);
      queryClient.invalidateQueries(["products"]);
      onClose();
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-4xl" dir="rtl">
        <DialogHeader>
          <DialogTitle className="text-2xl font-bold flex items-center gap-2">
            مراجعة وتأكيد الطلب #{order?.invoice}
          </DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 py-4 max-h-[70vh] overflow-y-auto px-2">
          {/* Column 1: Customer & Shipping */}
          <div className="space-y-4">
            <h3 className="font-bold flex items-center gap-2 border-b pb-2">
              <User className="w-4 h-4" /> بيانات العميل
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>الاسم</Label>
                <Input
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </div>
              <div>
                <Label>الهاتف</Label>
                <Input
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  dir="ltr"
                  className="text-right"
                />
              </div>
            </div>

            <h3 className="font-bold flex items-center gap-2 border-b pb-2 mt-4">
              <MapPin className="w-4 h-4" /> عنوان الشحن
            </h3>
            <div>
              <Label>العنوان التفصيلي</Label>
              <Input
                value={customerAddress}
                onChange={(e) => setCustomerAddress(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>المحافظة</Label>
                <Select
                  value={selectedGovernorate}
                  onValueChange={(v) => {
                    setSelectedGovernorate(v);
                    setSelectedCity("");
                    setCustomGovernorate("");
                    setCustomCity("");
                  }}
                >
                  <SelectTrigger>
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
                  <Label>المدينة / المركز</Label>
                  <Select value={selectedCity} onValueChange={setSelectedCity}>
                    <SelectTrigger>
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
                  <Label>المدينة / المركز</Label>
                  <Select disabled>
                    <SelectTrigger>
                      <SelectValue placeholder="اختر المحافظة أولاً" />
                    </SelectTrigger>
                  </Select>
                </div>
              ) : null}
            </div>

            {selectedGovernorate === "أخرى" && (
              <div className="bg-orange-50 border border-orange-300 rounded-lg p-3 space-y-2">
                <p className="text-xs text-orange-700 font-semibold">
                  📍 أدخل بيانات المنطقة يدوياً
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs">اسم المحافظة / المنطقة</Label>
                    <Input
                      value={customGovernorate}
                      onChange={(e) => setCustomGovernorate(e.target.value)}
                      placeholder="مثال: شرم الشيخ"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">اسم المدينة / الحي</Label>
                    <Input
                      value={customCity}
                      onChange={(e) => setCustomCity(e.target.value)}
                      placeholder="مثال: النصر"
                    />
                  </div>
                </div>
              </div>
            )}

            {selectedCity === "أخرى" && selectedGovernorate !== "أخرى" && (
              <div className="bg-orange-50 border border-orange-300 rounded-lg p-3">
                <Label className="text-xs text-orange-700 font-semibold">
                  📍 اسم المدينة / المركز غير الموجود في القائمة
                </Label>
                <Input
                  className="mt-1"
                  value={customCity}
                  onChange={(e) => setCustomCity(e.target.value)}
                  placeholder="اكتب اسم المدينة أو المركز"
                />
              </div>
            )}

            {shippingCost > 0 && (
              <div className="flex justify-between bg-blue-50 text-blue-700 p-3 rounded-md items-center mt-2">
                <span className="flex items-center gap-2 font-bold">
                  <Truck className="w-4 h-4" /> مصاريف الشحن
                </span>
                <span className="font-black font-mono">{formatNumeric(shippingCost)}</span>
              </div>
            )}
          </div>

          {/* Column 2: Order Items */}
          <div className="space-y-4 bg-muted/30 p-4 rounded-xl border">
            <h3 className="font-bold flex items-center gap-2 border-b pb-2">
              <ShoppingCart className="w-4 h-4" /> المنتجات المشتراة
            </h3>
            <div className="space-y-3 max-h-[300px] overflow-y-auto scrollbar-thin pr-1">
              {editItems.map((item, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-3 bg-white p-2 rounded-lg border shadow-sm"
                >
                  <div className="flex-1">
                    <p className="font-bold text-sm truncate">{item.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.size || "-"} / {item.color || "-"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min="1"
                      className="w-16 h-8 text-center font-bold"
                      value={item.quantity}
                      onChange={(e) =>
                        handleQuantityChange(idx, e.target.value)
                      }
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 h-8 w-8"
                      onClick={() => handleRemoveItem(idx)}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                  <div className="w-20 text-left font-bold text-sm font-mono">
                    {formatNumeric(item.unit_price * item.quantity)}
                  </div>
                </div>
              ))}
              {editItems.length === 0 && (
                <p className="text-center text-muted-foreground text-sm p-4">
                  الطلب فارغ من المنتجات
                </p>
              )}
            </div>

            <div className="border-t pt-2 space-y-1">
              <div className="flex justify-between text-muted-foreground text-sm">
                <span>سعر القطع ({totalPieces} قطعة)</span>
                <span className="font-mono">{formatNumeric(itemsSubtotal)}</span>
              </div>
              {discountAmount > 0 && (
                <div className="flex justify-between text-xs text-emerald-600 font-bold bg-emerald-50 dark:bg-emerald-950/40 p-1.5 rounded-md">
                  <span>🎉 {matchedTier?.label || "خصم العرض"}:</span>
                  <span className="font-mono">-{formatNumeric(discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-muted-foreground text-sm">
                <span>الشحن</span>
                <span className="font-mono">{formatNumeric(shippingCost)}</span>
              </div>
              <div className="flex justify-between font-black text-xl pt-1">
                <span>الإجمالي النهائي</span>
                <span className="text-primary font-mono">{formatNumeric(grandTotal)}</span>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="mt-4 gap-2 sm:justify-end border-t pt-4">
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            إلغاء
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={isSubmitting || editItems.length === 0}
          >
            {isSubmitting ? <Spinner /> : "تأكيد الطلب"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
