import { cookies } from "next/headers";
import { DESIGN_COOKIE, MENU_COOKIE, toDesign, toMenu } from "./config";

/** Вид интерфейса, выбранный в этом браузере. */
export const currentDesign = async () => toDesign((await cookies()).get(DESIGN_COOKIE)?.value);
export const currentMenu = async () => toMenu((await cookies()).get(MENU_COOKIE)?.value);
