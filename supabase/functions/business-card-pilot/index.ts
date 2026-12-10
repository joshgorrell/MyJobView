// Temporary Electronic Life device-validation endpoint. Remove after the pilot.
const pilot = { slug: "josh", dealer: "elife" };
const noStore = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

async function rows(table: string, select: string, filters: Record<string, string>) {
  const base = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const url = new URL(`${base}/rest/v1/${table}`);
  url.search = new URLSearchParams({ select, ...filters });
  const response = await fetch(url, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Card lookup failed");
  return await response.json();
}

Deno.serve(async (request) => {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: noStore });
  try {
    const [dealer] = await rows("organizations", "id", {
      subdomain: `eq.${pilot.dealer}`, is_active: "is.true", limit: "1",
    });
    if (!dealer) return Response.json(null, { status: 404, headers: noStore });

    const [card] = await rows("business_cards",
      "user_id,full_name,title,email,phone,photo_url,banner_url,bio,linkedin_url,organization_id", {
        slug: `eq.${pilot.slug}`, is_active: "is.true", limit: "1",
      });
    if (!card || (card.organization_id && card.organization_id !== dealer.id)) {
      return Response.json(null, { status: 404, headers: noStore });
    }

    const scoped = { organization_id: `eq.${dealer.id}` };
    const [[profile], employees, [branding], offices] = await Promise.all([
      rows("profiles", "first_name,last_name,avatar_url", { ...scoped, id: `eq.${card.user_id}`, is_active: "is.true", limit: "1" }),
      rows("employees", "employment_status", { ...scoped, user_id: `eq.${card.user_id}` }),
      rows("company_settings", "company_name,company_logo_url,website,business_card_banner_url,business_card_use_shared_banner", { ...scoped, limit: "1" }),
      rows("company_offices", "office_name,phone,address_line1,address_line2,city,state,zip", { ...scoped, is_active: "is.true", order: "display_order.asc" }),
    ]);
    if (!profile || !employees.some((employee: { employment_status: string }) => employee.employment_status === "active") || !branding) {
      return Response.json(null, { status: 404, headers: noStore });
    }

    const avatar = profile.avatar_url || card.photo_url;
    const digest = avatar ? await crypto.subtle.digest("SHA-256", new TextEncoder().encode(avatar)) : null;
    const avatarVersion = digest && Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");

    // Only this filtered public projection crosses the service-role boundary.
    return Response.json({
      name: card.full_name, first: profile.first_name, last: profile.last_name,
      title: card.title, email: card.email, phone: card.phone,
      avatarVersion,
      banner: branding.business_card_use_shared_banner ? branding.business_card_banner_url : card.banner_url,
      bio: card.bio, linkedin: card.linkedin_url,
      company: branding.company_name, logo: branding.company_logo_url,
      website: branding.website, offices,
    }, { headers: noStore });
  } catch {
    return Response.json(null, { status: 503, headers: noStore });
  }
});
