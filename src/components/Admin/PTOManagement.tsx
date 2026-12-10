import { PTORoutingSettings } from './PTORoutingSettings';
import { requestConfirmation, requestText } from '../../lib/feedback';
import { TeamTimeOffPanel } from "../Shared/TeamTimeOffPanel";
import { displayDate, LeaveDay } from "../../lib/timeOff";
import { useState, useEffect } from "react";
import { supabase } from "../../lib/supabase";
import {
  Calendar,
  Clock,
  CheckCircle,
  XCircle,
  AlertCircle,
  User,
  TrendingUp,
  Settings,
  AlertTriangle,
  Zap,
} from "lucide-react";
import { useToast } from "../Shared/Toast";

interface PTOPolicy {
  id: string;
  policy_name: string;
  pto_type: string;
  accrual_method: string;
  accrual_rate: number;
  accrual_frequency: string | null;
  max_accrual_hours: number | null;
  max_carryover_hours: number | null;
  is_active: boolean;
}

interface PTORequest {
  leave_days: LeaveDay[] | null;
  leave_category: "sick" | "vacation" | null;
  id: string;
  start_date: string;
  end_date: string;
  total_hours: number;
  reason: string | null;
  status: string;
  submitted_at: string;
  is_same_day_callin: boolean | null;
  points_deducted: number | null;
  override_advance_notice: boolean | null;
  override_reason: string | null;
  employee: {
    id: string;
    full_name: string;
  };
  policy: {
    policy_name: string;
    pto_type: string;
  };
}

interface EmployeeBalance {
  id: string;
  current_balance_hours: number;
  pending_hours: number;
  used_hours_ytd: number;
  accrued_hours_ytd: number;
  employee: {
    id: string;
    full_name: string;
    employment_type: string;
  };
  policy: {
    policy_name: string;
    pto_type: string;
  };
}

