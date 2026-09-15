import { Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";

/**
 * AdminRoute — wraps any route that should only be visible to admin users.
 * While user profile is loading we show a spinner.
 */
export const AdminRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <div className="size-10 animate-spin rounded-full border-4 border-muted border-t-primary" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (user.role && user.role !== "admin") {
    return <Navigate to="/dashboard/orders" replace />;
  }

  return children;
};
