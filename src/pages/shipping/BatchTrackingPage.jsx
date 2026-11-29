import React, { useMemo, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useBatches, useBatchOrders, usePreparingOrders } from "@/hooks/useBatchesQuery";
import { useOrdersItems } from "@/hooks/useOrdersQuery";
import { useShippingRates } from "@/hooks/useShippingRatesQuery";
import { useOffers } from "@/hooks/useOffersQuery";
import { useProducts } from "@/hooks/useProductsQuery";
import { useAuth } from "@/hooks/useAuth";
import { calculateQuantityDiscount } from "@/lib/offers";
import { getRejectionFee } from "@/lib/shippingRates";
import { getSavedOrderTotals, getSettlementSummary } from "@/lib/orderTotals";
import { setOrderAmountCollected } from "@/pages/orders/ordersActions";
import { supabase } from "@/lib/supabase";
import { useQueryClient } from "@tanstack/react-query";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Printer,
  MapPin,
  Truck,
  ArrowLeft,
  ArrowRight,
  PackageCheck,
  PackageX,
  Plus,
  Check,
  FileText,
} from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PartialDeliveryModal } from "./PartialDeliveryModal";

const deliveryStatusConfig = {
  pending: "bg-amber-100 text-amber-700",
  delivered: "bg-emerald-100 text-emerald-700",
  partially_delivered: "bg-blue-100 text-blue-700",
  not_delivered: "bg-rose-100 text-rose-700",
  returned: "bg-slate-200 text-slate-800 line-through",
  refused: "bg-red-100 text-red-700",
  refused_and_paid: "bg-orange-100 text-orange-700",
  refused_refused: "bg-red-200 text-red-900",
  recycled: "bg-purple-100 text-purple-700",
};

const deliveryStatusTranslate = {
  pending: "قيد التوصيل",
  delivered: "تم التسليم",
  partially_delivered: "تسليم جزئي",
  not_delivered: "لم يتم التسليم",
  returned: "مرتجع تدوير",
  refused: "رفض",
  refused_and_paid: "رفض ودفع شحن",
  refused_refused: "رفض ورفض",
  recycled: "تدوير",
};

