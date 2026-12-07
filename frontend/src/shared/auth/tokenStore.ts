export interface AuthUser {
  id: number;
  email: string;
  full_name: string;
  roles: string[];
  permissions: string[];
  mfa_enabled: boolean;
  must_change_password: boolean;
}

let access: string | null = null;
let user: AuthUser | null = null;
const listeners = new Set<() => void>();
export const tokenStore = {
  get: () => access,
  user: () => user,
  set(token: string | null, identity: AuthUser | null = null) {
    access = token;
    user = identity;
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
