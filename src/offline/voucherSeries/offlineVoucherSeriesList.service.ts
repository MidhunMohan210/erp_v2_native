import { withOfflineDatabase } from "@/offline/database/database";
import { getVoucherSeriesMasterDownloadStatus } from "./voucherSeriesMasterImport.service";
import { listOfflineVoucherSeries } from "./voucherSeriesMasterRepository";
import type { VoucherSeriesResponse } from "@/types/voucher";

export async function getOfflineSaleOrderSeries(
  userId: string,
  companyId: string,
): Promise<VoucherSeriesResponse> {
  if (!userId.trim() || !companyId.trim()) {
    throw new Error("Sign in and select a company before choosing a voucher series.");
  }
  const status = await getVoucherSeriesMasterDownloadStatus(userId, companyId);
  if (!status.isComplete) {
    throw new Error("Downloaded voucher series are unavailable. Download the Voucher Series master again.");
  }
  const series = await withOfflineDatabase(userId, (database) =>
    listOfflineVoucherSeries(database, companyId, "saleOrder"),
  );
  // SQLite's number is only a preview. Creation still belongs to the backend.
  return {
    series: series.filter((item) =>
      item.voucherType === "saleOrder" &&
      Boolean(item._id?.trim() && item.seriesName?.trim()) &&
      Number.isInteger(item.currentNumber) && item.currentNumber > 0 &&
      Number.isInteger(item.widthOfNumericalPart) && item.widthOfNumericalPart > 0,
    ),
  };
}
