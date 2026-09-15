import { supabase, getFreshSession } from "@/lib/supabase";

export async function insertCustomer(values) {
  try {
    await getFreshSession();

    const { data, error } = await supabase
      .from("customers")
      .insert([
        {
          name: values.name,
          phone: values.phone,
          address: values.address || null,
          notes: values.notes || null,
        },
      ])
      .select();

    if (error) {
      console.error("Error inserting customer:", error.message);
      return { success: false, error: error.message };
    }
    return { success: true, data };
  } catch (err) {
    console.error("insertCustomer exception:", err);
    return { success: false, error: err.message };
  }
}

export async function updateCustomer(id, values) {
  try {
    await getFreshSession();

    const { data, error } = await supabase
      .from("customers")
      .update({
        name: values.name,
        phone: values.phone,
        address: values.address || null,
        notes: values.notes || null,
      })
      .eq("id", id)
      .select();

    if (error) {
      console.error("Error updating customer:", error.message);
      return { success: false, error: error.message };
    }
    return { success: true, data };
  } catch (err) {
    console.error("updateCustomer exception:", err);
    return { success: false, error: err.message };
  }
}

export async function deleteCustomer(id) {
  try {
    await getFreshSession();

    const { data, error } = await supabase
      .from("customers")
      .delete()
      .eq("id", id)
      .select();

    if (error) {
      console.error("Error deleting customer:", error.message);
      return { success: false, error: error.message };
    }
    return { success: true, data };
  } catch (err) {
    console.error("deleteCustomer exception:", err);
    return { success: false, error: err.message };
  }
}
