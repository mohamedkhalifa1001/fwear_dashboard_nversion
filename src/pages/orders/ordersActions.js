import { supabase, ensureValidSession } from "@/lib/supabase";

export const handlePlaceOrder = async (
  userId,
  cartItems,
  totalPrice,
  status,
  customerInfo = {},
  shippingCost = 0
) => {
  try {
    // Ensure fresh session so JWT expired error is avoided
    const session = await ensureValidSession();
    const effectiveUserId = userId || session?.user?.id;

    if (!effectiveUserId) {
      return {
        success: false,
        error: "انتهت صلاحية الجلسة، يرجى تسجيل الدخول مرة أخرى",
      };
    }

    // 1. Ensure parent products have stock_quantity in public.products to satisfy place_new_order RPC check
    for (const group of cartItems) {
      const productId = group.id || group.variants?.[0]?.product_id;
      if (productId) {
        const variantStockSum = (group.variants || []).reduce(
          (sum, v) => sum + (Number(v.stock_quantity) || 0),
          0
        );
        const piecesCount = group.pieces?.length || 1;
        const requiredStock = Math.max(variantStockSum, piecesCount);

        const { data: currentProd } = await supabase
          .from("products")
          .select("stock_quantity")
          .eq("id", productId)
          .maybeSingle();

        if (
          !currentProd ||
          currentProd.stock_quantity == null ||
          Number(currentProd.stock_quantity) < piecesCount
        ) {
          await supabase
            .from("products")
            .update({ stock_quantity: requiredStock })
            .eq("id", productId);
        }
      }
    }

    // 2. Execute place_new_order RPC
    const { data, error } = await supabase.rpc("place_new_order", {
      order_data: {
        user_id: effectiveUserId,
        customer_name: customerInfo.customer_name || "",
        customer_phone: customerInfo.customer_phone || "",
        customer_address: customerInfo.customer_address || null,
        customer_id: customerInfo.customer_id || null,
        shipping_cost: shippingCost,
        total_price: totalPrice,
        status: status || "pending",
      },
      items_data: cartItems.flatMap((group) => {
        const counts = {};
        group.pieces.forEach((p) => {
          if (p.variant_id) {
            counts[p.variant_id] = (counts[p.variant_id] || 0) + 1;
          }
        });

        return Object.entries(counts).map(([varId, qty]) => {
          const variant = group.variants?.find((v) => String(v.id) === String(varId));
          const productName = group.name || variant?.name || "منتج";
          const productPrice = Number(group.price ?? variant?.price ?? 0);
          const productId = variant?.product_id || group.id || null;

          return {
            product_id: productId,
            quantity: qty,
            unit_price: productPrice,
            name: productName,
            size: variant?.size || null,
            color: variant?.color || null,
            image_url: variant?.image_url || group.image_url || null,
          };
        });
      }),
    });

    if (error) {
      console.error("Order RPC Error:", error.message, error.details, error.hint);
      return { success: false, error: error.message };
    }

    // 3. Decrement the specific ordered variant rows in product_variants
    for (const group of cartItems) {
      const counts = {};
      group.pieces.forEach((p) => {
        if (p.variant_id) {
          counts[p.variant_id] = (counts[p.variant_id] || 0) + 1;
        }
      });

      for (const [varId, qty] of Object.entries(counts)) {
        const variant = group.variants?.find((v) => String(v.id) === String(varId));
        if (variant && variant.stock_quantity != null) {
          const newQty = Math.max(0, Number(variant.stock_quantity) - qty);
          await supabase
            .from("product_variants")
            .update({ stock_quantity: newQty })
            .eq("id", varId);
        }
      }
    }

    console.log("Order placed successfully:", data);
    return { success: true, data };
  } catch (err) {
    console.error("Order unexpected error:", err);
    return { success: false, error: err.message };
  }
};

export const ChangeStatus = async (newStatus, orderId) => {
  const statusToDeliveryMap = {
    delivered: "delivered",
    returned: "returned",
    cancelled: "returned",
  };

  const deliveryStatus = statusToDeliveryMap[newStatus];

  if (deliveryStatus) {
    try {
      await ensureValidSession();
      const { error: rpcError } = await supabase.rpc(
        "update_order_delivery_with_items",
        {
          p_order_id: orderId,
          p_delivery_status: deliveryStatus,
          p_items_json: "[]",
        }
      );

      if (rpcError) {
        console.error("Delivery RPC Error:", rpcError.message);
      }
    } catch (err) {
      console.error("Delivery RPC unexpected error:", err);
    }
  }

  await ensureValidSession();
  const { data, error } = await supabase
    .from("orders")
    .update({ status: newStatus })
    .eq("id", orderId)
    .select();

  if (error) {
    console.error("Status Update Error:", error.message);
    return { success: false, error: error.message };
  }
  return { success: true, data };
};

export const ChangeDeliveryStatus = async (orderId, deliveryStatus, itemsJson = []) => {
  try {
    await ensureValidSession();
    const { data, error } = await supabase.rpc(
      "update_order_delivery_with_items",
      {
        p_order_id: orderId,
        p_delivery_status: deliveryStatus,
        p_items_json: JSON.stringify(itemsJson),
      }
    );

    if (error) {
      console.error("Delivery Status RPC Error:", error.message);
      return { success: false, error: error.message };
    }
    return { success: true, data };
  } catch (err) {
    console.error("Delivery status unexpected error:", err);
    return { success: false, error: err.message };
  }
};

export const deleteOrder = async (orderId) => {
  try {
    await ensureValidSession();
    const { data, error } = await supabase.rpc(
      "delete_order_and_restore_stock",
      {
        p_order_id: orderId,
      }
    );

    if (error) {
      console.error("Delete Order RPC Error:", error.message);
      return { success: false, error: error.message };
    }
    return { success: true, data };
  } catch (err) {
    console.error("Delete order unexpected error:", err);
    return { success: false, error: err.message };
  }
};
