import "@/styles/tokens.css";
import type {ReactNode} from "react";
import {StatusEdge} from "@/components/ui/app-chrome";
import {YarnPaints} from "@/components/ui/knit/knit-svg";
import {familjen} from "@/styles/fonts";

export default function DevLayout({children}: {children: ReactNode}) {
  return (
    <html lang="en" className={familjen.variable}>
      <body><YarnPaints /><StatusEdge />{children}</body>
    </html>
  );
}
