import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { toast } from "sonner";

import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { useState } from "react";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { insertCategory } from "./productActions";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

const insertSchema = z.object({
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

export default function AddCategory({ owner_id }) {
  const [userManuallyEditedSlug, setUserManuallyEditedSlug] = useState(false);

  const form = useForm({
    resolver: zodResolver(insertSchema),
    defaultValues: {
      name: "",
      slug: "",
      description: "",
    },
  });

  const { isSubmitting } = form.formState;
  const queryClient = useQueryClient();
  const { t, i18n } = useTranslation();

  const onSubmit = async (values) => {
    const { success, data, error } = await insertCategory(owner_id, values);
    if (success && data && data.length > 0) {
      toast.success(t("forms.success_product") || "تم إنشاء القسم بنجاح");
      form.reset();
      setUserManuallyEditedSlug(false);
      queryClient.invalidateQueries({ queryKey: ["categories"] });
    } else {
      toast.error(error || t("forms.fail_product") || "فشل إنشاء القسم");
    }
  };

  const handleNameChange = (e) => {
    const value = e.target.value;
    form.setValue("name", value, { shouldValidate: true });

    // Auto-generate slug only if user hasn't typed a custom slug manually
    if (!userManuallyEditedSlug) {
      const generated = generateSlug(value);
      form.setValue("slug", generated, { shouldValidate: !!generated });
    }
  };

  return (
    <Card className="my-8" dir={i18n.language === "ar" ? "rtl" : "ltr"}>
      <CardHeader className={i18n.language === "ar" ? "text-right" : "text-left"}>
        <CardTitle>{t("forms.add_category") || "إضافة قسم جديد"}</CardTitle>
        <CardDescription>
          {t("forms.add_category_desc") || "أدخل اسم القسم والرابط اللطيف ووصف القسم"}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem className={i18n.language === "ar" ? "text-right" : "text-left"}>
                  <FormLabel>{t("forms.category_name") || "اسم القسم"}</FormLabel>
                  <FormControl>
                    <Input
                      dir={i18n.language === "ar" ? "rtl" : "ltr"}
                      placeholder="مثال: ترنجات، بدل، كاجوال"
                      {...field}
                      onChange={(e) => {
                        field.onChange(e);
                        handleNameChange(e);
                      }}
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
                      placeholder="مثال: trengat أو ترنجات"
                      className={i18n.language === "ar" ? "text-right" : "text-left"}
                      onChange={(e) => {
                        setUserManuallyEditedSlug(true);
                        field.onChange(e);
                      }}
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
                  <FormLabel>{t("forms.desc") || "الوصف (اختياري)"}</FormLabel>
                  <FormControl>
                    <Textarea
                      {...field}
                      placeholder={t("forms.placeholder_desc") || "وصف مختصر للقسم..."}
                      rows={3}
                      dir={i18n.language === "ar" ? "rtl" : "ltr"}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <Button type="submit" disabled={isSubmitting} className="font-bold">
              {isSubmitting ? (
                <>
                  <Spinner className="mr-2" />
                  {t("common.loading") || "جاري الحفظ..."}
                </>
              ) : (
                t("forms.submit_category") || "إضافة القسم"
              )}
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
