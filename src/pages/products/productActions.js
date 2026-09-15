import { supabase, getFreshSession } from "@/lib/supabase";

export async function deleteProduct(id) {
  await getFreshSession();
  const { data, error } = await supabase
    .from("products")
    .delete()
    .eq("id", id)
    .select();

  if (error) {
    console.error("Error deleting product:", error.message);
    return { success: false, error: error.message };
  }
  return { success: true, data };
}

export async function insertProduct(owner_id, category_id, values) {
  try {
    await getFreshSession();
    let imageUrl = values.currentImageUrl || null;

    // Handle Image Upload
    if (values.image instanceof Blob) {
      try {
        const safeName = values.name
          .replace(/\s+/g, "_")
          .replace(/[^\w]/g, "")
          .toLowerCase();
        const fileName = `${safeName}_${Date.now()}.webp`;

        const { error: uploadError } = await supabase.storage
          .from("item-images")
          .upload(`products/${fileName}`, values.image);

        if (uploadError) {
          console.error("Image upload failed:", uploadError.message);
          return { success: false, error: "Image upload failed: " + uploadError.message };
        } else {
          const { data } = supabase.storage
            .from("item-images")
            .getPublicUrl(`products/${fileName}`);
          imageUrl = data.publicUrl;
        }
      } catch (err) {
        console.error("Image upload error:", err.message);
        return { success: false, error: "Image upload error: " + err.message };
      }
    }

    // 1. Calculate total stock from all variants
    let totalStock = 0;
    if (Array.isArray(values.variants)) {
      values.variants.forEach((colorGroup) => {
        if (Array.isArray(colorGroup.sizes)) {
          colorGroup.sizes.forEach((szItem) => {
            totalStock += Number(szItem.quantity) || 0;
          });
        }
      });
    }

    // 2. Insert ONE product row into products table
    const productPayload = {
      name: values.name,
      description: values.description || null,
      price: values.price,
      stock_quantity: totalStock,
      barcode: values.barcode?.trim() || null,
      image_url: imageUrl,
      owner_id: owner_id,
      category_id: category_id,
    };

    const { data: newProducts, error: productError } = await supabase
      .from("products")
      .insert([productPayload])
      .select();

    if (productError || !newProducts || newProducts.length === 0) {
      console.error("Error inserting product:", productError?.message);
      return { success: false, error: productError?.message || "Failed to create product" };
    }

    const createdProduct = newProducts[0];

    // 2. Prepare variants list
    // values.variants is structured as: [{ color: 'Black', sizes: [{ size: 'XL', quantity: 10, barcode: '' }] }]
    const variantsPayload = [];
    if (Array.isArray(values.variants)) {
      values.variants.forEach((colorGroup) => {
        const colorName = colorGroup.color || "";
        if (Array.isArray(colorGroup.sizes)) {
          colorGroup.sizes.forEach((szItem) => {
            variantsPayload.push({
              product_id: createdProduct.id,
              color: colorName,
              size: szItem.size || "",
              stock_quantity: Number(szItem.quantity) || 0,
              barcode: szItem.barcode?.trim() || null,
            });
          });
        }
      });
    }

    // 3. Insert variant rows into product_variants table
    if (variantsPayload.length > 0) {
      const { error: variantError } = await supabase
        .from("product_variants")
        .insert(variantsPayload);

      if (variantError) {
        console.error("Error inserting product variants:", variantError.message);
        return { success: false, error: "Product created but variants error: " + variantError.message };
      }
    }

    return { success: true, data: createdProduct };
  } catch (err) {
    console.error("Unexpected error in insertProduct:", err);
    return { success: false, error: err.message || "An unexpected error occurred while adding the product" };
  }
}

