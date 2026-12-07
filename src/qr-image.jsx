import { useLayoutEffect, useRef } from "react";
import { drawQr, loadQrArtwork } from "./qr.js";

export function QrImage({ matrix, id, label, size, colors }) {
  const paintRef = useRef(null);
  useLayoutEffect(() => {
    const canvas = paintRef.current;
    let current = true;
    drawQr(canvas, matrix, size, colors);
    if (colors?.artwork) loadQrArtwork(colors.artwork).then(image => {
      if (current && image) drawQr(canvas, matrix, size, colors, image);
    });
    return () => { current = false; };
  }, [matrix, size, colors]);
  return <canvas id={id} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : "true"} ref={paintRef} />;
}
