import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { QUERY_KEYS } from "@/constants/queryKeys";
import { getOfflineProductPage, getSavedOfflineProducts } from "@/offline/product/offlineProductList.service";
import { getOfflineSaleOrderPriceLevels, getOfflineSaleOrderProductFilters, getOfflineSaleOrderProductPage } from "@/offline/saleOrderMasters.service";
import type { OfflineProductFilters } from "@/offline/product/productMasterRepository";
import type { FilterType } from "@/offline/productFilter/productFilterMasterRepository";
import { productService } from "@/services/product.service";
import type { CreateProductPayload } from "@/types/product";
import type { SaleMode } from "@/types/sale";

const PRODUCTS_STALE_TIME = 5 * 60_000;

type UseInfiniteProductListQueryParams = {
  cmp_id: string;
  limit?: number;
  search?: string;
  brand?: string;
  category?: string;
  subcategory?: string;
  forSale?: boolean;
  saleMode?: SaleMode;
  saleId?: string;
  enabled?: boolean;
};

export const productQueryKeys = {
  detail: (
    productId: string,
    cmp_id = "",
    saleMode: SaleMode = "sale",
    saleId = "",
  ) => [
    ...QUERY_KEYS.products,
    "detail",
    productId,
    cmp_id,
    ...(saleMode === "van_sale" ? [saleMode, ...(saleId ? [saleId] : [])] : []),
  ],
  priceLevels: (cmp_id: string) => ["price-levels", cmp_id],
  brands: (cmp_id: string) => [...QUERY_KEYS.products, "brands", cmp_id],
  categories: (cmp_id: string) => [...QUERY_KEYS.products, "categories", cmp_id],
  subcategories: (cmp_id: string) => [
    ...QUERY_KEYS.products,
    "subcategories",
    cmp_id,
  ],
  godowns: (cmp_id: string) => [...QUERY_KEYS.products, "godowns", cmp_id],
  infiniteList: (
    cmp_id: string,
    limit = 20,
    search = "",
    brand = "",
    category = "",
    subcategory = "",
    forSale = false,
    saleMode: SaleMode = "sale",
    saleId = "",
  ) => [
    ...QUERY_KEYS.products,
    "infinite-list",
    {
      cmp_id,
      limit,
      search,
      brand,
      category,
      subcategory,
      forSale,
      view: "summary",
      ...(saleMode === "van_sale"
        ? { saleMode, ...(saleId ? { saleId } : {}) }
        : {}),
    },
  ],
  vanSaleLists: (cmp_id: string) => [
    ...QUERY_KEYS.products,
    "infinite-list",
    { cmp_id, forSale: true, saleMode: "van_sale" },
  ],
};

export const offlineProductQueryKeys = {
  list: (userId: string, companyId: string, search: string) => [
    "offline-products",
    userId,
    companyId,
    search,
  ],
};

export function useInfiniteOfflineProductListQuery(
  userId: string,
  companyId: string,
  search: string,
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: [...offlineProductQueryKeys.list(userId, companyId, search), "paged"],
    queryFn: ({ pageParam = 1 }) =>
      getOfflineProductPage(userId, companyId, search, pageParam, 20),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => lastPage.hasMore ? lastPage.page + 1 : undefined,
    enabled: Boolean(userId) && Boolean(companyId) && enabled,
  });
}

export function useInfiniteOfflineSaleOrderProducts(
  userId: string, companyId: string, filters: OfflineProductFilters, enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: ["offline-sale-order-products", userId, companyId, filters],
    queryFn: ({ pageParam = 1 }) =>
      getOfflineSaleOrderProductPage(userId, companyId, filters, pageParam, 20),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => lastPage.hasMore ? lastPage.page + 1 : undefined,
    enabled: Boolean(userId) && Boolean(companyId) && enabled,
  });
}

export function useOfflineSaleOrderPriceLevels(userId: string, companyId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["offline-sale-order-price-levels", userId, companyId],
    queryFn: () => getOfflineSaleOrderPriceLevels(userId, companyId),
    enabled: Boolean(userId) && Boolean(companyId) && enabled,
  });
}

export function useOfflineSaleOrderProductFilters(
  userId: string, companyId: string, type: FilterType, enabled: boolean,
) {
  return useQuery({
    queryKey: ["offline-sale-order-product-filters", userId, companyId, type],
    queryFn: () => getOfflineSaleOrderProductFilters(userId, companyId, type),
    enabled: Boolean(userId) && Boolean(companyId) && enabled,
  });
}

