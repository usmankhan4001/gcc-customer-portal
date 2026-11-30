/** How a client proves it is really them before deleting: password, else a WhatsApp code, else typing DELETE only. */
export type DeletionMethod = 'password' | 'code' | 'confirm';

export function deletionMethod(user: { password_hash: string | null; whatsapp_number: string }): DeletionMethod {
  if (user.password_hash) return 'password';
  // Accounts without a real number hold a "temp_" placeholder, so no code can reach them.
  return /^\+?[\d\s()-]{7,}$/.test(user.whatsapp_number) ? 'code' : 'confirm';
}
