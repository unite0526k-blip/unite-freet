"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase as maybeSupabase } from "../../lib/supabase";
import {
  CONTRACT_TABLE, dueDate, evaluateCondition, statusClass, validDate, yen,
  todayJst, useContractData, type ContractCondition,
} from "../../lib/driver-contracts";

const supabase = maybeSupabase!;

const DEFAULT_OFFICES = [
  "松阪営業所",
  "伊勢営業所",
  "鈴鹿営業所",
  "伊賀営業所",
  "浜松営業所",
  "京都営業所",
];

type DriverStatus = "稼働" | "休み" | "応援" | "退職";
type AssignmentMode = "通常" | "応援のみ" | "最終候補" | "自動除外";
type SortKey = "office" | "subOffice" | "name" | "phone" | "startDate" | "status";
type SortDirection = "asc" | "desc";

type StoredCourseSetting = {
  region: string;
  name: string;
};

type Driver = {
  id: number;
  office: string;
  subOffice?: string;
  subOffices?: string[];
  name: string;
  phone: string;
  startDate?: string;
  retirementDate?: string;
  status: DriverStatus;
  supportedCourses?: string[];
  fixedCourse?: string;
  assignmentMode?: AssignmentMode;
};

type DriverForm = Omit<Driver, "id" | "subOffice">;

// 退職日は最終在籍日。日本時間で翌日から退職扱いにする。
const validRetirementDate = (driver: Pick<Driver, "retirementDate" | "startDate">) => {
  const end = driver.retirementDate;
  return validDate(end) && (!validDate(driver.startDate) || end >= driver.startDate) ? end : "";
};
const normalizeRetirementStatus = (driver: Driver, today: string): Driver => {
  const end = validRetirementDate(driver);
  if (!end) return driver;
  const status: DriverStatus = end < today ? "退職" : driver.status === "退職" ? "稼働" : driver.status;
  return status === driver.status ? driver : { ...driver, status };
};
const isRetirementPlanned = (driver: Driver, today: string) => {
  const end = validRetirementDate(driver);
  return Boolean(end && end >= today);
};

const STORAGE_KEY = "unite-fleet-drivers";
const OFFICES_STORAGE_KEY = "unite-fleet-offices";
const COURSE_SETTINGS_KEY = "unite-fleet-course-settings";
const DRIVERS_INITIALIZED_KEY = "unite-fleet-drivers-initialized";

const DEFAULT_COURSES: StoredCourseSetting[] = [
  ...["A", "B", "C", "D", "E", "F", "G", "H"].map((name) => ({
    region: "松阪",
    name: `${name}コース`,
  })),
  ...["朝熊", "神久", "御薗", "高向"].map((name) => ({
    region: "伊勢",
    name: `${name}コース`,
  })),
  { region: "伊賀", name: "赤目コース" },
];

const DEFAULT_DRIVERS: Driver[] = [
  ...[
    "清水 國光",
    "清水 光真",
    "徳田 亮太",
    "横溝 一泰",
    "中川 昭治",
    "楠滝 空杜",
    "真田 拓海",
    "齋藤 朋樹",
    "福田 華月",
    "垣内 連",
    "伊藤 圭志",
  ].map((name, index) => ({
    id: 100 + index,
    office: "松阪営業所",
    subOffices: [],
    name,
    phone: "",
    startDate: "",
    retirementDate: "",
    status: "稼働" as const,
  })),
  ...["東 真規", "勝村 武史", "藤原 颯士", "西田 勇太"].map((name, index) => ({
    id: 200 + index,
    office: "伊勢営業所",
    subOffices: [],
    name,
    phone: "",
    startDate: "",
    retirementDate: "",
    status: "稼働" as const,
  })),
  {
    id: 300,
    office: "鈴鹿営業所",
    subOffices: [],
    name: "仲村 賢一郎",
    phone: "",
    startDate: "",
    retirementDate: "",
    status: "稼働",
  },
  ...["山崎 雅也", "辻本 顕寛", "小倉 祐司", "吉田 健人"].map(
    (name, index) => ({
      id: 400 + index,
      office: "伊賀営業所",
      subOffices: [],
      name,
      phone: "",
      startDate: "",
      status: "稼働" as const,
    }),
  ),
  ...["津嘉山", "藤田", "レイネル"].map((name, index) => ({
    id: 500 + index,
    office: "浜松営業所",
    subOffices: [],
    name,
    phone: "",
    startDate: "",
    retirementDate: "",
    status: "稼働" as const,
  })),
];

const emptyForm = (): DriverForm => ({
  office: "",
  subOffices: [],
  name: "",
  phone: "",
  startDate: "",
  retirementDate: "",
  status: "稼働",
  supportedCourses: [],
  fixedCourse: "",
  assignmentMode: "通常",
});