export function useOfflineProductListQuery(
  userId: string,
  companyId: string,
  search: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: offlineProductQueryKeys.list(userId, companyId, search),
    queryFn: () => getSavedOfflineProducts(userId, companyId, search),
    enabled: Boolean(userId) && Boolean(companyId) && enabled,
  });
}

export function useBrandListQuery(cmp_id: string, enabled = true) {
  return useQuery({
    queryKey: productQueryKeys.brands(cmp_id),
    queryFn: () => productService.getBrands(cmp_id),
    enabled: Boolean(cmp_id) && enabled,
    staleTime: PRODUCTS_STALE_TIME,
  });
}

export function useGodownListQuery(cmp_id: string, enabled = true) {
  return useQuery({
    queryKey: productQueryKeys.godowns(cmp_id),
    queryFn: () => productService.getGodowns(cmp_id),
    enabled: Boolean(cmp_id) && enabled,
  });
}

export function useCreateProductMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ cmp_id, payload }: { cmp_id: string; payload: CreateProductPayload }) =>
      productService.createProduct(cmp_id, payload),
    onSuccess: async (_product, variables) => {
      await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.products });
      await queryClient.invalidateQueries({ queryKey: productQueryKeys.infiniteList(variables.cmp_id) });
    },
  });
}

export function useProductDetailQuery(
  productId: string,
  cmp_id: string,
  saleMode: SaleMode = "sale",
  saleId = "",
) {
  return useQuery({
    queryKey: productQueryKeys.detail(productId, cmp_id, saleMode, saleId),
    queryFn: ({ signal }) =>
      productService.getProductById(productId, {
        cmp_id,
        signal,
        saleMode,
        saleId,
      }),
    enabled: Boolean(productId) && Boolean(cmp_id),
  });
}

function invalidateProductQueries(queryClient: ReturnType<typeof useQueryClient>, cmp_id: string, productId?: string) {
  void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.products });
  if (productId) void queryClient.removeQueries({ queryKey: productQueryKeys.detail(productId, cmp_id) });
}

export function useUpdateProductMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ cmp_id, productId, payload }: { cmp_id: string; productId: string; payload: CreateProductPayload }) => productService.updateProduct(cmp_id, productId, payload),
    onSuccess: (_product, variables) => invalidateProductQueries(queryClient, variables.cmp_id, variables.productId),
  });
}

export function useArchiveProductMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ cmp_id, productId }: { cmp_id: string; productId: string }) => productService.archiveProduct(cmp_id, productId),
    onSuccess: (_value, variables) => invalidateProductQueries(queryClient, variables.cmp_id, variables.productId),
  });
}

export function useCategoryListQuery(cmp_id: string, enabled = true) {
  return useQuery({
    queryKey: productQueryKeys.categories(cmp_id),
    queryFn: () => productService.getCategories(cmp_id),
    enabled: Boolean(cmp_id) && enabled,
    staleTime: PRODUCTS_STALE_TIME,
  });
}

export function useSubcategoryListQuery(cmp_id: string, enabled = true) {
  return useQuery({
    queryKey: productQueryKeys.subcategories(cmp_id),
    queryFn: () => productService.getSubcategories(cmp_id),
    enabled: Boolean(cmp_id) && enabled,
    staleTime: PRODUCTS_STALE_TIME,
  });
}

export function usePriceLevelListQuery(cmp_id: string, enabled = true) {
  return useQuery({
    queryKey: productQueryKeys.priceLevels(cmp_id),
    queryFn: () => productService.getPriceLevels(cmp_id),
    enabled: Boolean(cmp_id) && enabled,
    staleTime: PRODUCTS_STALE_TIME,
  });
}

export function useInfiniteProductListQuery({
  cmp_id,
  limit = 20,
  search = "",
  brand = "",
  category = "",
  subcategory = "",
  forSale = false,
  saleMode = "sale",
  saleId = "",
  enabled = true,
}: UseInfiniteProductListQueryParams) {
  return useInfiniteQuery({
    queryKey: productQueryKeys.infiniteList(
      cmp_id,
      limit,
      search,
      brand,
      category,
      subcategory,
      forSale,
      saleMode,
      saleId,
    ),
    queryFn: ({ pageParam = 1, signal }) =>
      productService.getProducts({
        page: pageParam,
        limit,
        cmp_id,
        search,
        brand,
        category,
        subcategory,
        forSale,
        saleMode,
        saleId,
        signal,
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.page + 1 : undefined,
    enabled: Boolean(cmp_id) && enabled,
    staleTime: PRODUCTS_STALE_TIME,
  });
}
