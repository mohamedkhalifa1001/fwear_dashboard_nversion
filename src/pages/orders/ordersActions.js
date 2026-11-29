import { supabase, ensureValidSession } from "@/lib/supabase";

export const handlePlaceOrder = async (
  userId,
  cartItems,
  totalPrice,
  status,
  customerInfo = {},
  shippingCost = 0,
  discountAmount = 0
) => {
  try {
    const session = await ensureValidSession();
    const effectiveUserId = userId || session?.user?.id;

    if (!effectiveUserId) {
      return {
        success: false,
        error: "انتهت صلاحية الجلسة، يرجى تسجيل الدخول مرة أخرى",
      };
    }

    const itemsPayload = cartItems.flatMap((group) => {
      const counts = {};
      (group.pieces || []).forEach((p) => {
        if (p.variant_id) {
          counts[p.variant_id] = (counts[p.variant_id] || 0) + 1;
        }
      });

      return Object.entries(counts).map(([varId, qty]) => {
        const variant = group.variants?.find(
          (v) => String(v.id) === String(varId)
        );
        const productName = group.name || variant?.name || "منتج";
        const productPrice = Number(group.price ?? variant?.price ?? 0);
        const productId = variant?.product_id || group.id || null;

        return {
          product_id: Number(productId),
          variant_id: Number(varId),
          quantity: Number(qty),
          unit_price: productPrice,
          name: productName,
          size: variant?.size || null,
          color: variant?.color || null,
          image_url: variant?.image_url || group.image_url || null,
        };
      });
    });

    // Atomic order creation + variant & parent stock deduction via place_new_order RPC
    const { data, error } = await supabase.rpc("place_new_order", {
      order_data: {
        user_id: effectiveUserId,
        customer_name: customerInfo.customer_name || "",
        customer_phone: customerInfo.customer_phone || "",
        customer_address: customerInfo.customer_address || null,
        customer_id: customerInfo.customer_id || null,
        shipping_cost: Number(shippingCost) || 0,
        discount_amount: Number(discountAmount) || 0,
        courier_note: customerInfo.courier_note?.trim() || null,
        total_price: Number(totalPrice) || 0,
        status: status || "pending",
      },
      items_data: itemsPayload,
    });

    if (error) {
      console.error("Order RPC Error:", error.message, error.details, error.hint);
      return { success: false, error: error.message };
    }

    return { success: true, data };
  } catch (err) {
    console.error("Order unexpected error:", err);
    return { success: false, error: err.message };
  }
};

export const editOrderItems = async (orderId, orderData, items) => {
  try {
    await ensureValidSession();
    const { data, error } = await supabase.rpc("edit_order_items", {
      p_order_id: Number(orderId),
      p_order_data: orderData,
      p_items: items,
    });

    if (error) {
      console.error("edit_order_items RPC Error:", error.message);
      return { success: false, error: error.message };
    }
    return { success: true, data };
  } catch (err) {
    console.error("editOrderItems unexpected error:", err);
    return { success: false, error: err.message };
  }
};

export const setOrderAmountCollected = async (orderId, amount) => {
  try {
    await ensureValidSession();
    const parsedAmount =
      amount === null || amount === undefined || amount === ""
        ? null
        : Number(amount);

    const { data, error } = await supabase.rpc("set_order_amount_collected", {
      p_order_id: Number(orderId),
      p_amount: parsedAmount,
    });

    if (error) {
      console.error("set_order_amount_collected RPC Error:", error.message);
      return { success: false, error: error.message };
    }
    return { success: true, data };
  } catch (err) {
    console.error("setOrderAmountCollected unexpected error:", err);
    return { success: false, error: err.message };
  }
};

export const setCourierNote = async (orderId, note) => {
  try {
    await ensureValidSession();
    const { data, error } = await supabase.rpc("set_courier_note", {
      p_order_id: Number(orderId),
      p_note: note?.trim() ? note.trim() : null,
    });

    if (error) {
      console.error("set_courier_note RPC Error:", error.message);
      return { success: false, error: error.message };
    }
    return { success: true, data };
  } catch (err) {
    console.error("setCourierNote unexpected error:", err);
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
          p_order_id: Number(orderId),
          p_delivery_status: deliveryStatus,
          p_items_json: [],
        }
      );

      if (rpcError) {
        console.error("Delivery RPC Error:", rpcError.message);
        return { success: false, error: rpcError.message };
      }
    } catch (err) {
      console.error("Delivery RPC unexpected error:", err);
      return { success: false, error: err.message };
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

export const ChangeDeliveryStatus = async (
  orderId,
  deliveryStatus,
  itemsJson = []
) => {
  try {
    await ensureValidSession();
    const { data, error } = await supabase.rpc(
      "update_order_delivery_with_items",
      {
        p_order_id: Number(orderId),
        p_delivery_status: deliveryStatus,
        p_items_json: Array.isArray(itemsJson) ? itemsJson : [],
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
        p_order_id: Number(orderId),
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
