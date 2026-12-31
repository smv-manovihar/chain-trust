/** Employees work in the manufacturer portal. */
export const dashboardPath = (role: string): string =>
  role === "customer" ? "/customer" : "/manufacturer";
