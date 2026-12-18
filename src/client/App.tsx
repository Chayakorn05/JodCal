import { createContext, useContext, useEffect, useState } from "react";
import { localToday } from "../shared/dates";
import type { MealDto, Me } from "../shared/schemas";
import { api, UNAUTHORIZED } from "./api";
import { Account } from "./pages/Account";
import { Auth } from "./pages/Auth";
import { Home } from "./pages/Home";
import { Log } from "./pages/Log";
import { Progress } from "./pages/Progress";
import { Setup } from "./pages/Setup";
import { ConfirmHost, Icon, type IconName } from "./ui";

const PAGES: readonly { id: string; label: string; icon: IconName }[] = [
  { id: "home", label: "หน้าแรก", icon: "home" },
  { id: "log", label: "บันทึก", icon: "plus" },
  { id: "progress", label: "ความคืบหน้า", icon: "chart" },
  { id: "account", label: "บัญชี", icon: "user" },
] as const;
export type PageId = "home" | "log" | "progress" | "account";

interface AppState {
  me: Me;
  setMe: (me: Me | null) => void;
  /** วันที่ที่เลือกอยู่ ใช้ร่วมกันระหว่างหน้าแรกกับหน้าบันทึก */
  date: string;
  setDate: (d: string) => void;
  /** มื้อที่กำลังแก้ไข (กดแก้ไขจากหน้าแรก) */
  editing: MealDto | null;
  setEditing: (m: MealDto | null) => void;
  go: (page: PageId) => void;
}

const Ctx = createContext<AppState | null>(null);
export const useApp = () => useContext(Ctx)!;

const pageFromHash = (): PageId => {
  const id = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  return PAGES.some((p) => p.id === id) ? (id as PageId) : "home";
};

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [date, setDate] = useState(localToday);
  const [editing, setEditing] = useState<MealDto | null>(null);
  const [skipSetup, setSkipSetup] = useState(false);

  const updateMe = (next: Me | null) => {
    setMe(next);
    if (next === null) {
      setEditing(null);
      setSkipSetup(false);
    }
  };

  useEffect(() => {
    api<Me>("GET", "/auth/me").then(updateMe, () => updateMe(null));
    const onHash = () => {
      const next = pageFromHash();
      setPage(next);
      if (next !== "log") setEditing(null);
    };
    const onUnauthorized = () => updateMe(null);
    window.addEventListener("hashchange", onHash);
    window.addEventListener(UNAUTHORIZED, onUnauthorized);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener(UNAUTHORIZED, onUnauthorized);
    };
  }, []);

  if (me === undefined) return <p className="splash">กำลังโหลด…</p>;
  if (me === null) return <Auth onDone={updateMe} />;

  // บัญชีใหม่ที่ยังไม่มีข้อมูลร่างกาย: พาไปตั้งค่าครั้งแรกก่อน
  const needsSetup = me.sex == null || me.age == null || me.heightCm == null || me.weightKg == null;
  if (needsSetup && !skipSetup) return <Setup me={me} onDone={updateMe} onSkip={() => setSkipSetup(true)} />;

  const go = (p: PageId) => {
    window.location.hash = `/${p}`;
  };

  return (
    <Ctx.Provider value={{ me, setMe: updateMe, date, setDate, editing, setEditing, go }}>
      <header className="top">
        <h1>JodCal</h1>
        <span className="muted">สวัสดี {me.name}</span>
      </header>
      <main>
        {page === "home" && <Home />}
        {page === "log" && <Log />}
        {page === "progress" && <Progress />}
        {page === "account" && <Account />}
      </main>
      <nav className="tabs" aria-label="เมนูหลัก">
        {PAGES.map((p) => (
          <a key={p.id} href={`#/${p.id}`} aria-current={page === p.id ? "page" : undefined}>
            <Icon name={p.icon} />
            {p.label}
          </a>
        ))}
      </nav>
      <ConfirmHost />
    </Ctx.Provider>
  );
}
