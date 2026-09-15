import { useState, useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import AlertDialogDestructive from "@/pages/products/DeleteButton";
import EditProduct from "./EditProduct";
import InsertProduct from "./InsertProduct";
import { CirclePlus, Palette, Layers, Package } from "lucide-react";
import AddCategory from "./AddCategory";
import CategoryButtons from "./CategoryButtons";

import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { useProducts, useCategories } from "@/hooks/useProductsQuery";

export default function ProductsPage() {
  const { t, i18n } = useTranslation();
  const [activeCategoryId, setActiveCategoryId] = useState("all");

  const { data: products = [] } = useProducts();
  const { data: categories = [] } = useCategories();
  const { user } = useAuth();

  const filteredProducts = useMemo(() => {
    if (activeCategoryId === "all") return products;
    return products.filter(
      (product) => String(product.category_id) === String(activeCategoryId)
    );
  }, [products, activeCategoryId]);

  const category = useMemo(
    () => categories.find((cat) => String(cat.id) === String(activeCategoryId)),
    [categories, activeCategoryId]
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Top Header with Add Product Action */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {t("products.title") || "المنتجات والمخزون"}
          </h1>
          <p className="text-sm text-muted-foreground">
            إدارة المنتجات والأقسام والألوان والمقاسات ومستويات المخزون
          </p>
        </div>

        {/* Global Add Product Button */}
        <InsertProduct categoryId={activeCategoryId !== "all" ? activeCategoryId : undefined} />
      </div>

      <Tabs defaultValue="all" onValueChange={setActiveCategoryId}>
        {/* Categories Tabs */}
        <TabsList className="flex w-full justify-start overflow-x-auto overflow-y-hidden whitespace-nowrap rounded-lg bg-muted p-1 scrollbar-hide">
          <TabsTrigger value="all" className="shrink-0 cursor-pointer">
            {t("new_order.all") || "الكل"} ({products.length})
          </TabsTrigger>

          {categories.map((cat) => {
            const count = products.filter(
              (p) => String(p.category_id) === String(cat.id)
            ).length;
            return (
              <TabsTrigger
                value={String(cat.id)}
                key={cat.id}
                className="shrink-0 cursor-pointer"
              >
                {cat.name} ({count})
              </TabsTrigger>
            );
          })}

          <TabsTrigger
            value="AddCategory"
            className="shrink-0 cursor-pointer text-[#2e9014]"
          >
            <CirclePlus className="w-4 h-4 mr-1" />
            <span>{t("products.add_category") || "إضافة قسم"}</span>
          </TabsTrigger>
        </TabsList>

        {/* Products Grid Content */}
        <TabsContent value={activeCategoryId} className="mt-4">
          {activeCategoryId === "AddCategory" ? (
            <AddCategory owner_id={user?.id ?? ""} />
          ) : (
            <>
              {activeCategoryId !== "all" && category && (
                <CategoryButtons category={category} />
              )}
              {filteredProducts.length > 0 ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-6 my-4">
                  {filteredProducts.map((product) => {
                    const variants = product.product_variants || [];
                    const totalStock = variants.reduce(
                      (acc, v) => acc + (Number(v.stock_quantity) || 0),
                      0
                    );
                    const colors = Array.from(
                      new Set(variants.map((v) => v.color).filter(Boolean))
                    );
                    const totalVariantsCount = variants.length;

                    return (
                      <Card
                        className="relative mx-auto w-full max-w-sm pt-0 overflow-hidden flex flex-col justify-between shadow-sm hover:shadow-md transition-shadow"
                        key={product.id}
                      >
                        <div>
                          <div className="relative aspect-video w-full overflow-hidden bg-muted">
                            {product.image_url ? (
                              <img
                                src={product.image_url}
                                alt={product.name}
                                loading="lazy"
                                className="aspect-video w-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-muted-foreground font-bold">
                                <Package className="w-10 h-10 opacity-40" />
                              </div>
                            )}
                            <Badge
                              variant="secondary"
                              className="absolute top-3 end-3 z-30 font-bold text-sm bg-background/90 backdrop-blur-sm shadow-sm"
                            >
                              {product.price} {t("new_order.egp") || "ج.م"}
                            </Badge>
                          </div>

                          <CardHeader className="p-4 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <CardTitle className="text-xl font-bold truncate">
                                {product.name}
                              </CardTitle>
                              <Badge
                                variant="secondary"
                                className={`font-bold text-xs shrink-0 ${
                                  totalStock === 0
                                    ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300"
                                    : totalStock > 10
                                    ? "bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300"
                                    : "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300"
                                }`}
                              >
                                المخزون: {totalStock}
                              </Badge>
                            </div>

                            {product.description && (
                              <CardDescription className="line-clamp-2 text-xs">
                                {product.description}
                              </CardDescription>
                            )}

                            {/* Color & Variant counts */}
                            <div className="flex flex-wrap items-center gap-2 pt-2 text-xs">
                              <Badge variant="outline" className="gap-1 font-semibold">
                                <Palette className="w-3.5 h-3.5 text-primary" />
                                {colors.length} {colors.length === 1 ? "لون" : "ألوان"}
                              </Badge>
                              <Badge variant="outline" className="gap-1 font-semibold">
                                <Layers className="w-3.5 h-3.5 text-primary" />
                                {totalVariantsCount} متغيرات
                              </Badge>
                            </div>

                            {/* Color Pills Preview */}
                            {colors.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-1">
                                {colors.map((c) => (
                                  <span
                                    key={c}
                                    className="text-[11px] font-medium bg-secondary px-2 py-0.5 rounded-full border text-secondary-foreground"
                                  >
                                    {c}
                                  </span>
                                ))}
                              </div>
                            )}
                          </CardHeader>
                        </div>

                        <CardFooter className="flex justify-between items-center p-4 pt-0 border-t mt-4">
                          <EditProduct product={product} />
                          <AlertDialogDestructive
                            id={product.id}
                            itemName={product.name}
                          />
                        </CardFooter>
                      </Card>
                    );
                  })}
                </div>
              ) : (
                <div className="py-20 text-center text-muted-foreground flex flex-col items-center gap-3">
                  <Package className="w-12 h-12 opacity-30" />
                  <p className="text-lg font-medium">{t("common.no_data") || "لا توجد منتجات في هذا القسم"}</p>
                  <InsertProduct categoryId={activeCategoryId !== "all" ? activeCategoryId : undefined} />
                </div>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
