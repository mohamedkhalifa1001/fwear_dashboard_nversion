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
import { Package, User, CreditCard, Calendar, Hash, Truck, Printer, Tag } from "lucide-react";
import ShippingForm from "./ShippingForm";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { useQuery } from "@tanstack/react-query";
import { useState, useMemo } from "react";
import { InvoicePrint } from "@/components/invoice/InvoicePrint";
import { StickerPrint } from "@/components/invoice/StickerPrint";

import { useOrderDetail, useProfiles } from "@/hooks/useOrdersQuery";
import { useShippingRates } from "@/hooks/useShippingRatesQuery";
import { getShippingRate } from "@/lib/shippingRates";
import { useOffers } from "@/hooks/useOffersQuery";
import { useProducts } from "@/hooks/useProductsQuery";
import { calculateQuantityDiscount } from "@/lib/offers";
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

  // Fetch requested order directly by invoice (does not rely on global orders array)
  const { data: findOrder, isLoading, isError } = useOrderDetail(orderInvoice);
  const { data: profiles = [] } = useProfiles();
  const { data: dbShippingRates = [] } = useShippingRates();

  const profilesMap = useMemo(
    () => Object.fromEntries(profiles.map((p) => [p.id, p.full_name])),
    [profiles]
  );

  const findUserName = profilesMap[findOrder?.user_id] ?? "Unknown User";
  const findOrderItems = findOrder?.order_items || [];

  const totalQuantity = useMemo(
    () => findOrderItems.reduce((acc, item) => acc + (item.quantity || 0), 0),
    [findOrderItems]
  );

  const itemsSubtotal = useMemo(
    () =>
      findOrderItems.reduce(
        (acc, item) => acc + (Number(item.unit_price || 0) * (item.quantity || 0)),
        0
      ),
    [findOrderItems]
  );

  // Historical shipping cost (read from order.shipping_cost or looked up from address)
  const shippingCost = useMemo(() => {
    if (!findOrder) return 0;
    if (findOrder.shipping_cost != null && Number(findOrder.shipping_cost) > 0) {
      return Number(findOrder.shipping_cost);
    }
    if (findOrder.customer_address) {
      return getShippingRate(findOrder.customer_address, dbShippingRates);
    }
    return 0;
  }, [findOrder, dbShippingRates]);

  const { data: dbOffersConfig } = useOffers();
  const { data: products = [] } = useProducts();
  const productsMap = useMemo(() => {
    const map = new Map();
    products.forEach((p) => map.set(p.id, p));
    return map;
  }, [products]);

  const { discount: offerDiscount } = useMemo(() => {
    return calculateQuantityDiscount(findOrderItems, dbOffersConfig, productsMap);
  }, [findOrderItems, dbOffersConfig, productsMap]);

  const discountAmount = useMemo(() => {
    if (offerDiscount > 0) return offerDiscount;
    if (!findOrder) return 0;
    const orderTotal = Number(findOrder.total_price || 0);
    return Math.max(0, (itemsSubtotal + shippingCost) - orderTotal);
  }, [findOrder, itemsSubtotal, shippingCost, offerDiscount]);

  const orderNetPrice = Math.max(0, itemsSubtotal - discountAmount);

  const calculatedGrandTotal = useMemo(() => {
    const recTotal = Number(findOrder?.total_price || 0);
    if (Math.abs(recTotal - (orderNetPrice + shippingCost)) < 1) {
      return recTotal;
    }
    if (Math.abs(recTotal - orderNetPrice) < 1 && shippingCost > 0) {
      return orderNetPrice + shippingCost;
    }
    return orderNetPrice + shippingCost;
  }, [findOrder?.total_price, orderNetPrice, shippingCost]);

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
              {t("order.order_details_desc") || "عرض تفاصيل الطلب والأصناف والعميل"}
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

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Hash className="w-4 h-4 mr-1 rtl:mr-0 rtl:ml-1" />
                {t("order.invoice_number") || "رقم الفاتورة"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-foreground">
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
                {t("new_order.total") || "إجمالي المبلغ"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold text-primary">
                {formatNumeric(findOrder.total_price)}
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="lg:col-span-2">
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
                            <p className="text-xs text-muted-foreground">
                              المقاس: {item.size || "-"} | اللون: {item.color || "-"}
                            </p>
                            {item.notes && (
                              <p className="text-xs text-muted-foreground mt-0.5">
                                ملاحظات: {item.notes}
                              </p>
                            )}
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className="text-center font-medium italic text-foreground">
                        {item.quantity}
                      </TableCell>

                      <TableCell className="text-center text-muted-foreground font-mono">
                        {formatNumeric(item.unit_price)}
                      </TableCell>

                      <TableCell className="text-right font-bold text-foreground font-mono">
                        {formatNumeric((item.quantity || 1) * (item.unit_price || 0))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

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
                  <span className="font-medium px-2">{totalQuantity}</span>
                </div>
                <div className="flex justify-between">
                  <span>سعر القطع المحسوب</span>
                  <span className="px-2 font-mono">{formatNumeric(itemsSubtotal)}</span>
                </div>
                {discountAmount > 0 && (
                  <>
                    <div className="flex justify-between text-emerald-400 font-bold">
                      <span>خصم العرض</span>
                      <span className="px-2 font-mono">-{formatNumeric(discountAmount)}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground font-semibold">
                      <span>سعر الأوردر (صافي المنتجات)</span>
                      <span className="px-2 font-bold font-mono text-foreground">{formatNumeric(orderNetPrice)}</span>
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
                    {t("new_order.total") || "الإجمالي المطلوب من العميل"}
                  </span>
                  <span className="text-2xl font-bold text-chart-3 px-2 font-mono">
                    {formatNumeric(calculatedGrandTotal)}
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* Shipping Info */}
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-xs uppercase tracking-wider font-bold text-muted-foreground flex items-center gap-1">
                    <Truck className="w-4 h-4" /> {t("new_order.shipping") || "الشحن"}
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
                        <span className="text-muted-foreground">هاتف التواصل</span>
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
