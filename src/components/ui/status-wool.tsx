import {useId} from "react";

export function StatusWool() {
  const id = useId();
  return <>
    <svg className="fge-status-wool" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-top`} x2="0" y2="1">
          <stop className="fge-status-wool-middle" stopOpacity="0" />
          <stop className="fge-status-wool-middle" offset="1" stopOpacity="0.75" />
        </linearGradient>
        <linearGradient id={`${id}-low`} x2="0" y2="1">
          <stop className="fge-status-wool-middle" stopOpacity="0.75" />
          <stop className="fge-status-wool-low" offset="1" stopOpacity="0.75" />
        </linearGradient>
        <radialGradient id={`${id}-light`} cx="0.5" cy="0" r="0.7" gradientTransform="translate(0.5 0) scale(1.3 1) translate(-0.5 0)">
          <stop className="fge-status-wool-light" />
          <stop className="fge-status-wool-light" offset="1" stopOpacity="0" />
        </radialGradient>
      </defs>
      <svg width="100%" height="480"><rect width="100%" height="100%" fill={`url(#${id}-top)`} /></svg>
      <svg width="100%" y="480" className="fge-status-wool-tail"><rect width="100%" height="100%" fill={`url(#${id}-low)`} /></svg>
      <svg width="100%" height="480"><rect width="100%" height="100%" fill={`url(#${id}-light)`} /></svg>
    </svg>
    <div className="fge-status-yarn fge-status-yarn-red" />
    <div className="fge-status-yarn fge-status-yarn-pine" />
  </>;
}
