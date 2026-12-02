import api from "@/services/api";
import type { StaffUser } from "@/types/user";

export type UserCompanyConfig = {
  _id: string;
  userId: string;
  companyId: string;
  vanGodownId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type VanAllocation = {
  userId: string;
  companyId: string;
  vanGodownId: string | null;
};

function vanUrl(companyId: string, staffId?: string): string {
  return staffId
    ? `/api/users/staff/${staffId}/companies/${companyId}/van`
    : `/api/users/me/companies/${companyId}/van`;
}

export type StaffUserPayload = {
  userName: string;
  mobileNumber: string;
  email: string;
  role: string;
  password?: string;
};

export const userService = {
  createStaff: async (payload: StaffUserPayload) => {
    const response = await api.post("/api/users/staff", payload);
    return response.data;
  },

  getUsers: async (): Promise<StaffUser[]> => {
    const response = await api.get<StaffUser[]>("/api/users/staff");
    return response.data || [];
  },

  getUserById: async (id: string): Promise<StaffUser> => {
    const response = await api.get<StaffUser>(`/api/users/staff/${id}`);
    return response.data;
  },

  updateUser: async (id: string, payload: StaffUserPayload) => {
    const response = await api.put(`/api/users/staff/${id}`, payload);
    return response.data;
  },

  deleteUser: async (id: string): Promise<void> => {
    await api.delete(`/api/users/staff/${id}`);
  },

  getStaffCompanies: async (id: string): Promise<UserCompanyConfig[]> => {
    const response = await api.get<UserCompanyConfig[]>(`/api/users/staff/${id}/companies`);
    return response.data;
  },

  allocateCompany: async (id: string, companyId: string): Promise<void> => {
    await api.post(`/api/users/staff/${id}/companies`, { companyId });
  },

  revokeCompany: async (id: string, companyId: string): Promise<void> => {
    await api.delete(`/api/users/staff/${id}/companies/${companyId}`);
  },

  getVanAllocation: async (companyId: string, staffId?: string): Promise<VanAllocation> => {
    const response = await api.get<VanAllocation>(vanUrl(companyId, staffId));
    return response.data;
  },

  setVanAllocation: async (
    companyId: string,
    vanGodownId: string,
    staffId?: string,
  ): Promise<VanAllocation> => {
    const response = await api.put<VanAllocation>(vanUrl(companyId, staffId), { vanGodownId });
    return response.data;
  },

  removeVanAllocation: async (companyId: string, staffId?: string): Promise<VanAllocation> => {
    const response = await api.delete<VanAllocation>(vanUrl(companyId, staffId));
    return response.data;
  },
};
