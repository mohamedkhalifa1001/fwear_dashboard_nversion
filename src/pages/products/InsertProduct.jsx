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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { ImageUpload } from "@/components/shared/ImageUpload";
import { Plus, Trash2, Palette, Ruler, PackagePlus } from "lucide-react";

import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { insertProduct } from "./productActions";

import { useAuth } from "@/hooks/useAuth";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useCategories } from "@/hooks/useProductsQuery";

const STANDARD_SIZES = ["S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL", "Free Size"];

const productSchema = z.object({
  name: z.string().min(2, "اسم المنتج مطلوب").max(100),
  description: z.string().optional(),
  price: z.coerce.number().positive("السعر يجب أن يكون رقماً موجباً"),
  category_id: z.string().min(1, "يرجى اختيار القسم"),
  barcode: z.string().optional(),
  image: z.any().optional(),
  variants: z
    .array(
      z.object({
        color: z.string().min(1, "اسم اللون مطلوب"),
        sizes: z
          .array(
            z.object({
              size: z.string().min(1, "المقاس مطلوب"),
              quantity: z.coerce.number().int().nonnegative("الكمية يجب أن تكون 0 أو أكثر"),
              barcode: z.string().optional(),
            })
          )
          .min(1, "يرجى تحديد مقاس واحد على الأقل لهذا اللون"),
      })
    )
    .min(1, "يرجى إضافة لون واحد على الأقل مع مقاساته"),
});

export default function InsertProduct({ children, categoryId, open: controlledOpen, setOpen: controlledSetOpen }) {
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { data: categories = [] } = useCategories();

  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = isControlled ? controlledSetOpen : setInternalOpen;

  const [customSizeInputs, setCustomSizeInputs] = useState({});

  const form = useForm({
    resolver: zodResolver(productSchema),
    defaultValues: {
      name: "",
      price: 0,
      category_id: categoryId || (categories[0]?.id ? String(categories[0].id) : ""),
      description: "",
      barcode: "",
      image: null,
      variants: [
        {
          color: "أسود",
          sizes: [
            { size: "S", quantity: 5 },
            { size: "M", quantity: 8 },
            { size: "L", quantity: 10 },
            { size: "XL", quantity: 10 },
          ],
        },
      ],
    },
  });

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
    const targetCategoryId = values.category_id || categoryId;
    const { success, error } = await insertProduct(
      user?.id,
      targetCategoryId,
      values
    );

    if (success) {
      toast.success(t("forms.success_product_add") || "تم إضافة المنتج بنجاح");
      setOpen(false);
      form.reset();
      queryClient.invalidateQueries({ queryKey: ["products"] });
    } else {
      console.error("Insert product failed:", error);
      toast.error(error || t("forms.fail_product_add"));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(val) => {
        if (!val) form.reset();
        setOpen(val);
      }}
    >
      {children ? (
        <DialogTrigger asChild>{children}</DialogTrigger>
      ) : (
        <DialogTrigger asChild>
          <Button className="gap-2 font-bold shadow-md">
            <PackagePlus className="w-5 h-5" />
            <span>{t("forms.add_product") || "إضافة منتج جديد"}</span>
          </Button>
        </DialogTrigger>
      )}

      <DialogContent
        className="sm:max-w-3xl max-h-[92vh] flex flex-col"
        dir={i18n.language === "ar" ? "rtl" : "ltr"}
      >
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 flex flex-col overflow-hidden">
            <DialogHeader className={i18n.language === "ar" ? "text-right" : "text-left"}>
              <DialogTitle className="text-xl font-bold flex items-center gap-2">
                <PackagePlus className="w-5 h-5 text-primary" />
                {t("forms.add_product") || "إضافة منتج جديد"}
              </DialogTitle>
              <DialogDescription>
                أضف بيانات المنتج الأساسية، ثم حدد الألوان والمقاسات والكميات المتوفرة لكل مقاس.
              </DialogDescription>
            </DialogHeader>

            <div className="overflow-y-auto flex-1 max-h-[62vh] pr-2 rtl:pr-0 rtl:pl-2">
              <div className="space-y-5 px-1 py-1 pb-4">
                {/* Top Section: Image & Main Info */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {/* Image Column */}
                  <FormField
                    control={form.control}
                    name="image"
                    render={({ field }) => (
                      <FormItem className={`flex flex-col h-full ${i18n.language === "ar" ? "text-right items-end" : "text-left items-start"}`}>
                        <FormLabel>{t("forms.product_image") || "صورة المنتج"}</FormLabel>
                        <FormControl>
                          <div className="w-full h-full min-h-[180px] border flex items-center justify-center rounded-lg bg-muted/30 overflow-hidden">
                            <ImageUpload value={field.value} onChange={field.onChange} />
                          </div>
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {/* Form Fields Column */}
                  <div className="space-y-3">
                    <FormField
                      control={form.control}
                      name="name"
                      render={({ field }) => (
                        <FormItem className={i18n.language === "ar" ? "text-right items-end" : "text-left items-start"}>
                          <FormLabel>{t("forms.product_name") || "اسم المنتج"}</FormLabel>
                          <FormControl>
                            <Input dir={i18n.language === "ar" ? "rtl" : "ltr"} placeholder="مثال: ترنج كاجوال" {...field} />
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
                        name="category_id"
                        render={({ field }) => (
                          <FormItem className={i18n.language === "ar" ? "text-right" : "text-left"}>
                            <FormLabel>{t("products.category") || "القسم"}</FormLabel>
                            <Select onValueChange={field.onChange} defaultValue={field.value || String(categories[0]?.id || "")}>
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue placeholder="اختر القسم" />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {categories.map((cat) => (
                                  <SelectItem key={cat.id} value={String(cat.id)}>
                                    {cat.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>

                    <FormField
                      control={form.control}
                      name="barcode"
                      render={({ field }) => (
                        <FormItem className={i18n.language === "ar" ? "text-right items-end" : "text-left items-start"}>
                          <FormLabel>{t("forms.barcode") || "الباركود (اختياري)"}</FormLabel>
                          <FormControl>
                            <Input dir="ltr" className={i18n.language === "ar" ? "text-right" : "text-left"} placeholder="تلقائي" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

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
                              placeholder={t("forms.description_ph") || "وصف للمنتج..."}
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
                        <Palette className="w-4 h-4 text-primary" /> الألوان والمقاسات والكميات (Variants)
                      </h3>
                      <p className="text-xs text-muted-foreground">أضف الألوان والمقاسات وكمية المخزون لكل مقاس</p>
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
                                    <Input placeholder="مثال: أسود، بيج، أبيض، كحلي" {...field} />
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

                        {/* Sizes Selection Grid under this color */}
                        <div>
                          <FormLabel className="text-xs text-muted-foreground font-semibold flex items-center gap-1 mb-2">
                            <Ruler className="w-3 h-3" /> اختر المقاسات وحدد كمية المخزون:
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
                                      id={`check-${colorIdx}-${sz}`}
                                    />
                                    <label htmlFor={`check-${colorIdx}-${sz}`} className="font-bold cursor-pointer text-xs truncate">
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

                          {/* Add Custom Size Input */}
                          <div className="flex items-center gap-2 mt-3 pt-2 border-t border-dashed">
                            <Input
                              placeholder="أضف مقاس مخصص (مثال: 32 أو 40 أو مقاس خاص)"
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
                {isSubmitting ? <Spinner className="mr-2" /> : t("forms.add_product") || "حفظ المنتج والمتغيرات"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
