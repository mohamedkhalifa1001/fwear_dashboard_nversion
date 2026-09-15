import { supabase, getFreshSession } from "@/lib/supabase";

function getAvatarPath(url) {
  return decodeURIComponent(url.split("/public/avatars/")[1]?.split("?")[0]);
}

function buildFileName(name) {
  return `${name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9\-]/g, "")}-${Date.now()}.webp`;
}

async function uploadAvatar(name, blob) {
  const fileName = buildFileName(name);
  const { error: uploadError } = await supabase.storage
    .from("avatars")
    .upload(fileName, blob, {
      contentType: "image/webp",
      upsert: true,
    });

  if (uploadError) {
    return {
      url: null,
      error: `Image upload failed: ${uploadError.message}`,
    };
  }
  const { data } = supabase.storage.from("avatars").getPublicUrl(fileName);
  return { url: data.publicUrl, error: null };
}

async function deleteAvatar(imgUrl) {
  if (!imgUrl) return;

  const pathToFile = getAvatarPath(imgUrl);
  const { error } = await supabase.storage.from("avatars").remove([pathToFile]);

  if (error) {
    console.error("Error deleting avatar:", error.message);
  }
}

async function parseEdgeFunctionError(funcError) {
  if (!funcError) return "حدث خطأ غير متوقع";
  let msg = funcError.message;
  if (funcError.context) {
    try {
      const errJson = await funcError.context.json();
      if (errJson?.error) {
        msg = errJson.error;
      } else if (errJson?.message) {
        msg = errJson.message;
      }
    } catch (_) {
      try {
        const text = await funcError.context.text();
        if (text) msg = text;
      } catch (_) {}
    }
  }

  // Friendly Arabic translations for common auth errors
  if (typeof msg === "string") {
    if (msg.includes("User already registered") || msg.includes("already exists")) {
      return "هذا البريد الإلكتروني مسجل بالفعل لموظف آخر";
    }
    if (msg.includes("Password should be at least")) {
      return "كلمة المرور يجب أن تكون 6 أحرف أو أكثر";
    }
    if (msg.includes("Access Denied") || msg.includes("must be an admin")) {
      return "عفواً، يجب أن تكون مسؤولاً (Admin) لإجراء هذه العملية";
    }
    if (msg.includes("invalid JWT") || msg.includes("Unauthorized")) {
      return "انتهت صلاحية الجلسة، يرجى تسجيل الخروج وإعادة تسجيل الدخول كمسؤول";
    }
  }

  return msg || "فشلت العملية";
}

export async function insertEmployee(values) {
  try {
    let imageUrl = values.currentImageUrl;

    if (values.image instanceof Blob) {
      const { url, error } = await uploadAvatar(values.name, values.image);
      if (error) return { success: false, error };
      imageUrl = url;
    }

    // Ensure session is fresh and get access token
    const session = await getFreshSession();
    if (!session?.access_token) {
      return { success: false, error: "يجب تسجيل الدخول كمسؤول أولاً" };
    }

    if (supabase.functions.setAuth) {
      supabase.functions.setAuth(session.access_token);
    }

    console.log("[Employee] Invoking create-employee edge function...");

    const { data: authData, error: funcError } =
      await supabase.functions.invoke("create-employee", {
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: {
          email: values.email,
          password: values.password,
          name: values.name,
          role: values.role,
          avatar_url: imageUrl,
        },
      });

    if (funcError) {
      console.error("[Employee] Edge function error:", funcError);
      const friendlyError = await parseEdgeFunctionError(funcError);
      return {
        success: false,
        error: friendlyError,
      };
    }

    if (authData?.error) {
      console.error("[Employee] Response error:", authData.error);
      return { success: false, error: authData.error };
    }

    return { success: true, data: authData };
  } catch (err) {
    console.error("Unexpected error in insertEmployee:", err);
    return {
      success: false,
      error: err.message || "An unexpected error occurred",
    };
  }
}

export async function deleteEmployee(userId, imgUrl) {
  try {
    const session = await getFreshSession();
    if (!session?.access_token) {
      return { success: false, error: "يجب تسجيل الدخول كمسؤول أولاً" };
    }

    if (supabase.functions.setAuth) {
      supabase.functions.setAuth(session.access_token);
    }

    console.log("[Employee] Invoking delete-user edge function...");

    const { data: authData, error: funcError } =
      await supabase.functions.invoke("delete-user", {
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: { userId },
      });

    if (funcError) {
      console.error("[Employee] Delete user error:", funcError);
      const friendlyError = await parseEdgeFunctionError(funcError);
      return {
        success: false,
        error: friendlyError,
      };
    }

    if (authData?.error) {
      return { success: false, error: authData.error };
    }

    await deleteAvatar(imgUrl);
    return { success: true, data: authData };
  } catch (err) {
    console.error("Unexpected error in deleteEmployee:", err);
    return {
      success: false,
      error: err.message || "An unexpected error occurred",
    };
  }
}

export async function updateEmployee(values, userId, imgUrl) {
  if (!userId) {
    return { success: false, error: "User ID is not defined" };
  }

  try {
    let imageUrl = values.currentImageUrl;
    let newImageUploaded = false;

    if (values.image instanceof Blob) {
      const { url, error: uploadError } = await uploadAvatar(
        values.name,
        values.image,
      );
      if (uploadError) return { success: false, error: uploadError };
      imageUrl = url;
      newImageUploaded = true;
    }

    const session = await getFreshSession();
    if (!session?.access_token) {
      return { success: false, error: "يجب تسجيل الدخول كمسؤول أولاً" };
    }

    if (supabase.functions.setAuth) {
      supabase.functions.setAuth(session.access_token);
    }

    console.log("[Employee] Invoking update-user edge function...");

    const { data: authData, error: funcError } =
      await supabase.functions.invoke("update-user", {
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: {
          userId,
          email: values.email,
          password: values.password || undefined,
          name: values.name,
          role: values.role,
          avatar_url: imageUrl,
        },
      });

    if (funcError) {
      console.error("[Employee] Update user error:", funcError);
      if (newImageUploaded) await deleteAvatar(imageUrl);
      const friendlyError = await parseEdgeFunctionError(funcError);
      return {
        success: false,
        error: friendlyError,
      };
    }

    if (authData?.error) {
      if (newImageUploaded) await deleteAvatar(imageUrl);
      return { success: false, error: authData.error };
    }

    if (newImageUploaded) await deleteAvatar(imgUrl);

    return { success: true, data: authData };
  } catch (err) {
    console.error("Unexpected error in updateEmployee:", err);
    return {
      success: false,
      error: err.message || "An unexpected error occurred",
    };
  }
}
