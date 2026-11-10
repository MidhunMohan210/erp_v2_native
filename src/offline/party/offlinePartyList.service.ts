import { withOfflineDatabase } from "@/offline/database/database";

import {
  readSavedPartyPage,
  readSavedParties,
  type OfflinePartyPage,
  type SavedOfflineParty,
} from "./partyMasterRepository";

export function getOfflinePartyPage(
  userId: string,
  companyId: string,
  search: string,
  page: number,
  limit: number,
): Promise<OfflinePartyPage> {
  if (!userId.trim() || !companyId.trim()) {
    throw new Error("Sign in and select a company before viewing offline Parties.");
  }
  return withOfflineDatabase(userId, (database) =>
    readSavedPartyPage(database, companyId, search, page, limit),
  );
}

export async function getSavedOfflineParties(
  userId: string,
  companyId: string,
  search: string,
): Promise<SavedOfflineParty[]> {
  if (!userId.trim() || !companyId.trim()) {
    throw new Error("Sign in and select a company before viewing offline Parties.");
  }

  // Database access is user-scoped; the repository applies company and search filters.
  return withOfflineDatabase(userId, (database) =>
    readSavedParties(database, companyId, search),
  );
}