export default function DriversPage() {
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [retirementToday, setRetirementToday] = useState(todayJst);
  useEffect(() => {
    const refreshDay = () => setRetirementToday(todayJst());
    const timer = window.setInterval(refreshDay, 30000);
    window.addEventListener("focus", refreshDay);
    document.addEventListener("visibilitychange", refreshDay);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshDay);
      document.removeEventListener("visibilitychange", refreshDay);
    };
  }, []);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<DriverForm>(emptyForm);
  const [offices, setOffices] = useState<string[]>(DEFAULT_OFFICES);
  const [officeInput, setOfficeInput] = useState("");
  const [editingOffice, setEditingOffice] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [subOfficeOpen, setSubOfficeOpen] = useState(false);
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const [courseSettings, setCourseSettings] =
    useState<StoredCourseSetting[]>(DEFAULT_COURSES);
  const [session, setSession] = useState<Session | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudMessage, setCloudMessage] = useState("");
  const [displayDate, setDisplayDate] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  });
  const [dayAssignments, setDayAssignments] = useState<
    { area: string; driver_name: string | null }[]
  >([]);
  const [shiftLoading, setShiftLoading] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("office");
  const [sortDirection, setSortDirection] =
    useState<SortDirection>("asc");
  const [pinnedSort, setPinnedSort] = useState<{
    key: SortKey;
    direction: SortDirection;
  } | null>(null);

  const contractData = useContractData();
  const [contractOpen, setContractOpen] = useState(false);
  const [contractDriverId, setContractDriverId] = useState("");
  const [contractEditingId, setContractEditingId] = useState<string | null>(null);
  const [contractTitle, setContractTitle] = useState("継続稼働祝い金");
  const [contractMonths, setContractMonths] = useState("");
  const [contractAmount, setContractAmount] = useState("");
  const [contractPayDate, setContractPayDate] = useState(todayJst);
  const [contractBusy, setContractBusy] = useState(false);
  const [contractMessage, setContractMessage] = useState("");

  const contractDriver = contractData.drivers.find((driver) => String(driver.id) === contractDriverId);
  const selectedContracts = contractData.conditions
    .filter((condition) => condition.driver_id === contractDriverId)
    .sort((a, b) => a.months - b.months || a.created_at.localeCompare(b.created_at));
  const contractPreview = dueDate(contractDriver?.startDate, Number(contractMonths));

  const resetContractForm = () => {
    setContractEditingId(null);
    setContractTitle("継続稼働祝い金");
    setContractMonths("");
    setContractAmount("");
    setContractMessage("");
  };

  const selectContractDriver = (id: string) => {
    setContractDriverId(id);
    resetContractForm();
    setContractPayDate(todayJst());
  };

  const openContractDriver = (id: string) => {
    selectContractDriver(id);
    setContractOpen(true);
    window.setTimeout(() => document.getElementById("driver-contracts")?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
  };

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("contractDriver");
    if (id) openContractDriver(id);
  }, []);

  const saveContractCondition = async () => {
    if (contractData.access !== "ready" || contractBusy) return;
    if (!contractDriver || !validDate(contractDriver.startDate)) {
      return setContractMessage("先に勤務開始日を登録・クラウド保存してください");
    }
    if (contractDriver.status === "退職" && !contractEditingId) {
      return setContractMessage("退職済みドライバーに新しい契約条件は追加できません");
    }
    const title = contractTitle.trim();
    const months = Number(contractMonths);
    const amount = Number(contractAmount);
    if (!title || title.length > 100 || !contractPreview ||
        !Number.isSafeInteger(amount) || amount <= 0 || amount > 2147483647) {
      return setContractMessage("条件名・継続期間（1〜1200ヶ月）・正の整数の金額を確認してください");
    }
    const existing = selectedContracts.find((row) => row.id === contractEditingId);
    if (contractEditingId && (!existing || existing.paid_on)) {
      return setContractMessage("支払済み、または条件が変更されています。再読込してください");
    }
    if (selectedContracts.some((row) => row.id !== contractEditingId &&
        row.months === months && row.title === title && row.amount === amount)) {
      if (!confirm("同じ期間・条件名・金額の条件が既にあります。追加・更新しますか？")) return;
    }
    setContractBusy(true);
    setContractMessage("");
    try {
      const payload = { driver_id: contractDriverId, driver_name: contractDriver.name, title, months, amount };
      const query = contractEditingId
        ? supabase.from(CONTRACT_TABLE).update(payload).eq("id", contractEditingId).is("paid_on", null)
        : supabase.from(CONTRACT_TABLE).insert(payload);
      const { data, error } = await query.select("id").maybeSingle();
      if (error || !data) throw error ?? new Error("保存できませんでした");
      resetContractForm();
      await contractData.refresh();
      setContractMessage("契約条件をクラウドに保存しました");
    } catch (error) {
      setContractMessage("保存に失敗しました：" + ((error as { message?: string })?.message ?? ""));
    } finally {
      setContractBusy(false);
    }
  };

  const editContractCondition = (condition: ContractCondition) => {
    setContractEditingId(condition.id);
    setContractTitle(condition.title);
    setContractMonths(String(condition.months));
    setContractAmount(String(condition.amount));
    setContractMessage("");
  };

  const deleteContractCondition = async (condition: ContractCondition) => {
    if (contractBusy || contractData.access !== "ready" || condition.paid_on) return;
    if (!confirm(`「${condition.title}（${condition.months}ヶ月・${yen(condition.amount)}）」を削除しますか？`)) return;
    setContractBusy(true);
    try {
      const { data, error } = await supabase.from(CONTRACT_TABLE)
        .delete().eq("id", condition.id).is("paid_on", null).select("id").maybeSingle();
      if (error || !data) throw error ?? new Error("削除できませんでした");
      if (contractEditingId === condition.id) resetContractForm();
      await contractData.refresh();
      setContractMessage("契約条件を削除しました");
    } catch (error) {
      setContractMessage("削除に失敗しました：" + ((error as { message?: string })?.message ?? ""));
    } finally {
      setContractBusy(false);
    }
  };

  const markContractPaid = async (condition: ContractCondition) => {
    if (contractBusy || contractData.access !== "ready") return;
    // 支払直前に正本を再確認し、古い画面による退職判定・二重登録を避ける。
    setContractBusy(true);
    setContractMessage("");
    try {
      const { data: master, error: masterError } = await supabase.from("fleet_master")
        .select("drivers").eq("id", "default").maybeSingle();
      if (masterError || !Array.isArray(master?.drivers)) throw masterError ?? new Error("名簿を確認できません");
      const { data: latest, error: latestError } = await supabase.from(CONTRACT_TABLE)
        .select("*").eq("id", condition.id).maybeSingle();
      if (latestError || !latest) throw latestError ?? new Error("条件を確認できません");
      const current = latest as ContractCondition;
      const driver = master.drivers.find((item: { id: string | number }) => String(item.id) === current.driver_id);
      const evaluation = evaluateCondition(current, driver);
      if (current.months !== condition.months || current.amount !== condition.amount ||
          current.title !== condition.title || evaluation.status !== "達成・未払い" || !evaluation.due) {
        throw new Error("条件の状態が変わりました。再読込してください");
      }
      if (!validDate(contractPayDate) || contractPayDate < evaluation.due || contractPayDate > todayJst()) {
        throw new Error("支払日は達成日から今日までの日付を指定してください");
      }
      if (!confirm(`${current.driver_name}：${yen(current.amount)}を支払済みとして記録しますか？\n支払日：${contractPayDate}\n実際の振込処理は行われません。`)) return;
      const { data, error } = await supabase.from(CONTRACT_TABLE)
        .update({ paid_on: contractPayDate, paid_due_on: evaluation.due })
        .eq("id", current.id).is("paid_on", null)
        .eq("months", current.months).eq("amount", current.amount).eq("title", current.title)
        .select("id").maybeSingle();
      if (error || !data) throw error ?? new Error("支払済み登録できませんでした");
      if (contractEditingId === current.id) resetContractForm();
      await contractData.refresh();
      setContractMessage("支払済みとして記録しました");
    } catch (error) {
      setContractMessage("支払登録に失敗しました：" + ((error as { message?: string })?.message ?? ""));
      await contractData.refresh();
    } finally {
      setContractBusy(false);
    }
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) =>
      setSession(nextSession),
    );
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const savedOffices = localStorage.getItem(OFFICES_STORAGE_KEY);
    if (savedOffices) {
      try {
        const parsedOffices = JSON.parse(savedOffices) as string[];
        if (parsedOffices.length) setOffices(parsedOffices);
      } catch {
        setOffices(DEFAULT_OFFICES);
      }
    }

    const saved = localStorage.getItem(STORAGE_KEY);
    const savedCourses = localStorage.getItem(COURSE_SETTINGS_KEY);
    if (savedCourses) {
      try {
        const parsedCourses = JSON.parse(savedCourses) as StoredCourseSetting[];
        if (parsedCourses.length) setCourseSettings(parsedCourses);
      } catch {
        setCourseSettings(DEFAULT_COURSES);
      }
    }
    const initialized =
      localStorage.getItem(DRIVERS_INITIALIZED_KEY) === "true";

    if (saved !== null) {
      try {
        const parsed = JSON.parse(saved) as Driver[];
        const normalized = Array.isArray(parsed)
          ? parsed.map((driver) => ({
              ...driver,
              subOffices: Array.from(
                new Set([
                  ...(driver.subOffices ?? []),
                  ...(driver.subOffice ? [driver.subOffice] : []),
                ]),
              ),
              startDate: driver.startDate ?? "",
              retirementDate: driver.retirementDate ?? "",
              supportedCourses: driver.supportedCourses ?? [],
              fixedCourse: driver.fixedCourse ?? "",
              assignmentMode: driver.assignmentMode ?? "通常",
            }))
          : [];

        // 保存済みが [] でも、その状態を正として復活させない。
        setDrivers(normalized.map((driver) => normalizeRetirementStatus(driver, todayJst())));
        localStorage.setItem(DRIVERS_INITIALIZED_KEY, "true");
      } catch {
        // 壊れた保存データを初期名簿で上書きしない。
        setDrivers([]);
        localStorage.setItem(DRIVERS_INITIALIZED_KEY, "true");
      }
    } else if (!initialized) {
      // 初回起動時だけ初期名簿を投入する。
      setDrivers(DEFAULT_DRIVERS);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_DRIVERS));
      localStorage.setItem(DRIVERS_INITIALIZED_KEY, "true");
    } else {
      // 一度初期化済みなら、保存キーが無くても勝手に初期名簿を復活させない。
      setDrivers([]);
    }

    setLoaded(true);
  }, []);
