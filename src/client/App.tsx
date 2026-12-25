import { Component, createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import type { MealType } from "../shared/constants";
import { localToday } from "../shared/dates";
import type { MealDto, Me } from "../shared/schemas";
import { api, ApiError, UNAUTHORIZED } from "./api";
import { compressImage } from "./image";
import { Home } from "./pages/Home";
import { StatusBar, UpdateNotice } from "./StatusBar";
import { cachedAt, clearCachedResponses, clearLocalData, readLocal, rememberResponse, writeLocal } from "./storage";
import { refreshPending } from "./outbox";
import { ConfirmHost, HAS_CAMERA_BUTTON, Icon, Notice, PhotoInput, Sheet, useAction, type IconName } from "./ui";

// หน้าแรกอยู่ในไฟล์หลัก ที่เหลือโหลดแยก แล้วเตรียมไว้ให้เมื่อหน้าแรกพร้อมแล้ว
const loadLog = () => import("./pages/Log");
const loadProgress = () => import("./pages/Progress");
const loadAccount = () => import("./pages/Account");
const Log = lazy(() => loadLog().then((m) => ({ default: m.Log })));
const Progress = lazy(() => loadProgress().then((m) => ({ default: m.Progress })));
const Account = lazy(() => loadAccount().then((m) => ({ default: m.Account })));
const Auth = lazy(() => import("./pages/Auth").then((m) => ({ default: m.Auth })));
const Setup = lazy(() => import("./pages/Setup").then((m) => ({ default: m.Setup })));

const Loading = () => <p className="splash">กำลังโหลด…</p>;

/** โหลดไฟล์ของหน้าไม่ได้ เช่น เน็ตหลุด หรือเว็บอัปเดตจนไฟล์เก่าไม่มีแล้ว: ให้ลองใหม่ ไม่ปล่อยเป็นจอว่าง */
class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return <Suspense fallback={<Loading />}>{this.props.children}</Suspense>;
    return (
      <div className="splash">
        <p>เปิดหน้านี้ไม่สำเร็จ</p>
        <button type="button" className="primary" onClick={() => window.location.reload()}>
          ลองใหม่
        </button>
      </div>
    );
  }
}

const PAGES: readonly { id: string; label: string; icon: IconName }[] = [
  { id: "home", label: "หน้าแรก", icon: "home" },
  { id: "progress", label: "ความคืบหน้า", icon: "chart" },
  { id: "log", label: "บันทึก", icon: "plus" },
  { id: "account", label: "บัญชี", icon: "user" },
] as const;
export type PageId = "home" | "log" | "progress" | "account";

/** สิ่งที่เลือกจากปุ่มบวก หน้าบันทึกอ่านแล้วเปิดส่วนที่ตรงกัน จากนั้นล้างค่าทิ้ง */
export type AddIntent = ({ kind: "photo"; photo: string } | { kind: "search" | "barcode" | "quick" | "exercise" }) & { mealType?: MealType };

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
  intent: AddIntent | null;
  setIntent: (i: AddIntent | null) => void;
  /** เปิดแผงปุ่มบวก ระบุมื้อได้เมื่อกดเพิ่มจากมื้อนั้นโดยตรง */
  openAdd: (mealType?: MealType) => void;
}

const Ctx = createContext<AppState | null>(null);
export const useApp = () => useContext(Ctx)!;

