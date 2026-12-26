import { timingSafeEqual } from "node:crypto";
import { hasEncryptionKey, sign } from "../secrets";
import { isId } from "../validation";

/** receipt — открыть чек, link — узнать, прошла ли оплата по ссылке. Подпись одного для другого не подходит. */
type Scope = "receipt" | "link";

const signatureOf = (scope: Scope, id: string) => sign(`${scope}:${id}`);

/** Клиент в CRM не входит, поэтому чек открывает подписанный адрес: подобрать его нельзя. Без ключа подписи чеков для клиента нет. */
export const createToken = (scope: Scope, id: string) => (hasEncryptionKey() ? `${id}.${signatureOf(scope, id)}` : null);

export function readToken(scope: Scope, token: string) {
  const [id = "", signature = "", ...rest] = token.split(".");
  if (!hasEncryptionKey() || !isId(id) || rest.length > 0) return null;
  const expected = Buffer.from(signatureOf(scope, id));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected) ? id : null;
}
