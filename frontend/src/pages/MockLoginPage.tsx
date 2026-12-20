import type { User as Account } from "../types/domain";
import { Clock3, LogIn, Send, ShieldCheck, UserPlus, UserRound } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { findRoute } from "../app/workspaceNavigation";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { createSignupRequest, mockLogin } from "../api/endpoints";
import { useAuthStore } from "../stores/authStore";

export function MockLoginPage() {
  const [path, setPath] = useState(() => location.pathname);
  const destination = findRoute(path);
  useEffect(() => {
    document.title = "로그인 · Agent Platform";
    const syncPath = () => setPath(location.pathname);
    window.addEventListener("popstate", syncPath);
    return () => window.removeEventListener("popstate", syncPath);
  }, []);
  const queryClient = useQueryClient();
  const setAuth = useAuthStore((state) => state.setAuth);
  const [pendingRole, setPendingRole] = useState<Account["role"] | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupName, setSignupName] = useState("");
  const [signupDepartment, setSignupDepartment] = useState("");
  const [signupPending, setSignupPending] = useState(false);
  const [signupMessage, setSignupMessage] = useState("");
  const [signupError, setSignupError] = useState("");

  async function login(role: Account["role"]) {
    if (pendingRole) return;
    setPendingRole(role);
    try {
      const result = await mockLogin(role, loginEmail);
      queryClient.clear();
      setAuth(result.access_token, result.user);
    } finally {
      setPendingRole(null);
    }
  }

  async function submitSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (signupPending) return;
    setSignupPending(true);
    setSignupMessage("");
    setSignupError("");
    try {
      await createSignupRequest({
        email: signupEmail,
        display_name: signupName,
        department: signupDepartment,
      });
      setSignupMessage("가입 요청이 접수되었습니다. 관리자가 승인하면 이 이메일로 로그인할 수 있습니다.");
      setSignupEmail("");
      setSignupName("");
      setSignupDepartment("");
    } catch (error) {
      setSignupError(error instanceof Error ? error.message : "가입 요청을 접수하지 못했습니다.");
    } finally {
      setSignupPending(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f7f7f5] p-6">
      <div className="grid w-full max-w-5xl gap-4">
        <div>
          <h1 className="flex items-center gap-3 text-2xl font-semibold">
            <img className="h-9 w-9 shrink-0" src="/brand-mark.svg" alt="" aria-hidden="true" />
            <span>Multi Agent Platform</span>
          </h1>
          <p className="mt-2 text-sm text-slate-600">등록된 계정은 이메일로 진입하고, 새 사용자는 가입 요청을 보냅니다.</p>
          {destination && <p className="mt-2 text-sm font-medium text-indigo-700">
            로그인 후 열 화면 · {destination.label}
            {destination.path.startsWith("/admin") && " (권한 필요)"}
          </p>}
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <section className="grid gap-3">
            <label className="panel block p-4">
              <span className="label">로그인 이메일</span>
              <input
                className="input mt-2"
                placeholder="등록된 이메일 입력"
                value={loginEmail}
                onChange={(event) => setLoginEmail(event.target.value)}
              />
            </label>
            {loginEmail.trim() ? <button className="button button-primary" disabled={Boolean(pendingRole)}
              onClick={() => login("user")}>등록된 권한으로 로그인</button> : <>
            <p className="text-sm font-medium">데모 계정으로 체험</p>
            <div className="grid gap-3 md:grid-cols-3">
              <button
                className="panel flex flex-col gap-2 items-start justify-between p-4 text-left hover:border-slate-900"
                disabled={Boolean(pendingRole)}
                onClick={() => login("user")}
              >
                <span>
                  <span className="flex h-9 w-9 items-center justify-center border border-slate-200 bg-slate-50" style={{ borderRadius: 8 }}>
                    <UserRound size={18} />
                  </span>
                  <span className="mt-4 block text-lg font-semibold">일반 사용자</span>
                  <span className="mt-1 block text-sm text-slate-500">채팅, 제작, 테스트</span>
                </span>
                <span className="button h-9 px-2 text-xs">
                  <LogIn size={14} /> {pendingRole === "user" ? "진입 중" : "진입"}
                </span>
              </button>
              <button
                className="panel flex flex-col gap-2 items-start justify-between p-4 text-left hover:border-slate-900"
                disabled={Boolean(pendingRole)}
                onClick={() => login("operator")}
              >
                <span>
                  <span className="flex h-9 w-9 items-center justify-center border border-slate-200 bg-slate-50" style={{ borderRadius: 8 }}>
                    <ShieldCheck size={18} />
                  </span>
                  <span className="mt-4 block text-lg font-semibold">운영자</span>
                  <span className="mt-1 block text-sm text-slate-500">배포 검토, 이슈 처리</span>
                </span>
                <span className="button h-9 px-2 text-xs">
                  <LogIn size={14} /> {pendingRole === "operator" ? "진입 중" : "진입"}
                </span>
              </button>
              <button
                className="panel flex flex-col gap-2 items-start justify-between p-4 text-left hover:border-slate-900"
                disabled={Boolean(pendingRole)}
                onClick={() => login("admin")}
              >
                <span>
                  <span className="flex h-9 w-9 items-center justify-center border border-slate-200 bg-slate-50" style={{ borderRadius: 8 }}>
                    <ShieldCheck size={18} />
                  </span>
                  <span className="mt-4 block text-lg font-semibold">관리자</span>
                  <span className="mt-1 block text-sm text-slate-500">운영 및 시스템 관리</span>
                </span>
                <span className="button h-9 px-2 text-xs">
                  <LogIn size={14} /> {pendingRole === "admin" ? "진입 중" : "진입"}
                </span>
              </button>
            </div></>}
          </section>

          <form className="panel grid gap-3 p-4" onSubmit={submitSignup}>
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center border border-slate-200 bg-slate-50" style={{ borderRadius: 8 }}>
                <UserPlus size={18} />
              </span>
              <div>
                <h2 className="font-semibold text-slate-950">회원가입 요청</h2>
                <p className="mt-1 text-xs leading-5 text-slate-500">관리자가 시스템 관리에서 가입 요청을 검토합니다.</p>
              </div>
            </div>
            <label>
              <span className="label">이메일</span>
              <input className="input mt-1" required value={signupEmail} onChange={(event) => setSignupEmail(event.target.value)} />
            </label>
            <label>
              <span className="label">이름</span>
              <input className="input mt-1" required value={signupName} onChange={(event) => setSignupName(event.target.value)} />
            </label>
            <label>
              <span className="label">부서</span>
              <input className="input mt-1" value={signupDepartment} onChange={(event) => setSignupDepartment(event.target.value)} />
            </label>
            <button className="button button-primary" disabled={signupPending}>
              {signupPending ? <Clock3 size={16} /> : <Send size={16} />}
              {signupPending ? "요청 중" : "요청 보내기"}
            </button>
            {signupMessage ? <div className="border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700" style={{ borderRadius: 8 }}>{signupMessage}</div> : null}
            {signupError ? <div className="border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" style={{ borderRadius: 8 }}>{signupError}</div> : null}
          </form>
        </div>
      </div>
    </div>
  );
}
