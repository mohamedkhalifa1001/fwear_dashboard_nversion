import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { useState, useEffect } from "react";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { ImageUpload } from "@/components/shared/ImageUpload";
import { Plus, Trash2, Palette, Ruler, Edit } from "lucide-react";

import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { updateProduct } from "./productActions";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

const STANDARD_SIZES = ["S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL", "Free Size"];

const productSchema = z.object({
  name: z.string().min(2, "اسم المنتج مطلوب").max(100),
  description: z.string().optional(),
  price: z.coerce.number().positive("السعر يجب أن يكون رقماً موجباً"),
  barcode: z.string().optional(),
  image: z.any().optional(),
  variants: z
    .array(
      z.object({
        color: z.string().min(1, "اسم اللون مطلوب"),
        sizes: z
          .array(
            z.object({
              id: z.any().optional(),
              size: z.string().min(1, "المقاس مطلوب"),
              quantity: z.coerce.number().int().nonnegative(),
              barcode: z.string().optional(),
            })
          )
          .min(1, "يرجى تحديد مقاس واحد على الأقل لهذا اللون"),
      })
    )
    .min(1, "يرجى إضافة لون واحد على الأقل مع مقاساته"),
});

// Helper to group flat DB variants by color
function buildInitialVariants(rawVariants = []) {
  if (!rawVariants || rawVariants.length === 0) {
    return [
      {
        color: "افتراضي",
        sizes: [{ size: "XL", quantity: 10 }],
      },
    ];
  }

  const colorMap = {};
  rawVariants.forEach((v) => {
    const col = v.color || "افتراضي";
    if (!colorMap[col]) {
      colorMap[col] = [];
    }
    colorMap[col].push({
      id: v.id,
      size: v.size || "XL",
      quantity: Number(v.stock_quantity) || 0,
      barcode: v.barcode || "",
    });
  });

  return Object.entries(colorMap).map(([color, sizes]) => ({
    color,
    sizes,
  }));
}

