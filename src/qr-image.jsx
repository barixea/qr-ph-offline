import { useLayoutEffect, useRef } from "react";
import { drawQr } from "./qr.js";

export function QrImage({ matrix, id, label, size, colors }) {
  const paintRef = useRef(null);
  useLayoutEffect(() => {
    drawQr(paintRef.current, matrix, size, colors);
  }, [matrix, size, colors]);
  return <canvas id={id} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : "true"} ref={paintRef} />;
}
