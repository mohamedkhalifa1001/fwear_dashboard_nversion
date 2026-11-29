import { useParams } from "react-router-dom";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Package,
  User,
  CreditCard,
  Calendar,
  Hash,
  Truck,
  Printer,
  Tag,
  FileText,
  Wallet,
  Save,
} from "lucide-react";
import ShippingForm from "./ShippingForm";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useMemo, useEffect } from "react";
import { InvoicePrint } from "@/components/invoice/InvoicePrint";
import { StickerPrint } from "@/components/invoice/StickerPrint";

import { useOrderDetail, useProfiles } from "@/hooks/useOrdersQuery";
import { useShippingRates } from "@/hooks/useShippingRatesQuery";
import { getSavedOrderTotals, getSettlementSummary } from "@/lib/orderTotals";
import { setOrderAmountCollected, setCourierNote } from "./ordersActions";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";

const statusVariantMap = {
  pending: "secondary",
  shipped: "secondary",
  delivered: "default",
  returned: "outline",
  cancelled: "outline",
};

const statusConfig = {
  pending: "bg-amber-100 text-amber-700 border-amber-200 hover:bg-amber-100",
  confirmed: "bg-indigo-100 text-indigo-700 border-indigo-200 hover:bg-indigo-100",
  preparing: "bg-fuchsia-100 text-fuchsia-700 border-fuchsia-200 hover:bg-fuchsia-100",
  shipped: "bg-blue-100 text-blue-700 border-blue-200 hover:bg-blue-100",
  delivered:
    "bg-emerald-100 text-emerald-700 border-emerald-200 hover:bg-emerald-100",
  returned: "bg-amber-100 text-amber-700 border-amber-200 hover:bg-amber-100",
  cancelled: "bg-rose-100 text-rose-700 border-rose-200 hover:bg-rose-100",
  default: "bg-slate-100 text-slate-700 border-slate-200",
};

const statusTranslate = {
  pending: "قيد الانتظار",
  confirmed: "تم التأكيد",
  preparing: "جاري التجهيز",
  in_delivery: "قيد التوصيل",
  shipped: "تم الشحن",
  delivered: "تم التوصيل",
  returned: "مرتجع",
  cancelled: "ملغي",
  default: "غير معروف",
};

const formatDate = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

const formatNumeric = (val) =>
  val != null ? Number(val).toLocaleString("en-US") : "0";

