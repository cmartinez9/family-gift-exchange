import "@/styles/tokens.css";
import type {Viewport} from "next";
import {AppChrome} from "@/components/ui/app-chrome";
import {BackTrailScope} from "@/components/ui/back-trail";
import {YarnPaints} from "@/components/ui/knit/knit-svg";
import {familjen} from "@/styles/fonts";
import {WoolGround} from "@/components/ui/wool-ground";
import {hasLocale, NextIntlClientProvider} from "next-intl";
import {getTranslations, setRequestLocale} from "next-intl/server";
import {notFound} from "next/navigation";
import type {ReactNode} from "react";
import {RememberIconSignIn} from "@/components/home-screen/remember-icon-sign-in";
import {RegisterNotificationWorker} from "@/components/notifications/register-worker";
import {routing} from "@/i18n/routing";
import {HelpingBanner, layoutViewer, trailScope} from "./helping/banner";

export async function generateMetadata({params}: {params: Promise<{locale: string}>}) {
  const {locale} = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const t = await getTranslations({locale, namespace: "home"});
  return {title: t("title"), icons: {apple: "/gift-192.png"}, manifest: `/${locale}/install.webmanifest`};
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({locale}));
}

export const viewport: Viewport = {viewportFit: "cover", themeColor: "#B41C30"};

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{locale: string}>;
}) {
  const {locale} = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  setRequestLocale(locale);
  const ui = await getTranslations({locale, namespace: "ui"});
  const viewer = await layoutViewer();

  return (
    <html lang={locale} className={familjen.variable}>
      <body>
        <WoolGround />
        <YarnPaints />
        <NextIntlClientProvider messages={null}>
          <AppChrome tabsLabel={ui("tabs.label")} undoLabel={ui("undo")} tabs={{
            home: {label: ui("tabs.home"), href: "/"},
            list: {label: ui("tabs.list"), href: "/lists"},
            family: {label: ui("tabs.family"), href: "/family"},
          }} />
        </NextIntlClientProvider>
        <HelpingBanner />
        <NextIntlClientProvider><BackTrailScope scope={trailScope()}>{children}</BackTrailScope></NextIntlClientProvider>
        <RegisterNotificationWorker />
        <RememberIconSignIn sessionId={viewer?.sessionId ?? null} />
      </body>
    </html>
  );
}
