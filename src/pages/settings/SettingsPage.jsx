import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useShippingRates, getShippingRatesQueryKey } from "@/hooks/useShippingRatesQuery";
import { useOffers, getOffersQueryKey } from "@/hooks/useOffersQuery";
import { useCategories } from "@/hooks/useProductsQuery";
import { saveOffersConfigToDb, DEFAULT_OFFERS_CONFIG } from "@/lib/offers";
import { supabase } from "@/lib/supabase";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Settings, Save, Truck, DollarSign, ShieldAlert, Tag, Plus, Trash2, Layers } from "lucide-react";

const ZONE_LABELS = {
  cairo: "القاهرة والجيزة",
  delta: "الدلتا والقناة",
  upper_egypt: "الصعيد والحدود",
};

export default function SettingsPage() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { data: dbRates = [], isLoading: isLoadingRates, isError } = useShippingRates();
  const { data: dbOffersConfig, isLoading: isLoadingOffers } = useOffers();
  const { data: categories = [], isLoading: isLoadingCategories } = useCategories();

  const [ratesForm, setRatesForm] = useState([
    { zone: "cairo", zone_name_ar: "القاهرة والجيزة", shipping_price: 60, rejection_fee: 30 },
    { zone: "delta", zone_name_ar: "الدلتا والقناة", shipping_price: 65, rejection_fee: 35 },
    { zone: "upper_egypt", zone_name_ar: "الصعيد والحدود", shipping_price: 85, rejection_fee: 40 },
  ]);

  const [offersForm, setOffersForm] = useState(DEFAULT_OFFERS_CONFIG);
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (dbRates && dbRates.length > 0) {
      // Map DB rates over default structure
      const updated = ratesForm.map((defaultRate) => {
        const found = dbRates.find((r) => r.zone === defaultRate.zone);
        if (found) {
          return {
            ...defaultRate,
            shipping_price: Number(found.shipping_price ?? defaultRate.shipping_price),
            rejection_fee: Number(found.rejection_fee ?? defaultRate.rejection_fee),
          };
        }
        return defaultRate;
      });
      setRatesForm(updated);
    }
  }, [dbRates]);

  useEffect(() => {
    if (dbOffersConfig) {
      setOffersForm({
        enabled: dbOffersConfig.enabled ?? true,
        tiers: Array.isArray(dbOffersConfig.tiers) ? dbOffersConfig.tiers : DEFAULT_OFFERS_CONFIG.tiers,
        categoryOffers: dbOffersConfig.categoryOffers && typeof dbOffersConfig.categoryOffers === "object" ? dbOffersConfig.categoryOffers : {},
      });
    }
  }, [dbOffersConfig]);

  const handleChange = (zone, field, val) => {
    const num = Math.max(0, Number(val) || 0);
    setRatesForm((prev) =>
      prev.map((item) => (item.zone === zone ? { ...item, [field]: num } : item))
    );
  };

  const handleToggleOffers = (checked) => {
    setOffersForm((prev) => ({ ...prev, enabled: checked }));
  };

  const isAll = selectedCategory === "all";
  const currentCategoryOffer = !isAll ? offersForm.categoryOffers?.[selectedCategory] || { useCustom: false, tiers: [] } : null;
  const currentTiers = isAll ? offersForm.tiers : (currentCategoryOffer?.tiers || []);

  const handleToggleCategoryCustom = (checked) => {
    setOffersForm((prev) => ({
      ...prev,
      categoryOffers: {
        ...(prev.categoryOffers || {}),
        [selectedCategory]: {
          useCustom: checked,
          tiers: (prev.categoryOffers?.[selectedCategory]?.tiers?.length ?? 0) > 0
            ? prev.categoryOffers[selectedCategory].tiers
            : prev.tiers.map((t) => ({ ...t, id: `tier-${Date.now()}-${Math.random().toString(36).substr(2, 5)}` })),
        },
      },
    }));
  };

  const handleTierChange = (index, field, value) => {
    const val = field === "minQuantity" || field === "discount" ? Math.max(0, Number(value) || 0) : value;

    if (isAll) {
      setOffersForm((prev) => {
        const newTiers = [...prev.tiers];
        newTiers[index] = { ...newTiers[index], [field]: val };
        return { ...prev, tiers: newTiers };
      });
    } else {
      setOffersForm((prev) => {
        const catConfig = prev.categoryOffers?.[selectedCategory] || { useCustom: true, tiers: [] };
        const newTiers = [...(catConfig.tiers || [])];
        newTiers[index] = { ...newTiers[index], [field]: val };
        return {
          ...prev,
          categoryOffers: {
            ...(prev.categoryOffers || {}),
            [selectedCategory]: {
              ...catConfig,
              useCustom: true,
              tiers: newTiers,
            },
          },
        };
      });
    }
  };

  const handleAddTier = () => {
    const nextMinQty = currentTiers.length > 0 ? Math.max(...currentTiers.map((t) => Number(t.minQuantity) || 0)) + 1 : 2;
    const newTier = {
      id: `tier-${Date.now()}`,
      minQuantity: nextMinQty,
      discount: 100,
      label: `عرض ${nextMinQty} قطع`,
    };

    if (isAll) {
      setOffersForm((prev) => ({
        ...prev,
        tiers: [...prev.tiers, newTier],
      }));
    } else {
      setOffersForm((prev) => {
        const catConfig = prev.categoryOffers?.[selectedCategory] || { useCustom: true, tiers: [] };
        return {
          ...prev,
          categoryOffers: {
            ...(prev.categoryOffers || {}),
            [selectedCategory]: {
              ...catConfig,
              useCustom: true,
              tiers: [...(catConfig.tiers || []), newTier],
            },
          },
        };
      });
    }
  };

  const handleRemoveTier = (index) => {
    if (isAll) {
      setOffersForm((prev) => ({
        ...prev,
        tiers: prev.tiers.filter((_, i) => i !== index),
      }));
    } else {
      setOffersForm((prev) => {
        const catConfig = prev.categoryOffers?.[selectedCategory] || { useCustom: true, tiers: [] };
        return {
          ...prev,
          categoryOffers: {
            ...(prev.categoryOffers || {}),
            [selectedCategory]: {
              ...catConfig,
              tiers: (catConfig.tiers || []).filter((_, i) => i !== index),
            },
          },
        };
      });
    }
  };

  const handleSave = async () => {
    setIsSubmitting(true);
    try {
      // 1. Save shipping rates
      for (const item of ratesForm) {
        const { error } = await supabase
          .from("shipping_rates")
          .upsert(
            {
              zone: item.zone,
              zone_name_ar: ZONE_LABELS[item.zone] || item.zone_name_ar,
              shipping_price: item.shipping_price,
              rejection_fee: item.rejection_fee,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "zone" }
          );

        if (error) throw error;
      }

      // 2. Save quantity offers configuration
      await saveOffersConfigToDb(offersForm);

      toast.success(t("settings.save_success") || "تم حفظ جميع الإعدادات بنجاح");
      queryClient.invalidateQueries({ queryKey: getShippingRatesQueryKey() });
      queryClient.invalidateQueries({ queryKey: getOffersQueryKey() });
    } catch (err) {
      console.error("Error saving settings:", err);
      toast.error(t("settings.save_error") || "حدث خطأ أثناء حفظ الإعدادات: " + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isLoading = isLoadingRates || isLoadingOffers;

  if (isLoading) {
    return (
      <div className="p-8 flex justify-center items-center min-h-[400px]">
        <Spinner />
      </div>
    );
  }

  return (
    <div
      className="p-6 max-w-5xl mx-auto space-y-6 animate-in fade-in duration-300"
      dir={i18n.language === "ar" ? "rtl" : "ltr"}
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Settings className="w-7 h-7 text-primary" />
            {t("settings.title") || "إعدادات النظام والشحن"}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {t("settings.subtitle") || "إدارة أسعار الشحن ورسوم الرفض لكل منطقة جغرافيّة"}
          </p>
        </div>
        <Button onClick={handleSave} disabled={isSubmitting} className="gap-2">
          {isSubmitting ? <Spinner /> : <Save className="w-4 h-4" />}
          {t("common.save_changes") || "حفظ التغييرات"}
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl flex items-center gap-2">
            <Truck className="w-5 h-5 text-primary" />
            {t("settings.shipping_rates_title") || "أسعار الشحن ورسوم الرفض (حسب المنطقة)"}
          </CardTitle>
          <CardDescription>
            يتم تطبيق هذه الأسعار تلقائياً عند إنشاء الأوردرات وحساب الشحنات والمرتجعات.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow>
                <TableHead className="font-bold">{t("settings.zone") || "المنطقة"}</TableHead>
                <TableHead className="font-bold">{t("settings.governorates") || "المحافظات المشمولة"}</TableHead>
                <TableHead className="font-bold text-center">{t("settings.shipping_price") || "سعر الشحن (ج.م)"}</TableHead>
                <TableHead className="font-bold text-center">{t("settings.rejection_fee") || "رسوم الرفض (ج.م)"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ratesForm.map((row) => {
                let govsHint = "";
                if (row.zone === "cairo") govsHint = "القاهرة، الجيزة، القليوبية";
                else if (row.zone === "delta") govsHint = "الإسكندرية، الدقهلية، الشرقية، الغربية، المنوفية، البحيرة، كفر الشيخ، دمياط، القناة، بني سويف، الفيوم";
                else if (row.zone === "upper_egypt") govsHint = "المنيا، أسيوط، سوهاج، قنا، الأقصر، أسوان، البحر الأحمر، الوادي الجديد، مطروح، سيناء";

                return (
                  <TableRow key={row.zone}>
                    <TableCell className="font-bold text-base">
                      {ZONE_LABELS[row.zone] || row.zone_name_ar}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground max-w-xs whitespace-normal leading-relaxed">
                      {govsHint}
                    </TableCell>
                    <TableCell className="text-center w-40">
                      <div className="flex items-center gap-2 justify-center">
                        <Input
                          type="number"
                          min="0"
                          value={row.shipping_price}
                          onChange={(e) => handleChange(row.zone, "shipping_price", e.target.value)}
                          className="w-24 text-center font-bold"
                          dir="ltr"
                        />
                        <span className="text-xs text-muted-foreground font-semibold">EGP</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-center w-40">
                      <div className="flex items-center gap-2 justify-center">
                        <Input
                          type="number"
                          min="0"
                          value={row.rejection_fee}
                          onChange={(e) => handleChange(row.zone, "rejection_fee", e.target.value)}
                          className="w-24 text-center font-bold text-rose-600"
                          dir="ltr"
                        />
                        <span className="text-xs text-muted-foreground font-semibold">EGP</span>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Dynamic Quantity Offers Card */}
      <Card className="border-emerald-200 dark:border-emerald-800 shadow-sm">
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <CardTitle className="text-xl flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-bold">
                <Tag className="w-5 h-5" />
                عروض وخصومات الكميات (Quantity Offers)
              </CardTitle>
              <CardDescription className="mt-1 text-sm">
                تحديد خصومات ترويجية تلقائية عند شراء عدد معين من القطع في الأوردر (مثال: عند طلب قطعتين يتعمله خصم 100).
              </CardDescription>
            </div>
            <div className="flex items-center gap-3 bg-muted/60 px-4 py-2 rounded-lg border">
              <span className="text-sm font-bold">
                {offersForm.enabled ? "العروض مفعلة" : "العروض معطلة"}
              </span>
              <Switch
                checked={offersForm.enabled}
                onCheckedChange={handleToggleOffers}
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* Category selection row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-muted/40 p-3.5 rounded-xl border">
            <div className="flex items-center gap-2">
              <Layers className="w-5 h-5 text-emerald-600" />
              <span className="font-bold text-sm">تطبيق وإدارة العرض على:</span>
            </div>
            <div className="flex items-center gap-3">
              <Select value={selectedCategory} onValueChange={setSelectedCategory}>
                <SelectTrigger className="w-[260px] font-bold bg-white dark:bg-zinc-900">
                  <SelectValue placeholder="اختر القسم أو كل المنتجات" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="font-bold">
                    🌟 كل المنتجات (العرض العام الافتراضي)
                  </SelectItem>
                  {categories.map((cat) => {
                    const hasCustom = offersForm.categoryOffers?.[cat.id]?.useCustom;
                    return (
                      <SelectItem key={cat.id} value={String(cat.id)} className="font-medium">
                        {cat.name} {hasCustom ? "⚡ (عرض مخصص)" : ""}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* If a specific category is selected, show toggle to customize */}
          {!isAll && (
            <div className="flex items-center justify-between p-3.5 bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 rounded-lg">
              <div>
                <p className="font-bold text-sm text-emerald-900 dark:text-emerald-300">
                  تخصيص عروض وخصومات خاصة بقسم: {categories.find((c) => String(c.id) === String(selectedCategory))?.name || "هذا القسم"}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  عند تفعيل هذا الخيار، سيتم تطبيق الشرائح المحددة بالأسفل فقط على منتجات هذا القسم بدلاً من العرض العام.
                </p>
              </div>
              <Switch
                checked={currentCategoryOffer?.useCustom || false}
                onCheckedChange={handleToggleCategoryCustom}
              />
            </div>
          )}

          {/* Tiers Table */}
          {!isAll && !currentCategoryOffer?.useCustom ? (
            <div className="text-center p-8 border-2 border-dashed rounded-lg text-muted-foreground text-sm bg-muted/20 space-y-2">
              <p className="font-semibold text-foreground">
                هذا القسم يتبع حالياً «العرض العام الافتراضي لكل المنتجات».
              </p>
              <p className="text-xs text-muted-foreground">
                لتخصيص عروض وخصومات كميات مختلفة خاصة بهذا القسم فقط، قم بتفعيل مفتاح التخصيص أعلاه.
              </p>
            </div>
          ) : currentTiers.length === 0 ? (
            <div className="text-center p-6 border-2 border-dashed rounded-lg text-muted-foreground text-sm">
              لا توجد شرائح خصم مضافة حالياً. اضغط على زر إضافة شريحة بالأسفل لإضافة عرض جديد.
            </div>
          ) : (
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow>
                  <TableHead className="font-bold text-center w-40">الحد الأدنى للقطع</TableHead>
                  <TableHead className="font-bold text-center w-40">قيمة الخصم</TableHead>
                  <TableHead className="font-bold">اسم / وصف العرض الترويجي</TableHead>
                  <TableHead className="w-20 text-center">إجراء</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {currentTiers.map((tier, idx) => (
                  <TableRow key={tier.id || idx}>
                    <TableCell className="text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <Input
                          type="number"
                          min="1"
                          value={tier.minQuantity}
                          onChange={(e) => handleTierChange(idx, "minQuantity", e.target.value)}
                          className="w-20 text-center font-bold font-mono"
                        />
                        <span className="text-xs text-muted-foreground font-semibold">قطع</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <Input
                          type="number"
                          min="0"
                          value={tier.discount}
                          onChange={(e) => handleTierChange(idx, "discount", e.target.value)}
                          className="w-24 text-center font-bold font-mono text-emerald-600 dark:text-emerald-400"
                        />
                      </div>
                    </TableCell>
                    <TableCell>
                      <Input
                        type="text"
                        value={tier.label || ""}
                        placeholder={`عرض ${tier.minQuantity} قطع`}
                        onChange={(e) => handleTierChange(idx, "label", e.target.value)}
                        className="max-w-md"
                      />
                    </TableCell>
                    <TableCell className="text-center">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => handleRemoveTier(idx)}
                        className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 h-8 w-8"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {(isAll || currentCategoryOffer?.useCustom) && (
            <div className="pt-2 flex justify-start">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddTier}
                className="gap-2 border-emerald-500 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50"
              >
                <Plus className="w-4 h-4" /> إضافة شريحة عرض جديدة
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