export default function EditProduct({ product }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [customSizeInputs, setCustomSizeInputs] = useState({});

  const form = useForm({
    resolver: zodResolver(productSchema),
    defaultValues: {
      name: product?.name || "",
      price: product?.price || 0,
      description: product?.description || "",
      barcode: product?.barcode || "",
      image: null,
      variants: buildInitialVariants(product?.product_variants),
    },
  });

  useEffect(() => {
    if (open && product) {
      form.reset({
        name: product.name || "",
        price: product.price || 0,
        description: product.description || "",
        barcode: product.barcode || "",
        image: null,
        variants: buildInitialVariants(product.product_variants),
      });
    }
  }, [open, product, form]);

  const { fields: colorFields, append: appendColor, remove: removeColor } = useFieldArray({
    control: form.control,
    name: "variants",
  });

  const { isSubmitting } = form.formState;

  const handleAddColor = () => {
    appendColor({
      color: "",
      sizes: [
        { size: "S", quantity: 5 },
        { size: "M", quantity: 8 },
        { size: "L", quantity: 10 },
        { size: "XL", quantity: 10 },
      ],
    });
  };

  const handleSizeToggle = (colorIdx, size) => {
    const currentVariants = form.getValues(`variants.${colorIdx}.sizes`) || [];
    const existsIdx = currentVariants.findIndex((s) => s.size === size);

    if (existsIdx >= 0) {
      const updated = currentVariants.filter((_, idx) => idx !== existsIdx);
      form.setValue(`variants.${colorIdx}.sizes`, updated, { shouldValidate: true });
    } else {
      const updated = [...currentVariants, { size, quantity: 10 }];
      form.setValue(`variants.${colorIdx}.sizes`, updated, { shouldValidate: true });
    }
  };

  const handleAddCustomSize = (colorIdx) => {
    const customSize = (customSizeInputs[colorIdx] || "").trim();
    if (!customSize) return;

    const currentVariants = form.getValues(`variants.${colorIdx}.sizes`) || [];
    if (!currentVariants.some((s) => s.size === customSize)) {
      form.setValue(`variants.${colorIdx}.sizes`, [...currentVariants, { size: customSize, quantity: 10 }], {
        shouldValidate: true,
      });
    }
    setCustomSizeInputs((prev) => ({ ...prev, [colorIdx]: "" }));
  };

  const onSubmit = async (values) => {
    const { success, error } = await updateProduct(
      product.id,
      {
        ...values,
        currentImageUrl: product.image_url,
      },
      product.product_variants || []
    );

    if (success) {
      toast.success(t("forms.success_product_update") || "تم تعديل المنتج بنجاح");
      setOpen(false);
      queryClient.invalidateQueries({ queryKey: ["products"] });
    } else {
      console.error("Update product failed:", error);
      toast.error(error || t("forms.fail_product_update"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="px-4 gap-1.5" size="sm" variant="outline">
          <Edit className="w-3.5 h-3.5" />
          {t("common.edit") || "تعديل"}
        </Button>
      </DialogTrigger>

      <DialogContent
        className="sm:max-w-3xl max-h-[92vh] flex flex-col"
        dir={i18n.language === "ar" ? "rtl" : "ltr"}
      >
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 flex flex-col overflow-hidden">
            <DialogHeader className={i18n.language === "ar" ? "text-right" : "text-left"}>
              <DialogTitle className="text-xl font-bold flex items-center gap-2">
                <Edit className="w-5 h-5 text-primary" />
                {t("forms.edit_product") || "تعديل المنتج والمتغيرات"}
              </DialogTitle>
              <DialogDescription>
                عدل تفاصيل المنتج والألوان والمقاسات وكميات المخزون.
              </DialogDescription>
            </DialogHeader>

            <div className="overflow-y-auto flex-1 max-h-[62vh] pr-2 rtl:pr-0 rtl:pl-2">
              <div className="space-y-5 px-1 py-1 pb-4">
                {/* Top Section: Image & Main Info */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {/* Left Column (Image) */}
                  <FormField
                    control={form.control}
                    name="image"
                    render={({ field }) => (
                      <FormItem className={`flex flex-col h-full ${i18n.language === "ar" ? "text-right items-end" : "text-left items-start"}`}>
                        <FormLabel>{t("forms.product_image") || "صورة المنتج"}</FormLabel>
                        <FormControl>
                          <div className="w-full h-full min-h-[180px] border flex items-center justify-center rounded-lg bg-muted/30 overflow-hidden">
                            <ImageUpload
                              value={field.value || product.image_url}
                              onChange={field.onChange}
                            />
                          </div>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {/* Right Column (Form Fields) */}
                  <div className="space-y-3">
                    <FormField
                      control={form.control}
                      name="name"
                      render={({ field }) => (
                        <FormItem className={i18n.language === "ar" ? "text-right items-end" : "text-left items-start"}>
                          <FormLabel>{t("forms.product_name") || "اسم المنتج"}</FormLabel>
                          <FormControl>
                            <Input dir={i18n.language === "ar" ? "rtl" : "ltr"} {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <div className="grid grid-cols-2 gap-3">
                      <FormField
                        control={form.control}
                        name="price"
                        render={({ field }) => (
                          <FormItem className={i18n.language === "ar" ? "text-right" : "text-left"}>
                            <FormLabel>{t("forms.price_egp") || "السعر (ج.م)"}</FormLabel>
                            <FormControl>
                              <Input dir="ltr" className={i18n.language === "ar" ? "text-right" : "text-left"} type="number" {...field} />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="barcode"
                        render={({ field }) => (
                          <FormItem className={i18n.language === "ar" ? "text-right items-end" : "text-left items-start"}>
                            <FormLabel>{t("forms.barcode") || "الباركود"}</FormLabel>
                            <FormControl>
                              <Input dir="ltr" className={i18n.language === "ar" ? "text-right" : "text-left"} placeholder="تلقائي" {...field} />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>

                    <FormField
                      control={form.control}
                      name="description"
                      render={({ field }) => (
                        <FormItem className={i18n.language === "ar" ? "text-right" : "text-left"}>
                          <FormLabel>{t("forms.description") || "الوصف"}</FormLabel>
                          <FormControl>
                            <Textarea
                              className="min-h-[60px]"
                              dir={i18n.language === "ar" ? "rtl" : "ltr"}
                              rows={2}
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                </div>

                {/* Colors & Variants Hierarchical Section */}
                <div className="space-y-4 border-t pt-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-base flex items-center gap-2">
                        <Palette className="w-4 h-4 text-primary" /> الألوان والمقاسات (Variants)
                      </h3>
                      <p className="text-xs text-muted-foreground">تحكم في ألوان ومقاسات ومخزون المنتج</p>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={handleAddColor} className="gap-1 border-primary text-primary hover:bg-primary/10">
                      <Plus className="w-4 h-4" /> إضافة لون جديد
                    </Button>
                  </div>

                  {colorFields.map((colorField, colorIdx) => {
                    const selectedSizes = form.watch(`variants.${colorIdx}.sizes`) || [];
                    const selectedSizeNames = selectedSizes.map((s) => s.size);
                    const allAvailableSizes = Array.from(new Set([...STANDARD_SIZES, ...selectedSizeNames]));

                    return (
                      <div key={colorField.id} className="bg-slate-50 dark:bg-slate-900 border p-4 rounded-xl space-y-4 relative">
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex-1 max-w-xs">
                            <FormField
                              control={form.control}
                              name={`variants.${colorIdx}.color`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel className="text-xs font-bold">اسم اللون</FormLabel>
                                  <FormControl>
                                    <Input placeholder="مثال: أسود، بيج، أبيض" {...field} />
                                  </FormControl>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />
                          </div>

                          {colorFields.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 mt-5"
                              onClick={() => removeColor(colorIdx)}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          )}
                        </div>

                        {/* Sizes Selection Grid */}
                        <div>
                          <FormLabel className="text-xs text-muted-foreground font-semibold flex items-center gap-1 mb-2">
                            <Ruler className="w-3 h-3" /> المقاسات وكميات المخزون:
                          </FormLabel>

                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                            {allAvailableSizes.map((sz) => {
                              const sizeIndex = selectedSizes.findIndex((s) => s.size === sz);
                              const isSelected = sizeIndex >= 0;

                              return (
                                <div
                                  key={sz}
                                  className={`flex items-center justify-between gap-2 p-2 rounded-lg border transition-colors ${
                                    isSelected
                                      ? "bg-white dark:bg-slate-800 border-primary/50 shadow-sm"
                                      : "bg-transparent border-slate-200 dark:border-slate-800 opacity-60"
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <input
                                      type="checkbox"
                                      className="w-4 h-4 cursor-pointer"
                                      checked={isSelected}
                                      onChange={() => handleSizeToggle(colorIdx, sz)}
                                      id={`edit-check-${colorIdx}-${sz}`}
                                    />
                                    <label htmlFor={`edit-check-${colorIdx}-${sz}`} className="font-bold cursor-pointer text-xs truncate">
                                      {sz}
                                    </label>
                                  </div>

                                  {isSelected && (
                                    <div className="w-16">
                                      <FormField
                                        control={form.control}
                                        name={`variants.${colorIdx}.sizes.${sizeIndex}.quantity`}
                                        render={({ field }) => (
                                          <FormItem>
                                            <FormControl>
                                              <Input
                                                type="number"
                                                min="0"
                                                className="h-7 text-xs font-bold text-center px-1"
                                                {...field}
                                              />
                                            </FormControl>
                                          </FormItem>
                                        )}
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {/* Add Custom Size */}
                          <div className="flex items-center gap-2 mt-3 pt-2 border-t border-dashed">
                            <Input
                              placeholder="أضف مقاس مخصص"
                              className="h-8 text-xs max-w-xs"
                              value={customSizeInputs[colorIdx] || ""}
                              onChange={(e) =>
                                setCustomSizeInputs((prev) => ({
                                  ...prev,
                                  [colorIdx]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleAddCustomSize(colorIdx);
                                }
                              }}
                            />
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              className="h-8 text-xs gap-1"
                              onClick={() => handleAddCustomSize(colorIdx)}
                            >
                              <Plus className="w-3.5 h-3.5" /> إضافة مقاس
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <DialogFooter className={`mt-3 pt-3 border-t w-full flex gap-2 shrink-0 ${i18n.language === "ar" ? "justify-start rtl:flex-row-reverse" : "justify-end"}`}>
              <DialogClose asChild>
                <Button variant="outline" disabled={isSubmitting} type="button">
                  {t("common.cancel") || "إلغاء"}
                </Button>
              </DialogClose>
              <Button type="submit" disabled={isSubmitting} className="font-bold">
                {isSubmitting ? <Spinner className="mr-2" /> : t("common.save") || "حفظ التعديلات"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
