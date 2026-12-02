export function isGoogleReviewUrl(value) {
  if (typeof value !== 'string' || /[\s"'<>]/.test(value)) return false;
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !u.port && ['g.page','search.google.com','maps.app.goo.gl','www.google.com'].includes(u.hostname); } catch { return false; }
}
export async function resolveReviewDestination(db, userId, url, resendId) {
  const {data: profile, error} = await db.from('profiles').select('organization_id,can_request_google_reviews').eq('id',userId).maybeSingle();
  if (error || !profile?.organization_id || profile.can_request_google_reviews === false) return null;
  if (resendId) {
    const {data: row,error: historyError} = await db.from('review_requests').select('review_url').eq('organization_id',profile.organization_id).eq('id',resendId).maybeSingle();
    return !historyError && isGoogleReviewUrl(row?.review_url) && row.review_url === url ? {organizationId:profile.organization_id,url:row.review_url} : null;
  }
  if (!isGoogleReviewUrl(url)) return null;
  const {data: offices,error: officeError} = await db.from('company_offices').select('id').eq('organization_id',profile.organization_id).eq('is_active',true).eq('google_review_url',url).limit(1);
  return !officeError && offices?.length ? {organizationId:profile.organization_id,url} : null;
}
