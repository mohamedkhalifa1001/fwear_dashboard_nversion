import React, { useMemo } from "react";
import { useShippingRates } from "@/hooks/useShippingRatesQuery";
import { getSavedOrderTotals, getSettlementSummary } from "@/lib/orderTotals";

const formatNumeric = (val) =>
  val != null ? Number(val).toLocaleString("en-US") : "0";

const formatDate = new Intl.DateTimeFormat("ar-EG", {
  weekday: "long",
  year: "numeric",
  month: "short",
  day: "numeric",
});

// A4 Balanced Full-Width Invoice Printable Component
export const InvoicePrint = React.forwardRef(
  ({ order, orderItems, profilesMap, shippingCost: shippingCostProp }, ref) => {
    if (!order || !orderItems) return null;

    const { data: dbShippingRates = [] } = useShippingRates();

    const creator = profilesMap ? profilesMap[order.user_id] : "الموظف";

    const totals = useMemo(() => {
      const base = getSavedOrderTotals(order, orderItems, dbShippingRates);
      if (base.shippingCost == null && shippingCostProp !== undefined && shippingCostProp !== null) {
        return {
          ...base,
          shippingCost: Number(shippingCostProp),
        };
      }
      return base;
    }, [order, orderItems, dbShippingRates, shippingCostProp]);

    const settlement = getSettlementSummary(order, totals.grandTotal);
    const hasCollected = settlement.hasCollected;

    return (
      <div
        ref={ref}
        className="print-only-container hidden print:block w-full max-w-[196mm] mx-auto bg-white text-black p-6 print:p-5 box-border"
        dir="rtl"
      >
        {/* Top Header */}
        <div className="flex justify-between items-start border-b-2 border-black pb-4 mb-4 gap-4">
          <div className="space-y-1">
            <h1 className="text-3xl font-extrabold tracking-tight">
              FRIENDS WEAR
            </h1>
            <p className="text-xs text-gray-600 font-semibold">
              فاتورة طلب رسمية / Official Order Invoice
            </p>
            <p className="text-xs text-gray-800 font-semibold pt-1">
              تاريخ الطلب:{" "}
              {order.created_at
                ? formatDate.format(new Date(order.created_at))
                : "—"}
            </p>
          </div>

          {/* Center Prominent Shipping Cost & Total Pill */}
          <div className="flex items-stretch gap-2 border-2 border-black rounded-md overflow-hidden text-center">
            <div className="px-4 py-2 bg-gray-100 border-l border-black flex flex-col justify-center">
              <span className="text-[11px] font-bold text-gray-700">
                مصاريف الشحن
              </span>
              <span className="text-lg font-black font-mono">
                {totals.shippingCost != null
                  ? formatNumeric(totals.shippingCost)
                  : "مشمول"}
              </span>
            </div>
            <div className="px-4 py-2 bg-black text-white flex flex-col justify-center">
              <span className="text-[11px] font-semibold opacity-85">
                {hasCollected ? "المحصّل فعلياً" : "المطلوب تحصيله"}
              </span>
              <span className="text-xl font-black font-mono" dir="ltr">
                {formatNumeric(
                  hasCollected ? settlement.amountCollected : totals.grandTotal
                )}
              </span>
            </div>
          </div>

          <div className="text-left">
            <p className="text-xs font-bold text-gray-600">رقم الفاتورة</p>
            <p className="text-2xl font-black font-mono">#{order.invoice}</p>
            <div className="mt-1.5 border border-black px-3 py-1 text-center text-[11px] tracking-widest font-mono">
              *{order.barcode || `ORD-${order.invoice}`}*
            </div>
          </div>
        </div>

        {/* Customer & Order Meta Grid */}
        <div className="grid grid-cols-12 gap-4 mb-4">
          <div className="col-span-8 border border-gray-300 rounded-md p-3">
            <h3 className="font-bold text-sm mb-2 border-b border-gray-200 pb-1">
              بيانات العميل والتوصيل
            </h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <p>
                <span className="font-bold">الاسم:</span>{" "}
                {order.customer_name || "غير محدد"}
              </p>
              <p>
                <span className="font-bold">رقم الهاتف:</span>{" "}
                <span dir="ltr" className="inline-block font-mono font-bold">
                  {order.customer_phone || "غير محدد"}
                </span>
              </p>
              <p className="col-span-2 mt-1">
                <span className="font-bold">العنوان:</span>{" "}
                {order.customer_address || "غير محدد"}
              </p>
            </div>
          </div>

          <div className="col-span-4 border border-gray-300 rounded-md p-3 flex flex-col justify-between text-sm">
            <div>
              <h3 className="font-bold text-sm mb-2 border-b border-gray-200 pb-1">
                بيانات الطلب
              </h3>
              <p className="text-xs mb-1">
                <span className="font-bold">بواسطة:</span> {creator}
              </p>
              <p className="text-xs mb-1">
                <span className="font-bold">عدد القطع:</span>{" "}
                <span className="font-mono font-bold">{totals.totalQuantity}</span>
              </p>
            </div>
            <div className="pt-1 border-t border-gray-200 flex justify-between items-center text-xs">
              <span className="font-bold">الشحن:</span>
              <span className="font-mono font-bold">
                {totals.shippingCost != null
                  ? formatNumeric(totals.shippingCost)
                  : "مشمول ضمن الإجمالي"}
              </span>
            </div>
          </div>
        </div>

        {/* Dedicated Courier Note Box (if present) */}
        {order.courier_note && (
          <div className="mb-4 border-2 border-black bg-gray-50 rounded-md p-2.5 text-sm">
            <span className="font-black underline ml-2">
              ملاحظة المندوب / تعليمات التوصيل:
            </span>
            <span className="font-bold">{order.courier_note}</span>
          </div>
        )}

        {/* Order Items Table — Separate Columns for Product, Color, Size, Qty, Unit Price, Line Total */}
        <table className="w-full text-right border-collapse mb-4 border border-black text-sm">
          <thead>
            <tr className="bg-gray-100 border-b-2 border-black">
              <th className="py-2 px-2 font-bold w-10 text-center border-l border-black">
                #
              </th>
              <th className="py-2 px-3 font-bold border-l border-black">
                المنتج
              </th>
              <th className="py-2 px-2 font-bold text-center w-24 border-l border-black">
                اللون
              </th>
              <th className="py-2 px-2 font-bold text-center w-20 border-l border-black">
                المقاس
              </th>
              <th className="py-2 px-2 font-bold text-center w-16 border-l border-black">
                الكمية
              </th>
              <th className="py-2 px-2 font-bold text-center w-24 border-l border-black">
                سعر الوحدة
              </th>
              <th className="py-2 px-2 font-bold text-center w-44">
                ملاحظات
              </th>
            </tr>
          </thead>
          <tbody>
            {orderItems.map((item, idx) => (
              <tr
                key={item.id || idx}
                className="border-b border-gray-300 break-inside-avoid"
              >
                <td className="py-2 px-2 text-center font-mono border-l border-gray-300">
                  {idx + 1}
                </td>
                <td className="py-2 px-3 font-semibold border-l border-gray-300">
                  {item.name}
                </td>
                <td className="py-2 px-2 text-center border-l border-gray-300">
                  {item.color || "-"}
                </td>
                <td className="py-2 px-2 text-center font-mono border-l border-gray-300">
                  {item.size || "-"}
                </td>
                <td className="py-2 px-2 text-center font-bold font-mono border-l border-gray-300">
                  {item.quantity}
                </td>
                <td className="py-2 px-2 text-center font-mono border-l border-gray-300">
                  {formatNumeric(item.unit_price)}
                </td>
                <td className="py-2 px-2 text-center text-xs">
                  {item.notes || ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Compact Horizontal Summary Bar */}
        <div className="border-2 border-black rounded-md overflow-hidden break-inside-avoid">
          <div
            className={`grid ${
              hasCollected ? "grid-cols-6" : "grid-cols-5"
            } divide-x divide-x-reverse divide-black text-center text-sm`}
          >
            <div className="p-2.5 bg-white">
              <div className="text-xs text-gray-600 font-semibold">
                عدد القطع
              </div>
              <div className="font-bold font-mono text-base mt-0.5">
                {totals.totalQuantity}
              </div>
            </div>

            <div className="p-2.5 bg-white">
              <div className="text-xs text-gray-600 font-semibold">
                سعر المنتجات
              </div>
              <div className="font-bold font-mono text-base mt-0.5">
                {formatNumeric(totals.itemsSubtotal)}
              </div>
            </div>

            <div className="p-2.5 bg-white">
              <div className="text-xs text-gray-600 font-semibold">الخصم</div>
              <div className="font-bold font-mono text-base mt-0.5">
                {totals.discountAmount > 0
                  ? `-${formatNumeric(totals.discountAmount)}`
                  : "0"}
              </div>
            </div>

            <div className="p-2.5 bg-gray-50">
              <div className="text-xs text-gray-700 font-bold">
                مصاريف الشحن
              </div>
              <div className="font-black font-mono text-base mt-0.5">
                {totals.shippingCost != null
                  ? formatNumeric(totals.shippingCost)
                  : "مشمول"}
              </div>
            </div>

            <div className="p-2.5 bg-black text-white">
              <div className="text-xs font-semibold opacity-90">
                الإجمالي النهائي
              </div>
              <div
                className="font-black font-mono text-lg mt-0.5"
                dir="ltr"
              >
                {formatNumeric(totals.grandTotal)}
              </div>
            </div>

            {hasCollected && (
              <div className="p-2.5 bg-gray-100">
                <div className="text-xs text-gray-800 font-bold">
                  المبلغ المحصّل فعلياً
                </div>
                <div className="font-black font-mono text-lg mt-0.5" dir="ltr">
                  {formatNumeric(settlement.amountCollected)}
                </div>
                {settlement.difference !== 0 && (
                  <div className="text-[10px] font-bold font-mono" dir="ltr">
                    (الفرق: {settlement.difference > 0 ? "+" : ""}
                    {formatNumeric(settlement.difference)})
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
);
