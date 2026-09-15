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

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { updateCategory } from "./productActions";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

const updateSchema = z.object({
  name: z.string().min(2, "اسم القسم يجب أن يكون حرفين على الأقل").max(50),
  slug: z.string().min(2, "الرابط اللطيف (Slug) يجب أن يكون حرفين على الأقل").max(50),
  description: z.string().optional(),
});

function generateSlug(text) {
  if (!text) return "";
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}\-_]/gu, "");
}

export default function UpdateCategory({ category, children, open: controlledOpen, setOpen: controlledSetOpen }) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = isControlled ? controlledSetOpen : setInternalOpen;
  const { t, i18n } = useTranslation();

  const form = useForm({
    resolver: zodResolver(updateSchema),
    defaultValues: {
      name: category?.name || "",
      slug: category?.slug || "",
      description: category?.description || "",
    },
  });

  useEffect(() => {
    if (open && category) {
      form.reset({
        name: category.name || "",
        slug: category.slug || "",
        description: category.description || "",
      });
    }
  }, [open, category, form]);

  const { isSubmitting } = form.formState;
  const queryClient = useQueryClient();

  const onSubmit = async (values) => {
    const { success, data, error } = await updateCategory(category.id, values);
    if (success && data && data.length > 0) {
      toast.success(t("forms.success_product_update") || "تم تعديل القسم بنجاح");
      setOpen(false);
      queryClient.invalidateQueries({ queryKey: ["categories"] });
    } else {
      toast.error(error || "فشل تعديل القسم");
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>

      <DialogContent className="sm:max-w-md" dir={i18n.language === "ar" ? "rtl" : "ltr"}>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <DialogHeader className={i18n.language === "ar" ? "text-right" : "text-left"}>
              <DialogTitle>{t("forms.edit_category") || "تعديل القسم"}</DialogTitle>
              <DialogDescription>
                قم بتعديل اسم القسم أو الرابط أو الوصف ثم احفظ التعديلات.
              </DialogDescription>
            </DialogHeader>

            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem className={i18n.language === "ar" ? "text-right" : "text-left"}>
                  <FormLabel>{t("forms.category_name") || "اسم القسم"}</FormLabel>
                  <FormControl>
                    <Input
                      dir={i18n.language === "ar" ? "rtl" : "ltr"}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="slug"
              render={({ field }) => (
                <FormItem className={i18n.language === "ar" ? "text-right" : "text-left"}>
                  <FormLabel>الرابط اللطيف (Slug)</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      dir="ltr"
                      className={i18n.language === "ar" ? "text-right" : "text-left"}
                    />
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
                  <FormLabel>{t("forms.desc") || "الوصف"}</FormLabel>
                  <FormControl>
                    <Textarea
                      {...field}
                      rows={3}
                      dir={i18n.language === "ar" ? "rtl" : "ltr"}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <DialogFooter className={`flex gap-2 ${i18n.language === "ar" ? "justify-start rtl:flex-row-reverse" : "justify-end"}`}>
              <DialogClose asChild>
                <Button variant="outline" disabled={isSubmitting} type="button">
                  {t("common.cancel") || "إلغاء"}
                </Button>
              </DialogClose>
              <Button type="submit" disabled={isSubmitting} className="font-bold">
                {isSubmitting ? (
                  <>
                    <Spinner className="mr-2" />
                    {t("common.loading") || "جاري الحفظ..."}
                  </>
                ) : (
                  t("common.save") || "حفظ التعديلات"
                )}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
