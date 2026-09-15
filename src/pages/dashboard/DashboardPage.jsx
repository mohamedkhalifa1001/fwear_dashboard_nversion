import React, { useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";

import {
  TrendingUp,
  TrendingDown,
  ShoppingCart,
  DollarSign,
  Award,
  Users,
  PackageCheck,
  RotateCcw,
  RefreshCw,
  Truck,
  Boxes,
  Ban,
  Search,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
  Cell,
  Pie,
  PieChart,
} from "recharts";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
} from "@/components/ui/chart";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

import { useDashboardStats } from "@/hooks/useDashboardQuery";
import { useTranslation } from "react-i18next";

const fmt = (v) =>
  v != null ? `${Number(v).toLocaleString("en-US")} ج.م` : "0 ج.م";

const formatDate = (dateStr) => {
  if (!dateStr) return "—";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return new Intl.DateTimeFormat("ar-EG", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch (e) {
    return dateStr;
  }
};

const MEDALS = ["🥇", "🥈", "🥉"];
const PIE_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
];

const deliveryStatusLabels = {
  delivered: "تم التسليم",
  partially_delivered: "تسليم جزئي",
  returned: "مرتجع",
  recycled: "تم تدويرها",
  refused: "رفض الاستلام",
  in_delivery: "قيد التوصيل",
  preparing: "جاري التجهيز",
  confirmed: "تم التأكيد",
  pending: "قيد الانتظار",
  cancelled: "ملغي",
  other: "أخرى",
};

const deliveryStatusBadges = {
  delivered: "bg-emerald-100 text-emerald-800 border-emerald-300",
  partially_delivered: "bg-blue-100 text-blue-800 border-blue-300",
  returned: "bg-orange-100 text-orange-800 border-orange-300",
  recycled: "bg-purple-100 text-purple-800 border-purple-300",
  refused: "bg-rose-100 text-rose-800 border-rose-300",
  in_delivery: "bg-amber-100 text-amber-800 border-amber-300",
  preparing: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300",
  confirmed: "bg-indigo-100 text-indigo-800 border-indigo-300",
  pending: "bg-slate-100 text-slate-800 border-slate-300",
  cancelled: "bg-gray-100 text-gray-500 border-gray-300",
  other: "bg-slate-100 text-slate-800 border-slate-300",
};