useEffect(() => {
  const refreshCourseSettings = async () => {
    // ① まずシフト管理が保存した最新localStorageを読む
    try {
      const savedCourses = localStorage.getItem(COURSE_SETTINGS_KEY);

      if (savedCourses) {
        const parsedCourses = JSON.parse(
          savedCourses,
        ) as StoredCourseSetting[];

        if (Array.isArray(parsedCourses) && parsedCourses.length > 0) {
          setCourseSettings(parsedCourses);
        }
      }
    } catch {
      // 壊れていても画面は止めない
    }

    // ② ログイン中ならクラウド側も確認
    if (!session) return;

    const { data, error } = await supabase
      .from("fleet_master")
      .select("course_settings")
      .eq("id", "default")
      .maybeSingle();

    if (error || !data) return;

    const cloudCourses = Array.isArray(data.course_settings)
      ? (data.course_settings as StoredCourseSetting[])
      : [];

    if (cloudCourses.length > 0) {
      setCourseSettings(cloudCourses);

      localStorage.setItem(
        COURSE_SETTINGS_KEY,
        JSON.stringify(cloudCourses),
      );
    }
  };

  void refreshCourseSettings();

  // シフト管理から戻ってきた時にも再読込
  const handleFocus = () => {
    void refreshCourseSettings();
  };

  // 別タブでシフト管理を変更した場合にも再読込
  const handleStorage = (event: StorageEvent) => {
    if (event.key === COURSE_SETTINGS_KEY) {
      void refreshCourseSettings();
    }
  };

  window.addEventListener("focus", handleFocus);
  window.addEventListener("storage", handleStorage);

  return () => {
    window.removeEventListener("focus", handleFocus);
    window.removeEventListener("storage", handleStorage);
  };
}, [session]);

  useEffect(() => {
    if (!loaded) return;
    setDrivers((previous) => {
      const next = previous.map((driver) => normalizeRetirementStatus(driver, retirementToday));
      return next.some((driver, index) => driver !== previous[index]) ? next : previous;
    });
  }, [loaded, retirementToday]);

  // 別端末で登録した退職予定も反映する。名簿のその他の編集内容は置換しない。
  useEffect(() => {
    if (!loaded || !session || cloudBusy) return;
    let cancelled = false;
    let running = false;
    const syncRetirementDates = async () => {
      if (running || cancelled) return;
      running = true;
      try {
        const { data, error } = await supabase.from("fleet_master").select("drivers").eq("id", "default").maybeSingle();
        if (cancelled || error || !Array.isArray(data?.drivers)) return;
        const cloud = new Map<string, Driver>((data.drivers as Driver[]).map((driver) => [String(driver.id), driver]));
        setDrivers((previous) => {
          const next = previous.map((driver) => {
            const remote = cloud.get(String(driver.id));
            if (!remote) return normalizeRetirementStatus(driver, todayJst());
            // 退職日が関係するレコードだけ同期し、通常の稼働状態などには触れない。
            if (!remote.retirementDate && !driver.retirementDate && remote.status !== "退職" && driver.status !== "退職") return driver;
            const updated = normalizeRetirementStatus({ ...driver, retirementDate: remote.retirementDate ?? "", status: remote.status }, todayJst());
            return updated.status === driver.status && (updated.retirementDate ?? "") === (driver.retirementDate ?? "") ? driver : updated;
          });
          return next.some((driver, index) => driver !== previous[index]) ? next : previous;
        });
      } finally { running = false; }
    };
    void syncRetirementDates().catch(() => {});
    const refresh = () => { void syncRetirementDates().catch(() => {}); };
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => { cancelled = true; window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [loaded, session?.user.id, cloudBusy]);

  useEffect(() => {
    if (!loaded) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(drivers));
    localStorage.setItem(DRIVERS_INITIALIZED_KEY, "true");
  }, [drivers, loaded]);

  useEffect(() => {
    if (!loaded) return;
    localStorage.setItem(OFFICES_STORAGE_KEY, JSON.stringify(offices));
  }, [offices, loaded]);

  useEffect(() => {
    const loadDayShift = async () => {
      if (!displayDate) {
        setDayAssignments([]);
        return;
      }

      setShiftLoading(true);

      // シフト管理画面と同じ正本を最優先で読む。
      // shiftsByDate[日付][営業所][] の実配置から、その日の状態を判定する。
      try {
        const raw = localStorage.getItem("unite-fleet-shifts-by-date");
        if (raw) {
          const shiftsByDate = JSON.parse(raw) as Record<
            string,
            Record<string, Array<{ driver?: string; status?: string }>>
          >;
          const day = shiftsByDate?.[displayDate];

          if (day) {
            const localAssignments = Object.entries(day).flatMap(
              ([area, courses]) =>
                (Array.isArray(courses) ? courses : [])
                  .filter(
                    (course) =>
                      Boolean(course?.driver) && course?.status !== "未配車",
                  )
                  .map((course) => ({
                    area,
                    driver_name: course.driver ?? null,
                  })),
            );

            // 日付データが存在する場合は、0件でもローカルを正とする。
            // これで古いクラウドシフトが「今日の状態」に混ざらない。
            setDayAssignments(localAssignments);
            setShiftLoading(false);
            return;
          }
        }
      } catch {
        // ローカルデータが壊れている場合だけクラウドへフォールバックする。
      }

      if (!session) {
        setDayAssignments([]);
        setShiftLoading(false);
        return;
      }

      const monthKey = displayDate.slice(0, 7);
      const { data: monthRows, error: monthError } = await supabase
        .from("shift_months")
        .select("id")
        .eq("month_key", monthKey);

      if (monthError || !monthRows?.length) {
        setDayAssignments([]);
        setShiftLoading(false);
        return;
      }

      const monthIds = monthRows.map((row: any) => row.id).filter(Boolean);
      const { data, error } = await supabase
        .from("shift_assignments")
        .select("area,driver_name,status")
        .in("shift_month_id", monthIds)
        .eq("work_date", displayDate);

      if (error) {
        setDayAssignments([]);
        setShiftLoading(false);
        return;
      }

      setDayAssignments(
        (data ?? [])
          .filter((row: any) => row.driver_name && row.status !== "未配車")
          .map((row: any) => ({
            area: String(row.area ?? ""),
            driver_name: String(row.driver_name),
          })),
      );
      setShiftLoading(false);
    };

    void loadDayShift();

    // 同じブラウザでシフト表を編集して戻った時も最新状態を拾う。
    const refresh = () => void loadDayShift();
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [session, displayDate]);

  const loadCloudMaster = async () => {
    if (!session)
      return setCloudMessage("シフト管理で管理者ログインしてください");
    setCloudBusy(true);
    const { data, error } = await supabase
      .from("fleet_master")
      .select("offices,drivers,course_settings")
      .eq("id", "default")
      .maybeSingle();
    if (error) setCloudMessage(`読込エラー：${error.message}`);
    else if (!data) setCloudMessage("クラウド設定はまだありません");
    else {
      const nextOffices = Array.isArray(data.offices)
        ? (data.offices as string[])
        : [];
      const rawDrivers = Array.isArray(data.drivers)
        ? (data.drivers as Driver[])
        : [];
      const nextDrivers = rawDrivers.map((driver) => ({
        ...driver,
        subOffices: Array.from(
          new Set([
            ...(driver.subOffices ?? []),
            ...(driver.subOffice ? [driver.subOffice] : []),
          ]),
        ),
        startDate: driver.startDate ?? "",
        retirementDate: driver.retirementDate ?? "",
        supportedCourses: driver.supportedCourses ?? [],
        fixedCourse: driver.fixedCourse ?? "",
        assignmentMode: driver.assignmentMode ?? "通常",
      }));
      const nextCourses = Array.isArray(data.course_settings)
        ? (data.course_settings as StoredCourseSetting[])
        : [];

      if (nextOffices.length) setOffices(nextOffices);
      const datedDrivers = nextDrivers.map((driver) => normalizeRetirementStatus(driver, todayJst()));
      setDrivers(datedDrivers);
      if (nextCourses.length) setCourseSettings(nextCourses);

      if (nextOffices.length) {
        localStorage.setItem(OFFICES_STORAGE_KEY, JSON.stringify(nextOffices));
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(datedDrivers));
      localStorage.setItem(DRIVERS_INITIALIZED_KEY, "true");
      if (nextCourses.length) {
        localStorage.setItem(COURSE_SETTINGS_KEY, JSON.stringify(nextCourses));
      }
      setCloudMessage("クラウド設定を読み込みました");
    }
    setCloudBusy(false);
  };

  const persistDrivers = async (nextDrivers: Driver[], requireCloud = false) => {
    const normalizedDrivers = nextDrivers.map((driver) => normalizeRetirementStatus(driver, todayJst()));
    const saveLocal = () => {
      setDrivers(normalizedDrivers);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizedDrivers));
      localStorage.setItem(DRIVERS_INITIALIZED_KEY, "true");
    };
    // 退職日変更はクラウド保存後に画面へ反映する。保存に失敗しても元の名簿を維持。
    if (requireCloud && !session) {
      setCloudMessage("退職日の登録・変更には管理者ログインが必要です");
      return false;
    }
    if (!requireCloud) saveLocal();
    if (!session) {
      setCloudMessage(
        "ローカル保存しました。クラウド反映には管理者ログインが必要です",
      );
      return true;
    }

    setCloudBusy(true);
    const { error } = await supabase.from("fleet_master").upsert({
      id: "default",
      offices,
      drivers: normalizedDrivers,
      course_settings: courseSettings,
      updated_by: session.user.id,
      updated_at: new Date().toISOString(),
    });

    setCloudBusy(false);

    if (error) {
      setCloudMessage(`クラウド保存エラー：${error.message}`);
      alert(
        requireCloud ? `退職日のクラウド保存に失敗しました。変更は反映していません。\n${error.message}` : `ローカルには保存しましたが、クラウド保存に失敗しました。\n${error.message}`,
      );
      return false;
    }

    if (requireCloud) saveLocal();
    setCloudMessage("ドライバー名簿をクラウドへ自動保存しました");
    void contractData.refresh();
    return true;
  };

  const saveCloudMaster = async () => {
    if (!session)
      return setCloudMessage("シフト管理で管理者ログインしてください");
    setCloudBusy(true);
    const { error } = await supabase.from("fleet_master").upsert({
      id: "default",
      offices,
      drivers,
      course_settings: courseSettings,
      updated_by: session.user.id,
      updated_at: new Date().toISOString(),
    });
    setCloudMessage(
      error ? `保存エラー：${error.message}` : "設定をクラウド保存しました",
    );
    setCloudBusy(false);
    if (!error) void contractData.refresh();
  };

  const saveOffice = () => {
    const name = officeInput.trim();
    if (!name) return alert("営業所名を入力してください");
    if (offices.some((office) => office === name && office !== editingOffice)) {
      return alert("同じ営業所名がすでにあります");
    }

    if (editingOffice) {
      setOffices((previous) =>
        previous.map((office) => (office === editingOffice ? name : office)),
      );
      setDrivers((previous) =>
        previous.map((driver) => ({
          ...driver,
          office: driver.office === editingOffice ? name : driver.office,
          subOffices: (driver.subOffices ?? []).map((office) =>
            office === editingOffice ? name : office,
          ),
        })),
      );
      setForm((previous) => ({
        ...previous,
        office: previous.office === editingOffice ? name : previous.office,
        subOffices: (previous.subOffices ?? []).map((office) =>
          office === editingOffice ? name : office,
        ),
      }));
    } else {
      setOffices((previous) => [...previous, name]);
    }
    setOfficeInput("");
    setEditingOffice(null);
  };

  const startEditOffice = (office: string) => {
    setEditingOffice(office);
    setOfficeInput(office);
  };

  const deleteOffice = (office: string) => {
    if (offices.length <= 1) return alert("営業所は最低1つ必要です");
    if (drivers.some((driver) => driver.office === office)) {
      return alert("メイン営業所に登録中のドライバーがいるため削除できません");
    }
    if (!confirm(`${office}を削除しますか？`)) return;
    setOffices((previous) => previous.filter((item) => item !== office));
    setDrivers((previous) =>
      previous.map((driver) => ({
        ...driver,
        subOffices: (driver.subOffices ?? []).filter((item) => item !== office),
      })),
    );
  };

  const normalizeName = (value: string) =>
    value.replace(/[\s　]+/g, "").trim();

  const normalizeRegion = (value: string) =>
    value
      .replace(/営業所/g, "")
      .replace(/[\s　]+/g, "")
      .trim();

  const getDailyStatus = (driver: Driver): DriverStatus => {
    if (driver.status === "退職") return "退職";

    const assignments = dayAssignments.filter(
      (row) =>
        row.driver_name &&
        normalizeName(row.driver_name) === normalizeName(driver.name),
    );

    if (assignments.length === 0) return "休み";

    const mainRegion = normalizeRegion(driver.office);

    // その日に1件でもメイン営業所の配置があれば「稼働」。
    // 配置はあるが全て他営業所なら「応援」。
    return assignments.some(
      (row) => normalizeRegion(row.area ?? "") === mainRegion,
    )
      ? "稼働"
      : "応援";
  };


  const filteredDrivers = useMemo(() => {
    const query = search.trim().toLowerCase();
    const statusOrder: Record<DriverStatus, number> = {
      稼働: 0,
      応援: 1,
      休み: 2,
      退職: 3,
    };

    const compareDrivers = (a: Driver, b: Driver, key: SortKey) => {
      let result = 0;

      if (key === "office") {
        result = offices.indexOf(a.office) - offices.indexOf(b.office);
      } else if (key === "status") {
        result = statusOrder[getDailyStatus(a)] - statusOrder[getDailyStatus(b)];
      } else {
        const aValue = key === "subOffice"
          ? (a.subOffices?.length
              ? a.subOffices
              : a.subOffice
                ? [a.subOffice]
                : []).join("、")
          : key === "startDate" ? (a.startDate ?? "") : a[key];
        const bValue = key === "subOffice"
          ? (b.subOffices?.length
              ? b.subOffices
              : b.subOffice
                ? [b.subOffice]
                : []).join("、")
          : key === "startDate" ? (b.startDate ?? "") : b[key];
        result = String(aValue).localeCompare(String(bValue), "ja", {
          numeric: true,
          sensitivity: "base",
        });
      }

      return result;
    };

    return drivers
      .filter((driver) => driver.status !== "退職")
      .filter((driver) =>
        [
          driver.office,
          ...(driver.subOffices ?? []),
          driver.name,
          driver.phone,
          driver.startDate ?? "",
          driver.retirementDate ?? "",
          isRetirementPlanned(driver, retirementToday) ? "退職予定" : "",
          getDailyStatus(driver),
          ...(driver.supportedCourses ?? []),
          driver.fixedCourse ?? "",
          driver.assignmentMode ?? "通常",
        ]
          .join(" ")
          .toLowerCase()
          .includes(query),
      )
      .sort((a, b) => {
        if (pinnedSort) {
          const pinnedResult = compareDrivers(a, b, pinnedSort.key);
          if (pinnedResult !== 0) {
            return pinnedSort.direction === "asc"
              ? pinnedResult
              : -pinnedResult;
          }
        }

        let result = compareDrivers(a, b, sortKey);
        if (result === 0) {
          result = a.name.localeCompare(b.name, "ja");
        }
        return sortDirection === "asc" ? result : -result;
      });
  }, [drivers, search, sortKey, sortDirection, pinnedSort, offices, retirementToday, dayAssignments]);

  const changeSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((previous) =>
        previous === "asc" ? "desc" : "asc",
      );
      return;
    }
    setSortKey(key);
    setSortDirection("asc");
  };

  const sortMark = (key: SortKey) =>
    sortKey === key ? (sortDirection === "asc" ? " ▲" : " ▼") : " ⇅";

  const togglePinnedSort = (key: SortKey) => {
    if (pinnedSort?.key === key) {
      setPinnedSort(null);
      return;
    }

    setPinnedSort({
      key,
      direction: sortKey === key ? sortDirection : "asc",
    });
  };

  const resetForm = () => {
    setEditingId(null);
    setForm(emptyForm());
    setSubOfficeOpen(false);
    setAssignmentOpen(false);
  };

  const eligibleRegions = useMemo(
    () =>
      [form.office, ...(form.subOffices ?? [])]
        .filter(Boolean)
        .map((office) => office.replace("営業所", "")),
    [form.office, form.subOffices],
  );

  const availableCourses = useMemo(
    () =>
      courseSettings.filter((course) =>
        eligibleRegions.includes(course.region),
      ),
    [courseSettings, eligibleRegions],
  );

  const saveDriver = async () => {
    if (!form.office || !form.name.trim()) {
      alert("メイン営業所・氏名は必須です");
      return;
    }

    if (cloudBusy) return;
    if (form.retirementDate && !validDate(form.retirementDate)) {
      alert("正しい退職日を入力してください");
      return;
    }
    if (form.status === "退職" && !form.retirementDate) {
      alert("退職の場合は退職日を入力してください");
      return;
    }

    if (
      form.startDate &&
      form.retirementDate &&
      form.retirementDate < form.startDate
    ) {
      alert("退職日は勤務開始日以降の日付にしてください");
      return;
    }

    const normalized = {
      ...form,
      name: form.name.trim(),
      subOffices: (form.subOffices ?? []).filter(
        (office) => office !== form.office,
      ),
      supportedCourses: form.supportedCourses ?? [],
      fixedCourse: form.fixedCourse ?? "",
      assignmentMode: form.assignmentMode ?? "通常",
      retirementDate: form.retirementDate ?? "",
      status: (form.retirementDate && form.retirementDate < todayJst()
        ? "退職"
        : form.status === "退職" ? "稼働" : form.status) as DriverStatus,
    };

    const nextDrivers: Driver[] =
      editingId !== null
        ? drivers.map((driver) =>
            driver.id === editingId
              ? { ...driver, ...normalized }
              : driver,
          )
        : [...drivers, { id: Date.now(), ...normalized }];

    const before = drivers.find((driver) => driver.id === editingId);
    const retirementChanged = Boolean(normalized.retirementDate || before?.retirementDate) &&
      (normalized.retirementDate !== (before?.retirementDate ?? "") || normalized.status !== before?.status);
    if (retirementChanged && !session) {
      alert("退職日の登録・変更は管理者ログイン後に行ってください。");
      return;
    }
    if (retirementChanged && normalized.status === "退職" && !confirm(`${form.name}さんは退職日を過ぎています。退職者リストへ移動しますか？`)) return;
    if (await persistDrivers(nextDrivers, retirementChanged)) resetForm();
  };

  const editDriver = (driver: Driver) => {
    setEditingId(driver.id);
    setForm({
      office: driver.office,
      subOffices:
        driver.subOffices ?? (driver.subOffice ? [driver.subOffice] : []),
      name: driver.name,
      phone: driver.phone,
      startDate: driver.startDate ?? "",
      retirementDate: driver.retirementDate ?? "",
      status: driver.status,
      supportedCourses: driver.supportedCourses ?? [],
      fixedCourse: driver.fixedCourse ?? "",
      assignmentMode: driver.assignmentMode ?? "通常",
    });
    selectContractDriver(String(driver.id));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const deleteDriver = async (id: number) => {
    const deletingDriver = drivers.find((driver) => driver.id === id);
    if (!deletingDriver) return;
    if (contractData.access === "ready" && contractData.conditions.some((condition) => condition.driver_id === String(id))) {
      alert("個別契約条件・支払履歴が登録されています。名簿から削除せず、退職日を登録してください。");
      return;
    }
    if (!confirm(`${deletingDriver.name}を削除しますか？`)) return;

    const nextDrivers = drivers.filter((driver) => driver.id !== id);

    // 先に正本 fleet_master まで同じ配列で保存する。
    await persistDrivers(nextDrivers);

    // 古いシフト設定が残っていても、シフト側の名簿として復活させないための掃除。
    // この削除に失敗しても fleet_master からの削除自体は維持する。
    if (session) {
      await supabase
        .from("shift_driver_settings")
        .delete()
        .eq("driver_name", deletingDriver.name);
    }

    if (editingId === id) resetForm();
  };

  const getTenure = (
    startDate?: string,
    retirementDate?: string,
    status?: DriverStatus,
  ) => {
    if (!startDate) return "未登録";

    const start = new Date(`${startDate}T00:00:00`);
    if (Number.isNaN(start.getTime())) return "未登録";

    const end =
      status === "退職" && retirementDate
        ? new Date(`${retirementDate}T00:00:00`)
        : new Date();

    if (Number.isNaN(end.getTime()) || end < start) return "日付確認";

    let months =
      (end.getFullYear() - start.getFullYear()) * 12 +
      (end.getMonth() - start.getMonth());

    if (end.getDate() < start.getDate()) months -= 1;
    months = Math.max(0, months);

    const years = Math.floor(months / 12);
    const rest = months % 12;

    if (years && rest) return `${years}年${rest}ヶ月`;
    if (years) return `${years}年`;
    return `${months}ヶ月`;
  };

  return (
    <main className="p-6">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">ドライバー管理</h1>
        <Link
          href="/drivers/retired"
          className="ml-auto rounded bg-gray-800 px-4 py-2 font-semibold text-white"
        >
          退職者リスト
        </Link>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border bg-white p-3">
        <span className="font-semibold">表示日</span>
        <button
          type="button"
          className="rounded border px-3 py-2"
          onClick={() => {
            const d = new Date(`${displayDate}T00:00:00`);
            d.setDate(d.getDate() - 1);
            setDisplayDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
          }}
        >
          ← 前日
        </button>
        <input
          type="date"
          value={displayDate}
          onChange={(event) => setDisplayDate(event.target.value)}
          className="rounded border px-3 py-2"
        />
        <button
          type="button"
          className="rounded border px-3 py-2"
          onClick={() => {
            const now = new Date();
            setDisplayDate(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`);
          }}
        >
          今日
        </button>
        <button
          type="button"
          className="rounded border px-3 py-2"
          onClick={() => {
            const d = new Date(`${displayDate}T00:00:00`);
            d.setDate(d.getDate() + 1);
            setDisplayDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
          }}
        >
          翌日 →
        </button>
        <span className="text-sm text-gray-500">
          {shiftLoading ? "シフト確認中…" : "シフトから状態を自動判定"}
        </span>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border bg-blue-50 p-3">
        <span className="font-semibold">☁️ マスター設定</span>
        <button
          type="button"
          disabled={cloudBusy}
          onClick={loadCloudMaster}
          className="rounded border bg-white px-4 py-2 font-semibold disabled:opacity-50"
        >
          クラウドから読込
        </button>
        <button
          type="button"
          disabled={cloudBusy}
          onClick={saveCloudMaster}
          className="rounded bg-blue-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
        >
          クラウドへ保存
        </button>
        <span className="text-sm font-semibold text-blue-800">
          {cloudMessage}
        </span>
      </div>

      <details id="driver-contracts" open={contractOpen}
        onToggle={(event) => setContractOpen(event.currentTarget.open)}
        className="mb-5 rounded-xl border border-blue-200 bg-white p-4">
        <summary className="cursor-pointer font-bold text-blue-800">
          🎁 個別契約条件・支払履歴
          {contractData.access === "ready" && (
            <span className="ml-3 text-sm font-normal text-gray-500">
              {contractData.conditions.filter((row) => evaluateCondition(row, contractData.drivers.find((d) => String(d.id) === row.driver_id), contractData.today).status === "達成・未払い").length}件 支払待ち
            </span>
          )}
        </summary>
        <div className="mt-4">
          {contractData.access !== "ready" ? (
            <div className="rounded-lg bg-gray-50 p-4 text-sm text-gray-600">
              {contractData.access === "loading" ? "契約条件を読み込み中…" :
                contractData.access === "signedOut" ? "管理者ログインが必要です。" :
                contractData.access === "denied" ? "個別契約条件を閲覧する権限がありません。" :
                `契約条件を取得できません。Supabaseの初期設定を確認してください。${contractData.error}`}
              <button type="button" onClick={() => void contractData.refresh()} className="ml-2 rounded border bg-white px-3 py-1">再読込</button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <label className="min-w-60 flex-1 text-sm font-semibold">
                  ドライバー
                  <select className="mt-1 w-full rounded border p-2 font-normal" value={contractDriverId}
                    disabled={contractBusy} onChange={(event) => selectContractDriver(event.target.value)}>
                    <option value="">ドライバーを選択</option>
                    {[...contractData.drivers].sort((a, b) => (a.office ?? "").localeCompare(b.office ?? "", "ja") || a.name.localeCompare(b.name, "ja")).map((driver) => (
                      <option key={driver.id} value={String(driver.id)}>{driver.office}・{driver.name}{driver.status === "退職" ? "（退職）" : ""}</option>
                    ))}
                    {Array.from(new Set(contractData.conditions.map((row) => row.driver_id)))
                      .filter((id) => !contractData.drivers.some((driver) => String(driver.id) === id))
                      .map((id) => <option key={id} value={id}>{contractData.conditions.find((row) => row.driver_id === id)?.driver_name}（名簿未確認）</option>)}
                  </select>
                </label>
                <button type="button" disabled={contractBusy} onClick={() => void contractData.refresh()} className="rounded border px-4 py-2">再読込</button>
              </div>
              {contractDriverId && (
                <div className="mt-4 space-y-4">
                  <div className="rounded-lg bg-gray-50 p-3 text-sm">
                    <span className="font-semibold">{contractDriver?.name ?? selectedContracts[0]?.driver_name ?? "名簿未確認"}</span>
                    <span className="ml-3">勤務開始日：{contractDriver?.startDate || "未登録"}</span>
                    {contractDriver?.retirementDate && <span className="ml-3 text-gray-600">{contractDriver.status === "退職" ? "退職日" : "退職予定日"}：{contractDriver.retirementDate}</span>}
                    {!contractDriver && <p className="mt-1 text-amber-800">名簿に該当者がいません。履歴は保持されています。</p>}
                  </div>
                  {contractDriver && (contractDriver.status !== "退職" || contractEditingId) && (
                    <div className="rounded-lg border p-3">
                      <p className="mb-3 font-semibold">{contractEditingId ? "契約条件を編集" : "契約条件を追加"}</p>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <label className="text-sm font-semibold">条件名
                          <input className="mt-1 w-full rounded border p-2 font-normal" maxLength={100} value={contractTitle} onChange={(e) => setContractTitle(e.target.value)} disabled={contractBusy}/>
                        </label>
                        <label className="text-sm font-semibold">継続期間（ヶ月）
                          <input className="mt-1 w-full rounded border p-2 font-normal" type="number" min={1} max={1200} step={1} placeholder="例：6" value={contractMonths} onChange={(e) => setContractMonths(e.target.value)} disabled={contractBusy}/>
                        </label>
                        <label className="text-sm font-semibold">支払金額（円）
                          <input className="mt-1 w-full rounded border p-2 font-normal" type="number" min={1} max={2147483647} step={1} placeholder="例：50000" value={contractAmount} onChange={(e) => setContractAmount(e.target.value)} disabled={contractBusy}/>
                        </label>
                        <div className="rounded bg-blue-50 p-2 text-sm">
                          <p className="font-semibold">達成予定日</p>
                          <p className="mt-1 text-blue-800">{contractPreview ?? "―"}</p>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" onClick={() => void saveContractCondition()} disabled={contractBusy || !contractPreview} className="rounded bg-blue-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{contractEditingId ? "条件を更新" : "＋ 条件を保存"}</button>
                        {contractEditingId && <button type="button" disabled={contractBusy} onClick={resetContractForm} className="rounded border px-4 py-2">キャンセル</button>}
                      </div>
                      <p className="mt-2 text-xs text-gray-500">半年・1年など複数回に分ける場合は、開始日からの期間と金額を1件ずつ登録します。開始日を変更した場合は先に名簿をクラウド保存してください。</p>
                    </div>
                  )}
                  <div className="grid gap-2 sm:grid-cols-3">
                    <div className="rounded bg-gray-100 p-3"><p className="text-sm text-gray-600">登録金額合計（対象外含む）</p><p className="text-lg font-bold">{yen(selectedContracts.reduce((sum, row) => sum + row.amount, 0))}</p></div>
                    <div className="rounded bg-green-50 p-3"><p className="text-sm text-gray-600">支払済み</p><p className="text-lg font-bold text-green-700">{yen(selectedContracts.filter((row) => row.paid_on).reduce((sum, row) => sum + row.amount, 0))}</p></div>
                    <div className="rounded bg-red-50 p-3"><p className="text-sm text-gray-600">達成済み・未払い</p><p className="text-lg font-bold text-red-700">{yen(selectedContracts.filter((row) => evaluateCondition(row, contractDriver, contractData.today).status === "達成・未払い").reduce((sum, row) => sum + row.amount, 0))}</p></div>
                  </div>
                  {selectedContracts.length > 0 ? (
                    <>
                    <label className="flex flex-wrap items-center gap-2 text-sm">実際の支払日（支払済み登録時）
                      <input type="date" className="rounded border p-2" value={contractPayDate} max={contractData.today} disabled={contractBusy} onChange={(e) => setContractPayDate(e.target.value)}/>
                    </label>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[760px] border-collapse text-sm">
                        <thead className="bg-gray-100">
                          <tr>{["条件名", "継続期間", "金額", "達成日", "状況", "支払日", "操作"].map((label) => <th key={label} className="border p-2 text-left">{label}</th>)}</tr>
                        </thead>
                        <tbody>
                          {selectedContracts.map((condition) => {
                            const evaluation = evaluateCondition(condition, contractDriver, contractData.today);
                            return (
                              <tr key={condition.id}>
                                <td className="border p-2">{condition.title}</td>
                                <td className="border p-2">{condition.months}ヶ月</td>
                                <td className="border p-2 font-semibold">{yen(condition.amount)}</td>
                                <td className="border p-2">{evaluation.due ?? "要確認"}</td>
                                <td className="border p-2"><span className={`inline-block rounded px-2 py-1 font-semibold ${statusClass[evaluation.status]}`}>{evaluation.status}</span>{evaluation.status === "達成間近" && <div className="mt-1 text-xs">あと{evaluation.remaining}日</div>}</td>
                                <td className="border p-2">{condition.paid_on ?? "―"}</td>
                                <td className="border p-2">
                                  {condition.paid_on ? "履歴保存済み" : (
                                    <div className="flex flex-wrap gap-2">
                                      {evaluation.status === "達成・未払い" && <button type="button" disabled={contractBusy} onClick={() => void markContractPaid(condition)} className="rounded bg-green-600 px-2 py-1 text-white disabled:opacity-50">支払済みにする</button>}
                                      {contractDriver && <button type="button" disabled={contractBusy} onClick={() => editContractCondition(condition)} className="rounded border px-2 py-1">編集</button>}
                                      <button type="button" disabled={contractBusy} onClick={() => void deleteContractCondition(condition)} className="rounded border border-red-200 px-2 py-1 text-red-700">削除</button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    </>
                  ) : <p className="text-sm text-gray-500">まだ個別契約条件は登録されていません。</p>}
                  {contractMessage && <p role="status" className="rounded bg-blue-50 p-2 text-sm">{contractMessage}</p>}
                </div>
              )}
            </>
          )}
        </div>
      </details>

      <details className="mb-5 rounded-xl border bg-white p-4">
        <summary className="cursor-pointer font-bold">
          営業所を追加・編集
        </summary>
        <div className="mt-4 flex flex-wrap gap-2">
          <input
            value={officeInput}
            onChange={(event) => setOfficeInput(event.target.value)}
            placeholder="例：津営業所"
            className="min-w-60 flex-1 rounded border px-3 py-2"
          />
          <button
            type="button"
            onClick={saveOffice}
            className="rounded bg-blue-600 px-4 py-2 font-semibold text-white"
          >
            {editingOffice ? "営業所名を更新" : "営業所を追加"}
          </button>
          {editingOffice && (
            <button
              type="button"
              onClick={() => {
                setEditingOffice(null);
                setOfficeInput("");
              }}
              className="rounded border px-4 py-2"
            >
              キャンセル
            </button>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {offices.map((office) => (
            <div
              key={office}
              className="flex items-center gap-1 rounded-full border bg-gray-50 px-3 py-1.5 text-sm"
            >
              <span>{office}</span>
              <button
                type="button"
                onClick={() => startEditOffice(office)}
                className="ml-1 font-semibold text-orange-600"
              >
                編集
              </button>
              <button
                type="button"
                onClick={() => deleteOffice(office)}
                className="font-semibold text-red-600"
              >
                削除
              </button>
            </div>
          ))}
        </div>
      </details>

      <div className="overflow-x-auto">
        <div className="min-w-[1050px]">
          <div className="mb-3 grid grid-cols-[140px_190px_130px_150px_140px_140px_90px_150px] gap-2">
            <select
              className="min-w-0 rounded border p-2"
              value={form.office}
              onChange={(event) =>
                setForm({ ...form, office: event.target.value })
              }
            >
              <option value="">メイン営業所</option>
              {offices.map((office) => (
                <option key={office} value={office}>
                  {office}
                </option>
              ))}
            </select>

            <details
              open={subOfficeOpen}
              onToggle={(event) => setSubOfficeOpen(event.currentTarget.open)}
              className="relative min-w-0 rounded border bg-white"
            >
              <summary className="flex h-full min-h-11 cursor-pointer list-none items-center justify-between px-3 text-sm">
                <span className="truncate">
                  {(form.subOffices ?? []).length === 0
                    ? "サブ営業所"
                    : (form.subOffices ?? []).length === 1
                      ? form.subOffices?.[0]
                      : `${form.subOffices?.[0]} etc. +${(form.subOffices ?? []).length - 1}`}
                </span>
                <span>▼</span>
              </summary>
              <div className="absolute left-0 top-full z-20 mt-1 w-64 rounded-lg border bg-white p-3 shadow-lg">
                <p className="mb-3 border-b pb-2 text-sm font-semibold">
                  サブ営業所（複数選択可）
                </p>
                <div className="space-y-2">
                  {offices
                    .filter((office) => office !== form.office)
                    .map((office) => (
                      <label
                        key={office}
                        className="flex cursor-pointer items-center gap-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={(form.subOffices ?? []).includes(office)}
                          onChange={(event) => {
                            const current = form.subOffices ?? [];
                            setForm({
                              ...form,
                              subOffices: event.target.checked
                                ? [...current, office]
                                : current.filter((item) => item !== office),
                            });
                          }}
                          className="h-4 w-4"
                        />
                        {office}
                      </label>
                    ))}
                </div>
              </div>
            </details>

            <input
              className="min-w-0 rounded border p-2"
              placeholder="氏名"
              value={form.name}
              onChange={(event) =>
                setForm({ ...form, name: event.target.value })
              }
            />
            <input
              className="min-w-0 rounded border p-2"
              placeholder="電話番号"
              value={form.phone}
              onChange={(event) =>
                setForm({ ...form, phone: event.target.value })
              }
            />
            <input
              type="date"
              className="min-w-0 rounded border p-2"
              value={form.startDate ?? ""}
              onChange={(event) =>
                setForm({ ...form, startDate: event.target.value })
              }
              title="勤務開始日"
            />

            <label className="min-w-0 text-xs font-semibold text-gray-600">
              退職日（任意）
              <input
                type="date"
                className={`block w-full min-w-0 rounded border p-2 ${form.retirementDate ? "border-amber-400 bg-amber-50" : "bg-white"}`}
                value={form.retirementDate ?? ""}
                min={form.startDate || undefined}
                onChange={(event) => setForm((previous) => ({ ...previous, retirementDate: event.target.value, status: previous.status === "退職" && (!event.target.value || event.target.value >= todayJst()) ? "稼働" : previous.status }))}
                title="最終在籍日。退職日の翌日から退職になります"
              />
            </label>
            <select
              className="min-w-0 rounded border p-2"
              value={form.status}
              onChange={(event) =>
                setForm({ ...form, status: event.target.value as DriverStatus })
              }
            >
              <option value="稼働">稼働</option>
              <option value="休み">休み</option>
              <option value="応援">応援</option>
              <option value="退職">退職</option>
            </select>

            <button
              type="button"
              onClick={saveDriver}
              disabled={cloudBusy}
              className="rounded bg-blue-600 px-3 py-2 font-semibold text-white disabled:opacity-50"
            >
              {editingId !== null ? "更新" : "登録"}
            </button>
            {form.retirementDate && (
              <div className="col-span-8 flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <span>{form.retirementDate >= retirementToday ? `退職予定：${form.retirementDate.replaceAll("-", "/")} まで在籍` : "退職日を過ぎています。更新すると退職者リストへ移動します。"}</span>
                <button type="button" disabled={cloudBusy} onClick={() => setForm((previous) => ({ ...previous, retirementDate: "", status: previous.status === "退職" ? "稼働" : previous.status }))} className="rounded border border-amber-400 bg-white px-2 py-1 font-semibold">退職予定を解除</button>
              </div>
            )}
            {editingId !== null && (
              <button
                type="button"
                onClick={resetForm}
                className="col-span-8 rounded border px-4 py-2"
              >
                編集をキャンセル
              </button>
            )}
          </div>

          <details
            open={assignmentOpen}
            onToggle={(event) => setAssignmentOpen(event.currentTarget.open)}
            className="mb-4 rounded-xl border bg-white"
          >
            <summary className="cursor-pointer px-4 py-3 font-semibold">
              配車条件（対応コース・固定コース・優先度）
            </summary>
            <div className="border-t p-4">
              <p className="mb-3 text-sm text-gray-600">
                対応コースを未選択にすると、登録営業所の全コースに配置できます。
              </p>
              <div className="mb-4 flex flex-wrap gap-x-5 gap-y-2">
                {availableCourses.length ? (
                  availableCourses.map((course) => (
                    <label
                      key={`${course.region}-${course.name}`}
                      className="flex items-center gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={(form.supportedCourses ?? []).includes(
                          course.name,
                        )}
                        onChange={(event) => {
                          const current = form.supportedCourses ?? [];
                          setForm({
                            ...form,
                            supportedCourses: event.target.checked
                              ? [...current, course.name]
                              : current.filter((name) => name !== course.name),
                            fixedCourse:
                              !event.target.checked &&
                              form.fixedCourse === course.name
                                ? ""
                                : form.fixedCourse,
                          });
                        }}
                      />
                      {course.region}・{course.name}
                    </label>
                  ))
                ) : (
                  <span className="text-sm text-gray-500">
                    先にメイン営業所を選択してください
                  </span>
                )}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <label className="text-sm font-semibold">
                  固定コース
                  <select
                    className="mt-1 w-full rounded border p-2 font-normal"
                    value={form.fixedCourse ?? ""}
                    onChange={(event) =>
                      setForm({ ...form, fixedCourse: event.target.value })
                    }
                  >
                    <option value="">固定なし</option>
                    {availableCourses.map((course) => (
                      <option
                        key={`${course.region}-${course.name}`}
                        value={course.name}
                      >
                        {course.region}・{course.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-semibold">
                  自動作成での扱い
                  <select
                    className="mt-1 w-full rounded border p-2 font-normal"
                    value={form.assignmentMode ?? "通常"}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        assignmentMode: event.target.value as AssignmentMode,
                      })
                    }
                  >
                    <option value="通常">通常</option>
                    <option value="応援のみ">応援先だけ</option>
                    <option value="最終候補">足りない時だけ</option>
                    <option value="自動除外">自動作成から除外</option>
                  </select>
                </label>
              </div>
            </div>
          </details>

          <div className="mb-5 flex gap-3">
            <select
              className="rounded border p-2"
              value=""
              onChange={(event) => setSearch(event.target.value)}
            >
              <option value="">全営業所</option>
              {offices.map((office) => (
                <option key={office} value={office}>
                  {office}
                </option>
              ))}
            </select>
            <input
              className="w-full rounded border p-2"
              placeholder="名前・電話・営業所・勤務開始日を検索"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>

          <table className="w-full table-fixed border-collapse border">
            <colgroup>
              <col className="w-[140px]" />
              <col className="w-[190px]" />
              <col className="w-[130px]" />
              <col className="w-[150px]" />
              <col className="w-[140px]" />
              <col className="w-[140px]" />
              <col className="w-[90px]" />
              <col className="w-[150px]" />
            </colgroup>
            <thead>
              <tr className="bg-gray-100">
                <th className="border p-0">
                  <div className="flex items-center">
                    <button type="button" onClick={() => changeSort("office")} className="flex-1 p-2 font-bold">
                      メイン営業所{sortMark("office")}
                    </button>
                    <button type="button" onClick={() => togglePinnedSort("office")} className="px-1" title="並び順を固定">
                      {pinnedSort?.key === "office" ? "📌" : "☆"}
                    </button>
                  </div>
                </th>
                <th className="border p-0">
                  <div className="flex items-center">
                    <button type="button" onClick={() => changeSort("subOffice")} className="flex-1 p-2 font-bold">
                      サブ営業所{sortMark("subOffice")}
                    </button>
                    <button type="button" onClick={() => togglePinnedSort("subOffice")} className="px-1" title="並び順を固定">
                      {pinnedSort?.key === "subOffice" ? "📌" : "☆"}
                    </button>
                  </div>
                </th>
                <th className="border p-0">
                  <div className="flex items-center">
                    <button type="button" onClick={() => changeSort("name")} className="flex-1 p-2 font-bold">
                      氏名{sortMark("name")}
                    </button>
                    <button type="button" onClick={() => togglePinnedSort("name")} className="px-1" title="並び順を固定">
                      {pinnedSort?.key === "name" ? "📌" : "☆"}
                    </button>
                  </div>
                </th>
                <th className="border p-0">
                  <div className="flex items-center">
                    <button type="button" onClick={() => changeSort("phone")} className="flex-1 p-2 font-bold">
                      電話番号{sortMark("phone")}
                    </button>
                    <button type="button" onClick={() => togglePinnedSort("phone")} className="px-1" title="並び順を固定">
                      {pinnedSort?.key === "phone" ? "📌" : "☆"}
                    </button>
                  </div>
                </th>
                <th className="border p-0">
                  <div className="flex items-center">
                    <button type="button" onClick={() => changeSort("startDate")} className="flex-1 p-2 font-bold">
                      在籍期間{sortMark("startDate")}
                    </button>
                    <button type="button" onClick={() => togglePinnedSort("startDate")} className="px-1" title="並び順を固定">
                      {pinnedSort?.key === "startDate" ? "📌" : "☆"}
                    </button>
                  </div>
                </th>
                <th className="border p-2">退職日</th>
                <th className="border p-0">
                  <div className="flex items-center">
                    <button type="button" onClick={() => changeSort("status")} className="flex-1 p-2 font-bold">
                      状態{sortMark("status")}
                    </button>
                    <button type="button" onClick={() => togglePinnedSort("status")} className="px-1" title="並び順を固定">
                      {pinnedSort?.key === "status" ? "📌" : "☆"}
                    </button>
                  </div>
                </th>
                <th className="border p-2">操作</th>
              </tr>
            </thead>
            <tbody>
              {filteredDrivers.map((driver) => {
                const subOffices = driver.subOffices?.length
                  ? driver.subOffices
                  : driver.subOffice
                    ? [driver.subOffice]
                    : [];

                return (
                  <tr key={driver.id}>
                    <td className="border p-2">{driver.office}</td>
                    <td className="relative border p-2">
                      {subOffices.length === 0 ? (
                        "なし"
                      ) : subOffices.length === 1 ? (
                        subOffices[0]
                      ) : (
                        <details className="group">
                          <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
                            <span>{subOffices[0]}</span>
                            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-700">
                              etc. +{subOffices.length - 1}
                            </span>
                          </summary>
                          <div className="mt-2 rounded-lg border bg-white p-2 text-sm shadow-sm">
                            {subOffices.map((office) => (
                              <div
                                key={office}
                                className="border-b py-1 last:border-b-0"
                              >
                                {office}
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                    </td>
                    <td className="border p-2">
                      {driver.name}
                      <button type="button" onClick={() => openContractDriver(String(driver.id))} className="mt-1 block rounded border border-blue-200 px-2 py-0.5 text-xs font-semibold text-blue-700">
                        契約条件{contractData.access === "ready" ? `（${contractData.conditions.filter((row) => row.driver_id === String(driver.id)).length}）` : ""}
                      </button>
                    </td>
                    <td className="border p-2">{driver.phone}</td>
                    <td className="border p-2 text-center">
                      {driver.startDate ? (
                        <div>
                          <div className="font-semibold">
                            {getTenure(
                              driver.startDate,
                              driver.retirementDate,
                              driver.status,
                            )}
                          </div>
                          <div className="text-xs text-gray-500">
                            {driver.startDate.replaceAll("-", "/")}〜
                            {driver.status === "退職" && driver.retirementDate
                              ? driver.retirementDate.replaceAll("-", "/")
                              : ""}
                          </div>
                        </div>
                      ) : (
                        <span className="text-gray-400">未登録</span>
                      )}
                    </td>
                    <td className="border p-2 text-center">
                      {driver.retirementDate ? (
                        <div className="space-y-1">
                          <div className="font-semibold">{driver.retirementDate.replaceAll("-", "/")}</div>
                          {isRetirementPlanned(driver, retirementToday) && <span className="inline-block rounded bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800">退職予定</span>}
                        </div>
                      ) : "―"}
                    </td>
                    <td className="border p-2 text-center">
                      {(() => {
                        const dailyStatus = getDailyStatus(driver);
                        return (
                          <span
                            className={`rounded px-3 py-1 text-white ${
                              dailyStatus === "稼働"
                                ? "bg-green-600"
                                : dailyStatus === "応援"
                                  ? "bg-yellow-500"
                                  : "bg-gray-500"
                            }`}
                          >
                            {dailyStatus}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="space-x-2 border p-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => editDriver(driver)}
                        className="rounded bg-orange-500 px-3 py-1 text-white"
                      >
                        編集
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteDriver(driver.id)}
                        className="rounded bg-red-600 px-3 py-1 text-white"
                      >
                        削除
                      </button>
                    </td>
                  </tr>
                );
              })}
              {filteredDrivers.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="border p-4 text-center text-gray-500"
                  >
                    ドライバーが登録されていません
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}