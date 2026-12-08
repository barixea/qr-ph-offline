import { useEffect } from "react";

export function qrExpiry(qr) {
  const time = Date.parse(qr?.expires_at);
  return Number.isFinite(time) ? time : Infinity;
}

export function useDeadline(time, onDeadline) {
  useEffect(() => {
    if (!Number.isFinite(time)) return;
    const timer = setTimeout(onDeadline, Math.max(0, time - Date.now()));
    return () => clearTimeout(timer);
  }, [time, onDeadline]);
}
