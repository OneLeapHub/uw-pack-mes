import { http } from './http';

export type RoleCode = 'worker' | 'leader' | 'quality' | 'warehouse' | 'statistician' | 'manager' | 'admin';

export interface UserProfile {
  id: string;
  employeeNo: string;
  name: string;
  roleCode: RoleCode;
  roleLabel: string;
  workshopCode: string | null;
  workshopName: string | null;
  allWorkshops: boolean;
}

export interface MockAccountsResult {
  mode: string;
  accounts: UserProfile[];
}

export const authApi = {
  mockAccounts: () => http.get<MockAccountsResult>('/auth/mock-accounts'),
  mockLogin: (employeeNo: string) =>
    http.post<{ user: UserProfile; expiresAt: string }>('/auth/mock-login', { employeeNo }),
  me: () => http.get<UserProfile>('/auth/me'),
  logout: () => http.post<{ ok: boolean }>('/auth/logout'),
};

export const ROLE_ORDER: RoleCode[] = [
  'worker',
  'leader',
  'quality',
  'warehouse',
  'statistician',
  'manager',
  'admin',
];

export const WORKSHOP_LABEL: Record<string, string> = {
  CHAO_HAN: '超焊车间',
  BAN_BAO: '板包车间',
};