export default function OrderDetails() {
  const { orderInvoice } = useParams();
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: findOrder, isLoading, isError } = useOrderDetail(orderInvoice);
  const { data: profiles = [] } = useProfiles();
  const { data: dbShippingRates = [] } = useShippingRates();

  const isAdminOrManager =
    !user?.role || user.role === "admin" || user.role === "manager";

  const profilesMap = useMemo(
    () => Object.fromEntries(profiles.map((p) => [p.id, p.full_name])),
    [profiles]
  );

  const findUserName = profilesMap[findOrder?.user_id] ?? "Unknown User";
  const findOrderItems = findOrder?.order_items || [];

  // Deterministic historical totals from saved order data (never live offers or live catalog prices)
  const savedTotals = useMemo(
    () => getSavedOrderTotals(findOrder, findOrderItems, dbShippingRates),
    [findOrder, findOrderItems, dbShippingRates]
  );

  const {
    totalPieces: totalQuantity,
    itemsSubtotal,
    discountAmount,
    orderNetPrice,
    shippingCost,
    expectedTotal: calculatedGrandTotal,
  } = savedTotals;

  const settlement = useMemo(
    () => getSettlementSummary(findOrder, calculatedGrandTotal),
    [findOrder, calculatedGrandTotal]
  );

  // Local state for editing Courier Note & Amount Collected
  const [courierNoteInput, setCourierNoteInput] = useState("");
  const [isSavingNote, setIsSavingNote] = useState(false);
  const [collectedInput, setCollectedInput] = useState("");
  const [isSavingCollected, setIsSavingCollected] = useState(false);

  useEffect(() => {
    if (findOrder) {
      setCourierNoteInput(findOrder.courier_note || "");
      setCollectedInput(
        findOrder.amount_collected != null
          ? String(findOrder.amount_collected)
          : ""
      );
    }
  }, [findOrder]);

  const isOrderFinalizedForNote =
    ["delivered", "returned", "cancelled"].includes(findOrder?.status) ||
    [
      "delivered",
      "returned",
      "refused",
      "refused_and_paid",
      "refused_refused",
    ].includes(findOrder?.delivery_status);

  const handleSaveCourierNote = async () => {
    if (!findOrder) return;
    setIsSavingNote(true);
    const { success, error } = await setCourierNote(
      findOrder.id,
      courierNoteInput
    );
    setIsSavingNote(false);

    if (success) {
      toast.success("تم حفظ ملاحظة المندوب بنجاح");
      queryClient.invalidateQueries(["orders"]);
    } else {
      toast.error("تعذر حفظ ملاحظة المندوب: " + error);
    }
  };

  const handleSaveAmountCollected = async () => {
    if (!findOrder) return;
    if (collectedInput !== "" && Number(collectedInput) < 0) {
      toast.error("المبلغ المحصّل لا يمكن أن يكون سالباً");
      return;
    }
    setIsSavingCollected(true);
    const { success, error } = await setOrderAmountCollected(
      findOrder.id,
      collectedInput === "" ? null : Number(collectedInput)
    );
    setIsSavingCollected(false);

    if (success) {
      toast.success("تم حفظ المبلغ المحصّل بنجاح");
      queryClient.invalidateQueries(["orders"]);
      queryClient.invalidateQueries(["batch_orders"]);
    } else {
      toast.error("تعذر حفظ المبلغ المحصّل: " + error);
    }
  };

  const [printConfig, setPrintConfig] = useState(null);

  const handlePrint = (type) => {
    if (!findOrder) {
      toast.error("لا يمكن طباعة أوردر غير موجود");
      return;
    }

    setPrintConfig(type);
    requestAnimationFrame(() => {
      setTimeout(() => {
        window.print();
        setPrintConfig(null);
      }, 200);
    });
  };

  // Fetch shipping info for this order
  const { data: shippingData } = useQuery({
    queryKey: ["shipping", findOrder?.id],
    queryFn: async () => {
      if (!findOrder?.id) return null;
      const { data } = await supabase
        .from("shipping")
        .select("*")
        .eq("order_id", findOrder.id)
        .maybeSingle();
      return data;
    },
    enabled: !!findOrder?.id,
  });

  if (isLoading) {
    return (
      <div className="p-12 text-center flex justify-center items-center">
        <Spinner />
      </div>
    );
  }

  if (!findOrder || isError) {
    return (
      <div className="p-8 text-center text-muted-foreground font-bold">
        الطلب غير موجود (#{orderInvoice})
      </div>
    );
  }

  const statusVariant = statusVariantMap[findOrder.status] ?? "secondary";

  // Live preview of difference while typing collected amount
  const previewCollected =
    collectedInput !== "" && !isNaN(Number(collectedInput))
      ? Number(collectedInput)
      : settlement.amountCollected;
  const previewDiff =
    previewCollected != null ? previewCollected - calculatedGrandTotal : null;

  return (
    <>
      <div
        className="p-6 max-w-6xl mx-auto space-y-6 animate-in fade-in duration-500 print:hidden"
        dir={i18n.language === "ar" ? "rtl" : "ltr"}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-6">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-foreground">
              {t("order.order_details") || "تفاصيل الطلب"}
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">
              {t("order.order_details_desc") ||
                "عرض تفاصيل الطلب والأصناف والعميل والتسوية المالية"}
            </p>
          </div>

          <div className="flex gap-2 items-center">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handlePrint("invoice")}
              className="gap-2"
            >
              <Printer className="w-4 h-4" />
              {t("order.print_invoice") || "طباعة الفاتورة"}
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={() => handlePrint("sticker")}
              className="gap-2"
            >
              <Tag className="w-4 h-4" />
              {t("order.print_sticker") || "طباعة الاستيكر"}
            </Button>

            <Badge
              variant={statusVariant}
              className={`px-4 py-1 text-sm rounded-full ${
                statusConfig[findOrder.status] || statusConfig.default
              } mx-4`}
            >
              {statusTranslate[findOrder.status] || findOrder.status}
            </Badge>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Hash className="w-4 h-4 mr-1 rtl:mr-0 rtl:ml-1" />
                {t("order.invoice_number") || "رقم الفاتورة"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-foreground font-mono">
                #{findOrder.invoice}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Calendar className="w-4 h-4 mr-1 rtl:mr-0 rtl:ml-1" />
                {t("order.order_date") || "تاريخ الطلب"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-lg font-semibold text-foreground" dir="ltr">
                {formatDate.format(new Date(findOrder.created_at))}
              </p>
            </CardContent>
          </Card>

          <Card className="bg-muted/40">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <CreditCard className="w-4 h-4 mr-1 rtl:mr-0 rtl:ml-1" />
                الإجمالي المتوقع للطلب
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-primary font-mono">
                {formatNumeric(calculatedGrandTotal)}
              </p>
            </CardContent>
          </Card>

          <Card
            className={
              settlement.hasCollected
                ? settlement.status === "exact"
                  ? "bg-emerald-50/70 border-emerald-200"
                  : settlement.status === "overpaid"
                  ? "bg-blue-50/70 border-blue-200"
                  : "bg-rose-50/70 border-rose-200"
                : "bg-slate-50/70"
            }
          >
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Wallet className="w-4 h-4" />
                المبلغ المحصّل الفعلي
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-2xl font-bold font-mono">
                  {settlement.hasCollected
                    ? formatNumeric(settlement.amountCollected)
                    : "لم يُسجل"}
                </p>
                {settlement.hasCollected && (
                  <Badge
                    variant="outline"
                    className={`font-mono text-xs ${
                      settlement.status === "exact"
                        ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                        : settlement.status === "overpaid"
                        ? "bg-blue-100 text-blue-800 border-blue-300"
                        : "bg-rose-100 text-rose-800 border-rose-300"
                    }`}
                  >
                    الفرق:{" "}
                    {settlement.difference > 0
                      ? `+${formatNumeric(settlement.difference)}`
                      : formatNumeric(settlement.difference)}
                  </Badge>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-foreground font-bold">
                  <Package className="w-5 h-5 text-muted-foreground mr-1 rtl:mr-0 rtl:ml-1" />
                  {t("order.attached_products") || "المنتجات المطلوبة"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableHead className="text-right">
                        {t("sidebar.products") || "المنتج"}
                      </TableHead>
                      <TableHead className="text-center">اللون</TableHead>
                      <TableHead className="text-center">المقاس</TableHead>
                      <TableHead className="text-center">
                        {t("order.quantity") || "الكمية"}
                      </TableHead>
                      <TableHead className="text-center">
                        {t("product.price") || "سعر الوحدة"}
                      </TableHead>
                      <TableHead className="text-left">
                        {t("product.subtotal") || "الإجمالي"}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {findOrderItems.map((item) => (
                      <TableRow
                        key={item.id}
                        className="hover:bg-muted/30 transition-colors"
                      >
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-lg bg-muted overflow-hidden border border-border shrink-0">
                              {item?.image_url ? (
                                <img
                                  src={item?.image_url}
                                  alt={item?.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-muted-foreground text-xs font-bold">
                                  IMG
                                </div>
                              )}
                            </div>

                            <div className="min-w-0">
                              <p className="font-semibold text-foreground">
                                {item?.name}
                              </p>
                              {item.notes && (
                                <p className="text-xs text-muted-foreground mt-0.5">
                                  ملاحظات الصنف: {item.notes}
                                </p>
                              )}
                            </div>
                          </div>
                        </TableCell>

                        <TableCell className="text-center font-semibold">
                          {item.color || "-"}
                        </TableCell>

                        <TableCell className="text-center font-semibold">
                          {item.size || "-"}
                        </TableCell>

                        <TableCell className="text-center font-bold font-mono text-foreground">
                          {item.quantity}
                        </TableCell>

                        <TableCell className="text-center text-muted-foreground font-mono">
                          {formatNumeric(item.unit_price)}
                        </TableCell>

                        <TableCell className="text-left font-bold text-foreground font-mono">
                          {formatNumeric(
                            (Number(item.quantity) || 1) *
                              (Number(item.unit_price) || 0)
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            {/* Dedicated Courier Note Card */}
            <Card className="border-amber-200 bg-amber-50/30 dark:bg-amber-950/10">
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center justify-between gap-2 text-amber-900 dark:text-amber-200">
                  <span className="flex items-center gap-2 font-bold">
                    <FileText className="w-4 h-4 text-amber-600" />
                    ملاحظة المندوب (Courier Note)
                  </span>
                  {isOrderFinalizedForNote && (
                    <Badge variant="outline" className="text-xs">
                      للقراءة فقط (الطلب مغلق)
                    </Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    value={courierNoteInput}
                    onChange={(e) => setCourierNoteInput(e.target.value)}
                    disabled={isOrderFinalizedForNote || isSavingNote}
                    placeholder="لا توجد ملاحظة للمندوب حالياً — أضف تعليمات التسليم للمندوب هنا..."
                    className="bg-white flex-1"
                  />
                  {!isOrderFinalizedForNote && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleSaveCourierNote}
                      disabled={
                        isSavingNote ||
                        (courierNoteInput.trim() || "") ===
                          (findOrder.courier_note || "")
                      }
                      className="gap-1.5 shrink-0"
                    >
                      {isSavingNote ? (
                        <Spinner className="w-4 h-4" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )}
                      حفظ الملاحظة
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2 text-foreground">
                  <User className="w-5 h-5 text-muted-foreground mr-1 rtl:mr-0 rtl:ml-1" />
                  {t("new_order.customer_info") || "بيانات العميل"}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex justify-between items-center py-2">
                  <span className="text-muted-foreground">
                    {t("shipping.created_by") || "بواسطة"}
                  </span>
                  <span className="font-semibold text-foreground">
                    {findUserName}
                  </span>
                </div>
                <Separator />
                {findOrder.customer_name && (
                  <>
                    <div className="flex justify-between items-center py-2">
                      <span className="text-muted-foreground">
                        {t("new_order.name") || "الاسم"}
                      </span>
                      <span className="font-semibold text-foreground">
                        {findOrder.customer_name}
                      </span>
                    </div>
                    <Separator />
                  </>
                )}
                {findOrder.customer_phone && (
                  <>
                    <div className="flex justify-between items-center py-2">
                      <span className="text-muted-foreground">
                        {t("new_order.phone") || "الهاتف"}
                      </span>
                      <span
                        className="font-semibold text-foreground text-left font-mono"
                        dir="ltr"
                      >
                        {findOrder.customer_phone}
                      </span>
                    </div>
                    <Separator />
                  </>
                )}
                {findOrder.customer_address && (
                  <div className="flex justify-between items-center py-2">
                    <span className="text-muted-foreground">
                      {t("new_order.address") || "العنوان"}
                    </span>
                    <span className="font-semibold text-foreground text-left max-w-[60%]">
                      {findOrder.customer_address}
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="bg-foreground text-background">
              <CardHeader className="pb-2">
                <CardTitle className="text-xs tracking-wider font-bold text-muted-foreground">
                  {t("new_order.order_summary") || "ملخص الحسابات (مسجّل بالطلب)"}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex justify-between">
                  <span>عدد العناصر</span>
                  <span className="font-medium px-2 font-mono">
                    {totalQuantity}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>سعر القطع المحفوظ</span>
                  <span className="px-2 font-mono">
                    {formatNumeric(itemsSubtotal)}
                  </span>
                </div>
                {discountAmount > 0 && (
                  <>
                    <div className="flex justify-between text-emerald-400 font-bold">
                      <span>خصم العرض المسجل</span>
                      <span className="px-2 font-mono">
                        -{formatNumeric(discountAmount)}
                      </span>
                    </div>
                    <div className="flex justify-between text-muted-foreground font-semibold">
                      <span>سعر الأوردر (صافي المنتجات)</span>
                      <span className="px-2 font-bold font-mono text-background">
                        {formatNumeric(orderNetPrice)}
                      </span>
                    </div>
                  </>
                )}
                <div className="flex justify-between">
                  <span>مصاريف الشحن المسجلة</span>
                  <span className="px-2 font-bold text-blue-300 font-mono">
                    {formatNumeric(shippingCost)}
                  </span>
                </div>
                <Separator className="bg-muted-foreground/20 my-2" />
                <div className="flex justify-between items-end pt-1">
                  <span className="text-base font-medium">
                    {t("new_order.total") || "الإجمالي المتوقع من العميل"}
                  </span>
                  <span className="text-2xl font-bold text-chart-3 px-2 font-mono">
                    {formatNumeric(calculatedGrandTotal)}
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* Manual Collection / Settlement Card */}
            <Card className="border-primary/30 shadow-xs">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-primary" />
                  تسوية التحصيل (المبلغ المحصّل الفعلي)
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>الإجمالي المتوقع للطلب (ثابت):</span>
                  <span className="font-bold font-mono text-foreground">
                    {formatNumeric(calculatedGrandTotal)}
                  </span>
                </div>

                {isAdminOrManager ? (
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min="0"
                      step="1"
                      value={collectedInput}
                      onChange={(e) => setCollectedInput(e.target.value)}
                      placeholder="أدخل المبلغ المحصّل فعلياً..."
                      className="h-9 font-mono font-bold"
                    />
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleSaveAmountCollected}
                      disabled={isSavingCollected}
                      className="h-9 gap-1 shrink-0 font-bold"
                    >
                      {isSavingCollected ? (
                        <Spinner className="w-4 h-4" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )}
                      حفظ
                    </Button>
                  </div>
                ) : (
                  <div className="flex justify-between py-1">
                    <span>المبلغ المحصّل:</span>
                    <span className="font-bold font-mono">
                      {settlement.hasCollected
                        ? formatNumeric(settlement.amountCollected)
                        : "لم يُسجل"}
                    </span>
                  </div>
                )}

                {previewDiff !== null && (
                  <div
                    className={`flex justify-between items-center p-2.5 rounded-lg border text-xs font-bold ${
                      Math.abs(previewDiff) < 0.01
                        ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                        : previewDiff > 0
                        ? "bg-blue-50 text-blue-800 border-blue-200"
                        : "bg-rose-50 text-rose-800 border-rose-200"
                    }`}
                  >
                    <span>
                      الفرق (المحصّل - المتوقع):{" "}
                      {Math.abs(previewDiff) < 0.01
                        ? "تحصيل مطابق تماماً"
                        : previewDiff > 0
                        ? "زيادة في التحصيل"
                        : "عجز / أقل من المتوقع"}
                    </span>
                    <span className="font-mono text-sm" dir="ltr">
                      {previewDiff > 0
                        ? `+${formatNumeric(previewDiff)}`
                        : formatNumeric(previewDiff)}
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Shipping Info */}
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-xs uppercase tracking-wider font-bold text-muted-foreground flex items-center gap-1">
                    <Truck className="w-4 h-4" />{" "}
                    {t("new_order.shipping") || "الشحن"}
                  </CardTitle>
                  <ShippingForm
                    orderId={findOrder.id}
                    existingShipping={shippingData}
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {shippingData ? (
                  <>
                    <div className="flex justify-between items-center py-1">
                      <span className="text-muted-foreground">اسم الشركة</span>
                      <span className="font-semibold px-2">
                        {shippingData.company_name}
                      </span>
                    </div>
                    {shippingData.tracking_number && (
                      <div className="flex justify-between items-center py-1">
                        <span className="text-muted-foreground">رقم الشحنة</span>
                        <span className="font-mono text-sm px-2">
                          {shippingData.tracking_number}
                        </span>
                      </div>
                    )}
                    {shippingData.phone && (
                      <div className="flex justify-between items-center py-1">
                        <span className="text-muted-foreground">
                          هاتف التواصل
                        </span>
                        <span className="px-2 font-mono" dir="ltr">
                          {shippingData.phone}
                        </span>
                      </div>
                    )}
                    {shippingData.shipped_at && (
                      <div className="flex justify-between items-center py-1">
                        <span className="text-muted-foreground">تاريخ الشحن</span>
                        <span className="text-xs px-2 font-mono" dir="ltr">
                          {formatDate.format(new Date(shippingData.shipped_at))}
                        </span>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-muted-foreground text-center py-3">
                    لم يتم إضافة بيانات شحن
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      {/* Printable Layers */}
      {printConfig && (
        <div className="hidden print:block w-full bg-white text-black" dir="rtl">
          {printConfig === "invoice" && (
            <InvoicePrint
              order={findOrder}
              orderItems={findOrderItems}
              profilesMap={profilesMap}
              shippingCost={shippingCost}
            />
          )}
          {printConfig === "sticker" && (
            <StickerPrint order={findOrder} orderItems={findOrderItems} />
          )}
        </div>
      )}
    </>
  );
}