export async function updateProduct(id, values, existingVariants = []) {
  try {
    let imageUrl = values.currentImageUrl || null;

    // Handle Image Upload
    if (values.image instanceof Blob) {
      const safeName = values.name
        .replace(/\s+/g, "_")
        .replace(/[^\w]/g, "")
        .toLowerCase();
      const fileName = `${safeName}_${Date.now()}.webp`;

      const { error: uploadError } = await supabase.storage
        .from("item-images")
        .upload(`products/${fileName}`, values.image);

      if (uploadError) {
        console.error("Storage Error:", uploadError.message);
        return { success: false, error: "Image upload failed: " + uploadError.message };
      }

      const { data } = supabase.storage
        .from("item-images")
        .getPublicUrl(`products/${fileName}`);
      imageUrl = data.publicUrl;
    }

    // 1. Calculate total stock from submitted variants
    let totalStock = 0;
    if (Array.isArray(values.variants)) {
      values.variants.forEach((colorGroup) => {
        if (Array.isArray(colorGroup.sizes)) {
          colorGroup.sizes.forEach((szItem) => {
            totalStock += Number(szItem.quantity) || 0;
          });
        }
      });
    }

    // 2. Update product-level info
    const updateData = {
      name: values.name,
      description: values.description || null,
      price: values.price,
      stock_quantity: totalStock,
    };

    if (imageUrl) {
      updateData.image_url = imageUrl;
    }

    if (values.barcode !== undefined) {
      updateData.barcode = values.barcode?.trim() || null;
    }

    const { data: updatedProducts, error: productError } = await supabase
      .from("products")
      .update(updateData)
      .eq("id", id)
      .select();

    if (productError) {
      console.error("Database Error updating product:", productError.message);
      return { success: false, error: productError.message };
    }

    // 2. Sync variants
    // Flatten submitted variants from nested color groups
    const submittedVariants = [];
    if (Array.isArray(values.variants)) {
      values.variants.forEach((colorGroup) => {
        const colorName = colorGroup.color || "";
        if (Array.isArray(colorGroup.sizes)) {
          colorGroup.sizes.forEach((szItem) => {
            submittedVariants.push({
              id: szItem.id || null,
              product_id: id,
              color: colorName,
              size: szItem.size || "",
              stock_quantity: Number(szItem.quantity) || 0,
              barcode: szItem.barcode?.trim() || null,
            });
          });
        }
      });
    }

    const submittedVariantIds = new Set(
      submittedVariants.map((v) => v.id).filter(Boolean)
    );

    // Identify variants to delete
    const variantsToDelete = existingVariants.filter(
      (ev) => ev.id && !submittedVariantIds.has(ev.id)
    );

    if (variantsToDelete.length > 0) {
      const idsToDelete = variantsToDelete.map((v) => v.id);
      const { error: deleteError } = await supabase
        .from("product_variants")
        .delete()
        .in("id", idsToDelete);

      if (deleteError) {
        console.error("Error deleting old variants:", deleteError.message);
      }
    }

    // Upsert / Update / Insert submitted variants
    for (const v of submittedVariants) {
      if (v.id) {
        // Update existing variant
        const { error: updateVarErr } = await supabase
          .from("product_variants")
          .update({
            color: v.color,
            size: v.size,
            stock_quantity: v.stock_quantity,
            barcode: v.barcode,
          })
          .eq("id", v.id);

        if (updateVarErr) {
          console.error("Error updating variant:", updateVarErr.message);
        }
      } else {
        // Insert new variant
        const { error: insertVarErr } = await supabase
          .from("product_variants")
          .insert([
            {
              product_id: id,
              color: v.color,
              size: v.size,
              stock_quantity: v.stock_quantity,
              barcode: v.barcode,
            },
          ]);

        if (insertVarErr) {
          console.error("Error inserting variant:", insertVarErr.message);
        }
      }
    }

    return { success: true, data: updatedProducts };
  } catch (err) {
    console.error("Unexpected error in updateProduct:", err);
    return { success: false, error: err.message || "An unexpected error occurred while updating the product." };
  }
}

export async function insertCategory(owner_id, values) {
  await getFreshSession();
  const { data, error } = await supabase
    .from("categories")
    .insert([
      {
        name: values.name,
        description: values.description,
        owner_id: owner_id,
        slug: values.slug,
      },
    ])
    .select();
  if (error) {
    console.error("Error inserting Category:", error.message);
    return { success: false, error: error.message };
  }
  return { success: true, data };
}

export async function updateCategory(id, values) {
  await getFreshSession();
  const { data, error } = await supabase
    .from("categories")
    .update({
      name: values.name,
      slug: values.slug,
      description: values.description,
    })
    .eq("id", id)
    .select();

  if (error) {
    console.error("Database Error:", error.message);
    return { success: false, error: error.message };
  }

  return { success: true, data };
}

export async function deleteCategory(id) {
  await getFreshSession();
  const { data, error } = await supabase
    .from("categories")
    .delete()
    .eq("id", id)
    .select();
  if (error) {
    console.error("Error deleting category:", error.message);
    return { success: false, error: error.message };
  }
  return { success: true, data };
}
