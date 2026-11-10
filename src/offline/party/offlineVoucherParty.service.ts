import { withOfflineDatabase } from "@/offline/database/database";
import { getPartyMasterDownloadStatus } from "./partyMasterImport.service";
import {
  getDownloadedPartyById,
  readSavedPartyPage,
  readSavedParties,
  type OfflinePartyPage,
  type SavedOfflineParty,
} from "./partyMasterRepository";

async function requirePartyMaster(userId: string, companyId: string): Promise<void> {
  if (!userId.trim() || !companyId.trim()) {
    throw new Error("Sign in and select a company before choosing a customer.");
  }
  const status = await getPartyMasterDownloadStatus(userId, companyId);
  if (!status.isComplete) {
    throw new Error("Downloaded customers are unavailable. Download the Party master again.");
  }
}

export async function getOfflineVoucherPartyPage(
  userId: string,
  companyId: string,
  search: string,
  page: number,
  limit: number,
  partyType = "",
): Promise<OfflinePartyPage> {
  await requirePartyMaster(userId, companyId);
  return withOfflineDatabase(userId, (database) =>
    readSavedPartyPage(database, companyId, search, page, limit, partyType, true),
  );
}

function isValidCustomer(
  party: SavedOfflineParty,
  companyId: string,
  partyType: string,
): boolean {
  return (
    party.cmp_id === companyId && party.sync_status === "synced" &&
    Boolean(party._id?.trim() && party.partyName?.trim()) &&
    (!partyType || party.partyType === partyType)
  );
}

export async function listOfflineVoucherParties(
  userId: string,
  companyId: string,
  search: string,
  partyType = "",
): Promise<SavedOfflineParty[]> {
  await requirePartyMaster(userId, companyId);
  const parties = await withOfflineDatabase(userId, (database) =>
    readSavedParties(database, companyId, search, partyType, true),
  );
  return parties.filter((party) => isValidCustomer(party, companyId, partyType));
}

export async function getOfflineVoucherParty(
  userId: string,
  companyId: string,
  partyId: string,
  partyType = "",
): Promise<SavedOfflineParty> {
  await requirePartyMaster(userId, companyId);
  if (!partyId.trim()) throw new Error("The selected customer is unavailable.");
  const party = await withOfflineDatabase(userId, (database) =>
    getDownloadedPartyById(database, companyId, partyId, partyType),
  );
  if (!party || party._id !== partyId || !isValidCustomer(party, companyId, partyType)) {
    throw new Error("The selected customer is unavailable. Choose another customer.");
  }
  return party;
}
