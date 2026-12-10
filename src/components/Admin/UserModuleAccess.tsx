import './UserManagement.css';
import { PermissionStatus } from './PermissionStatus';
import { useEffect, useState } from "react";
import { X, Shield } from "lucide-react";
import { supabase } from "../../lib/supabase";
import {
  effectiveModuleAccess,
  combineRolePageGrants,
  isPermissionModule,
  notifyPermissionsChanged,
  permissionLabel,
  permissionOverridesMap,
  uniquePermissionModules,
} from "../../lib/permissionCatalog";

interface Props {
  userId?: string;
  userName: string;
  userRoleId: string | null;
  onClose: () => void;
  inline?: boolean;
  previewRole?: string;
  savedRoleIds?: readonly string[];
  roleName?: string;
  additionalRoles?: { id: string; name: string }[];
  previewClassification?: string;
  signInEnabled?: boolean;
  onChanged?: () => void;
  stagedChanges?: ReadonlyMap<string, boolean | null>;
  onStage?: (keys: string[], value: boolean | null) => void;
}
interface Module {
  id: string;
  department_id: string;
  module_key: string;
  display_name: string;
  description: string | null;
  is_active: boolean;
}
interface Department {
  id: string;
  display_name: string;
}
interface Override {
  module_id: string;
  override_type: string;
}