export function PTOManagement() {
  const toast = useToast();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => { let active = true; supabase.rpc('can_manage_pto').then(({ data }) => { if (active) setAllowed(data === true); }); return () => { active = false; }; }, []);
  const [activeTab, setActiveTab] = useState<
    "requests" | "balances" | "policies"
  >("requests");
  const [requests, setRequests] = useState<PTORequest[]>([]);
  const [balances, setBalances] = useState<EmployeeBalance[]>([]);
  const [policies, setPolicies] = useState<PTOPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState<string>("pending");
  const [filterCategory, setFilterCategory] = useState("all");
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [setup, setSetup] = useState(false);
  const [callInOpen, setCallInOpen] = useState(false);
  const [callInEmployee, setCallInEmployee] = useState("");
  const [callInPolicy, setCallInPolicy] = useState("");
  const [callInReason, setCallInReason] = useState("");
  const [callInConfirmed, setCallInConfirmed] = useState(false);
  const [callInType, setCallInType] = useState("full_day");
  const [callInStart, setCallInStart] = useState("08:00");
  const [callInEnd, setCallInEnd] = useState("12:00");
  const [callInBusy, setCallInBusy] = useState(false);
  const [employees, setEmployees] = useState<
    Array<{ id: string; full_name: string }>
  >([]);
  const [employeeId, setEmployeeId] = useState("");
  const [policyId, setPolicyId] = useState("");
  const [openingHours, setOpeningHours] = useState("0");
  const [adjustmentReason, setAdjustmentReason] = useState("");
  const [savingBalance, setSavingBalance] = useState(false);
  const [busyRequest, setBusyRequest] = useState<string | null>(null);
  const [coverageFollowUp, setCoverageFollowUp] = useState<string>("");
  const [coverage, setCoverage] = useState<
    Record<
      string,
      Array<{
        kind: string;
        title: string;
        work_date: string;
        start_time: string;
        end_time: string;
      }>
    >
  >({});
  useEffect(() => {
    if (!setup && !callInOpen) return;
    loadPolicies();
    supabase
      .from("profiles")
      .select("id,full_name")
      .eq("is_active", true)
      .eq("employment_classification", "employee")
      .order("full_name")
      .then(({ data, error }) => {
        if (error) toast.error(error.message);
        else setEmployees(data || []);
      });
  }, [setup, callInOpen]);
  async function saveBalance() {
    setSavingBalance(true);
    const { error } = await supabase.rpc("set_time_off_balance", {
      p_employee: employeeId,
      p_policy: policyId,
      p_hours: Number(openingHours),
      p_reason: adjustmentReason,
    });
    if (error) toast.error(error.message);
    else {
      toast.success("Leave policy and verified balance saved");
      setSetup(false);
      loadBalances();
    }
    setSavingBalance(false);
  }
  async function cancelRequest(id: string) {
    if (
      !(await requestConfirmation("Cancel this approved time off and restore the leave balance?", { theme: 'blue' }))
    )
      return;
    setBusyRequest(id);
    const { error } = await supabase.rpc("cancel_time_off", { p_request: id });
    if (error) toast.error(error.message);
    else {
      toast.success("Leave cancelled");
      loadRequests();
    }
    setBusyRequest(null);
  }
  async function loadCoverage(id: string) {
    const { data, error } = await supabase.rpc("time_off_coverage", {
      p_request: id,
    });
    if (error) toast.error(error.message);
    else setCoverage((c) => ({ ...c, [id]: data || [] }));
  }

  useEffect(() => {
    loadData();

    const channel = supabase
      .channel("pto-management-changes")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "pto_requests",
        },
        () => {
          loadData();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "pto_balances",
        },
        () => {
          loadData();
        },
      )
      .subscribe();

    return () => {
      channel.unsubscribe();
    };
  }, [activeTab, filterStatus, filterCategory, filterFrom, filterTo]);

  async function loadData() {
    setLoading(true);
    try {
      if (activeTab === "requests") {
        await loadRequests();
      } else if (activeTab === "balances") {
        await loadBalances();
      } else if (activeTab === "policies") {
        await loadPolicies();
      }
    } catch (error) {
      console.error("Error loading data:", error);
    } finally {
      setLoading(false);
    }
  }

  async function loadRequests() {
    try {
      let query = supabase
        .from("pto_requests")
        .select(
          `
          *,
          employee:profiles!employee_id(id, full_name),
          policy:pto_policies!policy_id(policy_name, pto_type)
        `,
        )
        .order("submitted_at", { ascending: false });

      if (filterStatus !== "all") {
        query = query.eq("status", filterStatus);
      }

      if (filterFrom) query = query.gte("end_date", filterFrom);
      if (filterTo) query = query.lte("start_date", filterTo);
      if (filterCategory === "unclassified") query = query.is("leave_category", null);
      else if (filterCategory !== "all") query = query.eq("leave_category", filterCategory);

      const { data, error } = await query;
      if (error) throw error;
      setRequests(data || []);
    } catch (error) {
      console.error("Error loading requests:", error);
    }
  }

  async function loadBalances() {
    try {
      const { data, error } = await supabase
        .from("pto_balances")
        .select(
          `
          *,
          employee:profiles!employee_id(id, full_name, employment_type),
          policy:pto_policies!policy_id(policy_name, pto_type)
        `,
        )
        .order("current_balance_hours", { ascending: false });

      if (error) throw error;
      setBalances(data || []);
    } catch (error) {
      console.error("Error loading balances:", error);
    }
  }

  async function loadPolicies() {
    try {
      const { data, error } = await supabase
        .from("pto_policies")
        .select("*")
        .order("policy_name");

      if (error) throw error;
      setPolicies(data || []);
    } catch (error) {
      console.error("Error loading policies:", error);
    }
  }

  async function handleRequestAction(
    requestId: string,
    action: "approve" | "deny",
    notes?: string,
    overrideAdvance?: boolean,
  ) {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      setBusyRequest(requestId);
      setCoverageFollowUp("");
      let conflictingBookings = 0;
      if (action === 'approve') {
        const { data: conflicts, error: coverageError } = await supabase.rpc('time_off_coverage', { p_request: requestId });
        if (coverageError) throw coverageError;
        conflictingBookings = conflicts?.length ?? 0;
        if (conflicts?.length && !(await requestConfirmation(`${conflicts.length} existing job(s) or appointment(s) overlap this leave. Approve and then reassign those bookings?`, { theme: 'amber' }))) return;
        if (conflicts?.length) setCoverage(v => ({ ...v, [requestId]: conflicts }));
      }
      const { error } = await supabase.rpc("review_time_off", {
        p_request: requestId,
        p_action: action === "approve" ? "approved" : "denied",
        p_notes: notes || null,
        p_override: overrideAdvance || false,
      });

      if (error) throw error;

      toast.success(
        `Request ${action === "approve" ? "approved" : "denied"} successfully`,
      );
      if (action === "approve" && conflictingBookings > 0) {
        setCoverageFollowUp(`${conflictingBookings} existing booking(s) overlap the approved absence. Approval did not reassign or cancel them. Dispatch must review and reassign those bookings.`);
      }
      loadRequests();
    } catch (error: any) {
      console.error("Error updating request:", error);
      toast.error(error.message || "Failed to update request");
    } finally {
      setBusyRequest(null);
    }
  }

  function getStatusIcon(status: string) {
    switch (status) {
      case "approved":
        return <CheckCircle className="w-5 h-5 text-green-600" />;
      case "denied":
        return <XCircle className="w-5 h-5 text-red-600" />;
      case "cancelled":
        return <XCircle className="w-5 h-5 text-gray-600" />;
      default:
        return <AlertCircle className="w-5 h-5 text-yellow-600" />;
    }
  }

  function getStatusColor(status: string) {
    switch (status) {
      case "approved":
        return "bg-green-100 text-green-800 border-green-300";
      case "denied":
        return "bg-red-100 text-red-800 border-red-300";
      case "cancelled":
        return "bg-gray-100 text-gray-800 border-gray-300";
      default:
        return "bg-yellow-100 text-yellow-800 border-yellow-300";
    }
  }

  const filteredRequests = requests.filter((req) =>
    (req.employee?.full_name || "Former employee")
      .toLowerCase()
      .includes(searchTerm.toLowerCase()),
  );

  const filteredBalances = balances.filter((bal) =>
    (bal.employee?.full_name || "Former employee")
      .toLowerCase()
      .includes(searchTerm.toLowerCase()),
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">Loading PTO management...</div>
      </div>
    );
  }

  if (allowed === null) return <p role="status">Loading PTO permissions…</p>;
  if (!allowed) return <p role="status">You are not assigned to approve or manage PTO. Contact an administrator to update PTO routing.</p>;
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-bold text-primary">
          Time Off Management
        </h2>
        <p className="text-gray-300">
          Manage PTO policies, requests, and employee balances
        </p>
      </div>

      {coverageFollowUp && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">{coverageFollowUp}</p>}
      <PTORoutingSettings />
      <button type="button" className="min-h-11 px-4 rounded-lg bg-blue-600 text-white" onClick={() => setCallInOpen(v => !v)}>Record Employee Call-In</button>
      {callInOpen && <section className="rounded-xl border border-subtle bg-surface p-4 space-y-3 text-primary">
        <h3 className="font-semibold">Record Employee Call-In</h3>
        <p className="text-sm text-muted">For employees who personally called their manager. This creates a pending leave request, not approved or paid hours.</p>
        <label className="block">Employee<select className="block w-full min-h-11 bg-canvas border rounded p-2" value={callInEmployee} onChange={e => {setCallInEmployee(e.target.value);setCallInPolicy("");}}><option value="">Select employee</option>{employees.map(e => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select></label>
        <label className="block">Leave policy<select className="block w-full min-h-11 bg-canvas border rounded p-2" value={callInPolicy} onChange={e => setCallInPolicy(e.target.value)}><option value="">Select policy</option>{policies.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.policy_name}</option>)}</select></label>
        <label className="block">Duration<select className="block w-full min-h-11 bg-canvas border rounded p-2" value={callInType} onChange={e => setCallInType(e.target.value)}><option value="full_day">Full scheduled day</option><option value="hours">Specific hours</option></select></label>
        {callInType === "hours" && <div className="grid grid-cols-2 gap-3"><label>Start<input className="block w-full bg-canvas border rounded p-2" type="time" value={callInStart} onChange={e => setCallInStart(e.target.value)} /></label><label>End<input className="block w-full bg-canvas border rounded p-2" type="time" value={callInEnd} onChange={e => setCallInEnd(e.target.value)} /></label></div>}
        <label className="block">Reason (optional)<textarea className="block w-full bg-canvas border rounded p-2" maxLength={5000} value={callInReason} onChange={e => setCallInReason(e.target.value)} /></label>
        <label className="flex gap-2"><input type="checkbox" checked={callInConfirmed} onChange={e => setCallInConfirmed(e.target.checked)} />I confirm this employee personally called their manager to report today’s absence.</label>
        <button type="button" className="min-h-11 rounded-lg bg-blue-600 text-white px-4 disabled:opacity-50" disabled={callInBusy || !callInEmployee || !callInPolicy || !callInConfirmed || (callInType === "hours" && callInEnd <= callInStart)} onClick={async () => {setCallInBusy(true);try {const {error}=await supabase.rpc("record_employee_call_in",{p_employee:callInEmployee,p_policy:callInPolicy,p_type:callInType,p_start_time:callInType==="hours"?callInStart:null,p_end_time:callInType==="hours"?callInEnd:null,p_reason:callInReason.trim()||null,p_call_received:true});if(error) throw error;toast.success("Call-in recorded; awaiting separate approval");setCallInOpen(false);setCallInConfirmed(false);setCallInReason("");loadRequests();}catch(e){toast.error(e instanceof Error?e.message:"Unable to record call-in");}finally{setCallInBusy(false);}}}>{callInBusy?"Recording…":"Submit Pending Absence"}</button>
      </section>}
      <TeamTimeOffPanel />
      <button
        type="button"
        onClick={() => setSetup(true)}
        className="min-h-11 px-4 rounded-lg bg-blue-600 text-white"
      >
        Assign Leave Policy / Set Verified Balance
      </button>
      {setup && (
        <section className="bg-surface border border-subtle rounded-xl p-4 text-primary space-y-3">
          <h3 className="font-semibold">Employee Leave Setup</h3>
          <p className="text-sm text-muted">
            Assign each applicable leave policy. Enter verified remaining hours;
            paid leave eligibility and workdays are configured in employee
            setup.
          </p>
          <label className="block">
            Employee
            <select
              aria-label="Employee"
              className="min-h-11 w-full bg-canvas border rounded p-2"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
            >
              <option value="">Select employee…</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.full_name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Policy
            <select
              aria-label="Policy"
              className="min-h-11 w-full bg-canvas border rounded p-2"
              value={policyId}
              onChange={(e) => setPolicyId(e.target.value)}
            >
              <option value="">Select policy…</option>
              {policies
                .filter((p) => p.is_active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.policy_name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block">
            Verified remaining hours
            <input
              type="number"
              min="0"
              max="10000"
              step="0.25"
              className="min-h-11 w-full bg-canvas border rounded p-2"
              value={openingHours}
              onChange={(e) => setOpeningHours(e.target.value)}
            />
          </label>
          <label className="block">
            Adjustment reason
            <input
              className="min-h-11 w-full bg-canvas border rounded p-2"
              value={adjustmentReason}
              onChange={(e) => setAdjustmentReason(e.target.value)}
            />
          </label>
          <div className="flex gap-3">
            <button
              type="button"
              disabled={
                savingBalance ||
                !employeeId ||
                !policyId ||
                !adjustmentReason.trim()
              }
              onClick={saveBalance}
              className="min-h-11 rounded px-4 bg-blue-600 text-white disabled:opacity-50"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setSetup(false)}
              className="min-h-11 px-4 border rounded"
            >
              Close
            </button>
          </div>
        </section>
      )}
      {/* Tabs */}
      <div className="bg-surface border border-subtle rounded-lg p-1 grid grid-cols-3 gap-1">
        <button
          onClick={() => setActiveTab("requests")}
          className={`min-w-0 px-2 py-2 rounded-lg text-sm font-medium transition-colors ${
            activeTab === "requests"
              ? "bg-blue-600 text-white"
              : "text-muted hover:text-primary"
          }`}
        >
          <div className="flex items-center justify-center gap-2">
            <Calendar className="w-5 h-5" />
            Requests
          </div>
        </button>
        <button
          onClick={() => setActiveTab("balances")}
          className={`min-w-0 px-2 py-2 rounded-lg text-sm font-medium transition-colors ${
            activeTab === "balances"
              ? "bg-blue-600 text-white"
              : "text-muted hover:text-primary"
          }`}
        >
          <div className="flex items-center justify-center gap-2">
            <Clock className="w-5 h-5" />
            Balances
          </div>
        </button>
        <button
          onClick={() => setActiveTab("policies")}
          className={`min-w-0 px-2 py-2 rounded-lg text-sm font-medium transition-colors ${
            activeTab === "policies"
              ? "bg-blue-600 text-white"
              : "text-muted hover:text-primary"
          }`}
        >
          <div className="flex items-center justify-center gap-2">
            <Settings className="w-5 h-5" />
            Policies
          </div>
        </button>
      </div>

      {/* Filters */}
      <div className="bg-gray-800 rounded-lg p-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <input
              type="text"
              placeholder="Search employees..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full px-4 py-2 bg-gray-700 border border-gray-600 text-white rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
          {activeTab === "requests" && (
            <div>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="w-full px-4 py-2 bg-gray-700 border border-gray-600 text-white rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              >
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="denied">Denied</option>
                <option value="all">All Statuses</option>
              </select>
            </div>
          )}
        </div>
        {activeTab === "requests" && (
          <div className="mt-4 grid grid-cols-1 gap-3 text-sm text-white sm:grid-cols-3">
            <label>
              PTO category
              <select className="block min-h-11 w-full rounded-lg border border-gray-600 bg-gray-700 px-3"
                value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
                <option value="all">All categories</option>
                <option value="sick">Sick</option>
                <option value="vacation">Vacation</option>
                <option value="unclassified">Unclassified</option>
              </select>
            </label>
            <label>
              From date
              <input className="block min-h-11 w-full rounded-lg border border-gray-600 bg-gray-700 px-3"
                type="date" value={filterFrom} max={filterTo || undefined} onChange={(e) => setFilterFrom(e.target.value)} />
            </label>
            <label>
              Through date
              <input className="block min-h-11 w-full rounded-lg border border-gray-600 bg-gray-700 px-3"
                type="date" value={filterTo} min={filterFrom || undefined} onChange={(e) => setFilterTo(e.target.value)} />
            </label>
          </div>
        )}
      </div>

      {/* Requests Tab */}
      {activeTab === "requests" && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Employee
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Type
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Dates
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Hours
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Status
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Submitted
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {filteredRequests.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-8 text-center text-gray-500"
                    >
                      No requests found
                    </td>
                  </tr>
                ) : (
                  filteredRequests.map((request) => (
                    <tr key={request.id}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <User className="w-4 h-4 text-gray-400" />
                          <span className="font-medium text-gray-900">
                            {request.employee?.full_name || "Former employee"}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900">
                          {request.policy.policy_name}
                        </div>
                        <div className="text-xs text-gray-500 capitalize">
                          {request.leave_category ?? "Unclassified"}
                        </div>
                        {request.is_same_day_callin && (
                          <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded text-xs font-medium bg-orange-100 text-orange-800 border border-orange-300">
                            <AlertTriangle className="w-3 h-3" />
                            Same-day call-in
                          </span>
                        )}
                        {request.points_deducted != null &&
                          request.points_deducted > 0 && (
                            <span className="inline-flex items-center gap-1 mt-1 ml-1 px-2 py-0.5 rounded text-xs font-medium bg-red-100 text-red-800 border border-red-300">
                              <Zap className="w-3 h-3" />-
                              {request.points_deducted} pts
                            </span>
                          )}
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-700">
                        {displayDate(request.start_date)} -{" "}
                        {displayDate(request.end_date)}
                      </td>
                      <td className="px-4 py-3 text-sm font-semibold text-gray-900">
                        {request.total_hours} hrs
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          {getStatusIcon(request.status)}
                          <span
                            className={`inline-flex items-center px-2 py-1 rounded text-xs font-medium border ${getStatusColor(request.status)}`}
                          >
                            {request.status}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-700">
                        {new Date(request.submitted_at).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3">
                        {request.status === "approved" && (
                          <button
                            type="button"
                            disabled={busyRequest === request.id}
                            onClick={() => cancelRequest(request.id)}
                            className="min-h-11 px-3 border rounded-lg"
                          >
                            Cancel Approved Leave
                          </button>
                        )}
                        {["pending", "approved"].includes(request.status) && (
                          <div className="mt-2 text-primary">
                            <button
                              type="button"
                              onClick={() => loadCoverage(request.id)}
                              className="min-h-11 px-3 border rounded-lg"
                            >
                              Check scheduled jobs & appointments
                            </button>
                            {coverage[request.id] && (
                              <div className="text-sm">
                                {coverage[request.id].length ? (
                                  coverage[request.id].map((c, i) => (
                                    <p key={i}>
                                      {displayDate(c.work_date)}{" "}
                                      {c.start_time?.slice(0, 5)}–
                                      {c.end_time?.slice(0, 5)} · {c.title} (
                                      {c.kind})
                                    </p>
                                  ))
                                ) : (
                                  <p>No overlapping jobs or appointments.</p>
                                )}
                              </div>
                            )}
                            {request.leave_days?.map((d) => (
                              <p key={d.date} className="text-sm text-muted">
                                {displayDate(d.date)} · {d.hours} hours ·{" "}
                                {d.start.slice(0, 5)}–{d.end.slice(0, 5)}
                              </p>
                            ))}
                          </div>
                        )}
                        {request.status === "pending" && (
                          <div className="flex flex-col gap-1">
                            <div className="flex gap-2">
                              <button
                                disabled={busyRequest === request.id}
                                onClick={() =>
                                  handleRequestAction(request.id, "approve")
                                }
                                className="px-3 py-1 bg-green-600 text-white text-sm rounded hover:bg-green-700"
                              >
                                Approve
                              </button>
                              <button
                                disabled={busyRequest === request.id}
                                onClick={() =>
                                  handleRequestAction(request.id, "deny")
                                }
                                className="px-3 py-1 bg-red-600 text-white text-sm rounded hover:bg-red-700"
                              >
                                Deny
                              </button>
                            </div>
                            {(request.leave_category ?? request.policy.pto_type) === "vacation" && (
                              <button
                                disabled={busyRequest === request.id}
                                onClick={async () => {
                                  const reason = (await requestText("Enter override reason for approving short-notice vacation:", '', { theme: 'blue' }));
                                  if (reason)
                                    handleRequestAction(
                                      request.id,
                                      "approve",
                                      reason,
                                      true,
                                    );
                                }}
                                className="px-3 py-1 bg-amber-600 text-white text-xs rounded hover:bg-amber-700"
                              >
                                Approve with notice override
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Balances Tab */}
      {activeTab === "balances" && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Employee
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Policy
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Available
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Pending
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Used YTD
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                    Accrued YTD
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {filteredBalances.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-gray-500"
                    >
                      No balances found
                    </td>
                  </tr>
                ) : (
                  filteredBalances.map((balance) => (
                    <tr key={balance.id}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <User className="w-4 h-4 text-gray-400" />
                          <div>
                            <div className="font-medium text-gray-900">
                              {balance.employee.full_name}
                            </div>
                            <div className="text-xs text-gray-500 capitalize">
                              {balance.employee.employment_type}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900">
                          {balance.policy.policy_name}
                        </div>
                        <div className="text-xs text-gray-500 capitalize">
                          {balance.policy.pto_type.replace("_", " ")}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-lg font-semibold text-blue-600">
                          {balance.current_balance_hours.toFixed(1)} hrs
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-700">
                        {balance.pending_hours.toFixed(1)} hrs
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-700">
                        {balance.used_hours_ytd.toFixed(1)} hrs
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1 text-sm text-gray-700">
                          <TrendingUp className="w-4 h-4 text-green-600" />
                          {balance.accrued_hours_ytd.toFixed(1)} hrs
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Policies Tab */}
      {activeTab === "policies" && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {policies.map((policy) => (
            <div
              key={policy.id}
              className="bg-white rounded-xl shadow-sm border border-gray-200 p-6"
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold text-gray-900">
                  {policy.policy_name}
                </h3>
                <span
                  className={`px-2 py-1 rounded text-xs font-medium ${
                    policy.is_active
                      ? "bg-green-100 text-green-800"
                      : "bg-gray-100 text-gray-800"
                  }`}
                >
                  {policy.is_active ? "Active" : "Inactive"}
                </span>
              </div>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-600">Type:</span>
                  <span className="font-medium text-gray-900 capitalize">
                    {policy.pto_type.replace("_", " ")}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-600">Accrual Method:</span>
                  <span className="font-medium text-gray-900 capitalize">
                    {policy.accrual_method.replace("_", " ")}
                  </span>
                </div>
                {policy.accrual_method !== "none" && (
                  <>
                    <div className="flex justify-between">
                      <span className="text-gray-600">Accrual Rate:</span>
                      <span className="font-medium text-gray-900">
                        {policy.accrual_rate} hrs
                      </span>
                    </div>
                    {policy.accrual_frequency && (
                      <div className="flex justify-between">
                        <span className="text-gray-600">Frequency:</span>
                        <span className="font-medium text-gray-900 capitalize">
                          {policy.accrual_frequency}
                        </span>
                      </div>
                    )}
                    {policy.max_accrual_hours && (
                      <div className="flex justify-between">
                        <span className="text-gray-600">Max Accrual:</span>
                        <span className="font-medium text-gray-900">
                          {policy.max_accrual_hours} hrs
                        </span>
                      </div>
                    )}
                    {policy.max_carryover_hours && (
                      <div className="flex justify-between">
                        <span className="text-gray-600">Max Carryover:</span>
                        <span className="font-medium text-gray-900">
                          {policy.max_carryover_hours} hrs
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
