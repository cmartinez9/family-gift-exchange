import type {ComponentProps} from "react";
import {cn} from "./cn";

export function Actions({className, children, ...rest}: ComponentProps<"div">) {
  return (
    <div className={cn("fge-actions", className)} {...rest}>
      <div aria-hidden="true" className="fge-actions-ground"><div className="fge-wool-paint" /></div>
      {children}
    </div>
  );
}
