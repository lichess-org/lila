export function initModule(args: {
  platform: string;
  href: string;
  result: string | Record<string, string>;
}): void {
  const msg = { ...args, ok: true };
  if (window.opener && !window.opener.closed) window.opener.postMessage(msg, window.location.origin);
  else new BroadcastChannel('streamer-oauth').postMessage(msg);
  window.close();
  setTimeout(() => window.location.replace(args.href), 500);
}
