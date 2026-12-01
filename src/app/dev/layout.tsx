import "@/styles/tokens.css";
import type {ReactNode} from "react";
import type {Viewport} from "next";
import {StatusEdge} from "@/components/ui/app-chrome";
import {YarnPaints} from "@/components/ui/knit/knit-svg";
import {familjen} from "@/styles/fonts";
import {WoolGround} from "@/components/ui/wool-ground";

export const viewport: Viewport = {viewportFit: "cover", themeColor: "#B41C30"};

export default function DevLayout({children}: {children: ReactNode}) {
  return (
    <html lang="en" className={familjen.variable}>
      <body><WoolGround /><YarnPaints /><StatusEdge />{children}</body>
    </html>
  );
}