const pageFromHash = (): PageId => {
  const id = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  return PAGES.some((p) => p.id === id) ? (id as PageId) : "home";
};

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [date, setDate] = useState(localToday);
  const [editing, setEditing] = useState<MealDto | null>(null);
  const [skipSetup, setSkipSetup] = useState(false);
  const [intent, setIntent] = useState<AddIntent | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addMeal, setAddMeal] = useState<MealType | undefined>();

  const updateMe = (next: Me | null) => {
    setMe(next);
    if (next) {
      // คนอื่นล็อกอินในเครื่องนี้: ลบข้อมูลของบัญชีก่อนทั้งหมด
      const last = readLocal<string>("user");
      if (last && last !== next.id) {
        clearLocalData();
        refreshPending();
      }
      writeLocal("user", next.id);
      rememberResponse("/auth/me", next);
    } else {
      clearCachedResponses();
      setEditing(null);
      setIntent(null);
      setAddOpen(false);
      setSkipSetup(false);
    }
  };

  const loadMe = () => {
    setLoadError("");
    api<Me>("GET", "/auth/me").then(updateMe, (e: Error) => {
      // 401 เท่านั้นที่แปลว่ายังไม่ได้ล็อกอิน อย่างอื่นคือเน็ตหรือเซิร์ฟเวอร์มีปัญหา
      if (e instanceof ApiError && e.status === 401) updateMe(null);
      else setLoadError(e.message);
    });
  };

  // เปิดแอปค้างข้ามคืน: ถ้ากำลังดู "วันนี้" อยู่ ให้เลื่อนเป็นวันใหม่ มื้อเช้าจะได้ไม่ไปลงของเมื่อวาน
  const todayRef = useRef(localToday());
  useEffect(() => {
    const roll = () => {
      const before = todayRef.current;
      const now = localToday();
      if (now === before) return;
      todayRef.current = now;
      setDate((d) => (d === before ? now : d));
    };
    const timer = setInterval(roll, 30_000);
    document.addEventListener("visibilitychange", roll);
    window.addEventListener("focus", roll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", roll);
      window.removeEventListener("focus", roll);
    };
  }, []);

  useEffect(() => {
    loadMe();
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

  // รายชื่ออาหารสำหรับค้นหาตอนไม่มีเน็ต โหลดใหม่วันละครั้งหลังเปิดแอปเสร็จแล้ว
  const userId = me?.id;
  useEffect(() => {
    if (!userId || Date.now() - cachedAt("/foods") < 24 * 60 * 60_000) return;
    const timer = setTimeout(() => void api("GET", "/foods").catch(() => {}), 3000);
    return () => clearTimeout(timer);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const timer = setTimeout(() => [loadLog, loadProgress, loadAccount].forEach((load) => void load().catch(() => {})), 800);
    return () => clearTimeout(timer);
  }, [userId]);

  // เปลี่ยนหน้าแล้วเริ่มจากบนสุดเสมอ
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);

  if (me === undefined && loadError)
    return (
      <div className="splash">
        <p>เปิดแอปไม่สำเร็จ: {loadError}</p>
        <button type="button" className="primary" onClick={loadMe}>
          ลองใหม่
        </button>
      </div>
    );
  if (me === undefined) return <Loading />;
  if (me === null)
    return (
      <>
        <UpdateNotice />
        <PageBoundary>
          <Auth onDone={updateMe} />
        </PageBoundary>
      </>
    );

  // บัญชีใหม่ที่ยังไม่มีข้อมูลร่างกาย: พาไปตั้งค่าครั้งแรกก่อน
  // ไม่ดูน้ำหนัก เพราะลบรายการน้ำหนักจนหมดได้ภายหลัง และไม่ควรถูกพากลับมาตั้งค่าใหม่
  const needsSetup = me.sex == null || me.age == null || me.heightCm == null;
  if (needsSetup && !skipSetup)
    return (
      <PageBoundary>
        <Setup me={me} onDone={updateMe} onSkip={() => setSkipSetup(true)} />
        <ConfirmHost />
      </PageBoundary>
    );

  const go = (p: PageId) => {
    window.location.hash = `/${p}`;
  };
  const start = (next: AddIntent) => {
    setAddOpen(false);
    setIntent(next);
    go("log");
  };
  const openAdd = (mealType?: MealType) => {
    setAddMeal(mealType);
    setAddOpen(true);
  };
  const tab = (id: PageId) => {
    const p = PAGES.find((x) => x.id === id)!;
    return (
      <a href={`#/${id}`} aria-current={page === id ? "page" : undefined}>
        <Icon name={p.icon} size={24} />
        {p.label}
      </a>
    );
  };

  return (
    <Ctx.Provider value={{ me, setMe: updateMe, date, setDate, editing, setEditing, go, intent, setIntent, openAdd }}>
      <StatusBar userId={me.id} />
      <main key={page}>
        <PageBoundary>
          {page === "home" && <Home />}
          {page === "log" && <Log />}
          {page === "progress" && <Progress />}
          {page === "account" && <Account />}
        </PageBoundary>
      </main>
      <nav className="tabs" aria-label="เมนูหลัก">
        <div>
          {tab("home")}
          {tab("progress")}
          <button type="button" className="tab-add" aria-label="เพิ่มบันทึก" aria-haspopup="dialog" onClick={() => openAdd()}>
            <Icon name="plus" size={28} />
          </button>
          <button type="button" onClick={() => start({ kind: "barcode" })}>
            <Icon name="barcode" size={24} />
            บาร์โค้ด
          </button>
          {tab("account")}
        </div>
      </nav>
      <AddSheet open={addOpen} onClose={() => setAddOpen(false)} onPick={(i) => start({ ...i, mealType: addMeal })} aiEnabled={me.aiEnabled} />
      <ConfirmHost />
    </Ctx.Provider>
  );
}

/** แผงเลือกวิธีบันทึก เปิดจากปุ่มบวกตรงกลางเมนูล่าง */
function AddSheet({ open, onClose, onPick, aiEnabled }: { open: boolean; onClose: () => void; onPick: (i: AddIntent) => void; aiEnabled: boolean }) {
  const { busy, error, run } = useAction();
  const pickPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) run(async () => onPick({ kind: "photo", photo: await compressImage(file) }));
  };
  return (
    <Sheet open={open} title="บันทึกอะไรดี" onClose={onClose}>
      <div className="add-grid">
        <label className="button lunch">
          <Icon name="camera" size={26} />
          {busy ? "กำลังเตรียมรูป…" : HAS_CAMERA_BUTTON ? (aiEnabled ? "ถ่ายรูปให้ AI" : "ถ่ายรูป") : aiEnabled ? "เลือกรูปให้ AI" : "เลือกรูป"}
          <PhotoInput camera={HAS_CAMERA_BUTTON} disabled={busy} onChange={pickPhoto} />
        </label>
        <button type="button" className="breakfast" onClick={() => onPick({ kind: "search" })}>
          <Icon name="search" size={26} />
          ค้นหาอาหาร
        </button>
        <button type="button" className="dinner" onClick={() => onPick({ kind: "barcode" })}>
          <Icon name="barcode" size={26} />
          สแกนบาร์โค้ด
        </button>
        <button type="button" className="snack" onClick={() => onPick({ kind: "quick" })}>
          <Icon name="bolt" size={26} />
          บันทึกด่วน
        </button>
      </div>
      <Notice>{error}</Notice>
      {HAS_CAMERA_BUTTON && (
        <label className="button">
          <Icon name="image" />
          {aiEnabled ? "เลือกรูปให้ AI" : "เลือกรูปจากเครื่อง"}
          <PhotoInput disabled={busy} onChange={pickPhoto} />
        </label>
      )}
      <button type="button" onClick={() => onPick({ kind: "exercise" })}>
        <Icon name="run" />
        ออกกำลังกาย
      </button>
    </Sheet>
  );
}
