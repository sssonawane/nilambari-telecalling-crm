export type Role = 'OWNER' | 'ADMIN' | 'CALLER';

export type AuthUser = {
  id: string;
  role: Role;
  loginId: string;
  fullName: string;
  mobile: string;
};

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export {};