export default function BatchTrackingPage() {
  const { batchId } = useParams();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const role = user?.role;
  const canEditSettlement = role === "admin" || role === "manager";

  const { data: batches = [] } = useBatches();
  const { data: batchOrders = [], isLoading } = useBatchOrders(batchId);
  const { data: allOrderItems = [] } = useOrdersItems();
  const { data: dbShippingRates = [] } = useShippingRates();
  const { data: dbOffersConfig } = useOffers();

  const [partialModalOpen, setPartialModalOpen] = useState(false);
  const [addOrdersModalOpen, setAddOrdersModalOpen] = useState(false);
  const [selectedOrderForPartial, setSelectedOrderForPartial] = useState(null);
  const [selectedToAdd, setSelectedToAdd] = useState(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [updatingOrders, setUpdatingOrders] = useState(new Set());
  const [collectedDrafts, setCollectedDrafts] = useState({});
  const [savingCollectedIds, setSavingCollectedIds] = useState(new Set());

  const { data: preparingOrders = [], isLoading: isLoadingPreparing } = usePreparingOrders();

  const { data: products = [] } = useProducts();
  const productsMap = useMemo(() => {
    const map = new Map();
    products.forEach((p) => map.set(p.id, p));
    return map;
  }, [products]);

  // Historical-safe Order Net Cash Flow calculation
  const calcOrderAmount = (order) => {
    const status = order.delivery_status;
    const items = allOrderItems.filter((i) => i.order_id === order.id);
    const savedTotals = getSavedOrderTotals(order, items, dbShippingRates);

    if (status === "delivered") {
      // صافي الأوردر للمتجر = إجمالي ثمن المنتجات المحفوظ - الخصم المحفوظ
      // مصاريف الشحن لشركة الشحن ولا تُخصم من صافي المتجر
      return savedTotals.orderNetPrice;
    }

    if (status === "partially_delivered") {
      // تسليم جزئي: صافي القطع المسلمة فعلياً بالسعر التاريخي للقطعة
      const deliveredItems = items.map((i) => ({
        ...i,
        quantity: i.delivered_quantity != null ? i.delivered_quantity : i.quantity,
      }));
      const deliveredVal = deliveredItems.reduce(
        (sum, i) => sum + (i.quantity * Number(i.unit_price || 0)),
        0
      );
      if (order.discount_amount != null && Number(order.discount_amount) === 0) {
        return Math.max(0, deliveredVal);
      }
      const { discount: deliveredDiscount } = calculateQuantityDiscount(
        deliveredItems,
        dbOffersConfig,
        productsMap
      );
      return Math.max(0, deliveredVal - (deliveredDiscount || 0));
    }

    if (status === "refused_and_paid") {
      return 0;
    }

    if (status === "refused_refused") {
      const fee = getRejectionFee(order.customer_address, dbShippingRates);
      return -fee;
    }

    return 0;
  };

  const getOrderFinancials = (order) => {
    const items = allOrderItems.filter((i) => i.order_id === order.id);
    const totals = getSavedOrderTotals(order, items, dbShippingRates);
    const computedNet = calcOrderAmount(order);
    const settlement = getSettlementSummary(order, totals.grandTotal);
    // When the amount actually collected was typed in manually, it becomes the
    // authoritative net figure for this order in the batch dashboard and print.
    const isManualNet = settlement.hasCollected;
    const netAmount = isManualNet ? settlement.amountCollected : computedNet;

    return {
      itemsSubtotal: totals.itemsSubtotal,
      totalPieces: totals.totalQuantity,
      offerDiscount: totals.discountAmount,
      orderNetPrice: totals.orderNetPrice,
      shippingFee: totals.shippingCost,
      customerCollection: totals.grandTotal,
      computedNet,
      netAmount,
      isManualNet,
      settlement,
    };
  };

  const handleSaveAmountCollected = async (order) => {
    const rawVal =
      collectedDrafts[order.id] !== undefined
        ? collectedDrafts[order.id]
        : order.amount_collected ?? "";
    const parsedVal =
      rawVal === "" || rawVal === null ? null : Number(rawVal);

    if (parsedVal !== null && (!Number.isFinite(parsedVal) || parsedVal < 0)) {
      toast.error("يرجى إدخال مبلغ محصل صحيح (0 أو أكثر)");
      return;
    }

    setSavingCollectedIds((prev) => new Set(prev).add(order.id));
    const { success, error } = await setOrderAmountCollected(order.id, parsedVal);
    setSavingCollectedIds((prev) => {
      const next = new Set(prev);
      next.delete(order.id);
      return next;
    });

    if (success) {
      toast.success("تم حفظ المبلغ المحصّل بنجاح");
      queryClient.invalidateQueries(["batch_orders", batchId]);
      queryClient.invalidateQueries(["shipment_batches_stats"]);
      queryClient.invalidateQueries(["orders"]);
      if (order.invoice) {
        queryClient.invalidateQueries(["order", String(order.invoice)]);
      }
    } else {
      toast.error(error || "تعذر حفظ المبلغ المحصّل");
    }
  };

  // Stats calculation
  const stats = useMemo(() => {
    let deliveredItems = 0;
    let failedItems = 0;
    let totalItems = 0;
    let totalAmount = 0;

    batchOrders.forEach((o) => {
      totalAmount += getOrderFinancials(o).netAmount;

      const items = allOrderItems.filter((i) => i.order_id === o.id);
      items.forEach((i) => {
        totalItems += i.quantity || 0;
        deliveredItems += i.delivered_quantity || 0;
        failedItems += i.returned_quantity || 0;
      });
    });

    const rate = totalItems > 0 ? ((deliveredItems / totalItems) * 100).toFixed(0) : 0;
    return {
      totalOrders: batchOrders.length,
      total: totalItems,
      delivered: deliveredItems,
      failed: failedItems,
      rate,
      totalAmount,
    };
  }, [batchOrders, allOrderItems, dbShippingRates, dbOffersConfig]);

  const handleStatusChange = async (order, newStatus) => {
    if (newStatus === "partially_delivered") {
      setSelectedOrderForPartial(order);
      setPartialModalOpen(true);
      return;
    }

    setUpdatingOrders((prev) => new Set(prev).add(order.id));

    let mainStatus = "shipped";
    if (newStatus === "delivered" || newStatus === "partially_delivered") {
      mainStatus = "delivered";
    } else if (
      ["returned", "refused", "refused_and_paid", "refused_refused", "not_delivered"].includes(newStatus)
    ) {
      mainStatus = "returned";
    }

    let updateError = null;
    const simpleStatuses = ["refused", "refused_and_paid", "refused_refused", "recycled"];

    if (simpleStatuses.includes(newStatus)) {
      const { error } = await supabase
        .from("orders")
        .update({
          delivery_status: newStatus,
          status: mainStatus,
        })
        .eq("id", order.id);
      updateError = error;

      if (!error && (newStatus === "refused_and_paid" || newStatus === "refused_refused")) {
        const { error: stockError } = await supabase.rpc("return_order_items_to_stock", {
          p_order_id: order.id,
        });
        if (stockError) console.warn("Stock return error:", stockError.message);
      }
    } else {
      await supabase.from("orders").update({ status: mainStatus }).eq("id", order.id);
      const { error } = await supabase.rpc("update_order_delivery_with_items", {
        p_order_id: order.id,
        p_delivery_status: newStatus,
      });
      updateError = error;
    }

    setUpdatingOrders((prev) => {
      const next = new Set(prev);
      next.delete(order.id);
      return next;
    });

    if (updateError) {
      toast.error(t("shipping.status_update_error") || "حدث خطأ أثناء التحديث: " + updateError.message);
    } else {
      toast.success(t("shipping.status_update_success") || "تم تحديث الحالة");
      queryClient.invalidateQueries(["batch_orders", batchId]);
      queryClient.invalidateQueries(["orders"]);
      queryClient.invalidateQueries(["products"]);
    }
  };

  const currentBatch = batches.find((b) => b.id === batchId);

  const handlePrint = () => {
    setIsPrinting(true);
    setTimeout(() => {
      window.print();
      setIsPrinting(false);
    }, 500);
  };

  const handleExportBatchToExcel = async () => {
    const { exportBatchToExcel } = await import("@/lib/exportExcel");
    exportBatchToExcel(currentBatch, batchOrders, allOrderItems);
    toast.success("تم التصدير بنجاح");
  };

  const handleAddOrdersToBatch = async () => {
    if (selectedToAdd.size === 0) return;
    setIsSubmitting(true);
    const orderIds = Array.from(selectedToAdd);
    const { error } = await supabase
      .from("orders")
      .update({ batch_id: batchId, status: "shipped", delivery_status: "pending" })
      .in("id", orderIds);

    if (error) {
      toast.error("حدث خطأ أثناء إضافة الطلبات");
    } else {
      toast.success("تمت إضافة الطلبات للكشف بنجاح");
      setAddOrdersModalOpen(false);
      setSelectedToAdd(new Set());
      queryClient.invalidateQueries(["batch_orders", batchId]);
      queryClient.invalidateQueries(["orders"]);
    }
    setIsSubmitting(false);
  };

  const handleToggleAddOrder = (id) => {
    const next = new Set(selectedToAdd);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedToAdd(next);
  };

  if (isLoading) return <div className="p-8 text-center flex justify-center"><Spinner /></div>;

  return (
    <>
      <div className="p-6 max-w-7xl mx-auto space-y-6 print:hidden" dir={i18n.language === "ar" ? "rtl" : "ltr"}>
        {/* Header */}
        <div className="flex justify-between items-center border-b pb-4">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon" onClick={() => navigate(-1)}>
              {i18n.language === "ar" ? <ArrowRight /> : <ArrowLeft />}
            </Button>
            <div>
              <h1 className="text-3xl font-bold flex items-center gap-2">
                <Truck className="w-8 h-8 text-primary" />
                {t("shipping.batch_details") || "تفاصيل كشف الشحن"}
              </h1>
              <p className="text-muted-foreground mt-1 font-mono text-sm">
                {currentBatch?.shipping_company} — Batch ID: {batchId}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={() => setAddOrdersModalOpen(true)}
              className="gap-2 shrink-0 border-primary text-primary hover:bg-primary/5"
            >
              <Plus className="w-4 h-4 ml-1" /> إضافة طلبات
            </Button>
            <Button variant="outline" onClick={handleExportBatchToExcel} className="gap-2 shrink-0">
              تصدير Excel
            </Button>
            <Button onClick={handlePrint} className="gap-2 shrink-0">
              <Printer className="w-4 h-4" /> الطباعة
            </Button>
          </div>
        </div>

        {/* Stats cards */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          <Card>
            <CardHeader className="py-4">
              <CardTitle className="text-lg text-muted-foreground">إجمالي الصافي</CardTitle>
            </CardHeader>
            <CardContent>
              <p className={`text-2xl font-black font-mono ${stats.totalAmount >= 0 ? "text-primary" : "text-rose-600"}`}>
                {stats.totalAmount.toLocaleString("en-US")}
              </p>
              <p className="text-xs text-muted-foreground mt-1">بعد تسوية المبيعات والمرتجعات</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="py-4"><CardTitle className="text-lg text-muted-foreground">إجمالي المنتجات</CardTitle></CardHeader>
            <CardContent><p className="text-3xl font-black font-mono">{stats.total}</p></CardContent>
          </Card>
          <Card className="bg-emerald-50 dark:bg-emerald-950">
            <CardHeader className="py-4">
              <CardTitle className="text-lg text-emerald-700 flex items-center gap-2">
                <PackageCheck className="w-5 h-5"/>{t("shipping.summary.delivered") || "تم تسليمها"}
              </CardTitle>
            </CardHeader>
            <CardContent><p className="text-3xl font-black text-emerald-800 font-mono">{stats.delivered}</p></CardContent>
          </Card>
          <Card className="bg-rose-50 dark:bg-rose-950">
            <CardHeader className="py-4">
              <CardTitle className="text-lg text-rose-700 flex items-center gap-2">
                <PackageX className="w-5 h-5"/>{t("shipping.summary.failed") || "مرتجعة"}
              </CardTitle>
            </CardHeader>
            <CardContent><p className="text-3xl font-black text-rose-800 font-mono">{stats.failed}</p></CardContent>
          </Card>
          <Card className="bg-primary text-primary-foreground">
            <CardHeader className="py-4"><CardTitle className="text-lg opacity-80">{t("shipping.summary.success_rate") || "نسبة النجاح"}</CardTitle></CardHeader>
            <CardContent><p className="text-3xl font-black font-mono">{stats.rate}%</p></CardContent>
          </Card>
        </div>

        {/* Orders table */}
        <div className="bg-card rounded-xl border shadow-sm">
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow>
                <TableHead className="w-24 font-bold">{t("shipping.columns.barcode") || "الفاتورة"}</TableHead>
                <TableHead className="font-bold">{t("shipping.columns.customer") || "العميل"}</TableHead>
                <TableHead className="w-56 font-bold">{t("shipping.columns.address") || "العنوان والملاحظات"}</TableHead>
                <TableHead className="w-24 font-bold text-center">سعر الأوردر</TableHead>
                <TableHead className="w-28 font-bold text-center">تحصيل العميل</TableHead>
                <TableHead className="w-44 font-bold text-center">المبلغ المحصّل / الفرق</TableHead>
                <TableHead className="w-28 font-bold text-center">المبلغ الصافي</TableHead>
                <TableHead className="w-44 text-center font-bold">{t("shipping.columns.delivery_status") || "حالة التسليم"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {batchOrders.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="h-32 text-center text-muted-foreground">لا توجد طلبات في هذا الكشف</TableCell></TableRow>
              ) : (
                batchOrders.map((order) => {
                  const fin = getOrderFinancials(order);
                  const isUpdating = updatingOrders.has(order.id);
                  const isSavingCollected = savingCollectedIds.has(order.id);
                  const draftCollected =
                    collectedDrafts[order.id] !== undefined
                      ? collectedDrafts[order.id]
                      : order.amount_collected != null
                      ? String(order.amount_collected)
                      : "";

                  return (
                    <TableRow key={order.id} className="group">
                      <TableCell className="font-medium font-mono">
                        <span className="text-slate-400">#</span>
                        {order.invoice}
                      </TableCell>
                      <TableCell>
                        <p className="font-bold">{order.customer_name}</p>
                        <p className="text-muted-foreground text-xs font-mono" dir="ltr">{order.customer_phone}</p>
                      </TableCell>
                      <TableCell>
                        <p className="text-sm line-clamp-2 max-w-[210px]">
                          <MapPin className="w-3 h-3 inline-block -mt-1 text-muted-foreground"/> {order.customer_address}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5 font-semibold font-mono">
                          شحن: {fin.shippingFee != null ? fin.shippingFee : "مشمول"}
                        </p>
                        {order.courier_note && (
                          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 mt-1 flex items-center gap-1 max-w-[210px]">
                            <FileText className="w-3 h-3 shrink-0" />
                            <span className="truncate" title={order.courier_note}>
                              {order.courier_note}
                            </span>
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-center font-mono font-bold">
                        {fin.orderNetPrice.toLocaleString("en-US")}
                      </TableCell>
                      <TableCell className="text-center font-mono font-bold text-primary">
                        {fin.customerCollection.toLocaleString("en-US")}
                        <p className="text-[10px] text-muted-foreground font-normal">
                          (شحن: {fin.shippingFee != null ? fin.shippingFee : "مشمول"})
                        </p>
                      </TableCell>
                      <TableCell className="text-center p-2">
                        {canEditSettlement ? (
                          <div className="space-y-1">
                            <div className="flex items-center justify-center gap-1">
                              <Input
                                type="number"
                                min="0"
                                step="1"
                                dir="ltr"
                                placeholder="لم يسجل"
                                value={draftCollected}
                                onChange={(e) =>
                                  setCollectedDrafts((prev) => ({
                                    ...prev,
                                    [order.id]: e.target.value,
                                  }))
                                }
                                className="h-7 w-24 text-xs font-mono text-center px-1.5"
                              />
                              <Button
                                size="icon"
                                variant="outline"
                                className="h-7 w-7 shrink-0"
                                disabled={isSavingCollected}
                                onClick={() => handleSaveAmountCollected(order)}
                                title="حفظ المبلغ المحصّل"
                              >
                                {isSavingCollected ? (
                                  <Spinner className="w-3 h-3" />
                                ) : (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                )}
                              </Button>
                            </div>
                            {fin.settlement.hasCollected && (
                              <div
                                className={`text-[11px] font-mono font-bold ${
                                  fin.settlement.difference === 0
                                    ? "text-emerald-600"
                                    : fin.settlement.difference > 0
                                    ? "text-blue-600"
                                    : "text-rose-600"
                                }`}
                                dir="ltr"
                              >
                                الفرق:{" "}
                                {fin.settlement.difference > 0
                                  ? `+${fin.settlement.difference.toLocaleString("en-US")}`
                                  : fin.settlement.difference.toLocaleString("en-US")}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="font-mono text-xs">
                            {fin.settlement.hasCollected ? (
                              <>
                                <div className="font-bold">
                                  {fin.settlement.amountCollected.toLocaleString("en-US")}
                                </div>
                                <div
                                  className={`text-[10px] ${
                                    fin.settlement.difference === 0
                                      ? "text-emerald-600"
                                      : fin.settlement.difference > 0
                                      ? "text-blue-600"
                                      : "text-rose-600"
                                  }`}
                                  dir="ltr"
                                >
                                  ({fin.settlement.difference > 0 ? "+" : ""}
                                  {fin.settlement.difference.toLocaleString("en-US")})
                                </div>
                              </>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className={`text-center font-black whitespace-nowrap font-mono ${fin.netAmount < 0 ? "text-rose-600" : fin.netAmount > 0 ? "text-emerald-700" : "text-muted-foreground"}`}>
                        <div className="text-base font-bold">{fin.netAmount.toLocaleString("en-US")}</div>
                        {fin.isManualNet && (
                          <p className="text-[10px] font-normal text-indigo-600 font-sans mt-0.5">
                            مُدخل يدوياً
                          </p>
                        )}
                        {!fin.isManualNet && order.delivery_status === "delivered" && (
                          <p className="text-[10px] font-normal text-emerald-600 font-sans mt-0.5">
                            صافي الأوردر
                          </p>
                        )}
                        {order.delivery_status === "partially_delivered" && (
                          <p className="text-[10px] font-normal text-blue-600 font-sans mt-0.5">
                            تسليم جزئي
                          </p>
                        )}
                        {order.delivery_status === "refused_refused" && (
                          <p className="text-[10px] font-normal text-rose-600 font-sans mt-0.5">
                            رسوم رفض شحن
                          </p>
                        )}
                        {order.delivery_status === "refused_and_paid" && (
                          <p className="text-[10px] font-normal text-orange-600 font-sans mt-0.5">
                            سدد العميل الشحن
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-center p-2">
                        {isUpdating ? (
                          <div className="flex justify-center"><Spinner /></div>
                        ) : (
                          <Select
                            value={order.delivery_status || "pending"}
                            onValueChange={(val) => handleStatusChange(order, val)}
                          >
                            <SelectTrigger className={`h-8 font-semibold ${deliveryStatusConfig[order.delivery_status || "pending"]}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="pending">{deliveryStatusTranslate["pending"]}</SelectItem>
                              <SelectItem value="delivered">{deliveryStatusTranslate["delivered"]}</SelectItem>
                              <SelectItem value="partially_delivered">{deliveryStatusTranslate["partially_delivered"]}</SelectItem>
                              <SelectItem value="not_delivered">{deliveryStatusTranslate["not_delivered"]}</SelectItem>
                              <SelectItem value="returned">{deliveryStatusTranslate["returned"]}</SelectItem>
                              <SelectItem value="refused">{deliveryStatusTranslate["refused"]}</SelectItem>
                              <SelectItem value="refused_and_paid">{deliveryStatusTranslate["refused_and_paid"]}</SelectItem>
                              <SelectItem value="refused_refused">{deliveryStatusTranslate["refused_refused"]}</SelectItem>
                              <SelectItem value="recycled">{deliveryStatusTranslate["recycled"]}</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <PartialDeliveryModal
        isOpen={partialModalOpen}
        onClose={() => setPartialModalOpen(false)}
        order={selectedOrderForPartial}
        orderItems={allOrderItems.filter((i) => i.order_id === selectedOrderForPartial?.id)}
      />

      {/* Add Orders Modal */}
      <Dialog open={addOrdersModalOpen} onOpenChange={setAddOrdersModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col" dir={i18n.language === "ar" ? "rtl" : "ltr"}>
          <DialogHeader>
            <DialogTitle className="text-xl">إضافة طلبات جديدة لهذا الكشف</DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto min-h-[300px] border rounded-md bg-muted/20 p-2 my-4">
            {isLoadingPreparing ? (
              <div className="p-8 flex justify-center"><Spinner /></div>
            ) : preparingOrders.length === 0 ? (
              <div className="text-center p-12 text-muted-foreground bg-white rounded-md">
                لا توجد طلبات جاهزة حالياً لإضافتها
              </div>
            ) : (
              <div className="space-y-2">
                {preparingOrders.map((order) => (
                  <div
                    key={order.id}
                    className="flex items-center space-x-3 rtl:space-x-reverse bg-white p-3 rounded-lg border shadow-sm cursor-pointer hover:border-primary"
                    onClick={() => handleToggleAddOrder(order.id)}
                  >
                    <Checkbox
                      id={`add-${order.id}`}
                      checked={selectedToAdd.has(order.id)}
                      onCheckedChange={() => handleToggleAddOrder(order.id)}
                      onClick={(e) => e.stopPropagation()}
                    />
                    <div className="flex-1">
                      <Label htmlFor={`add-${order.id}`} className="font-bold text-base cursor-pointer">
                        فاتورة #{order.invoice}
                      </Label>
                      <p className="text-sm text-muted-foreground">{order.customer_name} — {order.customer_address}</p>
                    </div>
                    <div className="font-bold text-primary font-mono">{order.total_price}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setAddOrdersModalOpen(false)}>إلغاء</Button>
            <Button onClick={handleAddOrdersToBatch} disabled={isSubmitting || selectedToAdd.size === 0}>
              {isSubmitting ? <Spinner className="mr-2" /> : null}
              إضافة للكشف ({selectedToAdd.size})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Printable Layout */}
      {isPrinting && (
        <div className="hidden print:block p-8 bg-white text-black min-h-screen rtl" dir="rtl">
          <div className="text-center mb-6">
            <h1 className="text-3xl font-black mb-2">Friends Wear</h1>
            <h2 className="text-xl font-bold">كشف شحنات — شركة: {currentBatch?.shipping_company}</h2>
            <div className="flex justify-between mt-4 pb-4 border-b-2 border-black font-bold">
              <span>تاريخ اليوم: {new Intl.DateTimeFormat("ar-EG").format(new Date())}</span>
              <span>عدد الأوردرات: {stats.totalOrders}</span>
              <span className="text-xl font-mono">الإجمالي الصافي: {stats.totalAmount.toLocaleString("en-US")}</span>
            </div>
          </div>

          <table className="w-full text-sm border-collapse mb-8 border border-black">
            <thead>
              <tr className="bg-gray-100">
                <th className="border border-black p-2 w-10">رقم</th>
                <th className="border border-black p-2 w-44">العميل / الهاتف</th>
                <th className="border border-black p-2">العنوان / ملاحظة المندوب</th>
                <th className="border border-black p-2 w-56">الأصناف</th>
                <th className="border border-black p-2 w-24">سعر الأوردر</th>
                <th className="border border-black p-2 w-16">الشحن</th>
                <th className="border border-black p-2 w-24">تحصيل العميل</th>
                <th className="border border-black p-2 w-24">المبلغ الصافي</th>
                <th className="border border-black p-2 w-28">الحالة</th>
                <th className="border border-black p-2 w-20">التوقيع</th>
              </tr>
            </thead>
            <tbody>
              {batchOrders.map((order, idx) => {
                const fin = getOrderFinancials(order);
                const items = allOrderItems.filter((i) => i.order_id === order.id);

                return (
                  <tr key={order.id} className="break-inside-avoid">
                    <td className="border border-black p-2 font-bold text-center">{idx + 1}</td>
                    <td className="border border-black p-2">
                      <div className="font-bold">{order.customer_name}</div>
                      <div dir="ltr" className="text-right font-mono">{order.customer_phone}</div>
                    </td>
                    <td className="border border-black p-2 text-xs">
                      <div>{order.customer_address}</div>
                      {order.courier_note && (
                        <div className="mt-1 font-bold text-black border-t border-dashed border-gray-400 pt-1">
                          ملاحظة المندوب: {order.courier_note}
                        </div>
                      )}
                    </td>
                    <td className="border border-black p-2 text-xs leading-relaxed">
                      <ul className="list-disc list-inside">
                        {items.map((item, i) => (
                          <li key={i}>
                            {item.name} ({item.color || "-"} / {item.size || "-"}) &times; {item.quantity}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="border border-black p-2 font-bold text-center font-mono">
                      {fin.orderNetPrice.toLocaleString("en-US")}
                    </td>
                    <td className="border border-black p-2 text-center font-mono text-xs">
                      {fin.shippingFee != null ? fin.shippingFee.toLocaleString("en-US") : "مشمول"}
                    </td>
                    <td className="border border-black p-2 font-black text-center font-mono bg-gray-50">
                      {fin.customerCollection.toLocaleString("en-US")}
                    </td>
                    <td className={`border border-black p-2 font-bold text-center font-mono ${fin.netAmount < 0 ? "text-red-700" : ""}`}>
                      {fin.netAmount.toLocaleString("en-US")}
                    </td>
                    <td className="border border-black p-2 text-center text-xs font-bold">
                      {deliveryStatusTranslate[order.delivery_status || "pending"]}
                    </td>
                    <td className="border border-black p-2"></td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="flex justify-between mt-12 px-12 font-bold">
            <p>توقيع مسؤول المخزن /</p>
            <p>توقيع مندوب شركة الشحن /</p>
          </div>
        </div>
      )}
    </>
  );
}
