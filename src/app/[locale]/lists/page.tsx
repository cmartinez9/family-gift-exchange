import {getFormatter, getTranslations} from "next-intl/server";
import {Avatar} from "@/components/ui/avatar";
import {Card, Chevron, IconDisc, ListRow, Rows, stackRow, stackWords} from "@/components/ui/card";
import {cn} from "@/components/ui/cn";
import {TextField} from "@/components/ui/inputs";
import {KnitIn} from "@/components/ui/motion/knit-in";
import {AppLink} from "@/components/ui/navigation";
import {PageTitle, SectionHeading} from "@/components/ui/page-header";
import {Pass} from "@/components/ui/pass";
import {Screen} from "@/components/ui/screen";
import {requireViewer} from "@/server/auth";
import {getListExchangeCard, listFamilyWishlists} from "@/server/lists";
import {getListRecipient} from "@/server/lists/my-person";
import {questionSummary} from "@/server/lists/questions";
import {saveBudget} from "./actions";
import {ListForm} from "./controls";
import {splitFamilyLists} from "./family-list-order";
import {tabHrefs} from "./tabs";

/**
 * Family: your person first, on the pass, then everyone else. Your own list is the My list tab, so it is
 * not repeated here.
 */
export default async function FamilyListsPage() {
  const viewer = await requireViewer();
  const [members, exchange, asked, t, questions, format] = await Promise.all([
    listFamilyWishlists(viewer), getListExchangeCard(viewer), questionSummary(viewer), getTranslations("lists"),
    getTranslations("questions"), getFormatter(),
  ]);
  const recipientId = await getListRecipient(viewer, exchange?.id);
  const names = new Map(members.map(({id, name}) => [id, name]));
  const family = members.filter(({id}) => id !== viewer.actingAs);
  const {recipient, others} = splitFamilyLists(family, recipientId);
  const canSetBudget = viewer.isOrganizer && viewer.actingAs === viewer.personId;
  const money = (amount: string) => format.number(Number(amount), {style: "currency", currency: "USD"});
  const sub = ({id, helperId, itemCount, ready}: (typeof members)[number]) => {
    // a list with things but no sizes yet says so; an empty one already does
    const listed = itemCount && !ready ? `${t("itemCount", {count: itemCount})} · ${t("notReady")}` : t("itemCount", {count: itemCount});
    const onList = asked.perPerson.get(id) ?? 0;
    const things = onList ? `${listed} · ${questions("count", {count: onList})}` : listed;
    if (helperId === viewer.personId) return `${t("helpedByYou")} · ${things}`;
    const helper = helperId ? names.get(helperId) : undefined;
    return helper ? `${t("helpedBy", {name: helper})} · ${things}` : things;
  };
  return (
    <Screen tab="family" tabHrefs={tabHrefs(viewer)} name={t("familyLists")}>
      <PageTitle title={t("familyLists")} count={t("peopleCount", {count: family.length})} />
      <KnitIn className="flex flex-col">
        {exchange && recipient && (
          <div className="px-edge pt-4">
            {/* your person's one page, as from Home */}
            <Pass name={recipient.name} lead={t("passLead")} onlyYou={t("onlyYou")} href={`/exchanges/${exchange.id}`}
              openLabel={t("openPerson", {name: recipient.name})}
              budget={exchange?.budgetAmount ? money(exchange.budgetAmount) : undefined} />
          </div>
        )}
        <div className="px-edge pt-4">
          {/* every question on everyone's list, in one place; nobody sees who asked */}
          <AppLink href="/lists/questions" transition="push" className="fge-press block rounded-card" data-family-questions="">
            <Card as="span" className={cn("flex-row items-center gap-3.5 py-5 pr-4 pl-4", stackRow)}>
              <IconDisc icon="message" />
              <span className={cn("flex min-w-0 flex-1 flex-col", stackWords)}>
                <span className="text-card-title">{questions("familyRow")}</span>
                <span className="text-body text-muted-ink">
                  {[questions("familyCount", {count: asked.total}), asked.newAnswers ? questions("newAnswers", {count: asked.newAnswers}) : null]
                    .filter(Boolean).join(" · ")}
                </span>
              </span>
              <Chevron />
            </Card>
          </AppLink>
        </div>
        {recipient && others.length > 0 && <SectionHeading title={t("restOfFamily")} />}
        {others.length > 0 && (
          <div className={recipient ? "px-edge" : "px-edge pt-3"}>
            <Card flush className="px-[18px] py-1">
              <Rows as="ul">
                {others.map((member) => (
                  <li key={member.id}>
                    <AppLink href={`/lists/${member.id}`} transition="push" className="fge-press block rounded-[24px]">
                      <ListRow as="span" lead={<Avatar name={member.name} />} title={member.name} sub={sub(member)}
                        trail={<Chevron />} className="min-h-[76px]" />
                    </AppLink>
                  </li>
                ))}
              </Rows>
            </Card>
          </div>
        )}
        {exchange && (canSetBudget || exchange.budgetAmount !== null) && (
          <section aria-label={exchange.name} className="flex flex-col">
            <SectionHeading title={exchange.name} className="[&_h2]:break-words" />
            <div className="px-edge pb-6">
              <Card>
                <p className="text-card-title">{exchange.budgetAmount === null ? t("noBudget") : t("budgetAmount", {amount: money(exchange.budgetAmount)})}</p>
                {canSetBudget && (
                  <ListForm action={saveBudget.bind(null, exchange.id)} label={t("saveBudget")} className="pt-3">
                    <TextField name="budget" label={t("budget")} hint={t("budgetHelp")} defaultValue={exchange.budgetAmount ?? ""}
                      inputMode="decimal" maxLength={11} />
                  </ListForm>
                )}
              </Card>
            </div>
          </section>
        )}
      </KnitIn>
    </Screen>
  );
}