export function UserModuleAccess({
  userId,
  userName,
  userRoleId,
  onClose,
  inline = false,
  onChanged,
  previewRole,
  savedRoleIds,
  roleName,
  additionalRoles = [],
  previewClassification,
  signInEnabled = true,
  stagedChanges,
  onStage,
}: Props) {
  const [modules, setModules] = useState<Module[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [grantsByRole, setGrantsByRole] = useState<{ role_id: string; module_id: string; has_access: boolean }[]>([]);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [role, setRole] = useState("");
  const [classification, setClassification] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<"revoke" | "role" | "bulk" | null>(null);
  const [bulkEditing, setBulkEditing] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [overridesOnly, setOverridesOnly] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loadedFor, setLoadedFor] = useState("");
  const roleSet = [userRoleId, ...additionalRoles.map(role => role.id)].filter(Boolean).join(",");
  const savedRoleSet = savedRoleIds?.join(",") ?? roleSet;
  const requestedRoleSet = [...new Set([...roleSet.split(","), ...savedRoleSet.split(",")].filter(Boolean))].join(",");
  const identity = `${userId}:${roleSet}:${savedRoleSet}`;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadedFor("");
    setError("");
    Promise.all([
      supabase
        .from("department_modules")
        .select("*")
        .eq("is_active", true)
        .order("sort_order"),
      supabase
        .from("departments")
        .select("id,display_name")
        .eq("is_active", true)
        .order("sort_order"),
      requestedRoleSet
        ? supabase.from("role_module_access").select("role_id,module_id,has_access,roles!inner(is_active)")
            .in("role_id", requestedRoleSet.split(",")).eq("roles.is_active", true)
        : Promise.resolve({ data: [], error: null }),
      userId
        ? supabase.from("user_permission_overrides").select("module_id,override_type").eq("user_id", userId)
        : Promise.resolve({ data: [], error: null }),
      userId
        ? supabase.from("profiles").select("role,employment_classification").eq("id", userId).single()
        : Promise.resolve({ data: null, error: null }),
    ])
      .then(([m, d, grants, exceptions, profile]) => {
        if (cancelled) return;
        for (const result of [m, d, grants, exceptions, profile])
          if (result.error) throw result.error;
        const availableDepartments = new Set((d.data || []).map(department => department.id));
        setModules((m.data || []).filter(module => availableDepartments.has(module.department_id) && isPermissionModule(module)));
        setDepartments(d.data || []);
        setGrantsByRole(grants.data || []);
        setOverrides(exceptions.data || []);
        setRole(profile.data?.role || "");
        setClassification(profile.data?.employment_classification || "");
        setLoadedFor(identity);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message || "Unable to load page access.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, identity, requestedRoleSet, reload]);

  const overrideMap = permissionOverridesMap(overrides);
  for (const { id, module_key } of modules) {
    if (!stagedChanges?.has(module_key)) continue;
    const value = stagedChanges.get(module_key);
    if (value == null) overrideMap.delete(id);
    else overrideMap.set(id, value);
  }
  const effectiveRole = previewRole || role;
  const effectiveClassification = previewClassification ?? classification;
  const pages = uniquePermissionModules(modules);
  const selectedIds = new Set(roleSet.split(","));
  const savedIds = new Set(savedRoleSet.split(","));
  const roleAccess = combineRolePageGrants(grantsByRole.filter(grant => selectedIds.has(grant.role_id)));
  const access = (key: string, inherited = false) => {
    if (key === "my_time_off" && effectiveClassification !== "employee") return false;
    return effectiveModuleAccess(
      key,
      modules,
      roleAccess,
      inherited ? new Map() : overrideMap,
      effectiveRole,
    );
  };
  const individualAccess = (key: string) => {
    const values = modules.filter(module => module.module_key === key).map(module => overrideMap.get(module.id));
    return values.includes(false) ? 'deny' : values.includes(true) ? 'allow' : 'default';
  };
  function grantingRoles(key: string) {
    const ids = new Set(modules.filter(module => module.module_key === key).map(module => module.id));
    const grantedBy = new Set(grantsByRole.filter(grant => selectedIds.has(grant.role_id) && grant.has_access && ids.has(grant.module_id)).map(grant => grant.role_id));
    return [{ id: userRoleId, name: roleName }, ...additionalRoles].filter(role => role.id && grantedBy.has(role.id)).map(role => role.name).filter(Boolean);
  }
  const hasOverride = (key: string) => individualAccess(key) !== "default";
  const locked = (key: string) =>
    effectiveRole === "admin" ||
    key === "settings" ||
    key === "feature_suggestions" ||
    (key === "my_time_off" && effectiveClassification !== "employee");

  async function change(keys: string[], value: boolean | null) {
    if (loading || saving || loadedFor !== identity) return;
    if (onStage) {
      onStage(keys.filter((key) => !locked(key)), value);
      return;
    }
    if (!userId) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const { error: failure } = await supabase.rpc(
        "set_user_page_permissions",
        {
          p_user_id: userId,
          p_module_keys: keys.filter((k) => !locked(k)),
          p_has_access: value,
        },
      );
      if (failure) throw failure;
      setMessage(
        value === null
          ? "Role defaults restored."
          : "Page access saved immediately.",
      );
      setReload((v) => v + 1);
      notifyPermissionsChanged();
      onChanged?.();
    } catch (e: any) {
      setError(e.message || "Page access was not saved.");
    } finally {
      setSaving(false);
    }
  }

  const eligibleKeys = pages.map((m) => m.module_key).filter((key) => !locked(key));
  const selectedKeys = eligibleKeys.filter((key) => selection.has(key));
  const desired = (key: string) => dialog === "revoke" ? false : dialog === "role" ? access(key, true) : selection.has(key);
  const toGrant = eligibleKeys.filter((key) => desired(key) && !access(key));
  const toRevoke = eligibleKeys.filter((key) => !desired(key) && access(key));

  async function applyReviewed() {
    if (!dialog || saving || loading || loadedFor !== identity) return;
    const mode = dialog;
    if (onStage) {
      if (mode === "bulk") {
        onStage(selectedKeys, true);
        onStage(eligibleKeys.filter((key) => !selection.has(key)), false);
      } else {
        onStage(eligibleKeys, mode === "role" ? null : false);
      }
      setDialog(null);
      setBulkEditing(false);
      return;
    }
    if (!userId) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      if (mode === "bulk") {
        const { error: failure } = await supabase.rpc("set_user_page_permissions_bulk", {
          p_user_id: userId,
          p_grant_keys: selectedKeys,
          p_revoke_keys: eligibleKeys.filter((key) => !selection.has(key)),
        });
        if (failure) throw failure;
      } else {
        const { error: failure } = await supabase.rpc("set_user_page_permissions", {
          p_user_id: userId,
          p_module_keys: eligibleKeys,
          p_has_access: mode === "role" ? null : false,
        });
        if (failure) throw failure;
      }
      setDialog(null);
      setBulkEditing(false);
      setMessage(mode === "role" ? "Role page defaults restored." : "Page permissions updated.");
      setReload((v) => v + 1);
      notifyPermissionsChanged();
      onChanged?.();
    } catch (e: any) {
      setError((e.message || "Unable to apply page permissions.") + " Reload to verify saved access.");
      setReload((v) => v + 1);
    } finally {
      setSaving(false);
    }
  }

  const ready = !loading && loadedFor === identity;
  const search = query.trim().toLowerCase();
  const filtering = !!search || overridesOnly;
  const visiblePages = pages.filter(page => {
    if (overridesOnly && !hasOverride(page.module_key) && !stagedChanges?.has(page.module_key)) return false;
    const department = departments.find(item => item.id === page.department_id);
    return !search || [permissionLabel(page.module_key, page.display_name), page.display_name, page.description, department?.display_name, ...grantingRoles(page.module_key)]
      .some(value => value?.toLowerCase().includes(search));
  });
  const rolesChanged = !!savedRoleIds && (effectiveRole !== role || selectedIds.size !== savedIds.size ||
    [...selectedIds].some(id => !savedIds.has(id)));
  const savedRoleAccess = combineRolePageGrants(grantsByRole.filter(grant => savedIds.has(grant.role_id)));
  const roleChanges = { gained: [] as string[], lost: [] as string[] };
  if (ready && rolesChanged) {
    for (const page of pages) {
      if (page.module_key === "my_time_off" && effectiveClassification !== "employee") continue;
      const before = effectiveModuleAccess(page.module_key, modules, savedRoleAccess, overrideMap, role);
      const after = access(page.module_key);
      if (before !== after) roleChanges[after ? "gained" : "lost"].push(permissionLabel(page.module_key, page.display_name));
    }
  }

  const content = (
    <div className="space-y-3 min-w-0 mjv-permission-grid">
      {!inline && (
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-bold text-xl text-primary">Page Access</h2>
            <p className="text-sm text-secondary">{userName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close page access"
            className="p-3"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}
      <p className="text-sm text-secondary flex gap-2">
        <Shield className="w-5 h-5 shrink-0" />
        <span>
          Pages inherit role defaults. Individual exceptions survive role changes.
          {onStage ? " Review the effective access below, then select Save Changes." : " Individual page changes save immediately. Bulk changes require confirmation."}
        </span>
      </p>
      {!signInEnabled && <p className="rounded-lg border border-subtle bg-surface p-3 text-sm text-secondary">
        Sign-in is suspended. This preview shows the access that applies when sign-in is restored.
      </p>}
      {ready && rolesChanged && (
        <section aria-label="Role change preview" className="space-y-2 rounded-lg border border-subtle bg-surface p-3 text-sm">
          <h3 className="font-semibold text-primary">Role change preview</h3>
          <p className="text-xs text-muted">Compares page access with the saved roles, using the current individual overrides.</p>
          {roleChanges.gained.length === 0 && roleChanges.lost.length === 0
            ? <p>No effective page access changes.</p>
            : <div className="grid gap-3 sm:grid-cols-2">
              <div><p className="font-medium text-success">Access gained ({roleChanges.gained.length})</p>
                <ul className="pl-4 list-disc">{roleChanges.gained.map(label => <li key={label}>{label}</li>)}</ul></div>
              <div><p className="font-medium text-danger">Access lost ({roleChanges.lost.length})</p>
                <ul className="pl-4 list-disc">{roleChanges.lost.map(label => <li key={label}>{label}</li>)}</ul></div>
            </div>}
        </section>
      )}
      {ready && (
        <div className="flex flex-wrap items-center gap-2">
          <input aria-label="Search page permissions" type="search" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
            placeholder="Search pages, departments, or roles" className="min-h-11 min-w-0 flex-[1_1_14rem] rounded-lg border border-subtle bg-surface px-3 text-sm" />
          <label className="inline-flex min-h-11 items-center gap-2 px-2 text-sm">
            <input type="checkbox" checked={overridesOnly} onChange={event => setOverridesOnly(event.target.checked)} />
            Overrides only
          </label>
          {filtering && <button type="button" className="min-h-11 px-2 text-sm underline" onClick={() => { setQuery(""); setOverridesOnly(false); }}>Clear filters</button>}
        </div>
      )}
      {effectiveRole !== "admin" && !loading && loadedFor === identity && (
        <div className="rounded-lg border border-subtle p-3 space-y-3">
          <div>
            <p className="font-semibold text-primary">Page Permissions</p>
            <p className="text-xs text-secondary">{onStage ? "Bulk actions require review before they are staged." : "Individual page changes save immediately. Bulk actions require confirmation."}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={saving || !eligibleKeys.length} onClick={() => setDialog("revoke")}
              className="min-h-11 px-3 rounded border border-red-500/50 text-red-500 text-sm">Revoke All</button>
            <button type="button" disabled={saving || !eligibleKeys.length} onClick={() => setDialog("role")}
              className="min-h-11 px-3 rounded border border-subtle text-sm">Grant Role</button>
            <button type="button" disabled={saving || !eligibleKeys.length} onClick={() => {
              if (bulkEditing) { setBulkEditing(false); return; }
              setSelection(new Set(eligibleKeys.filter((key) => access(key))));
              setQuery("");
              setOverridesOnly(false);
              setBulkEditing(true);
              setExpanded(new Set(departments.map((d) => d.id)));
            }} className="min-h-11 px-3 rounded border border-subtle text-sm">{bulkEditing ? "Cancel Bulk" : "Bulk Grant"}</button>
          </div>
          {bulkEditing && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-secondary">{selectedKeys.length} pages selected. Check or uncheck pages below, then review.</span>
              <button type="button" onClick={() => setSelection(new Set(eligibleKeys))} className="min-h-11 px-3 rounded border border-subtle text-sm">Select All</button>
              <button type="button" onClick={() => setSelection(new Set())} className="min-h-11 px-3 rounded border border-subtle text-sm">Clear</button>
              <button type="button" onClick={() => setDialog("bulk")} className="min-h-11 px-3 rounded bg-primary text-white text-sm">Review Changes</button>
            </div>
          )}
        </div>
      )}
      {dialog && (
        <div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-3 sm:p-6" onMouseDown={(e) => e.stopPropagation()}>
          <div role="dialog" aria-modal="true" aria-label="Review page permission changes"
            className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-xl bg-canvas text-primary border border-subtle p-4 sm:p-6 space-y-4">
            <h3 className="text-lg font-semibold">Review Page Permission Changes</h3>
            <p className="text-sm text-secondary">
              {dialog === "revoke" ? `Revoke all ${eligibleKeys.length} eligible pages for ${userName}, overriding role defaults.`
                : dialog === "role" ? `Replace ${userName}'s page exceptions with the saved defaults for their assigned role.`
                : `Apply the selected page permissions for ${userName}. Unchecked eligible pages will be revoked.`}
              {" "}Administrator-only and universal pages are unchanged. Separate action permissions are unaffected.
            </p>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-lg border border-subtle p-3"><strong>{toGrant.length}</strong> pages to grant</div>
              <div className="rounded-lg border border-subtle p-3"><strong>{toRevoke.length}</strong> pages to revoke</div>
            </div>
            {toGrant.length > 0 && <div><p className="font-semibold text-sm text-green-600">Grant access</p><p className="text-sm text-secondary">{toGrant.map((key) => permissionLabel(key, pages.find((p) => p.module_key === key)?.display_name || key)).join(", ")}</p></div>}
            {toRevoke.length > 0 && <div><p className="font-semibold text-sm text-red-500">Revoke access</p><p className="text-sm text-secondary">{toRevoke.map((key) => permissionLabel(key, pages.find((p) => p.module_key === key)?.display_name || key)).join(", ")}</p></div>}
            {!toGrant.length && !toRevoke.length && <p className="text-sm text-secondary">No effective page access changes. Existing exceptions may still be updated.</p>}
            {error && <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-600">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" disabled={saving} onClick={() => setDialog(null)} className="min-h-11 px-4 rounded border border-subtle">{dialog === "bulk" ? "Back to Editing" : "Cancel"}</button>
              <button type="button" disabled={saving} onClick={() => void applyReviewed()} className="min-h-11 px-4 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium transition-colors disabled:opacity-50">{saving ? "Saving…" : dialog === "revoke" ? "Confirm Revoke All" : dialog === "role" ? "Apply Role Permissions" : "Confirm & Apply"}</button>
            </div>
          </div>
        </div>
      )}
      {effectiveRole === "admin" && (
        <p className="p-3 rounded bg-amber-500/10 text-sm">
          Administrators have full system access. Use a limited role to restrict
          this user.
        </p>
      )}
      {loading && <p role="status">Loading saved page permissions…</p>}
      {error && (
        <p role="alert" className="text-red-600 p-3 rounded bg-red-500/10">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-green-600">
          {message}
        </p>
      )}
      <fieldset
        disabled={loading || saving || loadedFor !== identity}
        className="space-y-3 min-w-0"
      >
        {ready && filtering && visiblePages.length === 0 && <p role="status" className="rounded-lg border border-subtle p-3 text-sm text-muted">No matching page permissions.</p>}
        {ready && departments.map((d) => {
          const list = visiblePages.filter((m) => m.department_id === d.id);
          const open = filtering || expanded.has(d.id);
          if (!list.length) return null;
          return (
            <section
              key={d.id}
              className="rounded-lg border border-subtle overflow-hidden"
            >
              <div className="bg-elevated px-3">
                <button
                  type="button"
                  aria-expanded={open}
                  disabled={filtering}
                  onClick={() =>
                    setExpanded((current) => {
                      const next = new Set(current);
                      next.has(d.id) ? next.delete(d.id) : next.add(d.id);
                      return next;
                    })
                  }
                  className="min-h-11 w-full text-left text-sm font-semibold"
                >
                  {d.display_name} ·{" "}
                  {list.filter((m) => access(m.module_key)).length}/
                  {list.length} pages
                </button>

              </div>
              {open && (
                <div className="divide-y divide-subtle">
                  <div aria-hidden className="mjv-permission-grid-heading gap-2 px-3 py-2 text-xs font-medium text-secondary">
                    <span>Page</span><span>Role default</span><span>Effective</span><span>{bulkEditing ? 'Select page' : 'Individual access'}</span>
                  </div>
                  {list.map((m) => (
                    <div
                      key={m.id}
                      className="mjv-permission-grid-row grid items-center gap-2 px-3 py-2"
                    >
                      <div className="mjv-permission-grid-wide min-w-0">
                        <p className="text-sm font-medium">
                          {permissionLabel(m.module_key, m.display_name)}
                          {hasOverride(m.module_key) && (
                            <span className="ml-2 text-xs text-amber-600">
                              Individual exception
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-secondary">
                          {m.module_key === "my_time_off" &&
                          effectiveClassification !== "employee"
                            ? "Employees only."
                            : m.module_key === "settings"
                              ? "Administrator role required."
                              : onStage && grantingRoles(m.module_key).length
                                ? `Granted by ${grantingRoles(m.module_key).join(", ")}`
                                : null}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="mjv-permission-grid-label text-xs text-muted">Role default</span>
                        <PermissionStatus allowed={access(m.module_key, true)} label={access(m.module_key, true) ? 'Role default allows access' : 'Role default denies access'} />
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="mjv-permission-grid-label text-xs text-muted">Effective</span>
                        <PermissionStatus allowed={access(m.module_key)} label={access(m.module_key) ? 'Effective access: Allowed' : 'Effective access: Denied'} />
                      </div>
                      <div className="mjv-permission-grid-wide flex min-w-0 items-center gap-2">
                        {!onStage && !bulkEditing && hasOverride(m.module_key) && !locked(m.module_key) && (
                          <button
                            type="button"
                            onClick={() => change([m.module_key], null)}
                            className="min-h-11 text-xs px-2 underline"
                          >
                            Use Role Default
                          </button>
                        )}
                        {bulkEditing && !locked(m.module_key) ? (
                          <input type="checkbox" aria-label={`Select ${permissionLabel(m.module_key, m.display_name)}`}
                            checked={selection.has(m.module_key)} onChange={(e) => setSelection((current) => {
                              const next = new Set(current);
                              if (e.target.checked) next.add(m.module_key); else next.delete(m.module_key);
                              return next;
                            })} className="h-5 w-5" />
                        ) : onStage && !locked(m.module_key) ? (
                          <select aria-label={`Individual access for ${permissionLabel(m.module_key, m.display_name)}`}
                            value={individualAccess(m.module_key)}
                            onChange={event => void change([m.module_key], event.target.value === "default" ? null : event.target.value === "allow")}
                            className="min-h-10 w-full min-w-0 rounded-lg border border-subtle bg-surface px-2 text-xs">
                            <option value="default">Role default · {access(m.module_key, true) ? 'Allow' : 'Deny'}</option>
                            <option value="allow">Allow</option>
                            <option value="deny">Deny</option>
                          </select>
                        ) : <button
                          type="button"
                          aria-label={`Access ${permissionLabel(m.module_key, m.display_name)}`}
                          aria-pressed={access(m.module_key)}
                          disabled={locked(m.module_key)}
                          onClick={() =>
                            change([m.module_key], !access(m.module_key))
                          }
                          className={`min-h-11 px-3 text-sm rounded ${access(m.module_key) ? "bg-green-600 text-white" : "bg-elevated border border-subtle"}`}
                        >
                          {access(m.module_key) ? "Allowed" : "Not Allowed"}
                        </button>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </fieldset>
    </div>
  );
  return inline ? (
    content
  ) : (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Page access"
        className="w-full max-w-4xl max-h-[90dvh] overflow-y-auto bg-canvas text-primary rounded-xl p-4 sm:p-6"
      >
        {content}
      </div>
    </div>
  );
}
