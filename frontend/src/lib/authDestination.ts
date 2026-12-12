export function authDestination(next: string | null): string {
  if (!next || !/^\/(?:dashboard|upload|strategy|settings|study\/[^/?#]+)(?:[?#]|$)/.test(next)) {
    return "/dashboard";
  }
  const url = new URL(next, "https://local.invalid");
  if (url.pathname.startsWith("//") || url.pathname === "/auth") return "/dashboard";
  return url.pathname + url.search + url.hash;
}
