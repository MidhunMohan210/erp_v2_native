import * as SecureStore from "expo-secure-store";

import type { User } from "@/store/authSlice";
import type { CompanySummary } from "@/types/company";

export const OFFLINE_AUTHORIZATION_KEY = "offline.authorization.v1";
export const OFFLINE_AUTHORIZATION_VALIDITY_MS = 7 * 24 * 60 * 60 * 1000;

export type OfflineAuthorization = {
  user: User;
  token: string;
  company: CompanySummary;
  verifiedAt: number;
};

// Only a server-authenticated session with a confirmed company may renew this record.
export async function saveOfflineAuthorization(
  user: User,
  token: string,
  company: CompanySummary,
): Promise<number> {
  const verifiedAt = Date.now();
  await SecureStore.setItemAsync(OFFLINE_AUTHORIZATION_KEY, JSON.stringify({
    user,
    token,
    company,
    verifiedAt,
  }));
  return verifiedAt;
}

export async function readOfflineAuthorization(
  user: User,
  token: string,
): Promise<OfflineAuthorization | null> {
  const saved = await SecureStore.getItemAsync(OFFLINE_AUTHORIZATION_KEY);
  if (!saved) return null;
  try {
    const value: unknown = JSON.parse(saved);
    if (!value || typeof value !== "object") return null;
    const record = value as Partial<OfflineAuthorization>;
    const company = record.company;
    if (
      record.token !== token ||
      record.user?._id !== user._id ||
      record.user?.name !== user.name ||
      record.user?.email !== user.email ||
      record.user?.role !== user.role ||
      typeof company?._id !== "string" || !company._id ||
      typeof company.name !== "string" ||
      (company.state !== undefined && typeof company.state !== "string") ||
      (company.email !== undefined && typeof company.email !== "string") ||
      (company.mobile !== undefined && typeof company.mobile !== "string") ||
      (company.place !== undefined && typeof company.place !== "string") ||
      (company.country !== undefined && typeof company.country !== "string") ||
      (company.logo !== undefined && typeof company.logo !== "string") ||
      (company.type !== undefined && company.type !== "integrated" && company.type !== "standalone") ||
      typeof record.verifiedAt !== "number" ||
      !Number.isFinite(record.verifiedAt) ||
      record.verifiedAt > Date.now() ||
      Date.now() - record.verifiedAt >= OFFLINE_AUTHORIZATION_VALIDITY_MS
    ) return null;
    return record as OfflineAuthorization;
  } catch {
    return null;
  }
}
