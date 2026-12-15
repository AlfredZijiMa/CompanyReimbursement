import { newId } from "./id";
type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const slot = (actor: number) => `reimbursement:create:${actor}`;
// Store only an opaque request key, never claim data or authentication tokens.
export function createIntent(storage: TabStorage, actor: number): string {
  const existing = storage.getItem(slot(actor));
  if (existing) return existing;
  const key = newId();
  storage.setItem(slot(actor), key);
  return key;
}
export function completeIntent(
  storage: TabStorage,
  actor: number,
  key: string,
) {
  if (storage.getItem(slot(actor)) === key) storage.removeItem(slot(actor));
}
