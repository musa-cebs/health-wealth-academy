import type { Member } from "@/lib/pocket-coach-prompt";

/**
 * Decides whether a WhatsApp number belongs to a registered distributor.
 * 1) WA_ALLOWLIST and WA_TEST_NUMBERS (comma-separated 27… numbers) for pilots and testers.
 * 2) VENDORAI_MEMBER_URL: Vendor AI looks the number up in the member list and returns
 *    { member_id, name, upline, active } (secured with ACADEMY_API_SECRET).
 */
export type Access = { ok: true; member: Member } | { ok: false; reason: "not_member" | "error" };

export async function verifyMember(phone: string): Promise<Access> {
  // WA_ALLOWLIST (secret) and WA_TEST_NUMBERS (plain, for testers) are both comma-separated and both grant pilot access.
  const allow = `${process.env.WA_ALLOWLIST ?? ""},${process.env.WA_TEST_NUMBERS ?? ""}`.split(",").map((s) => s.trim().replace(/^\+/, "")).filter(Boolean);
  if (allow.includes(phone)) return { ok: true, member: { id: "pilot", name: "there" } };
  const url = process.env.VENDORAI_MEMBER_URL;
  const secret = process.env.ACADEMY_API_SECRET;
  if (!url || !secret) return { ok: false, reason: "not_member" };
  try {
    const r = await fetch(`${url}?phone=${encodeURIComponent(phone)}`, { headers: { Authorization: `Bearer ${secret}` }, cache: "no-store" });
    // A missing route (404), a wrong secret (401) or a server error all mean we could not check: that is a technical error, not "not registered".
    if (!r.ok) { console.error("member lookup failed", r.status); return { ok: false, reason: "error" }; }
    const m = (await r.json()) as { found?: boolean; member_id?: string; name?: string; upline?: string; matches?: number };
    if (!m.found || !m.member_id) return { ok: false, reason: "not_member" };
    if ((m.matches ?? 1) > 1) console.warn("wa member number shared by several members", { from: "…" + phone.slice(-4), matches: m.matches, picked: m.member_id });
    return { ok: true, member: { id: m.member_id, name: m.name || "there", upline: m.upline } };
  } catch (e) {
    console.error("member lookup error", e instanceof Error ? e.message : e);
    return { ok: false, reason: "error" };
  }
}
