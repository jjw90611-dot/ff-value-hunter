export function initAdminSession({ input, message, save, logout, onChange }) {
  let busy = false;
  const setActive = () => {
    input.value = ""; input.removeAttribute("aria-invalid");
    input.placeholder = "관리자 로그인 유지 중";
    sessionStorage.removeItem("ff_access_key");
    logout.hidden = false;
    message.textContent = "관리자로 로그인했습니다. 이 브라우저에서 30일간 유지되며 계속 사용하면 자동 연장됩니다.";
  };
  async function login({ migrating = false } = {}) {
    if (busy) return;
    const value = input.value.trim();
    if (!value) { message.textContent = "처음 한 번만 관리자 접속키를 입력해 주세요."; return; }
    busy = true; save.disabled = true;
    try {
      const response = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accessKey: value }), cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(15000) });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.authenticated !== true) throw new Error(data?.error || "관리자 로그인 연결이 지연되고 있습니다.");
      setActive();
      document.querySelector(".access-drawer")?.removeAttribute("open");
      if (!migrating) onChange();
    } catch (error) {
      // Keep the input for correction and compatibility during rolling deployments.
      // The access key is never copied into persistent browser storage.
      if (!migrating) { message.textContent = error.message; onChange(); }
    } finally { busy = false; save.disabled = false; }
  }
  save.addEventListener("click", () => login());
  input.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); login(); } });
  logout.addEventListener("click", async () => {
    if (busy) return;
    busy = true; logout.disabled = true;
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}", credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error("로그아웃 연결이 지연되고 있습니다. 다시 눌러주세요.");
      input.value = ""; input.placeholder = "관리자 접속키";
      sessionStorage.removeItem("ff_access_key"); logout.hidden = true;
      message.textContent = "로그아웃했습니다.";
    } catch (error) { message.textContent = error.message; }
    finally { busy = false; logout.disabled = false; }
  });
  input.value = sessionStorage.getItem("ff_access_key") || "";
  if (input.value) login({ migrating: true });
  else fetch("/api/auth/session", { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(15000) })
    .then(response => response.ok ? response.json() : null).then(data => { if (data?.authenticated === true) setActive(); }).catch(() => {});
}