// 1. High-level Summary Cards
function SummaryCards({ summary, topCashier, t }) {
  const growth = parseFloat(summary.growthRate || 0);
  const isUp = growth >= 0;

  const hasCurrentMonthSales = (summary.currentMonthSales || 0) > 0;
  const displaySales = hasCurrentMonthSales
    ? summary.currentMonthSales
    : summary.totalAllSales || 0;

  const cards = [
    {
      title: hasCurrentMonthSales ? t("dashboard.monthly_sales") : "إجمالي المبيعات",
      value: fmt(displaySales),
      desc: hasCurrentMonthSales
        ? t("dashboard.monthly_sales_desc")
        : "إجمالي مبيعات الطلبات المسجلة",
      icon: DollarSign,
      color: "text-orange-500",
      bg: "bg-orange-50 dark:bg-orange-950/40",
    },
    {
      title: "إجمالي الطلبات المسجلة",
      value: summary.totalOrdersCount || summary.currentMonthOrders || 0,
      desc: `منها ${summary.currentMonthOrders || 0} طلب هذا الشهر`,
      icon: ShoppingCart,
      color: "text-blue-500",
      bg: "bg-blue-50 dark:bg-blue-950/40",
    },
    {
      title: t("dashboard.growth"),
      value: `${isUp ? "+" : ""}${growth.toFixed(1)}%`,
      desc: t("dashboard.growth_desc"),
      icon: isUp ? TrendingUp : TrendingDown,
      color: isUp ? "text-green-500" : "text-red-500",
      bg: isUp ? "bg-green-50 dark:bg-green-950/40" : "bg-red-50 dark:bg-red-950/40",
    },
    {
      title: t("dashboard.top_emp"),
      value: topCashier?.name ?? "—",
      desc: topCashier ? fmt(topCashier.totalSales) : t("dashboard.no_data"),
      icon: Award,
      color: "text-purple-500",
      bg: "bg-purple-50 dark:bg-purple-950/40",
    },
  ];

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((c) => {
        const Icon = c.icon;
        return (
          <Card key={c.title} className="shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {c.title}
              </CardTitle>
              <div className={`rounded-lg p-2 ${c.bg}`}>
                <Icon className={`h-4 w-4 ${c.color}`} />
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-black tracking-tight">{c.value}</p>
              <p className="text-xs text-muted-foreground mt-1">{c.desc}</p>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

// 2. Dedicated Shipping & Delivery Status Cards
function DeliveryStatusCards({ deliveryStats = {} }) {
  const cards = [
    {
      title: "تم التسليم",
      count: deliveryStats.delivered?.count || 0,
      amount: deliveryStats.delivered?.totalAmount || 0,
      icon: PackageCheck,
      iconColor: "text-emerald-600 dark:text-emerald-400",
      bgBadge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
      borderCard: "border-emerald-200 dark:border-emerald-900/50",
      cardBg: "bg-emerald-50/30",
    },
    {
      title: "تسليم جزئي",
      count: deliveryStats.partially_delivered?.count || 0,
      amount: deliveryStats.partially_delivered?.totalAmount || 0,
      icon: Boxes,
      iconColor: "text-blue-600 dark:text-blue-400",
      bgBadge: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
      borderCard: "border-blue-200 dark:border-blue-900/50",
      cardBg: "bg-blue-50/30",
    },
    {
      title: "المرتجع",
      count: deliveryStats.returned?.count || 0,
      amount: deliveryStats.returned?.totalAmount || 0,
      icon: RotateCcw,
      iconColor: "text-orange-600 dark:text-orange-400",
      bgBadge: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300",
      borderCard: "border-orange-200 dark:border-orange-900/50",
      cardBg: "bg-orange-50/30",
    },
    {
      title: "تم تدويرها",
      count: deliveryStats.recycled?.count || 0,
      amount: deliveryStats.recycled?.totalAmount || 0,
      icon: RefreshCw,
      iconColor: "text-purple-600 dark:text-purple-400",
      bgBadge: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300",
      borderCard: "border-purple-200 dark:border-purple-900/50",
      cardBg: "bg-purple-50/30",
    },
    {
      title: "رفض الاستلام",
      count: deliveryStats.refused?.count || 0,
      amount: deliveryStats.refused?.totalAmount || 0,
      icon: Ban,
      iconColor: "text-rose-600 dark:text-rose-400",
      bgBadge: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
      borderCard: "border-rose-200 dark:border-rose-900/50",
      cardBg: "bg-rose-50/30",
    },
    {
      title: "قيد التوصيل",
      count: deliveryStats.in_delivery?.count || 0,
      amount: deliveryStats.in_delivery?.totalAmount || 0,
      icon: Truck,
      iconColor: "text-amber-600 dark:text-amber-400",
      bgBadge: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
      borderCard: "border-amber-200 dark:border-amber-900/50",
      cardBg: "bg-amber-50/30",
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold tracking-tight">إحصائيات الشحنات والتوصيل</h2>
          <p className="text-xs text-muted-foreground">
            ملخص فوري لجميع حالات الطلبات (تسليم، مرتجع، تدوير، رفض، وشحن جاري)
          </p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <Card
              key={c.title}
              className={`border ${c.borderCard} ${c.cardBg} transition-all hover:shadow-md`}
            >
              <CardContent className="p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-muted-foreground">{c.title}</span>
                  <div className={`p-1.5 rounded-lg ${c.bgBadge}`}>
                    <Icon className={`w-4 h-4 ${c.iconColor}`} />
                  </div>
                </div>
                <div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-black">{c.count}</span>
                    <span className="text-xs text-muted-foreground font-semibold">طلب</span>
                  </div>
                  <p className="text-xs font-mono font-bold text-muted-foreground mt-0.5 truncate">
                    {fmt(c.amount)}
                  </p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

// 3. Yearly Bar Chart
const barChartConfig = {
  totalSales: { label: "المبيعات (ج.م)", color: "var(--chart-1)" },
};

function YearlyBarChart({ yearlyBreakdown, t }) {
  const data = yearlyBreakdown.map((m) => ({
    ...m,
    month: m.month.slice(0, 3),
  }));

  const totalYearlySales = yearlyBreakdown.reduce(
    (s, m) => s + m.totalSales,
    0
  );
  const activeMonths = yearlyBreakdown.filter((m) => m.totalSales > 0).length;

  return (
    <Card className="overflow-hidden shadow-sm">
      <CardHeader>
        <CardTitle className="text-lg">{t("dashboard.yearly_title")}</CardTitle>
        <CardDescription>
          {t("dashboard.yearly_desc", { year: new Date().getFullYear() })}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <ChartContainer
            config={barChartConfig}
            className="h-65 min-w-125 w-full"
          >
            <BarChart data={data} barSize={26}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="month"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                tick={{ fontSize: 12 }}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                tick={{ fontSize: 12 }}
                tickFormatter={(v) => (v >= 1000 ? `${v / 1000}k` : v)}
              />
              <ChartTooltip
                cursor={false}
                content={
                  <ChartTooltipContent formatter={(value) => fmt(value)} />
                }
              />
              <Bar
                dataKey="totalSales"
                fill="var(--chart-1)"
                radius={[6, 6, 0, 0]}
              />
            </BarChart>
          </ChartContainer>
        </div>
      </CardContent>
      <CardFooter className="flex-col items-start gap-1 text-sm">
        <div className="flex gap-2 font-medium leading-none">
          {t("dashboard.total_year", { amount: fmt(totalYearlySales) })}
        </div>
        <div className="text-muted-foreground leading-none text-xs">
          {t("dashboard.active_months", { active: activeMonths })}
        </div>
      </CardFooter>
    </Card>
  );
}

// 4. Delivery Status Donut Chart
function DeliveryPieChart({ deliveryBreakdown = [] }) {
  const chartData = deliveryBreakdown.filter((item) => item.count > 0);
  const total = deliveryBreakdown.reduce((sum, item) => sum + item.count, 0);

  const pieConfig = Object.fromEntries(
    deliveryBreakdown.map((item) => [
      item.key,
      { label: item.name, color: item.fill },
    ])
  );

  return (
    <Card className="shadow-sm">
      <CardHeader>
        <CardTitle className="text-lg">توزيع حالات الشحنات والتوصيل</CardTitle>
        <CardDescription>نسب وأعداد الطلبات بحسب حالة التوصيل الحالية</CardDescription>
      </CardHeader>
      <CardContent>
        {chartData.length === 0 ? (
          <div className="h-65 flex items-center justify-center text-muted-foreground text-sm">
            لا توجد شحنات مسجلة حالياً
          </div>
        ) : (
          <ChartContainer config={pieConfig} className="h-65 w-full">
            <PieChart>
              <Pie
                data={chartData}
                dataKey="count"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={55}
                outerRadius={90}
                paddingAngle={3}
              >
                {chartData.map((entry, i) => (
                  <Cell key={i} fill={entry.fill} />
                ))}
              </Pie>
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    formatter={(value, name, item) => (
                      <div className="flex flex-col gap-0.5">
                        <span className="font-bold">{value} طلب</span>
                        <span className="text-xs text-muted-foreground">
                          {fmt(item.payload.value)}
                        </span>
                      </div>
                    )}
                  />
                }
              />
              <ChartLegend content={<ChartLegendContent nameKey="name" />} />
            </PieChart>
          </ChartContainer>
        )}
      </CardContent>
      <CardFooter className="text-xs text-muted-foreground">
        إجمالي الطلبات المصنفة: {total} طلب
      </CardFooter>
    </Card>
  );
}

// 5. Cashier Pie Chart
function CashierPieChart({ cashierStats, t }) {
  const pieConfig = Object.fromEntries(
    cashierStats.map((c, i) => [
      c.name,
      { label: c.name, color: PIE_COLORS[i % PIE_COLORS.length] },
    ])
  );

  const pieData = cashierStats.map((c, i) => ({
    name: c.name,
    value: c.totalSales,
    fill: PIE_COLORS[i % PIE_COLORS.length],
  }));

  const total = cashierStats.reduce((s, c) => s + c.totalSales, 0);

  return (
    <Card className="shadow-sm">
      <CardHeader>
        <CardTitle className="text-lg">{t("dashboard.sales_by_cashier")}</CardTitle>
        <CardDescription>{t("dashboard.sales_cashier_desc")}</CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer config={pieConfig} className="h-65 w-full">
          <PieChart>
            <Pie
              data={pieData}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={55}
              outerRadius={90}
              paddingAngle={3}
            >
              {pieData.map((entry, i) => (
                <Cell key={i} fill={entry.fill} />
              ))}
            </Pie>
            <ChartTooltip
              content={
                <ChartTooltipContent formatter={(value) => fmt(value)} />
              }
            />
            <ChartLegend content={<ChartLegendContent nameKey="name" />} />
          </PieChart>
        </ChartContainer>
      </CardContent>
      <CardFooter className="text-xs text-muted-foreground">
        {t("dashboard.total_across", { amount: fmt(total), count: cashierStats.length })}
      </CardFooter>
    </Card>
  );
}

// 6. Interactive Orders & Delivery Tracking Table
function DeliveryOrdersTable({ orders = [] }) {
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (statusFilter !== "all" && o.effectiveDeliveryStatus !== statusFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const invoice = String(o.invoice || "").toLowerCase();
        const name = String(o.customer_name || "").toLowerCase();
        const phone = String(o.customer_phone || "").toLowerCase();
        const address = String(o.customer_address || "").toLowerCase();
        if (
          !invoice.includes(q) &&
          !name.includes(q) &&
          !phone.includes(q) &&
          !address.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [orders, statusFilter, searchQuery]);

  const totalPages = Math.ceil(filteredOrders.length / itemsPerPage) || 1;
  const paginatedOrders = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredOrders.slice(start, start + itemsPerPage);
  }, [filteredOrders, currentPage]);

  const filterTabs = [
    { key: "all", label: "الكل", count: orders.length },
    {
      key: "delivered",
      label: "تم التسليم",
      count: orders.filter((o) => o.effectiveDeliveryStatus === "delivered").length,
      badgeColor: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
    },
    {
      key: "partially_delivered",
      label: "تسليم جزئي",
      count: orders.filter((o) => o.effectiveDeliveryStatus === "partially_delivered").length,
      badgeColor: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
    },
    {
      key: "returned",
      label: "مرتجع",
      count: orders.filter((o) => o.effectiveDeliveryStatus === "returned").length,
      badgeColor: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300",
    },
    {
      key: "recycled",
      label: "تم تدويرها",
      count: orders.filter((o) => o.effectiveDeliveryStatus === "recycled").length,
      badgeColor: "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300",
    },
    {
      key: "refused",
      label: "رفض الاستلام",
      count: orders.filter((o) => o.effectiveDeliveryStatus === "refused").length,
      badgeColor: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
    },
    {
      key: "in_delivery",
      label: "قيد التوصيل",
      count: orders.filter((o) => o.effectiveDeliveryStatus === "in_delivery").length,
      badgeColor: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
    },
  ];

  return (
    <Card className="shadow-sm">
      <CardHeader>
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-lg">سجل وحالات الطلبات والشحنات</CardTitle>
            <CardDescription>
              متابعة مباشرة لجميع الطلبات وحالات التوصيل والمرتجع والتدوير
            </CardDescription>
          </div>
          <div className="w-full sm:w-72 relative">
            <Search className="absolute right-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="بحث برقم الفاتورة أو العميل..."
              className="pr-9 h-9 text-xs"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
            />
          </div>
        </div>

        {/* Filter Pills */}
        <div className="flex flex-wrap gap-2 pt-3 border-t">
          {filterTabs.map((tab) => {
            const isActive = statusFilter === tab.key;
            return (
              <Button
                key={tab.key}
                variant={isActive ? "default" : "outline"}
                size="sm"
                onClick={() => {
                  setStatusFilter(tab.key);
                  setCurrentPage(1);
                }}
                className="gap-2 h-8 text-xs font-semibold"
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                    isActive
                      ? "bg-white/20 text-white"
                      : tab.badgeColor || "bg-muted text-muted-foreground"
                  }`}
                >
                  {tab.count}
                </span>
              </Button>
            );
          })}
        </div>
      </CardHeader>
      <CardContent>
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-24">الفاتورة</TableHead>
                <TableHead>العميل</TableHead>
                <TableHead>العنوان</TableHead>
                <TableHead>التاريخ</TableHead>
                <TableHead className="text-right">المبلغ</TableHead>
                <TableHead className="text-center">حالة التوصيل</TableHead>
                <TableHead className="text-center">إجراءات</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedOrders.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-muted-foreground text-sm">
                    لا توجد طلبات مطابقة للبحث أو الفلتر
                  </TableCell>
                </TableRow>
              ) : (
                paginatedOrders.map((order) => {
                  const statusKey = order.effectiveDeliveryStatus || "other";
                  const badgeClass =
                    deliveryStatusBadges[statusKey] || deliveryStatusBadges.other;
                  const statusLabel =
                    deliveryStatusLabels[statusKey] || order.delivery_status || order.status;

                  return (
                    <TableRow key={order.id}>
                      <TableCell className="font-mono font-bold text-sm">
                        #{order.invoice}
                      </TableCell>
                      <TableCell>
                        <p className="font-bold text-sm">{order.customer_name || "—"}</p>
                        <p className="text-xs text-muted-foreground font-mono" dir="ltr">
                          {order.customer_phone || ""}
                        </p>
                      </TableCell>
                      <TableCell className="max-w-[180px] truncate text-xs text-muted-foreground">
                        {order.customer_address || "—"}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(order.created_at)}
                      </TableCell>
                      <TableCell className="text-right font-black font-mono">
                        {fmt(order.total_price)}
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge variant="outline" className={`${badgeClass} font-bold text-xs`}>
                          {statusLabel}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <Button asChild variant="ghost" size="sm" className="h-8 gap-1 text-xs">
                          <Link to={`/dashboard/orders/${order.invoice}`}>
                            <span>التفاصيل</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        {/* Pagination controls */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-4 text-xs text-muted-foreground">
            <div>
              عرض {(currentPage - 1) * itemsPerPage + 1} إلى{" "}
              {Math.min(currentPage * itemsPerPage, filteredOrders.length)} من أصل{" "}
              {filteredOrders.length} طلب
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              <span className="px-2 font-bold text-foreground">
                {currentPage} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// 7. Cashier Performance Table
function CashierTable({ cashierStats, t }) {
  const sorted = [...cashierStats].sort((a, b) => b.totalSales - a.totalSales);
  const total = cashierStats.reduce((s, c) => s + c.totalSales, 0);

  return (
    <Card className="shadow-sm">
      <CardHeader className="flex flex-row items-center gap-2">
        <Users className="h-5 w-5 text-muted-foreground" />
        <div>
          <CardTitle className="text-lg">{t("dashboard.cashier_performance")}</CardTitle>
          <CardDescription>{t("dashboard.rank_desc")}</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">#</TableHead>
              <TableHead>اسم الموظف</TableHead>
              <TableHead className="text-center">الطلبات</TableHead>
              <TableHead className="text-right">إجمالي المبيعات</TableHead>
              <TableHead className="text-right">النسبة</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((c, i) => {
              const share =
                total > 0 ? ((c.totalSales / total) * 100).toFixed(1) : "0";
              return (
                <TableRow key={c.name}>
                  <TableCell className="text-lg">
                    {MEDALS[i] ?? i + 1}
                  </TableCell>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  <TableCell className="text-center">
                    <Badge variant="secondary">{c.visitors}</Badge>
                  </TableCell>
                  <TableCell className="text-right font-semibold text-chart-3">
                    {fmt(c.totalSales)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-2">
                      <div className="h-2 w-20 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-chart-2"
                          style={{ width: `${share}%` }}
                        />
                      </div>
                      <span className="text-xs text-muted-foreground w-10">
                        {share}%
                      </span>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

// Main Page Component
export default function DashboardPage() {
  const { loading } = useAuth();
  const { data, isError } = useDashboardStats();
  const { t, i18n } = useTranslation();

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center text-muted-foreground">
        جاري التحميل...
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-2 text-muted-foreground">
        <p className="text-lg font-medium">{t("dashboard.error_title")}</p>
        <p className="text-sm">
          {t("dashboard.error_desc")}
        </p>
      </div>
    );
  }

  const {
    summary,
    yearlyBreakdown,
    employeeStats = [],
    bestSellers = [],
    lowStockProducts = [],
    deliveryStats = {},
    deliveryBreakdown = [],
    allOrders = [],
  } = data;

  const empStats = employeeStats.length > 0 ? employeeStats : (data.cashierStats || []);
  const topEmployee =
    empStats.length > 0
      ? [...empStats].sort((a, b) => (b.totalSales || 0) - (a.totalSales || 0))[0]
      : null;

  return (
    <div
      className={`flex flex-col gap-6 p-6 ${
        i18n.language === "ar" ? "text-right" : "text-left"
      }`}
      dir={i18n.language === "ar" ? "rtl" : "ltr"}
    >
      <div>
        <h1 className="text-2xl font-black tracking-tight">{t("dashboard.title")}</h1>
        <p className="text-muted-foreground text-sm">
          {t("dashboard.subtitle", { year: new Date().getFullYear() })}
        </p>
      </div>

      {/* 1. Main KPI Summary Cards */}
      <SummaryCards summary={summary} topCashier={topEmployee} t={t} />

      {/* 2. Delivery Status Cards (تم التسليم، تسليم جزئي، مرتجع، تم تدويرها، رفض، قيد التوصيل) */}
      <DeliveryStatusCards deliveryStats={deliveryStats} />

      {/* 3. Charts Grid */}
      <div className="grid gap-6 grid-cols-1 md:grid-cols-2 lg:grid-cols-3">
        <div className="lg:col-span-1">
          <DeliveryPieChart deliveryBreakdown={deliveryBreakdown} />
        </div>
        <div className="lg:col-span-1">
          <YearlyBarChart yearlyBreakdown={yearlyBreakdown} t={t} />
        </div>
        <div className="lg:col-span-1">
          <CashierPieChart cashierStats={empStats} t={t} />
        </div>
      </div>

      {/* 4. Interactive Orders & Delivery Tracking Table */}
      <DeliveryOrdersTable orders={allOrders} />

      {/* 5. Best Sellers Table */}
      {bestSellers.length > 0 && (
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg">{t("dashboard.best_sellers")}</CardTitle>
            <CardDescription>{t("dashboard.best_sellers_desc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">#</TableHead>
                  <TableHead>المنتج</TableHead>
                  <TableHead className="text-right">الكمية المباعة</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bestSellers.slice(0, 10).map((product, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium">
                      {MEDALS[i] || i + 1}
                    </TableCell>
                    <TableCell className="font-medium">{product.name}</TableCell>
                    <TableCell className="text-right">
                      <Badge variant="secondary">{product.totalQty}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* 6. Low Stock Alerts */}
      {lowStockProducts.length > 0 && (
        <Card className="border-red-200 dark:border-red-900 shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg text-red-600 dark:text-red-400">
              {t("dashboard.low_stock")}
            </CardTitle>
            <CardDescription>
              {t("dashboard.low_stock_desc")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>المنتج</TableHead>
                  <TableHead>المقاس</TableHead>
                  <TableHead>اللون</TableHead>
                  <TableHead>الباركود</TableHead>
                  <TableHead className="text-right">المخزون المتبقي</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lowStockProducts.map((product) => (
                  <TableRow key={product.id}>
                    <TableCell className="font-medium">{product.name}</TableCell>
                    <TableCell>{product.size || "—"}</TableCell>
                    <TableCell>{product.color || "—"}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {product.barcode || "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Badge
                        variant="destructive"
                        className={
                          product.stock_quantity === 0
                            ? "bg-red-600"
                            : "bg-amber-500"
                        }
                      >
                        {product.stock_quantity}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* 7. Employee Performance */}
      <CashierTable cashierStats={empStats} t={t} />
    </div>
  );
}
