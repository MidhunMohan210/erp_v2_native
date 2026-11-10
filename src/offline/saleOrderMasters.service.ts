import { withOfflineDatabase } from "@/offline/database/database";
import { getProductMasterDownloadStatus, validateDownloadedProducts } from "@/offline/product/productMasterImport.service";
import { getOfflineProduct, listOfflineSaleOrderProductPage, type OfflineProductFilters } from "@/offline/product/productMasterRepository";
import { getPriceLevelMasterDownloadStatus } from "@/offline/priceLevel/priceLevelMasterImport.service";
import { listOfflinePriceLevels, validateOfflinePriceLevels } from "@/offline/priceLevel/priceLevelMasterRepository";
import { getProductFilterMasterStatus } from "@/offline/productFilter/productFilterMasterImport.service";
import { listOfflineProductFilters, type FilterType } from "@/offline/productFilter/productFilterMasterRepository";
import { getAdditionalChargeMasterDownloadStatus } from "@/offline/additionalCharge/additionalChargeMasterImport.service";
import { listOfflineAdditionalCharges, validateOfflineAdditionalCharges } from "@/offline/additionalCharge/additionalChargeMasterRepository";

function requireScope(userId: string, companyId: string): void {
  if (!userId.trim() || !companyId.trim()) {
    throw new Error("Sign in and select a company before using offline masters.");
  }
}

export async function getOfflineSaleOrderProductPage(
  userId: string, companyId: string, filters: OfflineProductFilters, page: number, limit: number,
) {
  requireScope(userId, companyId);
  if (!(await getProductMasterDownloadStatus(userId, companyId)).isComplete) {
    throw new Error("Download the Product master for this company first.");
  }
  return withOfflineDatabase(userId, (database) =>
    listOfflineSaleOrderProductPage(database, companyId, filters, page, limit));
}

export async function getOfflineSaleOrderProduct(userId: string, companyId: string, productId: string) {
  requireScope(userId, companyId);
  if (!productId.trim() || !(await getProductMasterDownloadStatus(userId, companyId)).isComplete) {
    throw new Error("This offline Product is unavailable.");
  }
  const product = await withOfflineDatabase(userId, (database) => getOfflineProduct(database, companyId, productId));
  if (!product) throw new Error("This offline Product is no longer available. Refresh the list.");
  // The downloaded record supplies units, taxes, stock and price levels to the existing draft logic.
  validateDownloadedProducts([product], companyId);
  return product;
}

export async function getOfflineSaleOrderPriceLevels(userId: string, companyId: string) {
  requireScope(userId, companyId);
  if (!(await getPriceLevelMasterDownloadStatus(userId, companyId)).isComplete) {
    throw new Error("Download the Price Level master for this company first.");
  }
  const levels = await withOfflineDatabase(userId, (database) => listOfflinePriceLevels(database, companyId));
  validateOfflinePriceLevels(companyId, levels);
  return levels;
}

export async function getOfflineSaleOrderProductFilters(userId: string, companyId: string, type: FilterType) {
  requireScope(userId, companyId);
  if (!(await getProductFilterMasterStatus(userId, companyId)).isComplete) {
    throw new Error("Download the Product Filter master for this company first.");
  }
  const filters = await withOfflineDatabase(userId, (database) => listOfflineProductFilters(database, companyId, type));
  if (filters.some((filter) => !filter._id?.trim() || !filter.name?.trim() || filter.filterType !== type ||
    (type === "subcategory" && !filter.categoryId?.trim()))) {
    throw new Error("Saved Product Filters are invalid. Download them again.");
  }
  return filters.map((filter) => ({ id: filter._id, label: filter.name, categoryId: filter.categoryId ?? undefined }));
}

export async function getOfflineSaleOrderAdditionalCharges(userId: string, companyId: string) {
  requireScope(userId, companyId);
  if (!(await getAdditionalChargeMasterDownloadStatus(userId, companyId)).isComplete) {
    throw new Error("Download the Additional Charge master for this company first.");
  }
  const charges = await withOfflineDatabase(userId, (database) => listOfflineAdditionalCharges(database, companyId));
  validateOfflineAdditionalCharges(companyId, charges);
  return charges.map((charge) => ({ ...charge, hsn: charge.hsn ?? undefined }));
}
