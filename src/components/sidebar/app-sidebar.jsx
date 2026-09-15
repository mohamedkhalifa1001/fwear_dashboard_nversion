"use client";

import * as React from "react";
import {
  LayoutDashboard,
  Settings2,
  ClipboardList,
  ScrollTextIcon,
  ShirtIcon,
  UsersIcon,
  UserCheck,
  BellRing,
  Truck,
} from "lucide-react";

import { NavMain } from "@/components/sidebar/nav-main";
import { NavUser } from "@/components/sidebar/nav-user";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";

import { Link } from "react-router-dom";

import { useAuth } from "@/hooks/useAuth";
import { useLowStock } from "@/hooks/useLowStockQuery";
import { Badge } from "@/components/ui/badge";
import { useTranslation } from "react-i18next";

export function AppSidebar({ ...props }) {
  const { user } = useAuth();
  const { data: lowStockItems = [] } = useLowStock();
  const { t, i18n } = useTranslation();

  const data = {
    user: {
      name: user?.full_name || "Admin",
      email: user?.email || "",
      avatar: "",
    },
    navMain: [
      {
        icon: LayoutDashboard,
        title: t("sidebar.dashboard") || "لوحة التحكم",
        url: "../dashboard",
        isLike: true,
      },
      {
        icon: ScrollTextIcon,
        title: t("sidebar.orders") || "الطلبات",
        url: "../dashboard/orders",
        isLike: true,
      },
      {
        icon: ClipboardList,
        title: t("sidebar.new_order") || "طلب جديد",
        url: "../dashboard/orders/new",
        isLike: true,
      },
      {
        icon: Truck,
        title: t("sidebar.shipping_batches") || "الشحن والتوصيل",
        url: "../dashboard/shipping",
        isLike: true,
      },
      {
        icon: ShirtIcon,
        title: t("sidebar.products") || "المنتجات والمخزون",
        url: "../dashboard/products",
        isLike: true,
      },
      {
        icon: UserCheck,
        title: t("sidebar.employees") || "الموظفين",
        url: "../dashboard/employees",
        isLike: true,
      },
      {
        icon: UsersIcon,
        title: t("sidebar.customers") || "العملاء",
        url: "../dashboard/customers",
        isLike: true,
      },
      {
        icon: Settings2,
        title: t("sidebar.settings") || "الإعدادات",
        url: "../dashboard/settings",
        isLike: true,
      },
    ],
  };

  return (
    <Sidebar variant="inset" side={i18n.language === "ar" ? "right" : "left"} {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link to="../dashboard">
                <div className="size-8 rounded-[3px] overflow-hidden flex items-center justify-center bg-primary text-primary-foreground font-bold text-sm">
                  FW
                </div>

                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-medium">Friends Wear</span>
                  <span className="truncate text-xs">
                    Internal Management
                  </span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>

        {/* Low Stock Notification Bell */}
        {lowStockItems.length > 0 && (
          <Link
            to="../dashboard/products"
            className="flex items-center gap-2 px-3 py-1.5 mt-1 rounded-md text-sm text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950 transition-colors"
          >
            <div className="relative">
              <BellRing className="w-4 h-4" />
              <Badge className="absolute -top-2 -right-3 h-4 min-w-4 px-1 text-[10px] bg-red-500 text-white justify-center">
                {lowStockItems.length}
              </Badge>
            </div>
            <span className="text-xs font-medium ml-2">منتجات أوشكت على النفاد</span>
          </Link>
        )}
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={data.navMain} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={data.user} />
      </SidebarFooter>
    </Sidebar>
  );
}
