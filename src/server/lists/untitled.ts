import "server-only";
import {getTranslations} from "next-intl/server";

/**
 * Names a link's item when its preview finds no product name, in the language of the person adding it
 * ("Something from UNIQLO"), like a name they type. They can still change it.
 */
export async function untitledLinkName() {
  const t = await getTranslations("lists");
  return (store: string) => t("untitledLink", {store});
}
