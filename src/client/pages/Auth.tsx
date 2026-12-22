import { useEffect, useState, type FormEvent } from "react";
import { loginSchema, registerSchema, type AuthConfigDto, type Me } from "../../shared/schemas";
import { api } from "../api";
import { Field, Notice, useAction } from "../ui";

export function Auth({ onDone }: { onDone: (me: Me) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [form, setForm] = useState({ email: "", password: "", name: "", inviteCode: "" });
  const [inviteRequired, setInviteRequired] = useState(false);
  const { busy, error, setError, run } = useAction();
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    let live = true;
    api<AuthConfigDto>("GET", "/auth/config").then(
      (r) => live && setInviteRequired(r.inviteRequired),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = (mode === "login" ? loginSchema : registerSchema).safeParse(form);
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    run(async () => onDone(await api<Me>("POST", `/auth/${mode}`, parsed.data)));
  };

  return (
    <main className="auth auth-center">
      <div className="auth-brand">
        <img src="/icon.svg" alt="" className="auth-logo" width={72} height={72} />
        <h1>JodCal</h1>
        <p className="muted">บันทึกอาหาร ออกกำลังกาย และน้ำหนักในที่เดียว</p>
      </div>
      <form className="card" onSubmit={submit}>
        <h2>{mode === "login" ? "เข้าสู่ระบบ" : "สมัครสมาชิก"}</h2>
        {mode === "register" && (
          <Field label="ชื่อ">
            <input value={form.name} onChange={set("name")} maxLength={80} autoComplete="name" required />
          </Field>
        )}
        <Field label="อีเมล">
          <input type="email" value={form.email} onChange={set("email")} maxLength={254} autoComplete="email" required />
        </Field>
        <Field label={mode === "register" ? "รหัสผ่าน (8 ตัวขึ้นไป)" : "รหัสผ่าน"}>
          <input
            type="password"
            value={form.password}
            onChange={set("password")}
            maxLength={128}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
          />
        </Field>
        {mode === "register" && inviteRequired && (
          <Field label="รหัสเชิญ (ขอจากผู้ดูแล)">
            <input value={form.inviteCode} onChange={set("inviteCode")} maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false} required />
          </Field>
        )}
        <Notice>{error}</Notice>
        <button className="primary auth-submit" disabled={busy}>
          {mode === "login" ? "เข้าสู่ระบบ" : "สมัครสมาชิก"}
        </button>
        <button type="button" className="link auth-switch" onClick={() => (setMode(mode === "login" ? "register" : "login"), setError(""))}>
          {mode === "login" ? "ยังไม่มีบัญชี? สมัครสมาชิก" : "มีบัญชีแล้ว? เข้าสู่ระบบ"}
        </button>
      </form>
    </main>
  );
}
