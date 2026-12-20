import type { User as Account } from "../../types/domain";
import { CheckCircle2, KeyRound, Save, Search, Trash2, UserPlus, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { PaginationControls } from "../PaginationControls";
import { usePagination } from "../../hooks/usePagination";
import { AdminMetric, EmptyState, Field, StatusBadge, formatAdminDate, statusTone } from "./AdminUi";
import type { SignupRequest, User } from "../../types/domain";

type SignupApprovalPayload = {
  display_name?: string;
  role: Account["role"];
  department?: string | null;
  comment?: string;
};

type Props = {
  users: User[];
  signupRequests: SignupRequest[];
  selectedUserId: string | null;
  email: string;
  name: string;
  role: Account["role"];
  department: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  onEmailChange: (value: string) => void;
  onNameChange: (value: string) => void;
  onRoleChange: (value: Account["role"]) => void;
  onDepartmentChange: (value: string) => void;
  onSave: () => void;
  onToggleRole: (id: string, role: Account["role"]) => void;
  onToggleStatus: (id: string, status: "active" | "inactive") => void;
  onDelete: (id: string) => void;
  onPasswordReset: (id: string) => void;
  onApproveSignupRequest: (id: string, payload: SignupApprovalPayload) => Promise<void>;
  onRejectSignupRequest: (id: string, comment: string) => Promise<void>;
};

export function AdminUsersPanel({
  users,
  signupRequests,
  selectedUserId,
  email,
  name,
  role,
  department,
  onSelect,
  onNew,
  onEmailChange,
  onNameChange,
  onRoleChange,
  onDepartmentChange,
  onSave,
  onToggleRole,
  onToggleStatus,
  onDelete,
  onPasswordReset,
  onApproveSignupRequest,
  onRejectSignupRequest,
}: Props) {
  const [view, setView] = useState<"users" | "requests">("users");
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [requestName, setRequestName] = useState("");
  const [requestRole, setRequestRole] = useState<Account["role"]>("user");
  const [requestDepartment, setRequestDepartment] = useState("");
  const [requestComment, setRequestComment] = useState("");
  const [userQuery, setUserQuery] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState<"" | Account["role"]>("");
  const [userStatusFilter, setUserStatusFilter] = useState<"" | "active" | "inactive">("");
  const [requestQuery, setRequestQuery] = useState("");
  const [requestStatusFilter, setRequestStatusFilter] = useState<"" | SignupRequest["status"]>("");
  const activeCount = users.filter((user) => user.status === "active").length;
  const adminCount = users.filter((user) => user.role === "admin").length;
  const selectedUser = users.find((user) => user.id === selectedUserId);
  const pendingRequests = signupRequests.filter((request) => request.status === "pending");
  const filteredUsers = useMemo(() => {
    const normalizedQuery = userQuery.trim().toLowerCase();
    return users.filter((user) => {
      const matchesQuery =
        !normalizedQuery
        || [user.display_name, user.email, user.department ?? ""].join(" ").toLowerCase().includes(normalizedQuery);
      const matchesRole = !userRoleFilter || user.role === userRoleFilter;
      const matchesStatus = !userStatusFilter || user.status === userStatusFilter;
      return matchesQuery && matchesRole && matchesStatus;
    });
  }, [userQuery, userRoleFilter, userStatusFilter, users]);
  const filteredSignupRequests = useMemo(() => {
    const normalizedQuery = requestQuery.trim().toLowerCase();
    return signupRequests.filter((request) => {
      const matchesQuery =
        !normalizedQuery
        || [request.display_name, request.email, request.department ?? ""].join(" ").toLowerCase().includes(normalizedQuery);
      const matchesStatus = !requestStatusFilter || request.status === requestStatusFilter;
      return matchesQuery && matchesStatus;
    });
  }, [requestQuery, requestStatusFilter, signupRequests]);
  const selectedRequest =
    signupRequests.find((request) => request.id === selectedRequestId) ?? pendingRequests[0] ?? null;
  const canReviewSelectedRequest = selectedRequest?.status === "pending";
  const usersPagination = usePagination(filteredUsers, {
    initialPageSize: 10,
    resetKey: `${view}|users|${userQuery.trim().toLowerCase()}|${userRoleFilter}|${userStatusFilter}|${users.length}`,
  });
  const requestsPagination = usePagination(filteredSignupRequests, {
    initialPageSize: 10,
    resetKey: `${view}|requests|${requestQuery.trim().toLowerCase()}|${requestStatusFilter}|${signupRequests.length}`,
  });
  const pagedUsers = usersPagination.pagedItems;
  const pagedSignupRequests = requestsPagination.pagedItems;

  useEffect(() => {
    if (!selectedRequest) return;
    setSelectedRequestId(selectedRequest.id);
    setRequestName(selectedRequest.display_name);
    setRequestRole(selectedRequest.requested_role);
    setRequestDepartment(selectedRequest.department ?? "");
    setRequestComment("");
  }, [selectedRequest?.id]);

  async function approveSelectedRequest() {
    if (!selectedRequest || !canReviewSelectedRequest) return;
    await onApproveSignupRequest(selectedRequest.id, {
      display_name: requestName,
      role: requestRole,
      department: requestDepartment || null,
      comment: requestComment,
    });
    setSelectedRequestId(null);
  }

  async function rejectSelectedRequest() {
    if (!selectedRequest || !canReviewSelectedRequest) return;
    await onRejectSignupRequest(selectedRequest.id, requestComment || "Rejected by admin");
    setSelectedRequestId(null);
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex gap-1 border border-slate-200 bg-white p-1" style={{ borderRadius: 8 }}>
          <button className={`button h-9 ${view === "users" ? "button-primary" : "border-transparent bg-transparent"}`} onClick={() => setView("users")}>
            사용자 목록
          </button>
          <button className={`button h-9 ${view === "requests" ? "button-primary" : "border-transparent bg-transparent"}`} onClick={() => setView("requests")}>
            가입 요청
            {pendingRequests.length ? (
              <span className={`inline-flex h-5 min-w-5 items-center justify-center px-1 text-xs ${view === "requests" ? "bg-white text-slate-900" : "bg-slate-900 text-white"}`} style={{ borderRadius: 999 }}>
                {pendingRequests.length}
              </span>
            ) : null}
          </button>
        </div>
        <div className="text-xs text-slate-500">
          삭제는 계정을 영구 제거하지 않고 비활성화로 처리합니다.
        </div>
      </div>

      {view === "users" ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <section className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <AdminMetric density="compact" label="전체 사용자" value={users.length} detail={`${activeCount} active`} />
              <AdminMetric density="compact" label="관리자" value={adminCount} detail="admin 권한" />
              <AdminMetric density="compact" label="선택됨" value={selectedUser ? selectedUser.display_name : "신규"} detail={selectedUser?.email ?? "new user"} />
            </div>

            <div className="grid gap-2 border border-slate-200 bg-white p-3 md:grid-cols-[minmax(0,1fr)_10rem_10rem]" style={{ borderRadius: 8 }}>
              <label className="search-field">
                <Search className="search-field-icon" size={16} />
                <input
                  className="input search-field-input"
                  placeholder="이름, 이메일, 부서 검색"
                  value={userQuery}
                  onChange={(event) => setUserQuery(event.target.value)}
                />
              </label>
              <select className="input" value={userRoleFilter} onChange={(event) => setUserRoleFilter(event.target.value as "" | Account["role"])}>
                <option value="">모든 권한</option>
                <option value="user">일반 사용자</option>
                <option value="operator">운영자</option><option value="admin">관리자</option>
              </select>
              <select className="input" value={userStatusFilter} onChange={(event) => setUserStatusFilter(event.target.value as "" | "active" | "inactive")}>
                <option value="">모든 상태</option>
                <option value="active">active</option>
                <option value="inactive">inactive</option>
              </select>
            </div>

            <PaginationControls
              itemLabel="사용자"
              page={usersPagination.currentPage}
              pageSize={usersPagination.pageSize}
              pageSizeOptions={[10, 20, 50]}
              placement="top"
              variant="compact"
              total={usersPagination.total}
              onPageChange={usersPagination.setPage}
              onPageSizeChange={usersPagination.setPageSize}
            />

            <div className="hidden overflow-x-auto border border-slate-200 bg-white md:block" style={{ borderRadius: 8 }}>
              <table className="w-full min-w-[960px] text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-normal text-slate-500">
                  <tr>
                    <th className="px-3 py-2">사용자</th>
                    <th className="px-3 py-2">권한</th>
                    <th className="px-3 py-2">부서</th>
                    <th className="px-3 py-2">상태</th>
                    <th className="px-3 py-2">최근 로그인</th>
                    <th className="px-3 py-2 text-right">액션</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedUsers.map((user) => (
                    <tr key={user.id} className={`border-t border-slate-100 ${selectedUserId === user.id ? "bg-sky-50/60" : ""}`}>
                      <td className="px-3 py-2">
                        <button className="block max-w-72 truncate text-left font-semibold text-slate-950" onClick={() => onSelect(user.id)}>
                          {user.display_name}
                        </button>
                        <div className="max-w-72 truncate text-xs text-slate-500">{user.email}</div>
                      </td>
                      <td className="px-3 py-2">
                        <select className="input h-9 min-w-28 text-xs" value={user.role} onChange={(e) => onToggleRole(user.id, e.target.value as Account["role"])}>
                          <option value="user">일반 사용자</option>
                          <option value="operator">운영자</option><option value="admin">관리자</option>
                        </select>
                      </td>
                      <td className="max-w-36 truncate px-3 py-2 text-slate-600">{user.department || "-"}</td>
                      <td className="px-3 py-2">
                        <StatusBadge tone={statusTone(user.status)}>{user.status}</StatusBadge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{formatAdminDate(user.last_login_at)}</td>
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-1">
                          <button className="button h-8 text-xs" onClick={() => onSelect(user.id)}>편집</button>
                          <button className="button h-8 text-xs" onClick={() => onToggleStatus(user.id, user.status)}>
                            {user.status === "active" ? "비활성화" : "재활성화"}
                          </button>
                          <button className="button h-8 px-2" title="비밀번호 초기화 기록" aria-label="비밀번호 초기화 기록" onClick={() => onPasswordReset(user.id)}>
                            <KeyRound size={13} />
                          </button>
                          <button className="button h-8 px-2" title="사용자 제거" aria-label="사용자 제거" onClick={() => onDelete(user.id)}>
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid gap-2 md:hidden">
              {pagedUsers.map((user) => (
                <div key={user.id} className="border border-slate-200 bg-white p-3 text-sm" style={{ borderRadius: 8 }}>
                  <div className="flex items-start justify-between gap-3">
                    <button className="min-w-0 text-left" onClick={() => onSelect(user.id)}>
                      <div className="truncate font-semibold">{user.display_name}</div>
                      <div className="truncate text-xs text-slate-500">{user.email}</div>
                    </button>
                    <StatusBadge tone={statusTone(user.status)}>{user.status}</StatusBadge>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <select className="input h-9 text-xs" value={user.role} onChange={(e) => onToggleRole(user.id, e.target.value as Account["role"])}>
                      <option value="user">일반 사용자</option>
                      <option value="operator">운영자</option><option value="admin">관리자</option>
                    </select>
                    <button className="button h-9 text-xs" onClick={() => onToggleStatus(user.id, user.status)}>
                      {user.status === "active" ? "비활성화" : "재활성화"}
                    </button>
                    <button className="button h-9 text-xs" onClick={() => onPasswordReset(user.id)}>
                      <KeyRound size={14} /> 초기화 기록
                    </button>
                    <button className="button h-9 text-xs" onClick={() => onDelete(user.id)}>
                      <Trash2 size={14} /> 제거
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <PaginationControls
              itemLabel="사용자"
              page={usersPagination.currentPage}
              pageSize={usersPagination.pageSize}
              pageSizeOptions={[10, 20, 50]}
              placement="bottom"
              total={usersPagination.total}
              onPageChange={usersPagination.setPage}
              onPageSizeChange={usersPagination.setPageSize}
            />
            {!filteredUsers.length ? (
              <EmptyState
                title={users.length ? "조건에 맞는 사용자가 없습니다" : "사용자가 없습니다"}
                description={users.length ? "검색어와 필터를 조정하세요." : "오른쪽 패널에서 새 사용자를 등록하세요."}
              />
            ) : null}
          </section>

          <aside className="border border-slate-200 bg-white p-4 xl:sticky xl:top-4 xl:self-start" style={{ borderRadius: 8 }}>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold">{selectedUserId ? "사용자 편집" : "사용자 등록"}</h3>
                <p className="text-xs text-slate-500">권한, 부서, 계정 상태를 관리합니다.</p>
              </div>
              <button className="button h-8 text-xs" onClick={onNew}>
                <UserPlus size={14} /> 신규
              </button>
            </div>
            <div className="grid gap-3">
              <Field label="이메일">
                <input className="input" disabled={Boolean(selectedUserId)} value={email} onChange={(e) => onEmailChange(e.target.value)} />
              </Field>
              <Field label="이름">
                <input className="input" value={name} onChange={(e) => onNameChange(e.target.value)} />
              </Field>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                <Field label="권한">
                  <select className="input" value={role} onChange={(e) => onRoleChange(e.target.value as Account["role"])}>
                    <option value="user">일반 사용자</option>
                    <option value="operator">운영자</option><option value="admin">관리자</option>
                  </select>
                </Field>
                <Field label="부서">
                  <input className="input" value={department} onChange={(e) => onDepartmentChange(e.target.value)} />
                </Field>
              </div>
              <button className="button button-primary" onClick={onSave}>
                <Save size={16} /> {selectedUserId ? "변경 저장" : "사용자 등록"}
              </button>
            </div>
          </aside>
        </div>
      ) : null}

      {view === "requests" ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <section className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <AdminMetric density="compact" label="전체 요청" value={signupRequests.length} detail="가입 요청" />
              <AdminMetric density="compact" label="대기" value={pendingRequests.length} detail="승인 필요" />
              <AdminMetric density="compact" label="처리 완료" value={signupRequests.length - pendingRequests.length} detail="approved/rejected" />
            </div>

            <div className="grid gap-2 border border-slate-200 bg-white p-3 md:grid-cols-[minmax(0,1fr)_10rem]" style={{ borderRadius: 8 }}>
              <label className="search-field">
                <Search className="search-field-icon" size={16} />
                <input
                  className="input search-field-input"
                  placeholder="요청자, 이메일, 부서 검색"
                  value={requestQuery}
                  onChange={(event) => setRequestQuery(event.target.value)}
                />
              </label>
              <select className="input" value={requestStatusFilter} onChange={(event) => setRequestStatusFilter(event.target.value as "" | SignupRequest["status"])}>
                <option value="">모든 상태</option>
                <option value="pending">pending</option>
                <option value="approved">approved</option>
                <option value="rejected">rejected</option>
              </select>
            </div>

            <PaginationControls
              itemLabel="가입 요청"
              page={requestsPagination.currentPage}
              pageSize={requestsPagination.pageSize}
              pageSizeOptions={[10, 20, 50]}
              placement="top"
              variant="compact"
              total={requestsPagination.total}
              onPageChange={requestsPagination.setPage}
              onPageSizeChange={requestsPagination.setPageSize}
            />

            <div className="hidden overflow-x-auto border border-slate-200 bg-white md:block" style={{ borderRadius: 8 }}>
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-normal text-slate-500">
                  <tr>
                    <th className="px-3 py-2">요청자</th>
                    <th className="px-3 py-2">부서</th>
                    <th className="px-3 py-2">상태</th>
                    <th className="px-3 py-2">요청일</th>
                    <th className="px-3 py-2 text-right">액션</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedSignupRequests.map((request) => (
                    <tr key={request.id} className={`border-t border-slate-100 ${selectedRequest?.id === request.id ? "bg-sky-50/60" : ""}`}>
                      <td className="px-3 py-2">
                        <button className="block max-w-72 truncate text-left font-semibold text-slate-950" onClick={() => setSelectedRequestId(request.id)}>
                          {request.display_name}
                        </button>
                        <div className="max-w-72 truncate text-xs text-slate-500">{request.email}</div>
                      </td>
                      <td className="max-w-40 truncate px-3 py-2 text-slate-600">{request.department || "-"}</td>
                      <td className="px-3 py-2">
                        <StatusBadge tone={statusTone(request.status)}>{request.status}</StatusBadge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{formatAdminDate(request.created_at)}</td>
                      <td className="px-3 py-2 text-right">
                        <button className="button h-8 text-xs" onClick={() => setSelectedRequestId(request.id)}>
                          검토
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid gap-2 md:hidden">
              {pagedSignupRequests.map((request) => (
                <button key={request.id} className="border border-slate-200 bg-white p-3 text-left text-sm" style={{ borderRadius: 8 }} onClick={() => setSelectedRequestId(request.id)}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{request.display_name}</div>
                      <div className="truncate text-xs text-slate-500">{request.email}</div>
                    </div>
                    <StatusBadge tone={statusTone(request.status)}>{request.status}</StatusBadge>
                  </div>
                  <div className="mt-2 text-xs text-slate-500">{formatAdminDate(request.created_at)}</div>
                </button>
              ))}
            </div>
            <PaginationControls
              itemLabel="가입 요청"
              page={requestsPagination.currentPage}
              pageSize={requestsPagination.pageSize}
              pageSizeOptions={[10, 20, 50]}
              placement="bottom"
              total={requestsPagination.total}
              onPageChange={requestsPagination.setPage}
              onPageSizeChange={requestsPagination.setPageSize}
            />
            {!filteredSignupRequests.length ? (
              <EmptyState
                title={signupRequests.length ? "조건에 맞는 요청이 없습니다" : "가입 요청이 없습니다"}
                description={signupRequests.length ? "검색어와 상태 필터를 조정하세요." : "초기 화면에서 사용자가 요청하면 이곳에 표시됩니다."}
              />
            ) : null}
          </section>

          <aside className="border border-slate-200 bg-white p-4 xl:sticky xl:top-4 xl:self-start" style={{ borderRadius: 8 }}>
            <div className="mb-3">
              <h3 className="font-semibold">가입 요청 검토</h3>
              <p className="text-xs text-slate-500">승인하면 active 사용자로 등록됩니다.</p>
            </div>
            {selectedRequest ? (
              <div className="grid gap-3">
                <div className="border border-slate-200 bg-slate-50 p-3 text-sm" style={{ borderRadius: 8 }}>
                  <div className="font-semibold text-slate-900">{selectedRequest.email}</div>
                  <div className="mt-1 text-xs text-slate-500">
                    요청 상태 {selectedRequest.status} · {formatAdminDate(selectedRequest.created_at)}
                  </div>
                </div>
                <Field label="이름">
                  <input className="input" disabled={!canReviewSelectedRequest} value={requestName} onChange={(e) => setRequestName(e.target.value)} />
                </Field>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                  <Field label="권한">
                    <select className="input" disabled={!canReviewSelectedRequest} value={requestRole} onChange={(e) => setRequestRole(e.target.value as Account["role"])}>
                      <option value="user">일반 사용자</option>
                      <option value="operator">운영자</option><option value="admin">관리자</option>
                    </select>
                  </Field>
                  <Field label="부서">
                    <input className="input" disabled={!canReviewSelectedRequest} value={requestDepartment} onChange={(e) => setRequestDepartment(e.target.value)} />
                  </Field>
                </div>
                <Field label="검토 메모">
                  <textarea className="input min-h-20 resize-y" disabled={!canReviewSelectedRequest} value={requestComment} onChange={(e) => setRequestComment(e.target.value)} />
                </Field>
                <div className="grid gap-2 sm:grid-cols-2">
                  <button className="button button-primary" disabled={!canReviewSelectedRequest} onClick={approveSelectedRequest}>
                    <CheckCircle2 size={16} /> 승인
                  </button>
                  <button className="button" disabled={!canReviewSelectedRequest} onClick={rejectSelectedRequest}>
                    <XCircle size={16} /> 반려
                  </button>
                </div>
                {!canReviewSelectedRequest ? (
                  <div className="border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500" style={{ borderRadius: 8 }}>
                    이미 처리된 요청입니다. 같은 이메일을 다시 등록하려면 새 가입 요청을 받아 검토하세요.
                  </div>
                ) : null}
              </div>
            ) : (
              <EmptyState title="검토할 요청을 선택하세요" description="대기 요청을 선택하면 승인 또는 반려할 수 있습니다." />
            )}
          </aside>
        </div>
      ) : null}
    </div>
  );
}
