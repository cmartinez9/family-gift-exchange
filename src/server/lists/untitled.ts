import "server-only";
import {getTranslations} from "next-intl/server";

/**
 * Names a link's item when its preview finds no product name, in the saving person's language
 * ("Something from UNIQLO").
 */
export async function untitledLinkName() {
  const t = await getTranslations("lists");
  return (store: string) => t("untitledLink", {store});
}
