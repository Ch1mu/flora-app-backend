export type RequestUser = {
  role: 'ADMIN' | 'USUARIO' | 'GESTOR';
  branchIds: number[];
  id: number;
  name: string;
  email: string;
  isActive: boolean;
};
