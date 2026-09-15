import { useQuery, useInfiniteQuery } from "@tanstack/react-query";
import { getOrdersPaginated, getProfiles, getOrderByInvoice, getOrderItems } from "@/lib/supabase";

export const ordersKeys = {
  orders: ["orders"],
  ordersInfinite: ["orders", "infinite"],
  profiles: ["profiles"],
  orderItems: ["orderItems"],
  orderDetail: (invoice) => ["orders", "detail", invoice],
};

export const ordersQueries = {
  ordersInfinite: (pageSize = 30) => ({
    queryKey: ordersKeys.ordersInfinite,
    queryFn: ({ pageParam = 0 }) => getOrdersPaginated({ pageParam, pageSize }),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextPage,
  }),
  profiles: () => ({
    queryKey: ordersKeys.profiles,
    queryFn: getProfiles,
  }),
  orderItems: () => ({
    queryKey: ordersKeys.orderItems,
    queryFn: getOrderItems,
  }),
  orderDetail: (invoice) => ({
    queryKey: ordersKeys.orderDetail(invoice),
    queryFn: () => getOrderByInvoice(invoice),
    enabled: !!invoice,
  }),
};

export const useOrders = () =>
  useInfiniteQuery({
    ...ordersQueries.ordersInfinite(),
    refetchOnWindowFocus: false,
    staleTime: 1000 * 30, // 30 seconds
  });

export const useProfiles = () =>
  useQuery({
    ...ordersQueries.profiles(),
    staleTime: 60000,
  });

export const useOrdersItems = () =>
  useQuery({
    ...ordersQueries.orderItems(),
    staleTime: 1000 * 60,
  });

export const useOrderDetail = (invoice) =>
  useQuery({
    ...ordersQueries.orderDetail(invoice),
    staleTime: 1000 * 60, // 1 minute
  });
