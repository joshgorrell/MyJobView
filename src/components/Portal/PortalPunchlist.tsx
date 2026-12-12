import { AddressAutocomplete } from '../Shared/AddressAutocomplete';
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../contexts/AuthContext";
import { supabase } from "../../lib/supabase";
import { SupportPhotos } from "../Shared/SupportPhotos";
import { requestConfirmation } from "../../lib/feedback";

interface Item {
  id: string;
  description: string;
  status: string;
  progress: string;
  source: string;
  requested: boolean;
  photos: string[];
  legacy_photos?: string[];
}
interface Project {
  id: string;
  name: string;
  number: string;
  end_date: string;
  days_remaining: number;
  can_submit: boolean;
  tasks: Item[];
}
interface Service {
  id: string;
  description: string;
  status: string;
  created_at: string;
  photos: string[];
}
interface Support {
  submission_updates_enabled?: boolean;
  submission_updates?: Array<{ request_id: string; project_id: string; item_count: number; submitted_at: string }>;
  organization_id: string;
  vip_service_access: boolean;
  projects: Project[];
  requests: Service[];
  legacy_items: Array<{ id: string; description: string; status: string }>;
}
const statusLabel = (value: string) =>
  ({
    open: "Open",
    pending: "Open",
    partial: "In progress",
    blocked: "Needs follow-up",
    completed: "Completed",
    cancelled: "Cancelled",
    requested: "Requested",
    scheduled: "Scheduled",
    closed: "Closed",
    in_progress: "In progress",
    needs_more_info: "More information needed",
  })[value] || value;
const dateLabel = (value: string) =>
  new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString();

function ProjectScopeNotice() {
  return <p className="text-sm text-gray-600 leading-relaxed">
    <strong>For your existing project only.</strong> Project Punchlist is for completing and fine-tuning the work included in your agreed project scope. New equipment, upgrades, and other additions are not included. For additional work, <a href="/portal?tab=messages" className="text-blue-700 underline">send us a message</a> or contact your sales representative.
  </p>;
}

