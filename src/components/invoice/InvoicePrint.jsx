import React, { useMemo } from "react";
import { getShippingRate } from "@/lib/shippingRates";
import { useOffers } from "@/hooks/useOffersQuery";
import { useProducts } from "@/hooks/useProductsQuery";
import { calculateQuantityDiscount } from "@/lib/offers";

const formatNumeric = (val) =>
  val != null ? Number(val).toLocaleString("en-US") : "0";

const formatDate = new Intl.DateTimeFormat("ar-EG", {
  weekday: "long",
  year: "numeric",
  month: "short",
  day: "numeric",
});

// A4 Invoice Printable Component
export const InvoicePrint = React.forwardRef(
  ({ order, orderItems, profilesMap, shippingCost: shippingCostProp }, ref) => {
    if (!order || !orderItems) return null;

    const { data: dbOffersConfig } = useOffers();
    const { data: products = [] } = useProducts();
    const productsMap = useMemo(() => {
      const map = new Map();
      products.forEach((p) => map.set(p.id, p));
      return map;
    }, [products]);

    const creator = profilesMap ? profilesMap[order.user_id] : "الموظف";
    const totalQuantity = orderItems.reduce(
      (acc, item) => acc + (item.quantity || 0),
      0
    );

    const itemsSubtotal = useMemo(
      () =>
        orderItems.reduce(
          (acc, item) =>
            acc + (Number(item.unit_price || 0) * (item.quantity || 0)),
          0
        ),
      [orderItems]
    );

    // Historical shipping cost (passed via prop, stored on order, or derived from address)
    const shippingCost = useMemo(() => {
      if (shippingCostProp !== undefined && Number(shippingCostProp) > 0) {
        return Number(shippingCostProp);
      }
      if (order.shipping_cost != null && Number(order.shipping_cost) > 0) {
        return Number(order.shipping_cost);
      }
      if (order.customer_address) {
        return getShippingRate(order.customer_address);
      }
      return 0;
    }, [shippingCostProp, order.shipping_cost, order.customer_address]);

    const { discount: offerDiscount } = useMemo(() => {
      return calculateQuantityDiscount(orderItems, dbOffersConfig, productsMap);
    }, [orderItems, dbOffersConfig, productsMap]);

    const discountAmount = useMemo(() => {
      if (offerDiscount > 0) return offerDiscount;
      const recTotal = Number(order.total_price || 0);
      if (recTotal > 0 && itemsSubtotal > 0) {
        return Math.max(0, (itemsSubtotal + (shippingCost || 0)) - recTotal);
      }
      return 0;
    }, [offerDiscount, itemsSubtotal, shippingCost, order.total_price]);

    const orderNetPrice = Math.max(0, itemsSubtotal - discountAmount);

    const grandTotal = useMemo(() => {
      const recTotal = Number(order.total_price || 0);
      if (Math.abs(recTotal - (orderNetPrice + (shippingCost || 0))) < 1) {
        return recTotal;
      }
      if (Math.abs(recTotal - orderNetPrice) < 1 && shippingCost > 0) {
        return orderNetPrice + shippingCost;
      }
      return orderNetPrice + (shippingCost || 0);
    }, [order.total_price, orderNetPrice, shippingCost]);

    return (
      <div
        ref={ref}
        className="print-only-container hidden bg-white text-black print:block p-8"
        dir="rtl"
      >
        {/* Header */}
        <div className="flex justify-between items-start border-b-2 border-black pb-4 mb-6">
          <div>
            <h1 className="text-4xl font-extrabold tracking-tight mb-2">
              FRIENDS WEAR
            </h1>
            <p className="text-sm text-gray-600">فاتورة طلب / Order Invoice</p>
            <p className="text-sm text-gray-800 mt-2 font-semibold">
              تاريخ الطلب: {formatDate.format(new Date(order.created_at))}
            </p>
          </div>
          <div className="text-left">
            <p className="font-bold text-gray-600 mb-1">رقم الفاتورة</p>
            <p className="text-3xl font-bold font-mono">#{order.invoice}</p>
            <div className="mt-4 border border-black px-4 py-2 text-center text-xs tracking-widest font-mono">
              *{order.barcode || `ORD-${order.invoice}`}*
            </div>
          </div>
        </div>

        {/* Customer Information */}
        <div className="flex justify-between mb-8">
          <div className="w-1/2">
            <h3 className="font-bold text-lg mb-2 border-b border-gray-300 pb-1">
              بيانات العميل
            </h3>
            <p>
              <span className="font-semibold">الاسم:</span>{" "}
              {order.customer_name || "غير محدد"}
            </p>
            <p>
              <span className="font-semibold">رقم الهاتف:</span>{" "}
              <span dir="ltr" className="inline-block font-mono">
                {order.customer_phone || "غير محدد"}
              </span>
            </p>
            <p>
              <span className="font-semibold">العنوان:</span>{" "}
              {order.customer_address || "غير محدد"}
            </p>
          </div>
          <div className="w-1/3 border border-gray-300 p-4 rounded-md">
            <h3 className="font-bold text-md mb-2">معلومات الشحن</h3>
            <p className="text-sm">
              <span className="font-semibold">بواسطة:</span> {creator}
            </p>
            <p className="text-sm mt-3">
              <span className="font-semibold">حالة الطلب:</span> {order.status}
            </p>
          </div>
        </div>

        {/* Order Items Table */}
        <table className="w-full text-right border-collapse mb-8">
          <thead>
            <tr className="bg-gray-100 border-b-2 border-black">
              <th className="py-3 px-2 font-bold w-12 text-center">#</th>
              <th className="py-3 px-2 font-bold">المنتج</th>
              <th className="py-3 px-2 font-bold text-center">المقاس / اللون</th>
              <th className="py-3 px-2 font-bold text-center">الكمية</th>
              <th className="py-3 px-2 font-bold">سعر الوحدة</th>
              <th className="py-3 px-2 font-bold bg-gray-50">الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            {orderItems.map((item, idx) => (
              <tr key={item.id || idx} className="border-b border-gray-200">
                <td className="py-3 px-2 text-center font-mono">{idx + 1}</td>
                <td className="py-3 px-2 font-semibold">
                  {item.name}
                  {item.notes && (
                    <p className="text-xs text-gray-500 font-normal mt-1">
                      {item.notes}
                    </p>
                  )}
                </td>
                <td className="py-3 px-2 text-center text-sm">
                  {item.size || "-"} / {item.color || "-"}
                </td>
                <td className="py-3 px-2 text-center font-bold px-2 font-mono">
                  {item.quantity}
                </td>
                <td className="py-3 px-2 font-mono">
                  {formatNumeric(item.unit_price)}
                </td>
                <td className="py-3 px-2 font-bold bg-gray-50 font-mono">
                  {formatNumeric(
                    Number(item.unit_price || 0) * (item.quantity || 0)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Summary Footer */}
        <div className="flex justify-end items-start mt-8 pt-4">
          <div className="w-1/3 space-y-2">
            <div className="flex justify-between py-2 text-gray-600 border-b border-gray-200">
              <span>إجمالي عدد القطع:</span>
              <span className="font-bold text-black font-mono">{totalQuantity}</span>
            </div>
            <div className="flex justify-between py-2 text-gray-600 border-b border-gray-200">
              <span>سعر القطع المحسوب:</span>
              <span className="font-bold text-black font-mono">
                {formatNumeric(itemsSubtotal)}
              </span>
            </div>
            {discountAmount > 0 && (
              <>
                <div className="flex justify-between py-2 text-emerald-600 font-bold border-b border-gray-200">
                  <span>خصم العرض:</span>
                  <span className="font-mono">-{formatNumeric(discountAmount)}</span>
                </div>
                <div className="flex justify-between py-2 text-gray-800 font-semibold border-b border-gray-200 bg-gray-50/60 px-1">
                  <span>سعر الأوردر (صافي المنتجات):</span>
                  <span className="font-bold font-mono">{formatNumeric(orderNetPrice)}</span>
                </div>
              </>
            )}
            {shippingCost > 0 ? (
              <div className="flex justify-between py-2 text-gray-600 border-b border-gray-200">
                <span>مصاريف الشحن:</span>
                <span className="font-bold text-black font-mono">
                  {formatNumeric(shippingCost)}
                </span>
              </div>
            ) : (
              <div className="flex justify-between py-2 text-gray-600 border-b border-gray-200">
                <span>مصاريف الشحن:</span>
                <span>مشمولة ضمن الإجمالي</span>
              </div>
            )}
            <div className="flex justify-between py-3 text-2xl font-black bg-black text-white px-4 rounded-b-md mt-2 shadow-sm">
              <span>الإجمالي النهائي:</span>
              <span dir="ltr" className="font-mono">
                {formatNumeric(grandTotal)}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }
);