export function PortalPunchlist({
  previewContactId,
  isEmbedded = false,
  initialView = "projects",
  showProjects = true,
  showServiceRequests = true,
}: {
  previewContactId?: string;
  isEmbedded?: boolean;
  initialView?: "projects" | "service";
  showProjects?: boolean;
  showServiceRequests?: boolean;
} = {}) {
  const { profile, user } = useAuth();
  const contactId =
    previewContactId ||
    new URLSearchParams(window.location.search).get("contact") ||
    sessionStorage.getItem("admin_impersonating_contact") ||
    profile?.contact_id ||
    user?.app_metadata?.contact_id;
  const preview = !!(
    previewContactId ||
    new URLSearchParams(window.location.search).get("contact") ||
    sessionStorage.getItem("admin_impersonating_contact")
  );
  const [data, setData] = useState<Support | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [requestedView, setView] = useState<"projects" | "service">(
    !isEmbedded && new URLSearchParams(window.location.search).get("tab") === "service-requests" ? "service" : initialView,
  );
  const view = !showProjects ? "service" : !showServiceRequests ? "projects" : requestedView;
  const title = showProjects && showServiceRequests ? "Punchlist & Service Requests"
    : showProjects ? "Project Punchlist" : "VIP Service Requests";
  const [projectId, setProjectId] = useState("");
  const [description, setDescription] = useState("");
  const [address, setAddress] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [message, setMessage] = useState("");
  const generation = useRef(0);
  const writing = useRef(false);
  const submission = useRef(crypto.randomUUID());
  const visitSubmission = useRef(crypto.randomUUID());
  const uploaded = useRef<string[]>([]);
  const [pendingPhotos, setPendingPhotos] = useState<{ projectId: string; itemId: string; files: File[]; batch: string; paths: string[] } | null>(null);
  const load = useCallback(async () => {
    const version = ++generation.current;
    if (!contactId) {
      setError("Open your customer portal access link to continue.");
      setLoading(false);
      return;
    }
    const { data: result, error: failure } = await supabase.rpc(
      "get_customer_support",
      { p_contact_id: contactId },
    );
    if (version !== generation.current) return;
    if (failure) setError(failure.message);
    else {
      setData(result);
      setError("");
      setProjectId((previous) =>
        result.projects.some((p: Project) => p.id === previous)
          ? previous
          : result.projects[0]?.id || "",
      );
    }
    setLoading(false);
  }, [contactId]);
  useEffect(() => {
    setData(null);
    setLoading(true);
    void load();
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      window.clearInterval(timer);
      generation.current++;
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [load]);
  useEffect(() => {
    if (!description && !files.length && !pendingPhotos && !editingId) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [description, files.length, pendingPhotos, editingId]);
  const project = data?.projects.find((p) => p.id === projectId);
  useEffect(() => {
    setSelected([]);
    visitSubmission.current = crypto.randomUUID();
  }, [projectId]);
  async function updateSubmissionPreference(enabled: boolean) {
    if (preview || busy || !contactId) return;
    setBusy(true);
    try {
      const { error: failure } = await supabase.rpc('set_test_tune_submission_updates', { p_contact_id: contactId, p_enabled: enabled });
      if (failure) throw failure;
      await load();
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  async function uploadPhotos() {
    if (!data) return [];
    for (let i = uploaded.current.length; i < files.length; i++) {
      const file = files[i];
      const extension =
        file.type === "image/png"
          ? "png"
          : file.type === "image/webp"
            ? "webp"
            : "jpg";
      const path = `${data.organization_id}/${contactId}/${submission.current}/${i}.${extension}`;
      const { error: failure } = await supabase.storage
        .from("portal-support")
        .upload(path, file, { upsert: false });
      if (failure && !/already exists|duplicate/i.test(failure.message))
        throw failure;
      uploaded.current.push(path);
    }
    return uploaded.current;
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (writing.current || preview) return;
    writing.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const photos = await uploadPhotos();
      const { error: failure } =
        view === "projects"
          ? await supabase.rpc("submit_project_punchlist_item", {
              p_project_id: projectId,
              p_description: description,
              p_submission_id: submission.current,
              p_photos: photos,
            })
          : await supabase.rpc("submit_vip_service_request", {
              p_contact_id: contactId,
              p_description: description,
              p_address: address,
              p_submission_id: submission.current,
              p_photos: photos,
            });
      if (failure) throw failure;
      setDescription("");
      setFiles([]);
      uploaded.current = [];
      submission.current = crypto.randomUUID();
      setMessage(
        view === "projects"
          ? "Item added. Select items and request service when ready."
          : "Service request submitted. This is not a confirmed appointment. Our team will contact you to arrange service.",
      );
      await load();
    } catch (failure) {
      setError(
        (failure as { message?: string }).message ||
          "Your submission could not be saved. Your draft is still here; please retry.",
      );
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  async function saveDraftEdit() {
    if (!editingId || !editingText.trim() || writing.current || preview) return;
    writing.current = true; setBusy(true); setError("");
    try {
      const { error: failure } = await supabase.rpc("update_customer_punchlist_draft", {
        p_project_id: projectId, p_task_id: editingId, p_description: editingText.trim(),
      });
      if (failure) throw failure;
      setEditingId(null); setEditingText(""); setMessage("Punchlist item updated.");
      await load();
    } catch (failure) { setError((failure as Error).message || "Unable to update item."); }
    finally { writing.current = false; setBusy(false); }
  }
  async function addDraftPhotos(itemId: string, newFiles: File[]) {
    if (!data || !contactId || !newFiles.length || busy || writing.current || preview) return;
    const project = data.projects.find(p => p.id === projectId);
    const item = project?.tasks.find(t => t.id === itemId);
    if (!item || (item.photos?.length || 0) + newFiles.length > 10 ||
        newFiles.some(file => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024)) {
      setError('Use up to 10 total JPG, PNG or WebP photos, each under 10 MB.');
      return;
    }
    const retry = pendingPhotos?.projectId === projectId && pendingPhotos.itemId === itemId && pendingPhotos.files === newFiles;
    const packet = retry && pendingPhotos ? pendingPhotos : { projectId, itemId, files: newFiles, batch: crypto.randomUUID(), paths: [] as string[] };
    setPendingPhotos(packet);
    writing.current = true; setBusy(true); setError('');
    try {
      const { batch, paths } = packet;
      for (let index = paths.length; index < newFiles.length; index++) {
        const file = newFiles[index];
        const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
        const path = `${data.organization_id}/${contactId}/${batch}/${index}.${ext}`;
        const { error: uploadError } = await supabase.storage.from('portal-support').upload(path, file, { upsert: false });
        if (uploadError && !/already exists|duplicate/i.test(uploadError.message)) throw uploadError;
        paths.push(path);
      }
      const { error: failure } = await supabase.rpc('add_customer_punchlist_draft_photos', {
        p_project_id: projectId, p_task_id: itemId, p_photos: paths,
      });
      if (failure) throw failure;
      setPendingPhotos(null);
      setMessage('Photos added to your punchlist item.');
      await load();
    } catch (failure) { setError((failure as Error).message || 'Unable to add photos.'); }
    finally { writing.current = false; setBusy(false); }
  }
  async function removeDraftItem(itemId: string) {
    if (writing.current || preview || !(await requestConfirmation("Remove this unsubmitted punchlist item?"))) return;
    writing.current = true; setBusy(true); setError("");
    try {
      const { error: failure } = await supabase.rpc("remove_customer_punchlist_draft", { p_project_id: projectId, p_task_id: itemId });
      if (failure) throw failure;
      setSelected(current => current.filter(id => id !== itemId));
      if (editingId === itemId) setEditingId(null);
      setMessage("Punchlist item removed."); await load();
    } catch (failure) { setError((failure as Error).message || "Unable to remove item."); }
    finally { writing.current = false; setBusy(false); }
  }
  async function requestVisit() {
    if (writing.current || !selected.length || preview) return;
    writing.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { error: failure } = await supabase.rpc(
        "request_project_punchlist_visit",
        {
          p_project_id: projectId,
          p_task_ids: selected,
          p_submission_id: visitSubmission.current,
        },
      );
      if (failure) throw failure;
      setSelected([]);
      visitSubmission.current = crypto.randomUUID();
      setMessage("Visit request submitted. This is not a confirmed appointment. Our team will contact you to arrange a date.");
      await load();
    } catch (failure) {
      setError(
        (failure as { message?: string }).message ||
          "The visit could not be requested.",
      );
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  async function changeView(next: "projects" | "service") {
    if (next === "projects" ? !showProjects : !showServiceRequests) return;
    if (description || files.length) {
      if (!(await requestConfirmation("Discard this unsent draft?"))) return;
    }
    setView(next);
    setDescription("");
    setFiles([]);
    uploaded.current = [];
    submission.current = crypto.randomUUID();
    setMessage("");
  }
  const content = (
    <section
      aria-label={title}
      className="space-y-4 rounded-2xl bg-gray-50 p-4 sm:p-6 text-gray-900"
    >
      <div>
        <h1 className="text-xl font-bold">{title}</h1>
        <p className="text-sm text-gray-600">
          {showProjects && showServiceRequests ? "Project punchlist and ongoing VIP support."
            : showProjects ? "Shared project items and included Test & Tune adjustments."
            : "Online service requests for eligible VIP customers."}
        </p>
      </div>
      {preview && (
        <p className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm">
          Customer preview — submissions are disabled.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {showProjects && showServiceRequests && <button
          disabled={busy}
          onClick={() => changeView("projects")}
          aria-pressed={view === "projects"}
          className={`min-h-11 rounded-xl px-4 border ${view === "projects" ? "bg-blue-600 text-white" : "bg-white"}`}
        >
          Project Punchlist
        </button>}
        {showProjects && showServiceRequests && <button
          disabled={busy}
          onClick={() => changeView("service")}
          aria-pressed={view === "service"}
          className={`min-h-11 rounded-xl px-4 border ${view === "service" ? "bg-blue-600 text-white" : "bg-white"}`}
        >
          VIP Service Requests
        </button>}
        <button
          disabled={busy}
          onClick={() => void load()}
          className="min-h-11 px-3 underline"
        >
          Refresh
        </button>
      </div>
      {showProjects && data?.submission_updates_enabled !== undefined && <label className="flex min-h-11 items-center gap-2 text-sm text-gray-600"><input type="checkbox" checked={data.submission_updates_enabled} disabled={preview || busy} onChange={e => void updateSubmissionPreference(e.target.checked)} />Show Test &amp; Tune submission updates in my portal</label>}
      {showProjects && !!data?.submission_updates?.length && <details className="rounded-xl border p-3"><summary>Service request updates ({data.submission_updates.length})</summary><ul className="space-y-2 pt-2">{data.submission_updates.map(update => <li key={update.request_id} className="text-sm">Your service request for {update.item_count} punchlist item{update.item_count === 1 ? '' : 's'} was submitted on {new Date(update.submitted_at).toLocaleDateString()}. Our team will contact you to arrange a date. This is not a confirmed appointment.</li>)}</ul></details>}
      {loading && <p>Loading your items…</p>}
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 text-red-700 p-3">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="rounded-xl bg-green-50 text-green-800 p-3">
          {message}
        </p>
      )}
      {data && view === "projects" && (
        <>
          <p className="text-sm text-gray-600">
            Add project items from substantial completion through the end of
            Test & Tune. Afterward, you can still track shared items until they
            are resolved.
          </p>
          {!!data.projects.length && (
            <label className="block font-medium">
              Project
              <select
                disabled={busy}
                value={projectId}
                onChange={async (event) => {
                  const nextProjectId = event.target.value;
                  if (description || files.length) {
                    if (!(await requestConfirmation("Discard this unsent draft?"))) return;
                  }
                  setProjectId(nextProjectId);
                  setDescription("");
                  setFiles([]);
                  uploaded.current = [];
                  submission.current = crypto.randomUUID();
                }}
                className="block w-full min-h-11 border rounded-xl p-3 mt-1 bg-white"
              >
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.number} · {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!data.projects.length && (
            <p className="bg-white rounded-xl border p-4">
              Your project punchlist becomes available at substantial
              completion.
            </p>
          )}
          {project && (
            <>
              <aside aria-label="Test & Tune access" className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-2 text-sm">
                <h2 className="font-semibold text-base text-gray-900">{project.can_submit
                  ? `Test & Tune · ${project.days_remaining === 0 ? 'Ends today' : `${project.days_remaining} day${project.days_remaining === 1 ? '' : 's'} remaining`}`
                  : project.days_remaining > 0 ? 'Project Punchlist · Submissions paused' : 'Test & Tune · Ended'}</h2>
                <p>{project.can_submit
                  ? `Your included project punchlist access is active through ${dateLabel(project.end_date)}. Add items and request a visit while this period is active.`
                  : project.days_remaining > 0 ? 'View-only. New submissions are paused. You can still track your shared items.'
                  : `View-only. Your included Test & Tune period ended ${dateLabel(project.end_date)}.`}</p>
                <p><strong>Test &amp; Tune expiration:</strong> {dateLabel(project.end_date)}</p>
                <ProjectScopeNotice />
                <p><strong>What happens afterward?</strong> This project punchlist becomes view-only. Unfinished items remain for our team to resolve.</p>
                {showServiceRequests && <p>{data.vip_service_access
                  ? 'Your active VIP plan lets you submit new general service requests online. Plan benefits determine any service charges.'
                  : 'For ongoing support after Test & Tune, ask our team about VIP service. You can still view your project history without a VIP plan.'}</p>}
                {showServiceRequests && <button type="button" disabled={busy} onClick={() => changeView('service')} className="min-h-11 text-blue-700 underline">{data.vip_service_access ? 'Open VIP Service Requests' : 'Explore VIP Service Access'}</button>}
              </aside>
              <div className="space-y-3">
                {project.tasks.map((item) => (
                  <article
                    key={item.id}
                    className="rounded-xl border bg-white p-4 space-y-2"
                  >
                    <div className="flex gap-3 items-start">
                      {project.can_submit &&
                        !preview &&
                        item.status === "open" &&
                        !item.requested && (
                          <input
                            type="checkbox"
                            disabled={busy}
                            aria-label={`Select ${item.description} for service`}
                            checked={selected.includes(item.id)}
                            onChange={(e) => {
                              setSelected((current) =>
                                e.target.checked
                                  ? [...current, item.id]
                                  : current.filter((id) => id !== item.id),
                              );
                              visitSubmission.current = crypto.randomUUID();
                            }}
                            className="w-5 h-5 mt-1 shrink-0"
                          />
                        )}
                      <p className="whitespace-pre-wrap break-words flex-1">
                        {item.description}
                      </p>
                    </div>
                    <p className="text-sm text-gray-600">
                      {statusLabel(
                        item.status === "open" ? item.progress : item.status,
                      )}
                      {item.requested && " · Visit requested"} ·{" "}
                      {item.source === "customer"
                        ? "Added by you"
                        : "Shared by our team"}
                    </p>
                    {item.source === "customer" && item.status === "open" && !item.requested && project.can_submit && !preview && (
                      editingId === item.id ? <div className="space-y-2">
                        <textarea aria-label="Edit punchlist description" value={editingText} onChange={e => setEditingText(e.target.value)} maxLength={10000} className="w-full min-w-0 min-h-24 rounded-lg border p-3 text-base" />
                        <div className="flex gap-2"><button type="button" disabled={busy || !editingText.trim()} onClick={() => void saveDraftEdit()} className="min-h-11 rounded-lg bg-blue-600 px-3 text-white">Save</button><button type="button" disabled={busy} onClick={() => setEditingId(null)} className="min-h-11 px-3">Cancel</button></div>
                      </div> : <button type="button" disabled={busy} onClick={() => { setEditingId(item.id); setEditingText(item.description); }} className="min-h-11 text-sm text-blue-700 underline">Edit item</button>
                    )}
                    {item.source === "customer" && item.status === "open" && !item.requested && project.can_submit && !preview && <button type="button" disabled={busy} onClick={() => void removeDraftItem(item.id)} className="min-h-11 text-sm text-red-700 underline">Remove item</button>}
                    {item.source === "customer" && item.status === "open" && !item.requested && project.can_submit && !preview && (
                      <label className="block text-sm text-blue-700">
                        Add photos (up to 10 total)
                        <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy || Boolean(pendingPhotos) || (item.photos?.length || 0) >= 10}
                          className="mt-1 block w-full min-w-0 max-w-full text-base" onChange={event => {
                            const chosen = Array.from(event.currentTarget.files || []);
                            event.currentTarget.value = '';
                            void addDraftPhotos(item.id, chosen);
                          }} />
                      </label>
                    )}
                    {pendingPhotos?.projectId === projectId && pendingPhotos.itemId === item.id && <div className="flex flex-wrap items-center gap-2 text-sm" role="status"><span>{pendingPhotos.files.length} photos waiting to be saved.</span><button type="button" disabled={busy} onClick={() => void addDraftPhotos(item.id, pendingPhotos.files)} className="min-h-11 text-blue-700 underline">Retry photos</button><button type="button" disabled={busy} onClick={() => setPendingPhotos(null)} className="min-h-11 underline">Discard pending photos</button></div>}
                    <SupportPhotos paths={item.photos} />
                    {item.legacy_photos
                      ?.filter((url) => /^https:\/\//i.test(url))
                      .map((url, index) => (
                        <a
                          key={url}
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <img
                            src={url}
                            alt={`Earlier customer photo ${index + 1}`}
                            className="inline-block w-20 h-20 object-cover rounded-lg mr-2"
                          />
                        </a>
                      ))}
                  </article>
                ))}
              </div>
              {!project.tasks.length && (
                <p className="text-sm text-gray-600">
                  No shared punchlist items yet.
                </p>
              )}
              {project.can_submit && !preview && (
                <button
                  disabled={busy || !selected.length}
                  onClick={() => void requestVisit()}
                  className="min-h-11 rounded-xl bg-blue-600 text-white px-4 disabled:opacity-50"
                >
                  Request a technician visit ({selected.length})
                </button>
              )}
            </>
          )}
          {!!data.legacy_items.length && (
            <details className="rounded-xl border bg-white p-4">
              <summary className="min-h-11 cursor-pointer font-medium">
                Earlier customer items ({data.legacy_items.length})
              </summary>
              <p className="text-sm text-gray-600 mb-3">
                These items are preserved for our team to review and resolve.
              </p>
              {data.legacy_items.map((item) => (
                <p
                  key={item.id}
                  className="whitespace-pre-wrap break-words border-t py-3"
                >
                  {item.description}
                  <span className="block text-sm text-gray-600">
                    {statusLabel(item.status)}
                  </span>
                </p>
              ))}
            </details>
          )}
        </>
      )}
      {data && view === "service" && (
        <>
          <p className="text-sm text-gray-600">
            Ongoing service outside your project punchlist. An active paid or
            complimentary VIP plan lets you submit online. Included work,
            discounts, and charges follow your plan benefits.
          </p>
          {!data.vip_service_access && (
            <p className="rounded-xl bg-blue-50 p-4">
              An active paid or complimentary VIP plan is required for new
              online service requests. Your previous requests remain available
              below.
            </p>
          )}
          <div className="space-y-3">
            {data.requests.map((request) => (
              <article
                key={request.id}
                className="rounded-xl border bg-white p-4 space-y-2"
              >
                <p className="text-sm text-gray-600">
                  {dateLabel(request.created_at)} ·{" "}
                  {statusLabel(request.status)}
                </p>
                <p className="whitespace-pre-wrap break-words">
                  {request.description}
                </p>
                <SupportPhotos paths={request.photos} />
              </article>
            ))}
          </div>
          {!data.requests.length && (
            <p className="text-sm text-gray-600">
              No online service requests yet.
            </p>
          )}
        </>
      )}
      {data &&
        !preview &&
        ((view === "projects" && project?.can_submit) ||
          (view === "service" && data.vip_service_access)) && (
          <form
            onSubmit={submit}
            className="min-w-0 rounded-xl border bg-white p-3 sm:p-4 space-y-3"
          >
            <h2 className="font-semibold">
              {view === "projects" ? "Add Punchlist Item" : "Request Service"}
            </h2>
            {view === "projects" && <ProjectScopeNotice />}
            <label className="block text-sm">
              {view === "projects"
                ? "What needs attention?"
                : "Describe the issues you want us to address"}
              <textarea
                required
                maxLength={view === "projects" ? 10000 : 20000}
                disabled={busy}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={4}
                className="block w-full mt-1 rounded-lg border p-3 text-base"
              />
            </label>
            {view === "service" && (
              <div className="block text-sm">
                <label htmlFor="punchlist-service-address">Service address</label>
                <AddressAutocomplete
                  id="punchlist-service-address"
                  required
                  maxLength={1000}
                  disabled={busy}
                  value={address}
                  onChange={(address) => setAddress(address)}
                  mapAddress={{}}
                  fullAddress
                  className="block w-full mt-1 rounded-lg border p-3 text-base"
                />
              </div>
            )}
            <label className="block text-sm">
              Photos (optional, up to 10)
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                disabled={busy || uploaded.current.length > 0}
                onChange={(event) => {
                  const next = Array.from(event.target.files || []);
                  if (
                    next.length > 10 ||
                    next.some(
                      (f) =>
                        f.size > 10485760 ||
                        !["image/jpeg", "image/png", "image/webp"].includes(
                          f.type,
                        ),
                    )
                  ) {
                    setError(
                      "Choose up to 10 JPG, PNG, or WebP photos, each under 10 MB.",
                    );
                    return;
                  }
                  setError("");
                  setFiles(next);
                }}
                className="block w-full min-w-0 max-w-full mt-2 text-base"
              />
            </label>
            {!!files.length && (
              <p className="text-sm text-gray-600">
                {files.length} photo{files.length === 1 ? "" : "s"} selected
              </p>
            )}
            <button
              disabled={busy || !description.trim()}
              type="submit"
              className="min-h-11 w-full sm:w-auto rounded-xl bg-blue-600 text-white px-5 disabled:opacity-50"
            >
              {busy
                ? "Saving…"
                : view === "projects"
                  ? "Add Item"
                  : "Submit Service Request"}
            </button>
          </form>
        )}
    </section>
  );
  return isEmbedded || previewContactId ? (
    content
  ) : (
    <main className="min-h-screen bg-gray-50 p-4 sm:p-6">
      <div className="max-w-4xl mx-auto">
        <a
          href="/portal"
          className="inline-block min-h-11 text-blue-700 underline"
        >
          Back to Portal
        </a>
        {content}
      </div>
    </main>
  );
}
