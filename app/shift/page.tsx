"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { loadData, saveData } from "../../lib/storage";
import { supabase as maybeSupabase } from "../../lib/supabase";

import DriverCalendar from "./DriverCalendar";

const supabase = maybeSupabase!;

type Region = string;
const DEFAULT_REGIONS: Region[] = ["松阪", "伊勢", "伊賀"];
const emptyOfficeCourses = (regions: Region[]): Record<Region, Course[]> =>
  Object.fromEntries(regions.map((region) => [region, [] as Course[]]));
type CourseStatus = "配車済" | "未配車" | "応援" | "休み";

type Course = {
  id: number;
  course: string;
  driver: string;
  vehicle: string;
  client: string;
  start: string;
  end: string;
  count: string;
  status: CourseStatus;
  memo: string;
  isLocked: boolean;
};

type DriverItem = {
  id: number;
  name: string;
  area: string;
  status: "待機" | "稼働";
  mainArea?: string;
  employmentStatus?: string;
  startDate?: string;
  retirementDate?: string;
  supportedCourses?: string[]; // 旧データ互換
  supportedCoursesByOffice?: Partial<Record<Region, string[]>>;
  fixedCourse?: string;
  assignmentMode?: "通常" | "応援のみ" | "最終候補" | "自動除外";
};

type StoredDriver = {
  id: number;
  name: string;
  office: string;
  subOffice?: string;
  subOffices?: string[];
  status: string;
  startDate?: string;
  retirementDate?: string;
  supportedCourses?: string[]; // 旧データ互換
  supportedCoursesByOffice?: Partial<Record<Region, string[]>>;
  fixedCourse?: string;
  assignmentMode?: "通常" | "応援のみ" | "最終候補" | "自動除外";
};

type ShiftDriverSettingRow = {
  driver_name: string;
  office: string;
  available_courses?: string[];
  course_priorities?: Array<{ office: string; course: string }>;
  auto_assign?: boolean;
};

const sidebarItems = [
  { label: "ダッシュボード", href: "/dashboard" },
  { label: "ドライバー", href: "/drivers" },
  { label: "車両", href: "/vehicles" },
  { label: "配達", href: "/shift" },
  { label: "シフト", href: "/shift" },
  { label: "売上", href: "/shift" },
  { label: "KPI", href: "/shift" },
  { label: "サポート", href: "/shift" },
  { label: "クレーム", href: "/shift" },
  { label: "設定", href: "/settings" },
];

type ShiftsByDate = Record<string, Record<Region, Course[]>>;
type DailyCourseOverrides = Record<
  string,
  Partial<Record<Region, string[]>>
>;
type RequestedDaysOff = Record<string, string>;
type FixedDaysOff = Record<string, number[]>;

type CourseSetting = {
  id: string;
  region: Region;
  name: string;
  closedWeekdays: number[];
  fixedDriver: string;
};

const createCourse = (id: number, course: string): Course => ({
  id,
  course,
  driver: "",
  vehicle: "",
  client: "",
  start: "",
  end: "",
  count: "",
  status: "未配車",
  memo: "",
  isLocked: false,
});

const NORMAL_COURSE_NAMES: Record<Region, string[]> = {
  松阪: [
    "Aコース",
    "Bコース",
    "Cコース",
    "Dコース",
    "Eコース",
    "Fコース",
    "Gコース",
    "Hコース",
  ],
  伊勢: ["朝熊コース", "神久コース", "御薗コース", "高向コース"],
  伊賀: ["赤目コース"],
};

const DEFAULT_COURSE_SETTINGS: CourseSetting[] = (
  Object.keys(NORMAL_COURSE_NAMES) as Region[]
).flatMap((region) =>
  NORMAL_COURSE_NAMES[region].map((name) => ({
    id: `${region}-${name}`,
    region,
    name,
    closedWeekdays:
      region === "松阪" && name === "Eコース"
        ? [1]
        : region === "松阪" && name === "Fコース"
          ? [0]
          : region === "伊勢" && name === "朝熊コース"
            ? [1]
            : [],
    fixedDriver:
      region === "松阪" && name === "Hコース"
        ? "中川 昭治"
        : region === "伊勢" && name === "神久コース"
          ? "東 真規"
          : "",
  })),
);

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

const createCoursesFromSettings = (
  dateValue: string,
  settings: CourseSetting[],
): Record<Region, Course[]> => {
  const weekday = new Date(`${dateValue}T00:00:00`).getDay();
  const result = emptyOfficeCourses(Array.from(new Set([...DEFAULT_REGIONS, ...settings.map((item) => item.region)])));
  settings
    .filter((setting) => !setting.closedWeekdays.includes(weekday))
    .forEach((setting, index) => {
      (result[setting.region] ??= []).push(
        createCourse(Date.now() + index, setting.name),
      );
    });
  return result;
};

const getCourseNamesForDate = (
  dateValue: string,
  region: Region,
  preset: "normal" | "weekday",
) => {
  if (preset === "normal") return NORMAL_COURSE_NAMES[region] ?? [];

  const weekday = new Date(`${dateValue}T00:00:00`).getDay();

  if (weekday === 0 && region === "松阪") {
    return [
      "ABコース",
      "BCコース",
      "CDコース",
      "Eコース",
      "Gコース",
      "Hコース",
    ];
  }
  if (weekday === 1 && region === "松阪") {
    return ["ABコース", "CDコース", "Fコース", "Gコース", "Hコース"];
  }
  if (weekday === 0 && region === "伊勢") {
    return ["神久・朝熊コース", "御薗コース", "高向コース"];
  }
  if (weekday === 1 && region === "伊勢") {
    return ["神久コース", "御薗・高向コース"];
  }

  return NORMAL_COURSE_NAMES[region] ?? [];
};

const resolveCourseNamesForDate = (
  dateValue: string,
  region: Region,
  preset: "normal" | "weekday",
  override?: string[],
  settings: CourseSetting[] = DEFAULT_COURSE_SETTINGS,
) => {
  if (override !== undefined) return override;

  const baseCourses = getCourseNamesForDate(dateValue, region, preset);

  const additionalCourses = settings
    .filter((setting) => setting.region === region)
    .filter(
      (setting) =>
        !(NORMAL_COURSE_NAMES[region] ?? []).some((name) =>
          sameCourseName(name, setting.name),
        ),
    )
    .filter(
      (setting) =>
        !setting.closedWeekdays.includes(
          new Date(`${dateValue}T00:00:00`).getDay(),
        ),
    )
    .map((setting) => setting.name);

  return uniqueCourseNames([...baseCourses, ...additionalCourses]);
};

const normalizeCourseName = (value: string) =>
  String(value ?? "")
    .trim()
    .replace(/コース$/, "");

const sameCourseName = (left: string, right: string) =>
  normalizeCourseName(left) === normalizeCourseName(right);

// 日別設定がない旧保存データでは、保存された結合構成を復元して照合する。
// 通常日のデータ欠落は既定コースとの比較を維持して検出する。
const requiredCoursesForSavedDay = (
  date: string,
  region: Region,
  preset: "normal" | "weekday",
  override: string[] | undefined,
  courses: Course[],
): string[] => {
  if (override !== undefined) return override;
  const mergedNames = region === "松阪"
    ? ["AB", "BC", "CD"]
    : region === "伊勢" ? ["神久・朝熊", "御薗・高向"] : [];
  if (courses.some((course) => mergedNames.includes(normalizeCourseName(course.course)))) {
    return courses.map((course) => course.course);
  }
  return resolveCourseNamesForDate(date, region, preset);
};

const uniqueCourseNames = (names: string[]) => {
  const result: string[] = [];
  for (const name of names) {
    if (!result.some((current) => sameCourseName(current, name))) {
      result.push(name);
    }
  }
  return result;
};

const canDriveCourse = (
  supportedCourses: string[] | undefined,
  courseName: string,
) => {
  // 担当可能コースが0件なら配置不可。
  if (!supportedCourses?.length) return false;

  // 「G」と「Gコース」、「高町」と「高町コース」を同じコースとして判定する。
  const normalizedSupported = new Set(
    supportedCourses
      .map((course) => normalizeCourseName(course))
      .filter(Boolean),
  );
  const normalizedCourse = normalizeCourseName(courseName);

  // AB / BC / CD などの統合コース。
  const mergedCourse = normalizedCourse.match(/^([A-H]{2,})$/);
  if (mergedCourse) {
    return mergedCourse[1]
      .split("")
      .every((letter) => normalizedSupported.has(letter));
  }

  if (normalizedCourse === "御薗・高向") {
    return ["御薗", "高向"].every((name) => normalizedSupported.has(name));
  }

  if (normalizedCourse === "神久・朝熊") {
    return ["神久", "朝熊"].every((name) => normalizedSupported.has(name));
  }

  return normalizedSupported.has(normalizedCourse);
};
const normalizeRegion = (office: string): Region | null => {
  const region = office.replace("営業所", "");
  return region.trim() || null;
};

const getSupportedCoursesForRegion = (
  driver: Pick<
    DriverItem,
    "mainArea" | "supportedCourses" | "supportedCoursesByOffice"
  >,
  region: Region,
) => {
  // メイン営業所は、現行の営業所別登録と旧形式の登録を合算する。
  // 営業所別に空配列が残っていても、旧形式側に保存済みの担当コースを
  // 手動変更画面で「未登録」と誤判定しないようにする。
  const byOffice = driver.supportedCoursesByOffice?.[region];
  if (driver.mainArea === region) {
    return Array.from(
      new Set([...(byOffice ?? []), ...(driver.supportedCourses ?? [])]),
    );
  }

  // サブ営業所は営業所別に明示登録されたコースだけを使う。
  if (byOffice !== undefined) return byOffice;

  return [];
};

const canDriverDriveCourse = (
  driver: Pick<
    DriverItem,
    "mainArea" | "supportedCourses" | "supportedCoursesByOffice"
  >,
  region: Region,
  courseName: string,
) => canDriveCourse(getSupportedCoursesForRegion(driver, region), courseName);

const fixedCourseMatches = (
  fixedCourse: string | undefined,
  courseName: string,
) => {
  if (!fixedCourse) return true;
  if (sameCourseName(fixedCourse, courseName)) return true;

  // 伊勢の日曜「神久・朝熊コース」は、神久固定の東さんを配置可能にする。
  if (
    normalizeCourseName(fixedCourse) === "神久" &&
    normalizeCourseName(courseName) === "神久・朝熊"
  ) {
    return true;
  }

  return false;
};

const canDriverHandleCourse = (
  driver: DriverItem,
  region: Region,
  courseName: string,
) => {
  // 神久固定の東さんは、日曜の統合コースも神久の延長として担当可能。
  if (
    driver.name.replace(/[\s　]/g, "") === "東真規" &&
    region === "伊勢" &&
    courseName === "神久・朝熊コース" &&
    getSupportedCoursesForRegion(driver, region).includes("神久コース")
  ) {
    return true;
  }

  return canDriverDriveCourse(driver, region, courseName);
};

const createCoursesForDate = (
  dateValue: string,
  preset: "normal" | "weekday" = "weekday",
): Record<Region, Course[]> => ({
  松阪: getCourseNamesForDate(dateValue, "松阪", preset).map((name, index) =>
    createCourse(100 + index, name),
  ),
  伊勢: getCourseNamesForDate(dateValue, "伊勢", preset).map((name, index) =>
    createCourse(200 + index, name),
  ),
  伊賀: getCourseNamesForDate(dateValue, "伊賀", preset).map((name, index) =>
    createCourse(300 + index, name),
  ),
});

const formatDateKey = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const initialStandbyDrivers: DriverItem[] = [
  { id: 101, name: "清水 國光", area: "松阪", status: "待機" },
  { id: 102, name: "清水 光真", area: "松阪", status: "待機" },
  { id: 103, name: "徳田 亮太", area: "松阪", status: "待機" },
  { id: 104, name: "横溝 一泰", area: "松阪", status: "待機" },
  { id: 105, name: "中川 昭治", area: "松阪", status: "待機" },
  { id: 106, name: "楠滝 空杜", area: "松阪", status: "待機" },
  { id: 107, name: "真田 拓海", area: "松阪", status: "待機" },
  { id: 109, name: "福田 華月", area: "松阪", status: "待機" },
  { id: 110, name: "垣内 連", area: "松阪", status: "待機" },
  { id: 111, name: "伊藤 圭志", area: "松阪", status: "待機" },
  { id: 112, name: "藤原 颯士", area: "松阪", status: "待機" },
  { id: 201, name: "東 真規", area: "伊勢", status: "待機" },
  { id: 202, name: "勝村 武史", area: "伊勢", status: "待機" },
  { id: 203, name: "藤原 颯士", area: "伊勢", status: "待機" },
  { id: 204, name: "西田 勇太", area: "伊勢", status: "待機" },
  { id: 205, name: "清水 國光", area: "伊勢", status: "待機" },
  { id: 206, name: "清水 光真", area: "伊勢", status: "待機" },
  { id: 207, name: "横溝 一泰", area: "伊勢", status: "待機" },
  { id: 208, name: "中川 昭治", area: "伊勢", status: "待機" },
  { id: 209, name: "楠滝 空杜", area: "伊勢", status: "待機" },
  { id: 301, name: "山崎 雅也", area: "伊賀", status: "待機" },
  { id: 302, name: "辻本 顕寛", area: "伊賀", status: "待機" },
  { id: 303, name: "小倉 祐司", area: "伊賀", status: "待機" },
];

const statusStyles: Record<CourseStatus, string> = {
  配車済: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30",
  未配車: "bg-rose-500/15 text-rose-300 ring-1 ring-rose-400/30",
  応援: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/30",
  休み: "bg-slate-500/15 text-slate-300 ring-1 ring-slate-400/30",
};

// ドライバー名比較用：半角・全角スペースを無視する
const normalizeDriverName = (value: string) => value.replace(/[\s　]/g, "");

// 空き枠（未割当）と、その日のコース自体が非稼働である状態を区別する。
const NON_OPERATING_VALUE = "__non_operating__";
const isNonOperatingCourse = (course: Course) =>
  course.status === "休み" && course.memo === "非稼働";
const courseSelectValue = (course: Course) =>
  isNonOperatingCourse(course) ? NON_OPERATING_VALUE : course.driver;

// 退職日は最終在籍日。保存済みの配置はこの判定で削除しない。
const employmentDate = (value?: string) => {
  const date = String(value ?? "").slice(0, 10).replace(/\//g, "-");
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
};
const employedDuring = (driver: DriverItem, from: string, to: string) => {
  const start = employmentDate(driver.startDate);
  const end = employmentDate(driver.retirementDate);
  if (start && start > to) return false;
  if (end) return end >= from;
  return driver.employmentStatus !== "退職";
};

export default function ShiftPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [cloudMessage, setCloudMessage] = useState("");
  const [cloudBusy, setCloudBusy] = useState(false);
  const [publication, setPublication] = useState<{
    month: string;
    days: Array<{ work_date: string; assignments: Array<{ driver_name?: string; status?: string }> }>;
  } | null>(null);
  const [publicationError, setPublicationError] = useState("");
  const [publicationRefresh, setPublicationRefresh] = useState(0);
  const [publicationRange, setPublicationRange] = useState({ month: "", start: "", end: "" });
  const [localDataReady, setLocalDataReady] = useState(false);
  const [activeTab, setActiveTab] = useState<Region>("松阪");
  const [registeredOffices, setRegisteredOffices] = useState<Region[]>(DEFAULT_REGIONS);
  // 月間シフト表専用の営業所切替（他の画面の営業所選択とは独立）
  const [monthlyRegion, setMonthlyRegion] = useState<Region>("松阪");
  const [selectedWeek, setSelectedWeek] = useState(0);
  const [coursePreset, setCoursePreset] = useState<"normal" | "weekday">(
    "normal",
  );
  const [selectedDate, setSelectedDate] = useState(() =>
    formatDateKey(new Date()),
  );
  const [autoMonth, setAutoMonth] = useState(() =>
    formatDateKey(new Date()).slice(0, 7),
  );
  const validPublicationMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(autoMonth);
  const [publicationYear, publicationMonthNumber] = autoMonth.split("-").map(Number);
  const publicationMonthDays = validPublicationMonth ? new Date(publicationYear, publicationMonthNumber, 0).getDate() : 0;
  const publicationDates = Array.from({ length: publicationMonthDays }, (_, index) =>
    `${autoMonth}-${String(index + 1).padStart(2, "0")}`,
  );
  const publishStart = publicationRange.month === autoMonth ? publicationRange.start : `${autoMonth}-01`;
  const publishEnd = publicationRange.month === autoMonth ? publicationRange.end : `${autoMonth}-07`;
  const publicationReady = publication?.month === autoMonth && !publicationError;
  const publicDays = publicationReady && publication ? publication.days : [];
  const publicDateSet = new Set(publicDays.map((day) => day.work_date));
  const validPublicationRange = publicationDates.includes(publishStart) && publicationDates.includes(publishEnd) && publishStart <= publishEnd;
  const choosePublicationRange = (start: string, end: string) => setPublicationRange({ month: autoMonth, start, end });
  const selectNextWeek = () => {
    const start = publicationDates.findIndex((date) => !publicDateSet.has(date));
    if (start < 0) return;
    choosePublicationRange(publicationDates[start], publicationDates[Math.min(start + 6, publicationDates.length - 1)]);
  };
  useEffect(() => {
    if (!session || !validPublicationMonth) { setPublication(null); return; }
    let cancelled = false;
    setPublication(null);
    setPublicationError("");
    void (async () => {
      try {
        const { data, error } = await supabase.from("shift_public_days")
          .select("work_date,assignments").eq("month_key", autoMonth).order("work_date");
        if (error) throw error;
        if (!cancelled) setPublication({ month: autoMonth, days: (data ?? []).map((day) => ({
          work_date: String(day.work_date).slice(0, 10),
          assignments: Array.isArray(day.assignments) ? day.assignments : [],
        })) });
      } catch (error) {
        if (!cancelled) setPublicationError(`公開状況の取得に失敗しました：${error instanceof Error ? error.message : "再読込してください"}`);
      }
    })();
    return () => { cancelled = true; };
  }, [autoMonth, session?.user.id, publicationRefresh, validPublicationMonth]);

  const [searchMonth, setSearchMonth] = useState(autoMonth);
  const [monthSearchMessage, setMonthSearchMessage] = useState("");
  useEffect(() => { setSearchMonth(autoMonth); setSelectedWeek(0); }, [autoMonth]);
  const [requestedDaysOff, setRequestedDaysOff] = useState<RequestedDaysOff>(
    {},
  );
  const [fixedDaysOff, setFixedDaysOff] = useState<FixedDaysOff>({});
  const [autoMessage, setAutoMessage] = useState("");
  const [generationBusy, setGenerationBusy] = useState(false);
  // 「ダーツ301方式」用：月・営業所・ドライバーごとの目標出勤日数
  // Hydration対策：初回レンダーではサーバーとブラウザで同じ値を使う
  const [targetWorkDays, setTargetWorkDays] = useState<
    Record<string, number | "">
  >({});
  const [dayOffRequestRows, setDayOffRequestRows] = useState<
    Array<{ driver_name: string; requested_date: string }>
  >([]);
  // 希望休一覧の表示月。自動作成の対象月とは別に切り替えられる。
  const [dayOffListMonth, setDayOffListMonth] = useState(() =>
    formatDateKey(new Date()).slice(0, 7),
  );
  const [dayOffRequestMessage, setDayOffRequestMessage] = useState("");
  const [dayOffRequestRefreshKey, setDayOffRequestRefreshKey] = useState(0);
  const [shiftsByDate, setShiftsByDate] = useState<ShiftsByDate>({});
  const [dailyCourseOverrides, setDailyCourseOverrides] =
    useState<DailyCourseOverrides>({});
  const [courseChangeOpen, setCourseChangeOpen] = useState(false);
  const [temporaryCourseName, setTemporaryCourseName] = useState("");
  const [courseChangeSelection, setCourseChangeSelection] = useState<string[]>(
    [],
  );
  const [courseSettings, setCourseSettings] = useState<CourseSetting[]>(
    DEFAULT_COURSE_SETTINGS,
  );
  const [newCourseName, setNewCourseName] = useState("");
  const [driverCourseOffice, setDriverCourseOffice] = useState<
    Record<string, Region>
  >({});

  useEffect(() => {
    const savedTargetWorkDays = loadData<Record<string, number | "">>(
      "unite-fleet-target-work-days",
      {},
    );
    setTargetWorkDays(savedTargetWorkDays);
  }, []);

  useEffect(() => {
    if (!localDataReady) return;
    saveData("unite-fleet-target-work-days", targetWorkDays);
  }, [localDataReady, targetWorkDays]);

  const targetKey = (monthKey: string, region: Region, driverName: string) =>
    `${monthKey}|${region}|${driverName}`;

  // 氏名の半角・全角スペースが編集前後で変わっても、既に入力した301を失わない。
  const findTargetWorkDaysValue = (
    monthKey: string,
    region: Region,
    driverName: string,
  ) => {
    const direct = targetWorkDays[targetKey(monthKey, region, driverName)];
    if (typeof direct === "number" && Number.isFinite(direct)) return direct;

    const normalizedName = normalizeDriverName(driverName);
    const prefix = `${monthKey}|${region}|`;
    for (const [key, value] of Object.entries(targetWorkDays)) {
      if (!key.startsWith(prefix)) continue;
      if (
        normalizeDriverName(key.slice(prefix.length)) === normalizedName &&
        typeof value === "number" &&
        Number.isFinite(value)
      ) {
        return value;
      }
    }
    return undefined;
  };

  const getTargetWorkDays = (
    monthKey: string,
    region: Region,
    driverName: string,
  ) => {
    const value = findTargetWorkDaysValue(monthKey, region, driverName);
    return typeof value === "number" && Number.isFinite(value)
      ? Math.max(0, Math.floor(value))
      : undefined;
  };

  const hasTargetWorkDays = (
    monthKey: string,
    region: Region,
    driverName: string,
  ) => {
    const value = findTargetWorkDaysValue(monthKey, region, driverName);
    return typeof value === "number" && Number.isFinite(value);
  };

  const getMonthlyRequiredCourseCount = (region: Region) => {
    const [year, month] = autoMonth.split("-").map(Number);
    if (!year || !month) return 0;
    const lastDay = new Date(year, month, 0).getDate();

    let total = 0;
    for (let day = 1; day <= lastDay; day += 1) {
      const date = `${autoMonth}-${String(day).padStart(2, "0")}`;
      total += resolveCourseNamesForDate(
        date,
        region,
        coursePreset,
        dailyCourseOverrides[date]?.[region],
　　　　　courseSettings,
      ).length;
    }
    return total;
  };

  const driversForTargetRegion = (region: Region) =>
    Array.from(
      new Map(
        standbyDrivers
          .filter(
            (driver) =>
              driver.area.replace("営業所", "") === region ||
              driver.mainArea === region,
          )
          .map((driver) => [driver.name, driver]),
      ).values(),
    );

  const getUniqueDrivers = () =>
    Array.from(
      new Map(standbyDrivers.map((driver) => [driver.name, driver])).values(),
    );

  const getDriverOfficeTabs = (driver: DriverItem): Region[] => {
    const main = driver.mainArea as Region | undefined;
    const areas = standbyDrivers
      .filter((item) => item.name === driver.name)
      .map((item) => normalizeRegion(item.area))
      .filter((item): item is Region => Boolean(item));
    return Array.from(
      new Set([...(main ? [main] : []), ...areas]),
    );
  };

  // 担当可能コースは /settings の shift_driver_settings を正本とする。
  // シフト管理では読み込み・表示・配置判定だけを行い、ここからは編集しない。


  const defaultCoursesForDate = useMemo(
    () => createCoursesFromSettings(selectedDate, courseSettings),
    [selectedDate, courseSettings],
  );
  const coursesByRegion = shiftsByDate[selectedDate] ?? defaultCoursesForDate;

  const setCoursesByRegion = (
    update: (previous: Record<Region, Course[]>) => Record<Region, Course[]>,
  ) => {
    
    setShiftsByDate((previous) => ({
      ...previous,
      [selectedDate]: update(previous[selectedDate] ?? defaultCoursesForDate),
    }));
  };

  const [masterDrivers, setMasterDrivers] = useState<DriverItem[]>(
    initialStandbyDrivers,
  );
  const allRegions = useMemo(() => Array.from(new Set([
    ...DEFAULT_REGIONS,
    ...registeredOffices,
    ...courseSettings.map((setting) => normalizeRegion(setting.region)),
    ...masterDrivers.map((driver) => normalizeRegion(driver.area)),
    ...masterDrivers.map((driver) => normalizeRegion(driver.mainArea ?? "")),
    ...Object.keys(NORMAL_COURSE_NAMES),
  ].filter((region): region is Region => Boolean(region)))),
    [registeredOffices, courseSettings, masterDrivers]);

  useEffect(() => {
    if (!allRegions.includes(activeTab)) setActiveTab(allRegions[0] ?? "松阪");
    if (!allRegions.includes(monthlyRegion)) setMonthlyRegion(allRegions[0] ?? "松阪");
  }, [allRegions, activeTab, monthlyRegion]);

  const standbyDrivers = useMemo(() => masterDrivers.filter((driver) =>
    employedDuring(driver, `${autoMonth}-01`, `${autoMonth}-31`)
  ), [masterDrivers, autoMonth]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) {
      setDayOffRequestRows([]);
      return;
    }

    const loadDayOffRequests = async () => {
      setDayOffRequestMessage("希望休を読み込み中...");
      const { data, error } = await supabase
        .from("shift_day_off_requests")
        .select("driver_name,requested_date")
        .eq("target_month", dayOffListMonth)
        .order("requested_date", { ascending: true });

      if (error) {
        setDayOffRequestRows([]);
        setDayOffRequestMessage(`希望休の読込エラー：${error.message}`);
        return;
      }

      setDayOffRequestRows(
        (data ?? []).map((row) => ({
          driver_name: String(row.driver_name),
          requested_date: String(row.requested_date).slice(0, 10),
        })),
      );
      setDayOffRequestMessage("");
    };

    void loadDayOffRequests();
  }, [session, dayOffListMonth, dayOffRequestRefreshKey]);

  useEffect(() => {
    if (!session) return;
    const loadMaster = async () => {
      const [{ data }, { data: shiftSettingRows }] = await Promise.all([
        supabase
          .from("fleet_master")
          .select("offices,drivers,course_settings,fixed_days_off")
          .eq("id", "default")
          .maybeSingle(),
        supabase
          .from("shift_driver_settings")
          .select(
            "driver_name,office,available_courses,course_priorities,auto_assign",
          ),
      ]);
      if (!data) return;
      const cloudDrivers = data.drivers as StoredDriver[];
      const cloudCourses = data.course_settings as CourseSetting[];
      const cloudOffices = data.offices as string[];
      const cloudFixedDaysOff = data.fixed_days_off as FixedDaysOff;
      if (cloudCourses?.length) {
        setCourseSettings(cloudCourses);
        saveData("unite-fleet-course-settings", cloudCourses);
      }
      if (cloudOffices?.length) {
        saveData("unite-fleet-offices", cloudOffices);
        setRegisteredOffices(cloudOffices.map((office) => normalizeRegion(office)).filter((office): office is Region => Boolean(office)));
      }
      if (cloudFixedDaysOff) {
        setFixedDaysOff(cloudFixedDaysOff);
        saveData("unite-fleet-fixed-days-off", cloudFixedDaysOff);
      }
      // ドライバーの母体は「ドライバー管理（fleet_master）」だけにする。
      // shift_driver_settings に古い名前が残っていても、新しいドライバーとして追加しない。
      const normalizeName = (value: string) => value.replace(/[\s　]/g, "");
      const mergedDrivers = [...(cloudDrivers ?? [])];
      const typedShiftSettingRows = (shiftSettingRows ?? []) as ShiftDriverSettingRow[];
      // 同じ人の古い行（auto_assign=false）が残っていても、現在の行で
      // 1件でもチェック済みなら自動振り分け対象として扱う。
      const autoAssignEnabledNames = new Set(
        typedShiftSettingRows
          .filter((setting) => setting.auto_assign !== false)
          .map((setting) => normalizeName(setting.driver_name)),
      );

      typedShiftSettingRows.forEach((setting) => {
        const existingIndex = mergedDrivers.findIndex(
          (driver) =>
            normalizeName(driver.name) === normalizeName(setting.driver_name),
        );

        // ドライバー管理に存在しない旧シフト設定は無視する。
        if (existingIndex < 0) return;

        const settingOffice = normalizeRegion(setting.office);
        const supportedCourses = (setting.available_courses ?? [])
          .filter((course) => !course.includes("|||"))
          .map((course) => normalizeCourseName(course))
          .filter(Boolean);

        const qualifiedByOffice = (setting.available_courses ?? []).reduce(
          (acc, value) => {
            const [office, course] = String(value).split("|||");
            const region = normalizeRegion(office);
            if (!region || !course) return acc;
            const normalizedCourse = normalizeCourseName(course);
            acc[region] = Array.from(
              new Set([...(acc[region] ?? []), normalizedCourse]),
            );
            return acc;
          },
          {} as Partial<Record<Region, string[]>>,
        );

        const priorityCoursesByOffice = (
          setting.course_priorities ?? []
        ).reduce(
          (acc, priority) => {
            const region = normalizeRegion(priority.office);
            const course = normalizeCourseName(priority.course);
            if (!region || !course) return acc;
            acc[region] = Array.from(
              new Set([...(acc[region] ?? []), course]),
            );
            return acc;
          },
          {} as Partial<Record<Region, string[]>>,
        );

        mergedDrivers[existingIndex] = {
          ...mergedDrivers[existingIndex],
          supportedCourses:
            supportedCourses.length > 0
              ? supportedCourses
              : mergedDrivers[existingIndex].supportedCourses,
          supportedCoursesByOffice: {
            ...(mergedDrivers[existingIndex].supportedCoursesByOffice ?? {}),
            // shift_driver_settings の office がサブ営業所でも、
            // その行の available_courses はその営業所の担当可能コースとして反映する。
            // 以前はメイン営業所と一致する行しか反映していなかったため、
            // 横溝・楠滝・徳田などの伊勢コース登録が生成側で空扱いになっていた。
            ...(settingOffice && supportedCourses.length > 0
              ? { [settingOffice]: supportedCourses }
              : {}),
            ...qualifiedByOffice,
            ...Object.fromEntries(
              Object.entries(priorityCoursesByOffice).map(
                ([region, courses]) => [
                  region,
                  Array.from(
                    new Set([
                      ...((mergedDrivers[existingIndex]
                        .supportedCoursesByOffice?.[region as Region] ?? []) as string[]),
                      ...((qualifiedByOffice[region as Region] ?? []) as string[]),
                      ...((courses ?? []) as string[]),
                    ]),
                  ),
                ],
              ),
            ),
          },
          assignmentMode: autoAssignEnabledNames.has(
            normalizeName(setting.driver_name),
          )
            ? mergedDrivers[existingIndex].assignmentMode === "自動除外"
              ? "通常"
              : mergedDrivers[existingIndex].assignmentMode ?? "通常"
            : "自動除外",
        };
      });

      // ローカルにもドライバー管理の正式名簿を同期する。
      if (cloudDrivers?.length) {
        saveData("unite-fleet-drivers", cloudDrivers);
      }

      if (mergedDrivers.length) {
        setMasterDrivers(
          mergedDrivers
            .flatMap((driver) => {
            const offices = [
              driver.office,
              ...(driver.subOffices ?? []),
              driver.subOffice,
            ]
              .filter((office): office is string => Boolean(office))
              .filter((office, index, all) => all.indexOf(office) === index);
            return offices.map((office, index) => ({
              id: driver.id * 10 + index,
              name: driver.name,
              area: office,
              status: "待機" as const,
              employmentStatus: driver.status,
              startDate: driver.startDate,
              retirementDate: driver.retirementDate,
              mainArea: driver.office.replace("営業所", ""),
              supportedCourses: driver.supportedCourses ?? [],
              supportedCoursesByOffice:
                driver.supportedCoursesByOffice ??
                (normalizeRegion(driver.office)
                  ? {
                      [normalizeRegion(driver.office)!]:
                        driver.supportedCourses ?? [],
                    }
                  : {}),
              fixedCourse: driver.fixedCourse ?? "",
              assignmentMode: driver.assignmentMode ?? "通常",
            }));
            }),
        );
      }
    };
    void loadMaster();
  }, [session]);

  const saveMasterSettings = async () => {
    if (!session) return setCloudMessage("先に管理者ログインしてください。");
    const localDrivers = loadData<StoredDriver[]>("unite-fleet-drivers", []);
    const localOffices = loadData<string[]>("unite-fleet-offices", []);
    const { error } = await supabase.from("fleet_master").upsert({
      id: "default",
      offices: localOffices,
      drivers: localDrivers,
      course_settings: courseSettings,
      fixed_days_off: fixedDaysOff,
      updated_by: session.user.id,
      updated_at: new Date().toISOString(),
    });
    setCloudMessage(
      error
        ? `設定保存エラー：${error.message}`
        : "コース設定をクラウド保存しました。",
    );
  };

  useEffect(() => {
    setRequestedDaysOff(
      loadData<RequestedDaysOff>("unite-fleet-requested-days-off", {}),
    );
    setFixedDaysOff(loadData<FixedDaysOff>("unite-fleet-fixed-days-off", {}));
    setShiftsByDate(loadData<ShiftsByDate>("unite-fleet-shifts-by-date", {}));
    setDailyCourseOverrides(
      loadData<DailyCourseOverrides>("unite-fleet-daily-course-overrides", {}),
    );
    const savedOffices = loadData<string[]>("unite-fleet-offices", []);
    if (savedOffices.length > 0) setRegisteredOffices(savedOffices.map((office) => normalizeRegion(office)).filter((office): office is Region => Boolean(office)));
    const savedCourseSettings = loadData<CourseSetting[]>(
      "unite-fleet-course-settings",
      DEFAULT_COURSE_SETTINGS,
    );
    const settingsVersion = loadData<number>(
      "unite-fleet-course-settings-version",
      0,
    );
    setCourseSettings(
      settingsVersion < 2
        ? savedCourseSettings.map((setting) => {
            if (setting.region === "松阪" && setting.name === "Eコース") {
              return { ...setting, closedWeekdays: [1] };
            }
            if (setting.region === "松阪" && setting.name === "Fコース") {
              return { ...setting, closedWeekdays: [0] };
            }
            return setting;
          })
        : savedCourseSettings,
    );
    if (settingsVersion < 2) {
      saveData("unite-fleet-course-settings-version", 2);
    }
    setLocalDataReady(true);
  }, []);

  useEffect(() => {
    if (!localDataReady) return;
    saveData("unite-fleet-shifts-by-date", shiftsByDate);
  }, [localDataReady, shiftsByDate]);

  useEffect(() => {
    if (!localDataReady) return;
    saveData("unite-fleet-daily-course-overrides", dailyCourseOverrides);
  }, [dailyCourseOverrides, localDataReady]);

  useEffect(() => {
    if (!localDataReady) return;
    saveData("unite-fleet-requested-days-off", requestedDaysOff);
  }, [localDataReady, requestedDaysOff]);

  useEffect(() => {
    if (!localDataReady) return;
    saveData("unite-fleet-fixed-days-off", fixedDaysOff);
  }, [fixedDaysOff, localDataReady]);

  useEffect(() => {
    if (!localDataReady) return;
    saveData("unite-fleet-course-settings", courseSettings);
  }, [courseSettings, localDataReady]);

  const updateCourseSetting = (id: string, patch: Partial<CourseSetting>) => {
    setCourseSettings((previous) =>
      previous.map((setting) =>
        setting.id === id ? { ...setting, ...patch } : setting,
      ),
    );
  };

  const addCourseSetting = () => {
    const name = newCourseName.trim();
    if (!name) return alert("コース名を入力してください");
    if (
      courseSettings.some(
        (setting) => setting.region === activeTab && setting.name === name,
      )
    ) {
      return alert("同じコース名がすでにあります");
    }
    setCourseSettings((previous) => [
      ...previous,
      {
        id: `${activeTab}-${Date.now()}`,
        region: activeTab,
        name,
        closedWeekdays: [],
        fixedDriver: "",
      },
    ]);
    setNewCourseName("");
  };

  const deleteCourseSetting = (id: string) => {
    if (!confirm("このコース設定を削除しますか？")) return;
    setCourseSettings((previous) =>
      previous.filter((setting) => setting.id !== id),
    );
  };

  const today = new Date(`${selectedDate}T00:00:00`).toLocaleDateString(
    "ja-JP",
    {
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "short",
    },
  );

  const summary = useMemo(() => {
    const allCourses = Object.values(coursesByRegion).flat();
    const unassigned = allCourses.filter(
      (course) => course.status === "未配車",
    ).length;
    const support = allCourses.filter(
      (course) => course.status === "応援",
    ).length;
    const off = allCourses.filter((course) => course.status === "休み").length;
    const active = allCourses.filter(
      (course) => course.status === "配車済",
    ).length;

    return { unassigned, support, off, active };
  }, [coursesByRegion]);

  const assignedDriverNames = new Set(
    Object.values(coursesByRegion)
      .flat()
      .map((course) => course.driver)
      .filter(Boolean),
  );
  const availableDrivers = standbyDrivers.filter(
    (driver) => !assignedDriverNames.has(driver.name),
  );

  const applyCoursePreset = (preset: "normal" | "weekday") => {
    // 通常版／曜日版は「月全体の基本パターン」。
    // 「コース変更」で保存した dailyCourseOverrides は絶対に消さず、
    // その日・その営業所だけ個別変更を優先する。
    setCoursePreset(preset);

    const [year, month] = autoMonth.split("-").map(Number);
    if (!year || !month) return;
    const lastDay = new Date(year, month, 0).getDate();

    setShiftsByDate((previous) => {
      const next = { ...previous };

      for (let day = 1; day <= lastDay; day += 1) {
        const date = `${autoMonth}-${String(day).padStart(2, "0")}`;
        const currentDay =
          next[date] ?? emptyOfficeCourses(allRegions);

        const rebuilt = { ...currentDay };

        allRegions.forEach((region) => {
          // 手動の「その日だけコース変更」があれば最優先。
          // 無ければ、今回選んだ通常版／曜日版を使う。
          const names = resolveCourseNamesForDate(
            date,
            region,
            preset,
            dailyCourseOverrides[date]?.[region],
　　　　　　　courseSettings,
          );

          rebuilt[region] = names.map((name, index) => {
            const existing = currentDay[region]?.find(
              (course) => course.course === name,
            );
            // 同じコースが残る場合は、手動配置済みドライバー等も保持。
            return existing ?? createCourse(Date.now() + day * 100 + index, name);
          });
        });

        next[date] = rebuilt;
      }

      return next;
    });

    setAutoMessage(
      preset === "normal"
        ? "通常版を月全体に反映しました。個別に変更した日のコースは保持しています。"
        : "曜日版を月全体に反映しました。個別に変更した日のコースは保持しています。",
    );
  };

  const selectableCourseNames = Array.from(
    new Set([
      ...(NORMAL_COURSE_NAMES[activeTab] ?? []),
      ...courseSettings
        .filter((setting) => setting.region === activeTab)
        .map((setting) => setting.name),
      ...(activeTab === "松阪"
        ? ["ABコース", "BCコース", "CDコース"]
        : []),
      ...(activeTab === "伊勢"
        ? ["神久・朝熊コース", "御薗・高向コース"]
        : []),
    ]),
  );

  const openCourseChange = () => {
    setCourseChangeSelection(
      coursesByRegion[activeTab].map((course) => course.course),
    );
    setCourseChangeOpen(true);
  };

  const applyDailyCourseChange = () => {
    if (courseChangeSelection.length === 0) {
      setAutoMessage("必要なコースを1つ以上選択してください。");
      return;
    }

const orderedNames = Array.from(
  new Set(
    courseChangeSelection
      .map((name) => name.trim())
      .filter(Boolean)
  )
);
    setDailyCourseOverrides((previous) => ({
      ...previous,
      [selectedDate]: {
        ...(previous[selectedDate] ?? {}),
        [activeTab]: orderedNames,
      },
    }));
    setCoursesByRegion((previous) => ({
      ...previous,
      [activeTab]: orderedNames.map((name, index) => {
        const existing = previous[activeTab].find(
          (course) => course.course === name,
        );
        return existing ?? createCourse(Date.now() + index, name);
      }),
    }));
    setCourseChangeOpen(false);
    setAutoMessage(
      `${selectedDate} ${activeTab}のコースを変更しました。この日だけに適用されます。`,
    );
  };

  // 前月末6日：端末に前月を開いていなくてもクラウドの保存済み配置を照会する。
  // クラウド取得に失敗した場合は「0勤務」と推測せず、作成・変更を停止する。
  const [previousMonthSafety, setPreviousMonthSafety] = useState<{
    month: string;
    worked: Record<string, string[]>;
  } | null>(null);

  const fetchPreviousMonthSafety = async (monthKey: string) => {
    const [targetYear, targetMonth] = monthKey.split("-").map(Number);
    const previousMonth = `${new Date(targetYear, targetMonth - 2, 1).getFullYear()}-${String(new Date(targetYear, targetMonth - 2, 1).getMonth() + 1).padStart(2, "0")}`;
    const sixDates = Array.from({ length: 6 }, (_, index) =>
      formatDateKey(new Date(targetYear, targetMonth - 1, index - 5)),
    );
    const worked: Record<string, string[]> = {};
    // 端末保存を候補にする。クラウド保存があれば後でクラウドを正本とする。
    for (const date of sixDates) {
      worked[date] = Object.values(shiftsByDate[date] ?? {}).flat()
        .filter((course) => Boolean(course.driver))
        .map((course) => normalizeDriverName(course.driver));
    }
    if (!session) {
      // 未ログイン時に欠損の可能性がある前月データを0勤務と誤認しない。
      throw new Error("前月シフト確認には管理者ログインが必要です。");
    }
    const { data: published, error: publishedError } = await supabase
      .from("shift_months").select("id")
      .eq("month_key", previousMonth).eq("status", "published")
      .limit(1).maybeSingle();
    if (publishedError) throw new Error(`前月確認エラー：${publishedError.message}`);
    let monthId = published?.id;
    if (!monthId) {
      const { data: drafts, error: draftError } = await supabase
        .from("shift_months").select("id")
        .eq("month_key", previousMonth).eq("status", "draft").limit(1);
      if (draftError) throw new Error(`前月確認エラー：${draftError.message}`);
      monthId = drafts?.[0]?.id;
    }
    if (monthId) {
      const { data: assignments, error: assignmentError } = await supabase
        .from("shift_assignments").select("work_date,driver_name")
        .eq("shift_month_id", monthId)
        .gte("work_date", sixDates[0])
        .lte("work_date", sixDates[5]).range(0, 4999);
      if (assignmentError) throw new Error(`前月配置読込エラー：${assignmentError.message}`);
      // クラウドが存在する場合、その月の末尾6日間はクラウドの情報を使用。
      sixDates.forEach((date) => { worked[date] = []; });
      (assignments ?? []).forEach((row) => {
        const date = String(row.work_date).slice(0, 10);
        const name = String(row.driver_name ?? "");
        if (worked[date] && name) worked[date].push(normalizeDriverName(name));
      });
    }
    const { data: previousPublicDays, error: previousPublicError } = await supabase
      .from("shift_public_days").select("work_date,assignments")
      .eq("month_key", previousMonth).gte("work_date", sixDates[0]).lte("work_date", sixDates[5]);
    if (previousPublicError) throw new Error(`前月公開配置読込エラー：${previousPublicError.message}`);
    for (const day of previousPublicDays ?? []) {
      const date = String(day.work_date).slice(0, 10);
      const rows = Array.isArray(day.assignments) ? day.assignments : [];
      if (worked[date]) worked[date] = rows.filter((row: { driver_name?: string }) => Boolean(row.driver_name))
        .map((row: { driver_name: string }) => normalizeDriverName(row.driver_name));
    }
    const result = { month: monthKey, worked };
    setPreviousMonthSafety(result);
    return result;
  };

  useEffect(() => {
    if (!session || !/^\d{4}-\d{2}$/.test(autoMonth)) return;
    let cancelled = false;
    setPreviousMonthSafety(null);
    void fetchPreviousMonthSafety(autoMonth).catch(() => {
      if (!cancelled) setPreviousMonthSafety(null);
    });
    return () => { cancelled = true; };
    // 前月クラウド確認は対象月・ログインが切り替わった時に更新する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoMonth, session?.user.id]);

  // 自動作成と公開は別操作。選択期間を共通化し、公開済みの日は常に保護する。
  const generateMonthlyShifts = async (rangeOnly: boolean) => {
    if (generationBusy || cloudBusy) return;
    if (!session) return setAutoMessage("先に管理者ログインしてください。");
    if (!validPublicationMonth || (rangeOnly && !validPublicationRange)) {
      return setAutoMessage("対象月内の開始日・終了日を正しく指定してください。");
    }
    const start = rangeOnly ? publishStart : publicationDates[0];
    const end = rangeOnly ? publishEnd : publicationDates[publicationDates.length - 1];
    if (!window.confirm(start + " ～ " + end + " の未公開日を自動作成しますか？\n期間外と公開済みの配置は保持します。選択期間内のロックされていない配置は再作成されます。")) return;
    setGenerationBusy(true);
    setCloudBusy(true);
    try {
      await generateMonthlyShiftsForRange(start, end);
    } catch (error) {
      setAutoMessage(`自動作成を中止しました。${error instanceof Error ? error.message : "確認に失敗しました"}。既存の配置は変更していません。`);
    } finally {
      setGenerationBusy(false);
      setCloudBusy(false);
    }
  };

  // 管理画面の保存先と同じ月データを照会する。APIの行数制限があっても全件確認。
  const fetchGenerationMonth = async (monthKey: string) => {
    const { data: months, error: monthError } = await supabase
      .from("shift_months").select("id,status").eq("month_key", monthKey)
      .in("status", ["published", "draft"]);
    if (monthError) throw new Error("月データの確認エラー：" + monthError.message);
    const monthRow = months?.find((row) => row.status === "published") ?? months?.find((row) => row.status === "draft");
    type SavedRow = { work_date: string; area: string; course: string; driver_name: string | null; status: string; memo: string | null; is_locked: boolean | null };
    const rows: SavedRow[] = [];
    if (monthRow) {
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase.from("shift_assignments")
          .select("work_date,area,course,driver_name,status,memo,is_locked")
          .eq("shift_month_id", monthRow.id).order("work_date").order("area").order("course")
          .range(offset, offset + pageSize - 1);
        if (error) throw new Error("保存済み配置の確認エラー：" + error.message);
        rows.push(...((data ?? []) as SavedRow[]));
        if ((data ?? []).length < pageSize) break;
      }
    }
    const { data: days, error: publicError } = await supabase.from("shift_public_days")
      .select("work_date,assignments").eq("month_key", monthKey);
    if (publicError) throw new Error("公開済み配置の確認エラー：" + publicError.message);
    const snapshots = new Map<string, SavedRow[]>();
    for (const day of days ?? []) {
      if (!Array.isArray(day.assignments)) throw new Error("公開済み配置の形式を確認してください。");
      snapshots.set(String(day.work_date).slice(0, 10), day.assignments as SavedRow[]);
    }
    return { rows, snapshots };
  };

  const generateMonthlyShiftsForRange = async (start: string, end: string) => {
    const [year, month] = autoMonth.split("-").map(Number);
    const lastDay = new Date(year, month, 0).getDate();
    setAutoMessage("公開済み・保存済みシフトを確認中...");
    const monthDatesForGeneration = Array.from({ length: lastDay }, (_, index) =>
      `${autoMonth}-${String(index + 1).padStart(2, "0")}`);
    const nextMonthKey = formatDateKey(new Date(year, month, 1)).slice(0, 7);
    const nextSixDates = Array.from({ length: 6 }, (_, index) =>
      formatDateKey(new Date(year, month, index + 1)));
    const [currentSaved, nextSaved] = await Promise.all([
      fetchGenerationMonth(autoMonth), fetchGenerationMonth(nextMonthKey),
    ]);
    const mutableDates = monthDatesForGeneration.filter((date) =>
      date >= start && date <= end && !currentSaved.snapshots.has(date));
    const mutableDateSet = new Set(mutableDates);
    const skippedPublished = monthDatesForGeneration.filter((date) =>
      date >= start && date <= end && currentSaved.snapshots.has(date)).length;
    if (mutableDates.length === 0) {
      setAutoMessage("指定期間はすべて公開済みです。自動作成では上書きしません。");
      return;
    }

    // クラウドへの保存は月単位。未読込の月を作成して保存すると、
    // 期間外の保存済み配置まで消す恐れがあるので、先に同期を求める。
    for (const row of currentSaved.rows) {
      const date = String(row.work_date).slice(0, 10);
      const region = String(row.area ?? "").replace("営業所", "");
      const local = shiftsByDate[date]?.[region]?.find((course) => sameCourseName(course.course, row.course));
      if (!local || ((!mutableDateSet.has(date) || row.is_locked) &&
        (local.driver !== (row.driver_name ?? "") || local.status !== row.status ||
         local.memo !== (row.memo ?? "") || local.isLocked !== Boolean(row.is_locked)))) {
        setAutoMessage(`${date}のクラウド配置と端末の配置が一致しません。既存の編集を確認し、必要なら保存してから「クラウドから読込」を行い、再実行してください。`);
        return;
      }
    }

    // 公開日は公開時の実際の配置を使う。期間外の下書きも保持し、
    // 最適化内部だけ全枠ロックとして扱う（端末のロック状態は変更しない）。
    const fixedDays: ShiftsByDate = {};
    for (const date of monthDatesForGeneration) {
      if (mutableDateSet.has(date)) continue;
      const day = emptyOfficeCourses(allRegions);
      const snapshot = currentSaved.snapshots.get(date);
      if (snapshot) {
        snapshot.forEach((row, index) => {
          const region = String(row.area ?? "").replace("営業所", "");
          if (!region) return;
          (day[region] ??= []).push({
            ...createCourse(index, String(row.course ?? "")),
            driver: row.driver_name ?? "",
            status: row.status as CourseStatus,
            isLocked: true,
          });
        });
      } else {
        Object.entries(shiftsByDate[date] ?? {}).forEach(([region, courses]) => {
          day[region] = courses.map((course) => ({ ...course, isLocked: true }));
        });
      }
      fixedDays[date] = day;
    }

    // 翌月頭6日も確認。公開配置を優先し、未公開なら保存済み・端末の勤務を保守的に照合。
    const nextWorked = new Map<string, Set<string>>();
    for (const date of nextSixDates) {
      const snapshot = nextSaved.snapshots.get(date);
      const names = snapshot
        ? snapshot.map((row) => row.driver_name ?? "")
        : [
            ...nextSaved.rows.filter((row) => String(row.work_date).slice(0, 10) === date).map((row) => row.driver_name ?? ""),
            ...Object.values(shiftsByDate[date] ?? {}).flat().map((course) => course.driver),
          ];
      nextWorked.set(date, new Set(names.filter(Boolean).map(normalizeDriverName)));
    }

    let previousSafety: Awaited<ReturnType<typeof fetchPreviousMonthSafety>>;
    try {
      previousSafety = await fetchPreviousMonthSafety(autoMonth);
    } catch (error) {
      setAutoMessage(`自動作成を中止しました。${error instanceof Error ? error.message : "前月の勤務を確認できません"}`);
      return;
    }
        setAutoMessage("登録済みの希望休を読み込み中...");

    const { data: dayOffRows, error: dayOffError } = await supabase
      .from("shift_day_off_requests")
      .select("driver_name,requested_date")
      .eq("target_month", autoMonth);

    if (dayOffError) {
      setAutoMessage(`希望休の読込エラー：${dayOffError.message}`);
      return;
    }
    const { data: priorityRows, error: priorityError } =
      await supabase
        .from("shift_driver_settings")
        .select("driver_name, course_priorities");

    if (priorityError) {
      setAutoMessage(
        `コース優先順位の読込エラー：${priorityError.message}`,
      );
      return;
    }
    const coursePriorityMap = new Map<
      string,
      Array<{ office: string; course: string }>
    >();

    (priorityRows ?? []).forEach(
      (row: {
        driver_name: string;
        course_priorities: unknown;
      }) => {
        const priorities = (
          Array.isArray(row.course_priorities)
            ? row.course_priorities
            : []
        ) as Array<{ office: string; course: string }>;
        const name = normalizeDriverName(row.driver_name);
        const existing = coursePriorityMap.get(name) ?? [];

        // 同名の古い設定行が残っていても、後の空配列で現在の優先コースを
        // 消さない。営業所とコースの組み合わせで統合する。
        coursePriorityMap.set(
          name,
          [...existing, ...priorities].filter(
            (priority, index, all) =>
              index ===
              all.findIndex(
                (item) =>
                  normalizeRegion(item.office) ===
                    normalizeRegion(priority.office) &&
                  sameCourseName(item.course, priority.course),
              ),
          ),
        );
      },
    );
    const uniqueDrivers = Array.from(
      new Map(standbyDrivers.map((driver) => [driver.name, driver])).values(),
    );
    const eligibleRegions = new Map<string, Set<Region>>();

    standbyDrivers.forEach((driver) => {
      const region = driver.area.replace("営業所", "") as Region;
      const regions = eligibleRegions.get(driver.name) ?? new Set<Region>();
      regions.add(region);
      eligibleRegions.set(driver.name, regions);
    });
coursePriorityMap.forEach((priorities, normalizedName) => {
  const driver = uniqueDrivers.find(
    (item) =>
      normalizeDriverName(item.name) === normalizedName
  );

  if (!driver) return;

  const regions =
    eligibleRegions.get(driver.name) ?? new Set<Region>();

  priorities.forEach((priority) => {
    const region = priority.office.replace(
      "営業所",
      ""
    ) as Region;

    if (normalizeRegion(region)) {
      regions.add(region);
    }
  });

  eligibleRegions.set(driver.name, regions);
});
    const configuredCoursesForRegion = (
      driverName: string,
      region: Region,
    ) =>
      (coursePriorityMap.get(normalizeDriverName(driverName)) ?? []).filter(
        (priority) => priority.office.replace("営業所", "") === region,
      );

    const isConfiguredCourse = (
      driverName: string,
      region: Region,
      courseName: string,
    ) => {
      const driver = uniqueDrivers.find(
        (item) =>
          normalizeDriverName(item.name) === normalizeDriverName(driverName),
      );
      if (!driver || driver.mainArea === region) return true;

      const configuredCourses = configuredCoursesForRegion(driverName, region);
      if (configuredCourses.length === 0) return true;
      return canDriveCourse(
        configuredCourses.map((priority) => priority.course),
        courseName,
      );
    };
    // 担当可能コースの保存形式が旧形式・営業所別・優先順位のどれでも、
    // 自動作成では同じ担当可能コースとして認識する。
    const canHandleCourseForGeneration = (
      driver: DriverItem,
      region: Region,
      courseName: string,
    ) => {
      if (canDriverHandleCourse(driver, region, courseName)) return true;
      const priorities = configuredCoursesForRegion(driver.name, region);
      return canDriveCourse(
        priorities.map((priority) => priority.course),
        courseName,
      );
    };
    const requiredCourseCountByRegion = new Map<Region, number>(
      allRegions.map((region) => [
        region,
        (() => {
          let total = 0;
          for (let day = 1; day <= lastDay; day += 1) {
            const date = `${autoMonth}-${String(day).padStart(2, "0")}`;
            total += resolveCourseNamesForDate(
              date,
              region,
              coursePreset,
              dailyCourseOverrides[date]?.[region],
　　　　　　　　courseSettings,
            ).length;
          }
          return total;
        })(),
      ]),
    );

    // ===== 301自動バランス =====
    // 301で入力したメイン営業所の日数は減らさない。
    // 営業所の必要コース数に不足がある場合だけ、サブ営業所へ「追加」して埋める。
    // その際、全営業所合計が24日前後になる人を最優先にして応援を満遍なく散らす。
    const generationTargetWorkDays = new Map<string, number>();
    const generationTargetKey = (region: Region, driverName: string) =>
      `${region}|${normalizeDriverName(driverName)}`;

    const regionsForGeneration: Region[] = allRegions;

    uniqueDrivers.forEach((driver) => {
      regionsForGeneration.forEach((region) => {
        generationTargetWorkDays.set(
          generationTargetKey(region, driver.name),
          getTargetWorkDays(autoMonth, region, driver.name) ?? 0,
        );
      });
    });

    const getGenerationTargetWorkDays = (
      region: Region,
      driverName: string,
    ) =>
      generationTargetWorkDays.get(
        generationTargetKey(region, driverName),
      ) ?? 0;

    const hasGenerationTargetWorkDays = (
      region: Region,
      driverName: string,
    ) => hasTargetWorkDays(autoMonth, region, driverName);

    const getGenerationTotalTarget = (driverName: string) =>
      regionsForGeneration.reduce(
        (sum, region) =>
          sum + getGenerationTargetWorkDays(region, driverName),
        0,
      );

    const hasAnyExplicitGenerationTarget = (driverName: string) =>
      regionsForGeneration.some((region) =>
        hasGenerationTargetWorkDays(region, driverName),
      );

    // 301で正の出勤日数が明示されている人は、その月については
    // 古い「自動除外」情報より301を優先する。
    const isAutoExcludedForGeneration = (driver: DriverItem) =>
      driver.assignmentMode === "自動除外" &&
      !(
        hasAnyExplicitGenerationTarget(driver.name) &&
        getGenerationTotalTarget(driver.name) > 0
      );

    const autoSupportMoves: Array<{
      driverName: string;
      region: Region;
      addedDays: number;
    }> = [];

    regionsForGeneration.forEach((targetRegion) => {
      const required = requiredCourseCountByRegion.get(targetRegion) ?? 0;
      let specified = uniqueDrivers.reduce(
        (sum, driver) =>
          sum + getGenerationTargetWorkDays(targetRegion, driver.name),
        0,
      );
      let deficit = Math.max(0, required - specified);
      if (deficit <= 0) return;

      // その営業所で実際に必要になるコース一覧。
      const monthlyCourses = new Set<string>();
      for (let day = 1; day <= lastDay; day += 1) {
        const date = `${autoMonth}-${String(day).padStart(2, "0")}`;
        resolveCourseNamesForDate(
          date,
          targetRegion,
          coursePreset,
          dailyCourseOverrides[date]?.[targetRegion],
          courseSettings,
        ).forEach((courseName) => monthlyCourses.add(courseName));
      }

      // まず24日まで。足りなければ25日、それでも不足なら26日まで使う。
      // メイン営業所の日数は一切減らさず、応援日だけ追加する。
      for (const softCap of [24, 25, 26]) {
        while (deficit > 0) {
          const candidates = uniqueDrivers
            .filter((driver) => {
              const rawMain =
                driver.mainArea ?? driver.area.replace("営業所", "");
              const mainRegion: Region = normalizeRegion(rawMain) ?? allRegions[0] ?? "松阪";

              if (mainRegion === targetRegion) return false;
              if (!getDriverOfficeTabs(driver).includes(targetRegion))
                return false;
              if (isAutoExcludedForGeneration(driver)) return false;
              // 301に0日を含む日数が明示されている営業所は、
              // 自動応援によって指定値を上書きしない。
              if (
                hasGenerationTargetWorkDays(targetRegion, driver.name)
              )
                return false;
              if (getGenerationTotalTarget(driver.name) >= softCap)
                return false;

              // 登録されている担当可能コースで、実際の月間コースを
              // 1つ以上担当できる人だけ応援候補にする。
              return Array.from(monthlyCourses).some((courseName) =>
                canHandleCourseForGeneration(driver, targetRegion, courseName),
              );
            })
            .sort((a, b) => {
              // 合計出勤日数が少ない人から24日前後へ近づける。
              const totalDiff =
                getGenerationTotalTarget(a.name) -
                getGenerationTotalTarget(b.name);
              if (totalDiff !== 0) return totalDiff;

              // 対応できるコースが多い人を優先。
              const coverage = (driver: DriverItem) =>
                Array.from(monthlyCourses).filter((courseName) =>
                  canHandleCourseForGeneration(driver, targetRegion, courseName),
                ).length;
              const coverageDiff = coverage(b) - coverage(a);
              if (coverageDiff !== 0) return coverageDiff;

              // 既に応援を多く付けた人へ偏らせない。
              const aSupport = regionsForGeneration
                .filter((region) => region !== a.mainArea)
                .reduce(
                  (sum, region) =>
                    sum + getGenerationTargetWorkDays(region, a.name),
                  0,
                );
              const bSupport = regionsForGeneration
                .filter((region) => region !== b.mainArea)
                .reduce(
                  (sum, region) =>
                    sum + getGenerationTargetWorkDays(region, b.name),
                  0,
                );
              return aSupport - bSupport;
            });

          const selected = candidates[0];
          if (!selected) break;

          generationTargetWorkDays.set(
            generationTargetKey(targetRegion, selected.name),
            getGenerationTargetWorkDays(targetRegion, selected.name) + 1,
          );

          const existingMove = autoSupportMoves.find(
            (move) =>
              normalizeDriverName(move.driverName) ===
                normalizeDriverName(selected.name) &&
              move.region === targetRegion,
          );
          if (existingMove) existingMove.addedDays += 1;
          else
            autoSupportMoves.push({
              driverName: selected.name,
              region: targetRegion,
              addedDays: 1,
            });

          deficit -= 1;
          specified += 1;
        }
        if (deficit <= 0) break;
      }
    });

    // 自動応援追加後に必要コース数まで301が埋まった営業所は、
    // その日数を月間目標として厳格に使う。
    const targetPlanCompleteByRegion = new Map<Region, boolean>(
      regionsForGeneration.map((region) => {
        const targetTotal = uniqueDrivers.reduce(
          (sum, driver) =>
            sum + getGenerationTargetWorkDays(region, driver.name),
          0,
        );
        return [
          region,
          targetTotal > 0 &&
            targetTotal === (requiredCourseCountByRegion.get(region) ?? 0),
        ];
      }),
    );

    const searchSeed = Date.now();
    const trialCount = 200;
    let bestGenerated: ShiftsByDate | null = null;
    let bestUnassignedCount = Number.POSITIVE_INFINITY;
    let bestDuplicateCount = Number.POSITIVE_INFINITY;
    let bestSevenDayStreakCount = Number.POSITIVE_INFINITY;
    let bestScore = Number.POSITIVE_INFINITY;
    let bestTrial = 1;

    const variationScore = (
      driverName: string,
      date: string,
      courseName: string,
      trial: number,
    ) => {
      // 1回目は基準どおり、2回目以降は候補順を十分に入れ替えて
      // 月末まで含めた別パターンを実際に探索する。
      if (trial === 0) return 0;
      const value = `${searchSeed}-${trial}-${date}-${courseName}-${driverName}`;
      let hash = 0;
      for (let index = 0; index < value.length; index += 1) {
        hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
      }
      return hash % 2001;
    };

    const firstDayOfMonth = new Date(year, month - 1, 1);
    // 前月末6日をすべての連勤判定で共通利用する（前月の配置は変更しない）。
    const previousSixDates = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(year, month - 1, index - 5);
      return formatDateKey(date);
    });
    const workedInPreviousMonth = (driverName: string, dateKey: string) =>
      (previousSafety.worked[dateKey] ?? []).includes(normalizeDriverName(driverName));
    const workedInNextMonth = (driverName: string, dateKey: string) =>
      nextWorked.get(dateKey)?.has(normalizeDriverName(driverName)) ?? false;
    const previousWorkedDates = (driverName: string) =>
      [...previousSixDates.filter((dateKey) => workedInPreviousMonth(driverName, dateKey)),
       ...nextSixDates.filter((dateKey) => workedInNextMonth(driverName, dateKey))];
    const previousAndCurrentDates = (currentDates: string[]) =>
      [...previousSixDates, ...currentDates, ...nextSixDates];
    const sevenWindowTouches = (dates: string[], index: number, target: string) =>
      dates.slice(Math.max(0, index - 6), index + 1).includes(target);


    for (let trial = 0; trial < trialCount; trial += 1) {
      const workCounts = new Map<string, number>();
      const regionalWorkCounts = new Map<string, number>();
      const regionalCountKey = (region: Region, driverName: string) =>
        `${region}|${normalizeDriverName(driverName)}`;
      const streaks = new Map<string, number>();
      const generated: ShiftsByDate = {};
      let unassignedCount = 0;
      // 先に全固定日の実績を月間上限・301の実績へ反映（選択期間より後も含む）。
      for (const [date, day] of Object.entries(fixedDays)) {
        generated[date] = {};
        const namesToday = new Set<string>();
        for (const [region, courses] of Object.entries(day)) {
          generated[date][region] = courses.map((course) => ({ ...course }));
          const namesInRegion = new Set(courses.filter((course) => course.driver)
            .map((course) => normalizeDriverName(course.driver)));
          for (const name of namesInRegion) {
            const key = regionalCountKey(region, name);
            regionalWorkCounts.set(key, (regionalWorkCounts.get(key) ?? 0) + 1);
            namesToday.add(name);
          }
        }
        for (const driver of uniqueDrivers) {
          if (namesToday.has(normalizeDriverName(driver.name)))
            workCounts.set(driver.name, (workCounts.get(driver.name) ?? 0) + 1);
        }
      }
      const wouldJoinFixedStreak = (driverName: string, date: string) => {
        let forward = 0;
        const dates = [...monthDatesForGeneration, ...nextSixDates];
        for (let index = dates.indexOf(date) + 1; index < dates.length && forward < 6; index += 1) {
          const key = dates[index];
          const worked = nextSixDates.includes(key)
            ? workedInNextMonth(driverName, key)
            : Object.values(generated[key] ?? {}).flat().some((course) =>
                course.driver && normalizeDriverName(course.driver) === normalizeDriverName(driverName));
          if (!worked) break;
          forward += 1;
        }
        return (streaks.get(driverName) ?? 0) + 1 + forward >= 7;
      };

      // サブ営業所の未配置を防ぐための例外判定。
      // 営業所別301目標に到達していても、全営業所合算の実稼働がまだ目標未満なら
      // 担当可能なサブ営業所へ応援として配置できるようにする。
      // 例: 横溝20日 / 楠滝17日 / 徳田22日なら、伊勢の担当可能コースへ優先的に回せる。
      const canAddSupportBeyondRegionalTarget = (
        driver: DriverItem,
        region: Region,
      ) => {
        if (driver.mainArea === region) return false;

        const configuredMaximum =
          parsedConditions.get(driver.name)?.maximumWorkDays;
        const desiredTotal =
          configuredMaximum ?? Math.max(24, getGenerationTotalTarget(driver.name));
        const actualTotal = workCounts.get(driver.name) ?? 0;

        return actualTotal < desiredTotal;
      };

        const registeredDaysOff = new Map<string, Set<string>>();

    (dayOffRows ?? []).forEach((row) => {
      const name = normalizeDriverName(String(row.driver_name));
      const dates = registeredDaysOff.get(name) ?? new Set<string>();

      dates.add(String(row.requested_date).slice(0, 10));
      registeredDaysOff.set(name, dates);
    });
    getUniqueDrivers().forEach((driver) => {
      let previousMonthStreak = 0;

      for (let daysBack = 1; daysBack <= 6; daysBack += 1) {
        const previousDate = new Date(firstDayOfMonth);
        previousDate.setDate(firstDayOfMonth.getDate() - daysBack);
        const worked = workedInPreviousMonth(driver.name, formatDateKey(previousDate));

        if (!worked) break;
        previousMonthStreak += 1;
      }

      streaks.set(driver.name, previousMonthStreak);
    });

    const weekdayNumbers: Record<string, number> = {
      日: 0,
      月: 1,
      火: 2,
      水: 3,
      木: 4,
      金: 5,
      土: 6,
    };

    const parseDriverCondition = (name: string) => {
      const original = requestedDaysOff[name] ?? "";
      const compact = original
        .replace(/[０-９]/g, (digit) =>
          String.fromCharCode(digit.charCodeAt(0) - 0xfee0),
        )
        .replace(/[，、]/g, ",")
        .replace(/\s/g, "");
      const monthlyMatch = compact.match(
        /月(?:に)?(\d+)(?:日|日間)?休(?:み|日)?/,
      );
      const weeklyCountMatch = compact.match(
        /週(?:に)?(\d+)(?:日|日間)?休(?:み|日)?/,
      );
      const maximumWorkMatch = compact.match(
        /月(?:間)?(?:に)?(\d+)(?:日)?以下(?:出勤|稼働)/,
      );
      const monthlyDaysOff = monthlyMatch
        ? Number(monthlyMatch[1])
        : weeklyCountMatch
          ? Number(weeklyCountMatch[1]) * 4
          : undefined;
      const maximumWorkDays = maximumWorkMatch
        ? Number(maximumWorkMatch[1])
        : monthlyDaysOff !== undefined
          ? Math.max(0, lastDay - monthlyDaysOff)
          : undefined;
            const specificDays = new Set<number>();
      const weeklyDaysOff = new Set<number>();
      const requiredWorkDays = new Set<number>();

      // 例：「月曜日以外出勤」＝ 月曜を休み、火〜日を原則出勤必須として扱う。
      for (const match of compact.matchAll(
        /([日月火水木金土])曜(?:日)?以外(?:は)?(?:出勤|稼働)/g,
      )) {
        const offWeekday = weekdayNumbers[match[1]];
        weeklyDaysOff.add(offWeekday);
        for (let weekday = 0; weekday <= 6; weekday += 1) {
          if (weekday !== offWeekday) requiredWorkDays.add(weekday);
        }
      }

      for (const match of compact.matchAll(
        /(?:毎週)?([日月火水木金土])曜(?:日)?(?:は)?休/g,
      )) {
        weeklyDaysOff.add(weekdayNumbers[match[1]]);
      }

      if (/土日休/.test(compact)) {
        weeklyDaysOff.add(0);
        weeklyDaysOff.add(6);
      }

      return {
        monthlyDaysOff,
        maximumWorkDays,
        specificDays,
        weeklyDaysOff,
        requiredWorkDays,
      };
    };

    const parsedConditions = new Map(
      uniqueDrivers.map((driver) => [
        driver.name,
        parseDriverCondition(driver.name),
      ]),
    );

    const shouldBalanceDriver = (driver: DriverItem) => {
      if (
        isAutoExcludedForGeneration(driver) ||
        driver.assignmentMode === "最終候補"
      ) {
        return false;
      }
      const condition = parsedConditions.get(driver.name);
      const hasFixedDayOff =
        (fixedDaysOff[driver.name] ?? []).length > 0 ||
        (condition?.weeklyDaysOff.size ?? 0) > 0;
      const hasRequestedDaysCount =
        condition?.maximumWorkDays !== undefined;
      const hasRequiredWorkDays =
        (condition?.requiredWorkDays.size ?? 0) > 0;

      return !hasFixedDayOff && !hasRequestedDaysCount && !hasRequiredWorkDays;
    };

    const requestedOff = (name: string, day: number, weekday: number) => {
      const condition = parsedConditions.get(name);
      const dateKey = `${autoMonth}-${String(day).padStart(2, "0")}`;
      const driver = uniqueDrivers.find((item) => normalizeDriverName(item.name) === normalizeDriverName(name));
      return Boolean(
        !driver || !employedDuring(driver, dateKey, dateKey) ||
                registeredDaysOff
          .get(normalizeDriverName(name))
          ?.has(`${autoMonth}-${String(day).padStart(2, "0")}`) ||
        condition?.specificDays.has(day) ||
        condition?.weeklyDaysOff.has(weekday) ||
        (fixedDaysOff[name] ?? []).includes(weekday),
      );
    };

    const requiredToWork = (
      name: string,
      day: number,
      weekday: number,
    ) => {
      // 個別の希望休・固定休がある日は「出勤必須」より休みを優先。
      if (requestedOff(name, day, weekday)) return false;
      return Boolean(
        parsedConditions.get(name)?.requiredWorkDays.has(weekday),
      );
    };

    for (let day = 1; day <= lastDay; day += 1) {
      const date = `${autoMonth}-${String(day).padStart(2, "0")}`;
      const weekday = new Date(`${date}T00:00:00`).getDay();
      if (!mutableDateSet.has(date)) {
        const fixedNames = new Set(Object.values(generated[date] ?? {}).flat()
          .filter((course) => course.driver).map((course) => normalizeDriverName(course.driver)));
        uniqueDrivers.forEach((driver) => streaks.set(driver.name,
          fixedNames.has(normalizeDriverName(driver.name)) ? (streaks.get(driver.name) ?? 0) + 1 : 0));
        continue;
      }
      const courses = { ...emptyOfficeCourses(allRegions), ...createCoursesFromSettings(date, courseSettings) };

      (Object.keys(courses) as Region[]).forEach((region, regionIndex) => {
        const courseNames = resolveCourseNamesForDate(
          date,
          region,
          coursePreset,
          dailyCourseOverrides[date]?.[region],
　　　　　　courseSettings,
        );

        courses[region] = courseNames.map((courseName, courseIndex) => {
          const existingCourse = courses[region].find(
            (course) => course.course === courseName,
          );

          return (
            existingCourse ??
            createCourse(
              Date.now() + day * 100 + regionIndex * 10 + courseIndex,
              courseName,
            )
          );
        });
      });
      const assignedToday = new Set<string>();

      (Object.keys(courses) as Region[]).forEach((region) => {
        const lockedRegionalNames = new Set<string>();
        const localLocked = (shiftsByDate[date]?.[region] ?? []).filter((course) => course.isLocked);
        // コース設定が変わっても、手動ロックされた臨時枠などは残す。
        localLocked.forEach((locked) => {
          if (!courses[region].some((course) => sameCourseName(course.course, locked.course)))
            courses[region].push({ ...locked });
        });
        courses[region] = courses[region].map((course) => {
          const locked = localLocked.find((existing) => sameCourseName(existing.course, course.course));
          if (locked?.driver) {
            const name = uniqueDrivers.find((driver) => normalizeDriverName(driver.name) === normalizeDriverName(locked.driver))?.name ?? locked.driver;
            if (!assignedToday.has(name)) {
              workCounts.set(name, (workCounts.get(name) ?? 0) + 1);
            }
            const regionalKey = regionalCountKey(region, name);
            if (!lockedRegionalNames.has(name)) {
              regionalWorkCounts.set(regionalKey, (regionalWorkCounts.get(regionalKey) ?? 0) + 1);
              lockedRegionalNames.add(name);
            }
            assignedToday.add(name);
            return { ...locked };
          }
          // 手動設定したロック枠（非稼働を含む）を保持。
          if (locked) return { ...locked };
          return course;
        });
      });

      // 【メイン営業所優先】まず全営業所で所属ドライバーのみを配置し、
      // その後、まだ未配置のコースだけをサブ営業所の応援ドライバーで補う。
      // 営業所を一つずつ完成させると、伊勢が松阪所属者を先取りしてしまう。
      (["main", "sub"] as const).forEach((assignmentPhase) => {
      allRegions.forEach((region) => {
        const originalCourseOrder = new Map(
          courses[region].map((course, index) => [course.course, index]),
        );
        const availableDriverCount = (course: Course) =>
          uniqueDrivers.filter((driver) => {
            if (!eligibleRegions.get(driver.name)?.has(region)) return false;
            if (assignmentPhase === "main" && driver.mainArea !== region) return false;
            if (assignmentPhase === "sub" && driver.mainArea === region) return false;
            if (
              isAutoExcludedForGeneration(driver) &&
              normalizeDriverName(driver.name) !==
                normalizeDriverName("清水 國光")
            )
              return false;
            if (
              driver.assignmentMode === "応援のみ" &&
              driver.mainArea === region
            )
              return false;
            // メイン/サブ営業所に属しているだけでは不可。
            // この営業所の「このコース」が担当可能として登録済みの人だけ候補にする。
            if (!canHandleCourseForGeneration(driver, region, course.course))
              return false;
            if (!isConfiguredCourse(driver.name, region, course.course))
              return false;
            if (!fixedCourseMatches(driver.fixedCourse, course.course))
              return false;
            if (assignedToday.has(driver.name)) return false;
            if (requestedOff(driver.name, day, weekday)) return false;
            // 全営業所合計の301が明示入力で0日の人は配置しない。
            if (
              hasAnyExplicitGenerationTarget(driver.name) &&
              getGenerationTotalTarget(driver.name) === 0
            )
              return false;
            // 明示された営業所別301は、完成判定に関係なく上限として厳守する。
            if (hasGenerationTargetWorkDays(region, driver.name)) {
              const target = getGenerationTargetWorkDays(region, driver.name);
              const currentRegionalCount =
                regionalWorkCounts.get(
                  regionalCountKey(region, driver.name),
                ) ?? 0;
              if (currentRegionalCount >= target) return false;
            }
            if (targetPlanCompleteByRegion.get(region)) {
              const target = getGenerationTargetWorkDays(
                region,
                driver.name,
              ) ?? 0;
              const currentRegionalCount =
                regionalWorkCounts.get(
                  regionalCountKey(region, driver.name),
                ) ?? 0;
              if (
                currentRegionalCount >= target &&
                !canAddSupportBeyondRegionalTarget(driver, region)
              )
                return false;
            }
            const maximumWorkDays = parsedConditions.get(
              driver.name,
            )?.maximumWorkDays;
            if (maximumWorkDays !== undefined) {
              if ((workCounts.get(driver.name) ?? 0) >= maximumWorkDays)
                return false;
            }
            if (wouldJoinFixedStreak(driver.name, date)) return false;
            if (driver.name === "東 真規")
              return (
                weekday !== 1 &&
                (course.course === "神久コース" ||
                  course.course === "神久・朝熊コース")
              );
            if (driver.name === "中川 昭治")
              return weekday !== 4 && course.course === "Hコース";
            return true;
          }).length;

        const assignmentPriority = (course: Course) =>
          region === "松阪" &&
          (course.course === "Eコース" || course.course === "Fコース")
            ? 0
            : 1;

        courses[region] = [...courses[region]]
          .sort((a, b) => {
            const scarcityDifference =
              availableDriverCount(a) - availableDriverCount(b);
            if (scarcityDifference !== 0) return scarcityDifference;
            return assignmentPriority(a) - assignmentPriority(b);
          })
          .map((course) => {
            // 第1段階で配置済みのコースは第2段階で上書きしない。
            if (course.driver || course.isLocked) return course;
            const courseSetting = courseSettings.find(
              (setting) =>
                setting.region === region && setting.name === course.course,
            );
            const regionalDrivers = uniqueDrivers.filter((driver) =>
              eligibleRegions.get(driver.name)?.has(region),
            );
            const unavailableReasons = (driver: DriverItem) => {
              const reasons: string[] = [];
              if (assignmentPhase === "main" && driver.mainArea !== region)
                reasons.push("サブ所属（後半で判定）");
              if (assignmentPhase === "sub" && driver.mainArea === region)
                reasons.push("メイン所属（前半で判定）");
              if (
                isAutoExcludedForGeneration(driver) &&
                normalizeDriverName(driver.name) !==
                  normalizeDriverName("清水 國光")
              )
                reasons.push("自動除外");
              if (
                driver.assignmentMode === "応援のみ" &&
                driver.mainArea === region
              )
                reasons.push("応援先限定");
              if (!canHandleCourseForGeneration(driver, region, course.course))
                reasons.push("対応コース外");
              if (!isConfiguredCourse(driver.name, region, course.course))
                reasons.push("優先コース外");
              if (!fixedCourseMatches(driver.fixedCourse, course.course))
                reasons.push("別コース固定");
              if (assignedToday.has(driver.name))
                reasons.push("別コース配置済み");
              if (requestedOff(driver.name, day, weekday))
                reasons.push("希望・固定休");
              if (
                hasAnyExplicitGenerationTarget(driver.name) &&
                getGenerationTotalTarget(driver.name) === 0
              )
                reasons.push("301指定0日");
              if (hasGenerationTargetWorkDays(region, driver.name)) {
                const target = getGenerationTargetWorkDays(
                  region,
                  driver.name,
                );
                const currentRegionalCount =
                  regionalWorkCounts.get(
                    regionalCountKey(region, driver.name),
                  ) ?? 0;
                if (currentRegionalCount >= target)
                  reasons.push("301指定出勤日数到達");
              }
              if (targetPlanCompleteByRegion.get(region)) {
                const target = getGenerationTargetWorkDays(
                              region,
                              driver.name,
                            ) ?? 0;
                const currentRegionalCount =
                  regionalWorkCounts.get(
                    regionalCountKey(region, driver.name),
                  ) ?? 0;
                if (
                  currentRegionalCount >= target &&
                  !canAddSupportBeyondRegionalTarget(driver, region)
                )
                  reasons.push("指定出勤日数到達");
              }
              const maximumWorkDays = parsedConditions.get(
                driver.name,
              )?.maximumWorkDays;
              if (maximumWorkDays !== undefined) {
                if ((workCounts.get(driver.name) ?? 0) >= maximumWorkDays)
                  reasons.push("月間出勤上限");
              }
              if (wouldJoinFixedStreak(driver.name, date))
                reasons.push("7連勤防止");
              if (driver.name === "東 真規" && weekday === 1)
                reasons.push("月曜固定休");
              if (driver.name === "中川 昭治" && weekday === 4)
                reasons.push("木曜固定休");
              if (
                driver.name === "東 真規" &&
                course.course !== "神久コース" &&
                course.course !== "神久・朝熊コース"
              )
                reasons.push("神久固定");
              if (driver.name === "中川 昭治" && course.course !== "Hコース")
                reasons.push("H固定");
              return reasons;
            };

            const eligibleCandidates = regionalDrivers.filter(
              (driver) => unavailableReasons(driver).length === 0,
            );
            const regularCandidates = eligibleCandidates.filter(
              (driver) =>
                normalizeDriverName(driver.name) !==
                normalizeDriverName("清水 國光"),
            );

            // 通常ドライバーは「全営業所合算の実稼働」が目標未満の人を最優先。
            // 特にサブ営業所では、横溝・楠滝・徳田などに余裕がある間は
            // 清水國光さんを候補へ入れない。
            const underTargetRegularCandidates = regularCandidates.filter((driver) => {
              const configuredMaximum =
                parsedConditions.get(driver.name)?.maximumWorkDays;
              const desiredTotal =
                configuredMaximum ?? Math.max(24, getGenerationTotalTarget(driver.name));
              return (workCounts.get(driver.name) ?? 0) < desiredTotal;
            });

            // 候補の段階を明確に分離する。
            // 1) 24日前後へ届いていない通常ドライバー
            // 2) その他の通常ドライバー
            // 3) それでも誰もいない時だけ清水國光
            const candidatePool =
              underTargetRegularCandidates.length > 0
                ? underTargetRegularCandidates
                : regularCandidates.length > 0
                  ? regularCandidates
                  : eligibleCandidates;

            const candidates = candidatePool
              .sort((a, b) => {
                const score = (driver: DriverItem) => {
                  const fixedPriority =
                    (courseSetting?.fixedDriver &&
                      normalizeDriverName(driver.name) ===
                        normalizeDriverName(courseSetting.fixedDriver)) ||
                    (driver.name === "東 真規" &&
                      course.course === "神久コース") ||
                    (driver.name === "中川 昭治" && course.course === "Hコース")
                      ? -1000
                      : 0;
                      const priorityIndex = (
  coursePriorityMap.get(
    normalizeDriverName(driver.name)
  ) ?? []
).findIndex(
  (priority) =>
    priority.office === `${region}営業所` &&
    priority.course.replace(/コース$/, "") ===
      course.course.replace(/コース$/, "")
);

const coursePriorityPenalty =
  priorityIndex === -1
    ? 1000
    : priorityIndex * 100;
                  const reservePenalty =
                    driver.name === "清水 國光" ? 10000 : 0;
                  const assignmentPenalty =
                    driver.assignmentMode === "最終候補"
                      ? 5000
                      : driver.assignmentMode === "応援のみ"
                        ? 250
                        : 0;
                  const supportOfficePenalty =
                    driver.mainArea !== region
                      ? targetPlanCompleteByRegion.get(region)
                        ? 300
                        : 3000
                      : 0;
                  const driverFixedPriority =
                    driver.fixedCourse === course.course ? -2000 : 0;
                  // 「○曜日以外出勤」の日は、担当可能コースがある限り
                  // 他の通常ドライバーより必ず先に配置する。
                  const requiredWorkPriority = requiredToWork(
                    driver.name,
                    day,
                    weekday,
                  )
                    ? -50000
                    : 0;
                  const fairnessPenalty = shouldBalanceDriver(driver)
                    ? (() => {
                        const actualTotal = workCounts.get(driver.name) ?? 0;
                        const configuredMaximum =
                          parsedConditions.get(driver.name)?.maximumWorkDays;
                        const desiredTotal =
                          configuredMaximum ??
                          Math.max(24, getGenerationTotalTarget(driver.name));
                        const shortage = Math.max(0, desiredTotal - actualTotal);

                        // 稼働が少ない人ほど強く優先する。
                        // サブ営業所では不足日数の大きい人をさらに優先して、
                        // 横溝・楠滝・徳田などの余裕日数を応援へ回す。
                        return (
                          actualTotal * 100 -
                          shortage * 900
                        );
                      })()
                    : 0;

                  // 301方式で日数が確定している営業所では、
                  // 「真田25日」などの指定日数を月初から使い切らず、
                  // 今日までに進んでいるべき日数との差で月全体へ散らす。
                  const targetDaysForRegion =
                    targetPlanCompleteByRegion.get(region)
                      ? (getGenerationTargetWorkDays(
                          region,
                          driver.name,
                        ) ?? 0)
                      : undefined;
                  const targetPacingPenalty =
                    targetDaysForRegion === undefined
                      ? 0
                      : (() => {
                          const currentRegionalCount =
                            regionalWorkCounts.get(
                              regionalCountKey(region, driver.name),
                            ) ?? 0;
                          const projectedRegionalCount =
                            currentRegionalCount + 1;
                          const expectedByToday =
                            (targetDaysForRegion * day) / lastDay;

                          // 予定より先行しすぎる配置を強く避ける。
                          const ahead = Math.max(
                            0,
                            projectedRegionalCount -
                              Math.ceil(expectedByToday),
                          );
                          // 予定より遅れている人は強く優先する。
                          // サブ営業所の応援者でも「伊勢4日」「伊勢6日」など
                          // 301で指定された日数へ届くようにする。
                          const behind = Math.max(
                            0,
                            Math.floor(expectedByToday) -
                              projectedRegionalCount,
                          );

                          const remainingTarget = Math.max(
                            0,
                            targetDaysForRegion - currentRegionalCount,
                          );
                          const remainingCalendarDays = lastDay - day + 1;

                          // 残り日数に対して目標残数が多いほど緊急度を上げる。
                          const urgency =
                            remainingTarget > 0
                              ? remainingTarget / Math.max(1, remainingCalendarDays)
                              : 0;

                          return (
                            ahead * 8000 -
                            behind * 20000 -
                            urgency * 12000
                          );
                        })();
                  // 残りの勤務可能日をすべて使わないと301へ届かない人は、
                  // その日の担当可能コースへ最優先で配置する。
                  const targetMustWorkPriority =
                    targetDaysForRegion === undefined
                      ? 0
                      : (() => {
                          const currentRegionalCount =
                            regionalWorkCounts.get(
                              regionalCountKey(region, driver.name),
                            ) ?? 0;
                          const remainingTarget = Math.max(
                            0,
                            targetDaysForRegion - currentRegionalCount,
                          );
                          let remainingAvailableDays = 0;
                          for (
                            let futureDay = day;
                            futureDay <= lastDay;
                            futureDay += 1
                          ) {
                            const futureWeekday = new Date(
                              year,
                              month - 1,
                              futureDay,
                            ).getDay();
                            if (
                              !requestedOff(
                                driver.name,
                                futureDay,
                                futureWeekday,
                              )
                            )
                              remainingAvailableDays += 1;
                          }
                          return remainingTarget >= remainingAvailableDays
                            ? -100000
                            : 0;
                        })();
                  // 「月8休み」「週2休み」などの休日数指定がある人を
                  // 月初に使い切らないよう、出勤可能日数を月全体へ配分する。
                  const maximumWorkDays =
                    parsedConditions.get(driver.name)?.maximumWorkDays;
                  const monthlyPacingPenalty =
                    maximumWorkDays === undefined
                      ? 0
                      : (() => {
                          const projectedWorkDays =
                            (workCounts.get(driver.name) ?? 0) + 1;
                          const expectedWorkDaysByToday =
                            (maximumWorkDays * day) / lastDay;
                          const daysAhead = Math.max(
                            0,
                            projectedWorkDays -
                              Math.ceil(expectedWorkDaysByToday),
                          );
                          return daysAhead * 1500;
                        })();
                  return (
                    fixedPriority +
                    driverFixedPriority +
                    requiredWorkPriority +
                    coursePriorityPenalty +
                    reservePenalty +
                    assignmentPenalty +
                    supportOfficePenalty +
                    fairnessPenalty +
                    targetPacingPenalty +
                    targetMustWorkPriority +
                    monthlyPacingPenalty +
                    variationScore(
                      driver.name,
                      date,
                      course.course,
                      trial,
                    )
                  );
                };
                return score(a) - score(b);
              });

            const selected = candidates[0];
            if (!selected) {
              // まだサブ応援で埋まる可能性があるため、未配置数は2段階終了後に集計。
              const reasonCounts = new Map<string, number>();
              regionalDrivers.forEach((driver) =>
                unavailableReasons(driver).forEach((reason) =>
                  reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1),
                ),
              );
              const reasonText =
                regionalDrivers.length === 0
                  ? "対象営業所の対応者なし"
                  : Array.from(reasonCounts.entries())
                      .map(([reason, count]) => `${reason}${count}人`)
                      .join("、");
              return {
                ...course,
                memo: `未配置理由：対応候補${regionalDrivers.length}人／${reasonText}`,
              };
            }

            assignedToday.add(selected.name);
            workCounts.set(
              selected.name,
              (workCounts.get(selected.name) ?? 0) + 1,
            );
            regionalWorkCounts.set(
              regionalCountKey(region, selected.name),
              (regionalWorkCounts.get(
                regionalCountKey(region, selected.name),
              ) ?? 0) + 1,
            );
            return {
              ...course,
              driver: selected.name,
              status: "配車済" as const,
              memo: "自動作成",
            };
          })
          .sort(
            (a, b) =>
              (originalCourseOrder.get(a.course) ?? 999) -
              (originalCourseOrder.get(b.course) ?? 999),
          );
      });
      }); // メイン→サブの2段階配置
      unassignedCount += (Object.values(courses) as Course[][])
        .flat().filter((course) => !course.driver).length;

      getUniqueDrivers().forEach((driver: DriverItem) => {
        streaks.set(
          driver.name,
          assignedToday.has(driver.name)
            ? (streaks.get(driver.name) ?? 0) + 1
            : 0,
        );
      });
      generated[date] = courses;
    }
      // ─────────────────────────────────────────────────────────────
      // 自動修復パス
      // まず作ったシフトの未配置を、同日内の「直接配置 → 2人交換 → 3人連鎖交換」
      // で埋め直す。手動で入れ替えれば埋まるケースを自動で探索する。
      // ─────────────────────────────────────────────────────────────
      const rebuildAssignedToday = (dateKey: string) => {
        const names = new Set<string>();
        Object.values(generated[dateKey] ?? {})
          .flat()
          .forEach((course) => {
            if (course.driver) names.add(course.driver);
          });
        return names;
      };

      const findDriver = (name: string) =>
        uniqueDrivers.find(
          (driver) =>
            normalizeDriverName(driver.name) === normalizeDriverName(name),
        );

      const canUseOnRepair = (
        driver: DriverItem,
        region: Region,
        courseName: string,
        day: number,
        weekday: number,
        assignedNames: Set<string>,
        ignoreNames: Set<string> = new Set(),
      ) => {
        if (
          hasAnyExplicitGenerationTarget(driver.name) &&
          getGenerationTotalTarget(driver.name) === 0
        )
          return false;
        if (
          assignedNames.has(driver.name) &&
          !ignoreNames.has(driver.name)
        )
          return false;
        if (requestedOff(driver.name, day, weekday)) return false;
        if (!canHandleCourseForGeneration(driver, region, courseName)) return false;
        if (!isConfiguredCourse(driver.name, region, courseName)) return false;
        if (!fixedCourseMatches(driver.fixedCourse, courseName)) return false;

        if (driver.name === "東 真規" && weekday === 1) return false;
        if (driver.name === "中川 昭治" && weekday === 4) return false;
        if (
          driver.name === "東 真規" &&
          courseName !== "神久コース" &&
          courseName !== "神久・朝熊コース"
        )
          return false;
        if (driver.name === "中川 昭治" && courseName !== "Hコース")
          return false;

        const maximumWorkDays =
          parsedConditions.get(driver.name)?.maximumWorkDays;
        if (
          maximumWorkDays !== undefined &&
          (workCounts.get(driver.name) ?? 0) >= maximumWorkDays &&
          !ignoreNames.has(driver.name)
        )
          return false;

        if (hasGenerationTargetWorkDays(region, driver.name)) {
          const target = getGenerationTargetWorkDays(region, driver.name);
          const actual =
            regionalWorkCounts.get(
              regionalCountKey(region, driver.name),
            ) ?? 0;
          if (actual >= target && !ignoreNames.has(driver.name)) return false;
        }

        if (targetPlanCompleteByRegion.get(region)) {
          const target =
            getGenerationTargetWorkDays(region, driver.name) ?? 0;
          const actual =
            regionalWorkCounts.get(
              regionalCountKey(region, driver.name),
            ) ?? 0;
          if (
            actual >= target &&
            !ignoreNames.has(driver.name) &&
            !canAddSupportBeyondRegionalTarget(driver, region)
          )
            return false;
        }

        return true;
      };

      const addRepairCount = (region: Region, name: string, amount: number) => {
        workCounts.set(name, (workCounts.get(name) ?? 0) + amount);
        regionalWorkCounts.set(
          regionalCountKey(region, name),
          (regionalWorkCounts.get(regionalCountKey(region, name)) ?? 0) +
            amount,
        );
      };

      // 未配置を複数周回する。1件直すことで別の未配置が直せることがある。
      for (let repairPass = 0; repairPass < 4; repairPass += 1) {
        let repairedThisPass = 0;

        for (let repairDay = 1; repairDay <= lastDay; repairDay += 1) {
          const dateKey =
            `${autoMonth}-${String(repairDay).padStart(2, "0")}`;
          const weekday = new Date(`${dateKey}T00:00:00`).getDay();

          for (const region of allRegions) {
            const dayCourses = generated[dateKey]?.[region] ?? [];

            for (
              let targetIndex = 0;
              targetIndex < dayCourses.length;
              targetIndex += 1
            ) {
              const targetCourse = dayCourses[targetIndex];
              if (targetCourse.driver || targetCourse.isLocked) continue;

              const assignedNames = rebuildAssignedToday(dateKey);
              const regionalDrivers = uniqueDrivers.filter((driver) =>
                eligibleRegions.get(driver.name)?.has(region),
              );

              // ① 直接配置
              const direct = regionalDrivers
                .filter((driver) =>
                  canUseOnRepair(
                    driver,
                    region,
                    targetCourse.course,
                    repairDay,
                    weekday,
                    assignedNames,
                  ),
                )
                .sort((a, b) => {
                  const aTarget =
                    getGenerationTargetWorkDays(region, a.name) ?? 0;
                  const bTarget =
                    getGenerationTargetWorkDays(region, b.name) ?? 0;
                  const aActual =
                    regionalWorkCounts.get(
                      regionalCountKey(region, a.name),
                    ) ?? 0;
                  const bActual =
                    regionalWorkCounts.get(
                      regionalCountKey(region, b.name),
                    ) ?? 0;
                  return bTarget - bActual - (aTarget - aActual);
                })[0];

              if (direct) {
                dayCourses[targetIndex] = {
                  ...targetCourse,
                  driver: direct.name,
                  status: "配車済" as const,
                  memo: "自動修復：直接配置",
                };
                addRepairCount(region, direct.name, 1);
                repairedThisPass += 1;
                continue;
              }

              // ② 同日の2人交換
              let repaired = false;
              for (
                let occupiedIndex = 0;
                occupiedIndex < dayCourses.length && !repaired;
                occupiedIndex += 1
              ) {
                if (occupiedIndex === targetIndex) continue;
                const occupied = dayCourses[occupiedIndex];
                if (!occupied.driver || occupied.isLocked) continue;

                const movedDriver = findDriver(occupied.driver);
                if (!movedDriver) continue;

                const ignoreMoved = new Set([movedDriver.name]);
                if (
                  !canUseOnRepair(
                    movedDriver,
                    region,
                    targetCourse.course,
                    repairDay,
                    weekday,
                    assignedNames,
                    ignoreMoved,
                  )
                )
                  continue;

                const replacement = regionalDrivers.find((candidate) => {
                  if (
                    normalizeDriverName(candidate.name) ===
                    normalizeDriverName(movedDriver.name)
                  )
                    return false;
                  return canUseOnRepair(
                    candidate,
                    region,
                    occupied.course,
                    repairDay,
                    weekday,
                    assignedNames,
                    ignoreMoved,
                  );
                });

                if (!replacement) continue;

                dayCourses[targetIndex] = {
                  ...targetCourse,
                  driver: movedDriver.name,
                  status: "配車済" as const,
                  memo: "自動修復：2人交換",
                };
                dayCourses[occupiedIndex] = {
                  ...occupied,
                  driver: replacement.name,
                  status: "配車済" as const,
                  memo: "自動修復：2人交換",
                };

                addRepairCount(region, replacement.name, 1);
                repairedThisPass += 1;
                repaired = true;
              }
              if (repaired) continue;

              // ③ 同日の3人連鎖交換
              for (
                let firstIndex = 0;
                firstIndex < dayCourses.length && !repaired;
                firstIndex += 1
              ) {
                if (firstIndex === targetIndex) continue;
                const firstCourse = dayCourses[firstIndex];
                if (!firstCourse.driver || firstCourse.isLocked) continue;
                const firstDriver = findDriver(firstCourse.driver);
                if (!firstDriver) continue;

                const ignoreFirst = new Set([firstDriver.name]);
                if (
                  !canUseOnRepair(
                    firstDriver,
                    region,
                    targetCourse.course,
                    repairDay,
                    weekday,
                    assignedNames,
                    ignoreFirst,
                  )
                )
                  continue;

                for (
                  let secondIndex = 0;
                  secondIndex < dayCourses.length && !repaired;
                  secondIndex += 1
                ) {
                  if (
                    secondIndex === targetIndex ||
                    secondIndex === firstIndex
                  )
                    continue;
                  const secondCourse = dayCourses[secondIndex];
                  if (!secondCourse.driver || secondCourse.isLocked) continue;
                  const secondDriver = findDriver(secondCourse.driver);
                  if (!secondDriver) continue;

                  const ignoreTwo = new Set([
                    firstDriver.name,
                    secondDriver.name,
                  ]);

                  if (
                    !canUseOnRepair(
                      secondDriver,
                      region,
                      firstCourse.course,
                      repairDay,
                      weekday,
                      assignedNames,
                      ignoreTwo,
                    )
                  )
                    continue;

                  const third = regionalDrivers.find((candidate) => {
                    if (
                      ignoreTwo.has(candidate.name)
                    )
                      return false;
                    return canUseOnRepair(
                      candidate,
                      region,
                      secondCourse.course,
                      repairDay,
                      weekday,
                      assignedNames,
                      ignoreTwo,
                    );
                  });

                  if (!third) continue;

                  dayCourses[targetIndex] = {
                    ...targetCourse,
                    driver: firstDriver.name,
                    status: "配車済" as const,
                    memo: "自動修復：3人連鎖",
                  };
                  dayCourses[firstIndex] = {
                    ...firstCourse,
                    driver: secondDriver.name,
                    status: "配車済" as const,
                    memo: "自動修復：3人連鎖",
                  };
                  dayCourses[secondIndex] = {
                    ...secondCourse,
                    driver: third.name,
                    status: "配車済" as const,
                    memo: "自動修復：3人連鎖",
                  };

                  addRepairCount(region, third.name, 1);
                  repairedThisPass += 1;
                  repaired = true;
                }
              }
            }

            generated[dateKey][region] = dayCourses;
          }
        }

        if (repairedThisPass === 0) break;
      }


      // ─────────────────────────────────────────────────────────────
      // ④ 301を守ったまま「別日交換」で未配置を修復
      //
      // 例：
      //   8/31 の未配置に Aさんを入れたいが、Aさんは301日数に到達済み
      //   → Aさんが別日に担当しているコースを探す
      //   → その別日を、301日数が1日不足している Bさんへ渡す
      //   → Aさんは8/31へ移動
      //
      // Aさんの出勤日数は ±0、Bさんは +1。
      // 未配置が1件ある分だけ不足している301日数を埋めるので、
      // 完了後も301の指定日数を崩さない。
      // ─────────────────────────────────────────────────────────────
      const driverWorksOnGeneratedDate = (
        driverName: string,
        dateKey: string,
      ) =>
        Object.values(generated[dateKey] ?? {})
          .flat()
          .some(
            (course) =>
              normalizeDriverName(course.driver) ===
              normalizeDriverName(driverName),
          );

      const wouldCreateSevenDayStreakAfterMove = (
        driverName: string,
        addDateKey: string,
        removeDateKey?: string,
      ) => {
        const [year, month] = autoMonth.split("-").map(Number);
        const last = new Date(year, month, 0).getDate();

        const works = (key: string) => {
          if (previousSixDates.includes(key)) return workedInPreviousMonth(driverName, key);
          if (nextSixDates.includes(key)) return workedInNextMonth(driverName, key);
          if (removeDateKey && key === removeDateKey) return false;
          if (key === addDateKey) return true;
          return driverWorksOnGeneratedDate(driverName, key);
        };

        let streak = 0;
        const monthDates = Array.from({ length: last }, (_, i) =>
          `${autoMonth}-${String(i + 1).padStart(2, "0")}`);
        const dates = previousAndCurrentDates(monthDates);
        for (let index = 0; index < dates.length; index += 1) {
          streak = works(dates[index]) ? streak + 1 : 0;
          if (streak >= 7 && sevenWindowTouches(dates, index, addDateKey)) return true;
        }
        return false;
      };

      const canTakeCrossDayCourse = (
        driver: DriverItem,
        region: Region,
        courseName: string,
        dateKey: string,
      ) => {
        const day = Number(dateKey.slice(-2));
        const weekday = new Date(`${dateKey}T00:00:00`).getDay();

        if (!eligibleRegions.get(driver.name)?.has(region)) return false;
        if (
          isAutoExcludedForGeneration(driver) &&
          normalizeDriverName(driver.name) !==
            normalizeDriverName("清水 國光")
        )
          return false;
        if (
          driver.assignmentMode === "応援のみ" &&
          driver.mainArea === region
        )
          return false;
        if (requestedOff(driver.name, day, weekday)) return false;
        if (!canHandleCourseForGeneration(driver, region, courseName)) return false;
        if (!isConfiguredCourse(driver.name, region, courseName)) return false;
        if (!fixedCourseMatches(driver.fixedCourse, courseName)) return false;

        if (driver.name === "東 真規" && weekday === 1) return false;
        if (
          driver.name === "東 真規" &&
          courseName !== "神久コース" &&
          courseName !== "神久・朝熊コース"
        )
          return false;
        if (driver.name === "中川 昭治" && weekday === 4) return false;
        if (driver.name === "中川 昭治" && courseName !== "Hコース")
          return false;

        return true;
      };

      // 301が完成している営業所だけクロスデイ修復を行う。
      // 最大6周。1件直すたびに次の交換候補が増えることがある。
      for (let crossPass = 0; crossPass < 6; crossPass += 1) {
        let repairedCrossDay = 0;

        for (let targetDay = 1; targetDay <= lastDay; targetDay += 1) {
          const targetDate =
            `${autoMonth}-${String(targetDay).padStart(2, "0")}`;

          for (const region of allRegions) {
            if (!targetPlanCompleteByRegion.get(region)) continue;

            const targetCourses = generated[targetDate]?.[region] ?? [];

            for (
              let targetIndex = 0;
              targetIndex < targetCourses.length;
              targetIndex += 1
            ) {
              const targetCourse = targetCourses[targetIndex];
              if (targetCourse.driver || targetCourse.isLocked) continue;

              const targetAssigned = rebuildAssignedToday(targetDate);
              let fixed = false;

              // A = 301日数に到達済みだが、未配置コースを担当できる人
              const moverCandidates = uniqueDrivers.filter((driver) => {
                if (targetAssigned.has(driver.name)) return false;
                if (!canTakeCrossDayCourse(
                  driver,
                  region,
                  targetCourse.course,
                  targetDate,
                ))
                  return false;

                const target =
                  getGenerationTargetWorkDays(region, driver.name) ?? 0;
                const actual =
                  regionalWorkCounts.get(
                    regionalCountKey(region, driver.name),
                  ) ?? 0;

                // 別日から移すので、現在ちょうど指定日数に達している人を対象にする。
                return target > 0 && actual === target;
              });

              for (const mover of moverCandidates) {
                if (fixed) break;

                // Aさんが同じ営業所で入っている別日を探す。
                for (let donorDay = 1; donorDay <= lastDay; donorDay += 1) {
                  if (donorDay === targetDay || fixed) continue;

                  const donorDate =
                    `${autoMonth}-${String(donorDay).padStart(2, "0")}`;
                  const donorCourses = generated[donorDate]?.[region] ?? [];

                  const donorIndex = donorCourses.findIndex(
                    (course) =>
                      normalizeDriverName(course.driver) ===
                      normalizeDriverName(mover.name) &&
                      !course.isLocked,
                  );
                  if (donorIndex < 0) continue;

                  const donorCourse = donorCourses[donorIndex];

                  // Aさんを donorDate → targetDate に動かした結果、
                  // 7連勤にならないことを確認。
                  if (
                    wouldCreateSevenDayStreakAfterMove(
                      mover.name,
                      targetDate,
                      donorDate,
                    )
                  )
                    continue;

                  // B = この営業所の301日数が不足している人。
                  // donorDate のAさんのコースを担当でき、donorDateは休みの人。
                  const replacementCandidates = uniqueDrivers
                    .filter((driver) => {
                      if (
                        normalizeDriverName(driver.name) ===
                        normalizeDriverName(mover.name)
                      )
                        return false;
                      if (driverWorksOnGeneratedDate(driver.name, donorDate))
                        return false;
                      if (
                        !canTakeCrossDayCourse(
                          driver,
                          region,
                          donorCourse.course,
                          donorDate,
                        )
                      )
                        return false;

                      const target =
                        getGenerationTargetWorkDays(region, driver.name) ?? 0;
                      const actual =
                        regionalWorkCounts.get(
                          regionalCountKey(region, driver.name),
                        ) ?? 0;

                      // 301完成営業所の別日交換では超過配置を禁止。
                      if (actual >= target) return false;

                      const maximumWorkDays =
                        parsedConditions.get(driver.name)?.maximumWorkDays;
                      if (
                        maximumWorkDays !== undefined &&
                        (workCounts.get(driver.name) ?? 0) >= maximumWorkDays
                      )
                        return false;

                      if (
                        wouldCreateSevenDayStreakAfterMove(
                          driver.name,
                          donorDate,
                        )
                      )
                        return false;

                      return true;
                    })
                    .sort((a, b) => {
                      const aTarget =
                        getGenerationTargetWorkDays(region, a.name) ?? 0;
                      const bTarget =
                        getGenerationTargetWorkDays(region, b.name) ?? 0;
                      const aActual =
                        regionalWorkCounts.get(
                          regionalCountKey(region, a.name),
                        ) ?? 0;
                      const bActual =
                        regionalWorkCounts.get(
                          regionalCountKey(region, b.name),
                        ) ?? 0;
                      return (bTarget - bActual) - (aTarget - aActual);
                    });

                  const replacement = replacementCandidates[0];
                  if (!replacement) continue;

                  // 実際に交換。
                  // A: donorDate から外して targetDate へ → 日数±0
                  // B: donorDate に追加 → 不足していた301日数を+1
                  donorCourses[donorIndex] = {
                    ...donorCourse,
                    driver: replacement.name,
                    status: "配車済" as const,
                    memo: "自動修復：別日交換",
                  };

                  targetCourses[targetIndex] = {
                    ...targetCourse,
                    driver: mover.name,
                    status: "配車済" as const,
                    memo: "自動修復：別日交換",
                  };

                  generated[donorDate][region] = donorCourses;
                  generated[targetDate][region] = targetCourses;

                  addRepairCount(region, replacement.name, 1);

                  repairedCrossDay += 1;
                  fixed = true;
                }
              }
            }
          }
        }

        if (repairedCrossDay === 0) break;
      }


      // ─────────────────────────────────────────────────────────────
      // ⑤ 301完全維持：別日2段連鎖交換
      //
      // 1段交換で埋まらない場合：
      // 未配置 ← A
      // Aの別日 ← B
      // Bの別日 ← C
      //
      // A/B は別日に移るだけなので各営業所の301日数は±0。
      // C は301不足者だけを使うので、未配置1件分の不足を+1して
      // 最終的に301指定日数へ近づける。
      // ─────────────────────────────────────────────────────────────
      for (let deepPass = 0; deepPass < 5; deepPass += 1) {
        let deepRepaired = 0;

        for (let targetDay = 1; targetDay <= lastDay; targetDay += 1) {
          const targetDate =
            `${autoMonth}-${String(targetDay).padStart(2, "0")}`;

          for (const region of allRegions) {
            if (!targetPlanCompleteByRegion.get(region)) continue;

            const targetCourses = generated[targetDate]?.[region] ?? [];

            for (
              let targetIndex = 0;
              targetIndex < targetCourses.length;
              targetIndex += 1
            ) {
              const missingCourse = targetCourses[targetIndex];
              if (missingCourse.driver || missingCourse.isLocked) continue;

              let solved = false;

              const targetAssigned = rebuildAssignedToday(targetDate);

              // A: 未配置コースを担当でき、301は既に到達している人
              const aCandidates = uniqueDrivers.filter((a) => {
                if (targetAssigned.has(a.name)) return false;
                if (
                  !canTakeCrossDayCourse(
                    a,
                    region,
                    missingCourse.course,
                    targetDate,
                  )
                )
                  return false;

                const target =
                  getGenerationTargetWorkDays(region, a.name) ?? 0;
                const actual =
                  regionalWorkCounts.get(
                    regionalCountKey(region, a.name),
                  ) ?? 0;

                return target > 0 && actual === target;
              });

              for (const a of aCandidates) {
                if (solved) break;

                // Aが担当している別日(A日)を空ける
                for (let aDay = 1; aDay <= lastDay; aDay += 1) {
                  if (aDay === targetDay || solved) continue;

                  const aDate =
                    `${autoMonth}-${String(aDay).padStart(2, "0")}`;
                  const aCourses = generated[aDate]?.[region] ?? [];
                  const aIndex = aCourses.findIndex(
                    (course) =>
                      normalizeDriverName(course.driver) ===
                        normalizeDriverName(a.name) &&
                      !course.isLocked,
                  );
                  if (aIndex < 0) continue;

                  const aOldCourse = aCourses[aIndex];

                  if (
                    wouldCreateSevenDayStreakAfterMove(
                      a.name,
                      targetDate,
                      aDate,
                    )
                  )
                    continue;

                  const aDateAssigned = rebuildAssignedToday(aDate);

                  // B: A日を担当できる301到達者。
                  // Bも別日へ動かすので301日数は変えない。
                  const bCandidates = uniqueDrivers.filter((b) => {
                    if (
                      normalizeDriverName(b.name) ===
                      normalizeDriverName(a.name)
                    )
                      return false;
                    if (aDateAssigned.has(b.name)) return false;
                    if (
                      !canTakeCrossDayCourse(
                        b,
                        region,
                        aOldCourse.course,
                        aDate,
                      )
                    )
                      return false;

                    const target =
                      getGenerationTargetWorkDays(region, b.name) ?? 0;
                    const actual =
                      regionalWorkCounts.get(
                        regionalCountKey(region, b.name),
                      ) ?? 0;
                    return target > 0 && actual === target;
                  });

                  for (const b of bCandidates) {
                    if (solved) break;

                    // Bが担当している別日(B日)をCへ渡す
                    for (let bDay = 1; bDay <= lastDay; bDay += 1) {
                      if (
                        bDay === targetDay ||
                        bDay === aDay ||
                        solved
                      )
                        continue;

                      const bDate =
                        `${autoMonth}-${String(bDay).padStart(2, "0")}`;
                      const bCourses = generated[bDate]?.[region] ?? [];
                      const bIndex = bCourses.findIndex(
                        (course) =>
                          normalizeDriverName(course.driver) ===
                            normalizeDriverName(b.name) &&
                          !course.isLocked,
                      );
                      if (bIndex < 0) continue;

                      const bOldCourse = bCourses[bIndex];

                      // Bは bDate → aDate へ移動
                      if (
                        wouldCreateSevenDayStreakAfterMove(
                          b.name,
                          aDate,
                          bDate,
                        )
                      )
                        continue;

                      // C: 301が不足していて、B日のコースを担当できる人
                      const cCandidates = uniqueDrivers
                        .filter((c) => {
                          if (
                            normalizeDriverName(c.name) ===
                              normalizeDriverName(a.name) ||
                            normalizeDriverName(c.name) ===
                              normalizeDriverName(b.name)
                          )
                            return false;

                          if (driverWorksOnGeneratedDate(c.name, bDate))
                            return false;

                          if (
                            !canTakeCrossDayCourse(
                              c,
                              region,
                              bOldCourse.course,
                              bDate,
                            )
                          )
                            return false;

                          const target =
                            getGenerationTargetWorkDays(
                              region,
                              c.name,
                            ) ?? 0;
                          const actual =
                            regionalWorkCounts.get(
                              regionalCountKey(region, c.name),
                            ) ?? 0;

                          // 301が完成している営業所では、追加枠を認めず
                          // 不足日数のある人だけで連鎖交換を閉じる。
                          if (actual >= target) return false;

                          const maximumWorkDays =
                            parsedConditions.get(c.name)?.maximumWorkDays;
                          if (
                            maximumWorkDays !== undefined &&
                            (workCounts.get(c.name) ?? 0) >= maximumWorkDays
                          )
                            return false;

                          if (
                            wouldCreateSevenDayStreakAfterMove(
                              c.name,
                              bDate,
                            )
                          )
                            return false;

                          return true;
                        })
                        .sort((c1, c2) => {
                          const t1 =
                            getGenerationTargetWorkDays(
                              region,
                              c1.name,
                            ) ?? 0;
                          const t2 =
                            getGenerationTargetWorkDays(
                              region,
                              c2.name,
                            ) ?? 0;
                          const a1 =
                            regionalWorkCounts.get(
                              regionalCountKey(region, c1.name),
                            ) ?? 0;
                          const a2 =
                            regionalWorkCounts.get(
                              regionalCountKey(region, c2.name),
                            ) ?? 0;
                          return (t2 - a2) - (t1 - a1);
                        });

                      const c = cCandidates[0];
                      if (!c) continue;

                      // A: aDate → targetDate
                      // B: bDate → aDate
                      // C: bDateへ新規配置
                      targetCourses[targetIndex] = {
                        ...missingCourse,
                        driver: a.name,
                        status: "配車済" as const,
                        memo: "自動修復：別日2段連鎖",
                      };

                      aCourses[aIndex] = {
                        ...aOldCourse,
                        driver: b.name,
                        status: "配車済" as const,
                        memo: "自動修復：別日2段連鎖",
                      };

                      bCourses[bIndex] = {
                        ...bOldCourse,
                        driver: c.name,
                        status: "配車済" as const,
                        memo: "自動修復：別日2段連鎖",
                      };

                      generated[targetDate][region] = targetCourses;
                      generated[aDate][region] = aCourses;
                      generated[bDate][region] = bCourses;

                      // A/Bは移動だけなので日数不変。Cだけ+1。
                      addRepairCount(region, c.name, 1);

                      deepRepaired += 1;
                      solved = true;
                    }
                  }
                }
              }
            }
          }
        }

        if (deepRepaired === 0) break;
      }

      // ===== 清水國光 → 稼働不足の通常ドライバーへ確実に置換 =====
      // 通常の候補採点だけでは301の地域別目標に引っ張られることがあるため、
      // 自動修復の最後に、國光さんの応援枠を「全営業所合算24日未満」の
      // 通常ドライバーへ直接振り替える。希望休・担当コース・重複・7連勤は守る。
      const countActualWorkedDates = (driverName: string) => {
        const dates = new Set<string>();
        Object.entries(generated).forEach(([dateKey, dayShifts]) => {
          const worked = Object.values(dayShifts ?? {})
            .flat()
            .some(
              (item) =>
                item.driver &&
                normalizeDriverName(item.driver) ===
                  normalizeDriverName(driverName),
            );
          if (worked) dates.add(dateKey);
        });
        return dates;
      };

      const wouldCreateSevenDayStreak = (driverName: string, addDate: string) => {
        const dates = countActualWorkedDates(driverName);
        dates.add(addDate);
        previousWorkedDates(driverName).forEach((dateKey) => dates.add(dateKey));
        let consecutive = 0;
        const allDates = previousAndCurrentDates(
          Array.from({ length: lastDay }, (_, i) =>
            `${autoMonth}-${String(i + 1).padStart(2, "0")}`),
        );
        for (let index = 0; index < allDates.length; index += 1) {
          consecutive = dates.has(allDates[index]) ? consecutive + 1 : 0;
          if (consecutive >= 7 && sevenWindowTouches(allDates, index, addDate)) return true;
        }
        return false;
      };

      const kunimitsuName = normalizeDriverName("清水 國光");
      const supportRegions: Region[] = ["伊勢", "伊賀", "松阪"];

      // 伊勢を先に処理。横溝・楠滝・徳田など通常ドライバーの不足日数を
      // 國光さんより先に埋める。特定3名へのハードコードではなく、
      // 担当可能かつ24日未満の通常ドライバー全員が対象。
      for (const region of supportRegions) {
        for (let day = 1; day <= lastDay; day += 1) {
          const dateKey = `${autoMonth}-${String(day).padStart(2, "0")}`;
          const dayCourses = generated[dateKey]?.[region] ?? [];
          const weekday = new Date(year, month - 1, day).getDay();

          for (let courseIndex = 0; courseIndex < dayCourses.length; courseIndex += 1) {
            const currentCourse = dayCourses[courseIndex];
            if (
              !currentCourse.driver ||
              normalizeDriverName(currentCourse.driver) !== kunimitsuName ||
              currentCourse.isLocked
            ) continue;

            const candidates = uniqueDrivers
              .filter((driver) => {
                if (normalizeDriverName(driver.name) === kunimitsuName) return false;
                if (isAutoExcludedForGeneration(driver)) return false;
                if (
                  hasAnyExplicitGenerationTarget(driver.name) &&
                  getGenerationTotalTarget(driver.name) === 0
                )
                  return false;
                if (!eligibleRegions.get(driver.name)?.has(region)) return false;
                if (!canHandleCourseForGeneration(driver, region, currentCourse.course)) return false;
                if (!isConfiguredCourse(driver.name, region, currentCourse.course)) return false;
                if (!fixedCourseMatches(driver.fixedCourse, currentCourse.course)) return false;
                if (requestedOff(driver.name, day, weekday)) return false;

                const alreadyAssignedToday = Object.values(generated[dateKey] ?? {})
                  .flat()
                  .some(
                    (item) =>
                      item.driver &&
                      normalizeDriverName(item.driver) ===
                        normalizeDriverName(driver.name),
                  );
                if (alreadyAssignedToday) return false;

                const actualDays = countActualWorkedDates(driver.name).size;
                if (hasGenerationTargetWorkDays(region, driver.name)) {
                  let actualRegionalDays = 0;
                  for (let d = 1; d <= lastDay; d += 1) {
                    const key = `${autoMonth}-${String(d).padStart(2, "0")}`;
                    if (
                      (generated[key]?.[region] ?? []).some(
                        (item) =>
                          item.driver &&
                          normalizeDriverName(item.driver) ===
                            normalizeDriverName(driver.name),
                      )
                    )
                      actualRegionalDays += 1;
                  }
                  if (
                    actualRegionalDays >=
                    getGenerationTargetWorkDays(region, driver.name)
                  )
                    return false;
                }
                const maximum = parsedConditions.get(driver.name)?.maximumWorkDays;
                const desired = maximum ?? 24;
                if (actualDays >= desired) return false;
                if (maximum !== undefined && actualDays >= maximum) return false;
                if (wouldCreateSevenDayStreak(driver.name, dateKey)) return false;
                return true;
              })
              .sort((a, b) => {
                const aDays = countActualWorkedDates(a.name).size;
                const bDays = countActualWorkedDates(b.name).size;
                // 17日、20日、22日のように少ない人から優先。
                if (aDays !== bDays) return aDays - bDays;

                // 同数なら、その営業所がサブ営業所の人を応援として優先。
                const aSupport = a.mainArea !== region ? 0 : 1;
                const bSupport = b.mainArea !== region ? 0 : 1;
                if (aSupport !== bSupport) return aSupport - bSupport;
                return a.name.localeCompare(b.name, "ja");
              });

            const replacement = candidates[0];
            if (!replacement) continue;

            dayCourses[courseIndex] = {
              ...currentCourse,
              driver: replacement.name,
              status: "配車済" as const,
              memo: "自動均等化：通常ドライバー24日前後を優先",
            };
          }

          if (generated[dateKey]) generated[dateKey][region] = dayCourses;
        }
      }

      // 最終安全装置：後段の均等化・修復処理を通った後でも、
      // 301で「その営業所を0日」にした人が残っていれば必ず未配置へ戻す。
      // 全営業所合計が0日の人だけでなく、例えば「伊勢は勤務するが松阪は0日」
      // の人が応援・交換処理で松阪へ戻されることも防ぐ。
      Object.values(generated).forEach((dayShifts) => {
        (Object.entries(dayShifts) as Array<[Region, Course[]]>).forEach(
          ([region, dayCourses]) => {
          dayCourses.forEach((course) => {
            if (!course.driver || course.isLocked) return;
            if (
              (hasAnyExplicitGenerationTarget(course.driver) &&
                getGenerationTotalTarget(course.driver) === 0) ||
              (hasGenerationTargetWorkDays(region, course.driver) &&
                getGenerationTargetWorkDays(region, course.driver) === 0)
            ) {
              course.driver = "";
              course.status = "未配車";
              course.memo = `301指定：${region}0日のため配置除外`;
            }
          });
          },
        );
      });

      // 最終別日交換：301合計は変えずに未配置を埋める。
      // Aを別日から未配置日へ移し、Aが抜けた日を301不足者Bへ渡す。
      const finalRegionalCount = (region: Region, driverName: string) => {
        let count = 0;
        for (let d = 1; d <= lastDay; d += 1) {
          const key = `${autoMonth}-${String(d).padStart(2, "0")}`;
          if (
            (generated[key]?.[region] ?? []).some(
              (item) =>
                item.driver &&
                normalizeDriverName(item.driver) ===
                  normalizeDriverName(driverName),
            )
          )
            count += 1;
        }
        return count;
      };

      const canFinalPlace = (
        driver: DriverItem,
        region: Region,
        courseName: string,
        dateKey: string,
        removeDateKey?: string,
      ) => {
        if (
          hasAnyExplicitGenerationTarget(driver.name) &&
          getGenerationTotalTarget(driver.name) === 0
        )
          return false;
        if (
          hasGenerationTargetWorkDays(region, driver.name) &&
          getGenerationTargetWorkDays(region, driver.name) === 0
        )
          return false;
        const day = Number(dateKey.slice(-2));
        const weekday = new Date(`${dateKey}T00:00:00`).getDay();
        if (requestedOff(driver.name, day, weekday)) return false;
        if (!eligibleRegions.get(driver.name)?.has(region)) return false;
        if (!canHandleCourseForGeneration(driver, region, courseName)) return false;
        if (!isConfiguredCourse(driver.name, region, courseName)) return false;
        if (!fixedCourseMatches(driver.fixedCourse, courseName)) return false;
        if (driver.name === "東 真規" && weekday === 1) return false;
        if (driver.name === "中川 昭治" && weekday === 4) return false;
        if (
          driver.name === "東 真規" &&
          courseName !== "神久コース" &&
          courseName !== "神久・朝熊コース"
        )
          return false;
        if (driver.name === "中川 昭治" && courseName !== "Hコース")
          return false;
        if (
          driverWorksOnGeneratedDate(driver.name, dateKey) &&
          dateKey !== removeDateKey
        )
          return false;
        if (
          wouldCreateSevenDayStreakAfterMove(
            driver.name,
            dateKey,
            removeDateKey,
          )
        )
          return false;
        return true;
      };

      // 301不足者が「担当できるコースは埋まっているが、別コースが未配置」
      // という理由で0日のまま残るケースを解消する。
      // 例：小林さんはFのみ担当可能。F担当者を同日の未配置コースへ移し、
      // 空いたFへ小林さんを入れる。希望休・固定休・7連勤・担当可能コースは維持する。
      for (let rebalancePass = 0; rebalancePass < lastDay; rebalancePass += 1) {
        let rebalancedInPass = 0;

        for (const region of allRegions) {
          const underTargetDrivers = uniqueDrivers
            .filter((driver) => {
              if (!hasGenerationTargetWorkDays(region, driver.name))
                return false;
              const target = getGenerationTargetWorkDays(region, driver.name);
              return target > finalRegionalCount(region, driver.name);
            })
            .sort(
              (a, b) =>
                getGenerationTargetWorkDays(region, b.name) -
                finalRegionalCount(region, b.name) -
                (getGenerationTargetWorkDays(region, a.name) -
                  finalRegionalCount(region, a.name)),
            );

          for (const candidate of underTargetDrivers) {
            const target = getGenerationTargetWorkDays(region, candidate.name);

            for (
              let day = 1;
              day <= lastDay &&
              finalRegionalCount(region, candidate.name) < target;
              day += 1
            ) {
              const dateKey = `${autoMonth}-${String(day).padStart(2, "0")}`;
              if (driverWorksOnGeneratedDate(candidate.name, dateKey)) continue;

              const dayCourses = generated[dateKey]?.[region] ?? [];
              let placed = false;

              for (
                let occupiedIndex = 0;
                occupiedIndex < dayCourses.length && !placed;
                occupiedIndex += 1
              ) {
                const occupiedCourse = dayCourses[occupiedIndex];
                if (!occupiedCourse.driver || occupiedCourse.isLocked) continue;
                if (
                  !canFinalPlace(
                    candidate,
                    region,
                    occupiedCourse.course,
                    dateKey,
                  )
                )
                  continue;

                const currentDriver = findDriver(occupiedCourse.driver);
                if (!currentDriver) continue;

                // 同じ日の未配置コースを現担当者が担当できれば、
                // 出勤日数を減らさず1段移動して301不足者の枠を作る。
                const missingIndex = dayCourses.findIndex(
                  (otherCourse, otherIndex) =>
                    otherIndex !== occupiedIndex &&
                    !otherCourse.driver &&
                    !otherCourse.isLocked &&
                    canFinalPlace(
                      currentDriver,
                      region,
                      otherCourse.course,
                      dateKey,
                      dateKey,
                    ),
                );

                if (missingIndex >= 0) {
                  const missingCourse = dayCourses[missingIndex];
                  dayCourses[missingIndex] = {
                    ...missingCourse,
                    driver: currentDriver.name,
                    status: "配車済" as const,
                    memo: "301不足解消：同日コース移動",
                  };
                  dayCourses[occupiedIndex] = {
                    ...occupiedCourse,
                    driver: candidate.name,
                    status: "配車済" as const,
                    memo: "301不足解消：担当可能コースへ配置",
                  };
                  generated[dateKey][region] = dayCourses;
                  rebalancedInPass += 1;
                  placed = true;
                  continue;
                }

                // 未配置コースがない日は、301を超過している人とのみ交代する。
                // これにより営業所全体の配置数を変えず目標差を縮める。
                if (
                  hasGenerationTargetWorkDays(region, currentDriver.name) &&
                  finalRegionalCount(region, currentDriver.name) >
                    getGenerationTargetWorkDays(region, currentDriver.name)
                ) {
                  dayCourses[occupiedIndex] = {
                    ...occupiedCourse,
                    driver: candidate.name,
                    status: "配車済" as const,
                    memo: "301不足解消：超過者と交代",
                  };
                  generated[dateKey][region] = dayCourses;
                  rebalancedInPass += 1;
                  placed = true;
                }
              }
            }
          }
        }

        if (rebalancedInPass === 0) break;
      }

      // まず、301でその営業所の日数が不足している人を未配車へ直接補充する。
      // 必要数と301合計が一致している場合は、これで単純な取りこぼしを回収できる。
      for (let fillPass = 0; fillPass < 4; fillPass += 1) {
        let filledInPass = 0;
        for (let day = 1; day <= lastDay; day += 1) {
          const dateKey = `${autoMonth}-${String(day).padStart(2, "0")}`;
          for (const region of allRegions) {
            const dayCourses = generated[dateKey]?.[region] ?? [];
            dayCourses.forEach((course, courseIndex) => {
              if (course.driver || course.isLocked) return;
              const candidates = uniqueDrivers
                .filter((candidate) => {
                  if (!hasGenerationTargetWorkDays(region, candidate.name))
                    return false;
                  if (
                    finalRegionalCount(region, candidate.name) >=
                    getGenerationTargetWorkDays(region, candidate.name)
                  )
                    return false;
                  return canFinalPlace(
                    candidate,
                    region,
                    course.course,
                    dateKey,
                  );
                })
                .sort((a, b) => {
                  const shortageA =
                    getGenerationTargetWorkDays(region, a.name) -
                    finalRegionalCount(region, a.name);
                  const shortageB =
                    getGenerationTargetWorkDays(region, b.name) -
                    finalRegionalCount(region, b.name);
                  return shortageB - shortageA;
                });
              const selected = candidates[0];
              if (!selected) return;
              dayCourses[courseIndex] = {
                ...course,
                driver: selected.name,
                status: "配車済" as const,
                memo: "301不足分を最終補充",
              };
              generated[dateKey][region] = dayCourses;
              filledInPass += 1;
            });
          }
        }
        if (filledInPass === 0) break;
      }

      for (let finalPass = 0; finalPass < 6; finalPass += 1) {
        let fixedInPass = 0;
        for (let missingDay = 1; missingDay <= lastDay; missingDay += 1) {
          const missingDate = `${autoMonth}-${String(missingDay).padStart(2, "0")}`;
          for (const region of allRegions) {
            const missingCourses = generated[missingDate]?.[region] ?? [];
            for (
              let missingIndex = 0;
              missingIndex < missingCourses.length;
              missingIndex += 1
            ) {
              const missingCourse = missingCourses[missingIndex];
              if (missingCourse.driver || missingCourse.isLocked) continue;

              let solved = false;
              for (let donorDay = 1; donorDay <= lastDay && !solved; donorDay += 1) {
                const donorDate = `${autoMonth}-${String(donorDay).padStart(2, "0")}`;
                if (donorDate === missingDate) continue;
                const donorCourses = generated[donorDate]?.[region] ?? [];

                for (
                  let donorIndex = 0;
                  donorIndex < donorCourses.length && !solved;
                  donorIndex += 1
                ) {
                  const donorCourse = donorCourses[donorIndex];
                  if (!donorCourse.driver || donorCourse.isLocked) continue;
                  const mover = findDriver(donorCourse.driver);
                  if (!mover) continue;
                  if (
                    !canFinalPlace(
                      mover,
                      region,
                      missingCourse.course,
                      missingDate,
                      donorDate,
                    )
                  )
                    continue;

                  const replacement = uniqueDrivers.find((candidate) => {
                    if (
                      normalizeDriverName(candidate.name) ===
                      normalizeDriverName(mover.name)
                    )
                      return false;
                    if (
                      !canFinalPlace(
                        candidate,
                        region,
                        donorCourse.course,
                        donorDate,
                      )
                    )
                      return false;
                    if (hasGenerationTargetWorkDays(region, candidate.name)) {
                      return (
                        finalRegionalCount(region, candidate.name) <
                        getGenerationTargetWorkDays(region, candidate.name)
                      );
                    }
                    return false;
                  });

                  if (!replacement) continue;

                  missingCourses[missingIndex] = {
                    ...missingCourse,
                    driver: mover.name,
                    status: "配車済" as const,
                    memo: "301維持：最終別日交換",
                  };
                  donorCourses[donorIndex] = {
                    ...donorCourse,
                    driver: replacement.name,
                    status: "配車済" as const,
                    memo: "301維持：最終別日交換",
                  };
                  generated[missingDate][region] = missingCourses;
                  generated[donorDate][region] = donorCourses;
                  fixedInPass += 1;
                  solved = true;
                }
              }
            }
          }
        }
        if (fixedInPass === 0) break;
      }

      // 上の置換後の実績を採点へ正しく反映する。
      uniqueDrivers.forEach((driver) => {
        workCounts.set(driver.name, countActualWorkedDates(driver.name).size);
        allRegions.forEach((region) => {
          let regionalDays = 0;
          for (let d = 1; d <= lastDay; d += 1) {
            const key = `${autoMonth}-${String(d).padStart(2, "0")}`;
            if (
              (generated[key]?.[region] ?? []).some(
                (item) =>
                  item.driver &&
                  normalizeDriverName(item.driver) ===
                    normalizeDriverName(driver.name),
              )
            ) regionalDays += 1;
          }
          regionalWorkCounts.set(regionalCountKey(region, driver.name), regionalDays);
        });
      });

      // ===== 月全体の追加最適化（既存の同日・別日連鎖修復の後） =====
      // 301は目標。希望休・固定条件・同日重複・最大稼働日数・7連勤は守る。
      // 既存のロック済み配置には触れず、全月を繰り返し走査する。
      const monthKeys = Array.from({ length: lastDay }, (_, index) =>
        `${autoMonth}-${String(index + 1).padStart(2, "0")}`,
      );
      const allMonthSlots = () => monthKeys.flatMap((dateKey) =>
        allRegions.flatMap((region) =>
          (generated[dateKey]?.[region] ?? []).map((course) => ({ dateKey, region, course })),
        ),
      );
      const workedDatesFor = (name: string) => new Set(
        allMonthSlots()
          .filter(({ course }) => course.driver &&
            normalizeDriverName(course.driver) === normalizeDriverName(name))
          .map(({ dateKey }) => dateKey),
      );
      const hasSevenAfter = (name: string, add: string, remove?: string) => {
        const worked = workedDatesFor(name);
        previousWorkedDates(name).forEach((dateKey) => worked.add(dateKey));
        if (remove) worked.delete(remove);
        worked.add(add);
        let streak = 0;
        const dates = previousAndCurrentDates(monthKeys);
        for (let index = 0; index < dates.length; index += 1) {
          streak = worked.has(dates[index]) ? streak + 1 : 0;
          if (streak >= 7 && sevenWindowTouches(dates, index, add)) return true;
        }
        return false;
      };
      const canPlaceMonthly = (
        driver: DriverItem,
        slot: { dateKey: string; region: Region; course: Course },
        removeDate?: string,
      ) => {
        const { dateKey, region, course } = slot;
        const day = Number(dateKey.slice(-2));
        const weekday = new Date(`${dateKey}T00:00:00`).getDay();
        if (course.isLocked) return false;
        if (isAutoExcludedForGeneration(driver)) return false;
        if (hasAnyExplicitGenerationTarget(driver.name) &&
            getGenerationTotalTarget(driver.name) === 0) return false;
        if (hasGenerationTargetWorkDays(region, driver.name) &&
            getGenerationTargetWorkDays(region, driver.name) === 0) return false;
        if (!eligibleRegions.get(driver.name)?.has(region)) return false;
        if (requestedOff(driver.name, day, weekday)) return false;
        if (!canHandleCourseForGeneration(driver, region, course.course)) return false;
        if (!isConfiguredCourse(driver.name, region, course.course)) return false;
        if (!fixedCourseMatches(driver.fixedCourse, course.course)) return false;
        if (driver.name === "東 真規" && (weekday === 1 ||
            !["神久コース", "神久・朝熊コース"].includes(course.course))) return false;
        if (driver.name === "中川 昭治" && (weekday === 4 || course.course !== "Hコース")) return false;
        const days = workedDatesFor(driver.name);
        if (days.has(dateKey) && removeDate !== dateKey) return false;
        const max = parsedConditions.get(driver.name)?.maximumWorkDays;
        if (max !== undefined && days.size + (removeDate ? 0 : 1) > max) return false;
        if (hasSevenAfter(driver.name, dateKey, removeDate)) return false;
        return true;
      };
      const chooseMonthlyDriver = (
        slot: { dateKey: string; region: Region; course: Course },
        removeDate?: string,
      ) => uniqueDrivers
        .filter((driver) => canPlaceMonthly(driver, slot, removeDate))
        .sort((a, b) => {
          const aDays = workedDatesFor(a.name).size;
          const bDays = workedDatesFor(b.name).size;
          const aTarget = getGenerationTotalTarget(a.name) || 24;
          const bTarget = getGenerationTotalTarget(b.name) || 24;
          return (aDays - aTarget) - (bDays - bTarget) || aDays - bDays;
        });

      // 空き枠に直接配置。無理なら別日の担当者を移し、空いた枠を別人で埋める。
      // この2段階の交換を月全体で反復することで、月初の配置を固定しない。
      for (let monthPass = 0; monthPass < 8; monthPass += 1) {
        let improved = false;
        for (const empty of allMonthSlots().filter(({ course }) => !course.driver && !course.isLocked)) {
          const direct = chooseMonthlyDriver(empty).find((driver) => {
            const max = parsedConditions.get(driver.name)?.maximumWorkDays;
            return max === undefined || workedDatesFor(driver.name).size < max;
          });
          if (direct) {
            empty.course.driver = direct.name;
            empty.course.status = direct.mainArea === empty.region ? "配車済" : "応援";
            empty.course.memo = "月間再調整：直接配置";
            improved = true;
            continue;
          }
          let resolved = false;
          for (const donor of allMonthSlots()) {
            if (resolved) break;
            if (!donor.course.driver || donor.course.isLocked || donor.dateKey === empty.dateKey) continue;
            const mover = uniqueDrivers.find((driver) =>
              normalizeDriverName(driver.name) === normalizeDriverName(donor.course.driver));
            if (!mover || !canPlaceMonthly(mover, empty, donor.dateKey)) continue;
            // 元の担当枠を、元の日に出勤していない別の人へ渡す。
            const replacement = chooseMonthlyDriver(donor)
              .find((driver) => normalizeDriverName(driver.name) !== normalizeDriverName(mover.name));
            if (!replacement) continue;
            empty.course.driver = mover.name;
            empty.course.status = mover.mainArea === empty.region ? "配車済" : "応援";
            empty.course.memo = "月間再調整：別日交換";
            donor.course.driver = replacement.name;
            donor.course.status = replacement.mainArea === donor.region ? "配車済" : "応援";
            donor.course.memo = "月間再調整：別日交換";
            improved = true;
            resolved = true;
          }
        }
        if (!improved) break;
      }

      // 7連勤が残っている場合、連勤中の1枠を別の出勤可能者へ渡す。
      // 代役がいなければ無理に変更せず、最終採点で警告する。
      for (let streakPass = 0; streakPass < 4; streakPass += 1) {
        let changed = false;
        for (const driver of uniqueDrivers) {
          const dates = workedDatesFor(driver.name);
          previousWorkedDates(driver.name).forEach((dateKey) => dates.add(dateKey));
          const allDates = previousAndCurrentDates(monthKeys);
          let streak = 0;
          for (let index = 0; index < allDates.length; index += 1) {
            streak = dates.has(allDates[index]) ? streak + 1 : 0;
            if (streak < 7) continue;
            const streakDates = allDates.slice(index - 6, index + 1)
              .filter((dateKey) => dateKey.startsWith(`${autoMonth}-`));
            for (const dateKey of streakDates) {
              const assigned = allMonthSlots().find((slot) =>
                slot.dateKey === dateKey && !slot.course.isLocked &&
                normalizeDriverName(slot.course.driver) === normalizeDriverName(driver.name));
              if (!assigned) continue;
              const replacement = chooseMonthlyDriver(assigned).find((candidate) =>
                normalizeDriverName(candidate.name) !== normalizeDriverName(driver.name));
              if (!replacement) continue;
              assigned.course.driver = replacement.name;
              assigned.course.status = replacement.mainArea === assigned.region ? "配車済" : "応援";
              assigned.course.memo = "月間再調整：7連勤解消";
              changed = true;
              break;
            }
            if (changed) break;
          }
          if (changed) break;
        }
        if (!changed) break;
      }

      // 修復後の未配置数を採点に使う。
      // 保護日を再復元する最終防御。試行中の変更は一切採用しない。
      for (const [date, day] of Object.entries(fixedDays)) {
        generated[date] = Object.fromEntries(Object.entries(day)
          .map(([region, courses]) => [region, courses.map((course) => ({ ...course }))]));
      }
      uniqueDrivers.forEach((driver) => {
        workCounts.set(driver.name, countActualWorkedDates(driver.name).size);
        allRegions.forEach((region) => regionalWorkCounts.set(regionalCountKey(region, driver.name),
          monthDatesForGeneration.filter((date) => (generated[date]?.[region] ?? []).some((course) =>
            course.driver && normalizeDriverName(course.driver) === normalizeDriverName(driver.name))).length));
      });
      unassignedCount = mutableDates.map((date) => generated[date] ?? {}).reduce(
        (total, dayShifts) =>
          total +
          Object.values(dayShifts)
            .flat()
            .filter((course) => !course.driver && !isNonOperatingCourse(course)).length,
        0,
      );

      let duplicateCount = 0;
      mutableDates.map((date) => generated[date] ?? {}).forEach((dayShifts) => {
        const assignedNames = new Set<string>();

        Object.values(dayShifts)
          .flat()
          .forEach((course) => {
            if (!course.driver) return;
            const driverName = normalizeDriverName(course.driver);
            if (assignedNames.has(driverName)) {
              duplicateCount += 1;
            } else {
              assignedNames.add(driverName);
            }
          });
      });

      let sevenDayStreakCount = 0;
      uniqueDrivers.forEach((driver) => {
        let consecutiveDays = 0;

        const dates = previousAndCurrentDates(monthDatesForGeneration);
        dates.forEach((dateKey, index) => {
            const worked = previousSixDates.includes(dateKey)
              ? workedInPreviousMonth(driver.name, dateKey)
              : nextSixDates.includes(dateKey) ? workedInNextMonth(driver.name, dateKey)
              : Object.values(generated[dateKey] ?? {})
              .flat()
              .some(
                (course) =>
                  course.driver &&
                  normalizeDriverName(course.driver) ===
                    normalizeDriverName(driver.name),
              );

            if (worked) {
              consecutiveDays += 1;
              if (consecutiveDays >= 7 && dates.slice(index - 6, index + 1).some((key) => mutableDateSet.has(key))) sevenDayStreakCount += 1;
            } else {
              consecutiveDays = 0;
            }
          });
      });

      let missedRequiredWorkDays = 0;
      uniqueDrivers.forEach((driver) => {
        const condition = parsedConditions.get(driver.name);
        if (!condition?.requiredWorkDays.size) return;

        for (let requiredDay = 1; requiredDay <= lastDay; requiredDay += 1) {
          const dateKey =
            `${autoMonth}-${String(requiredDay).padStart(2, "0")}`;
          if (!mutableDateSet.has(dateKey)) continue;
          const requiredWeekday =
            new Date(`${dateKey}T00:00:00`).getDay();

          if (
            !requiredToWork(driver.name, requiredDay, requiredWeekday)
          ) {
            continue;
          }

          const worked = Object.values(generated[dateKey] ?? {})
            .flat()
            .some(
              (course) =>
                course.driver &&
                normalizeDriverName(course.driver) ===
                  normalizeDriverName(driver.name),
            );

          if (worked) continue;

          // 本人が担当可能な稼働コースがその日に1つでもある時だけ、
          // 未出勤を候補評価上の重大エラーとして数える。
          const hadEligibleCourse = (
            Object.entries(generated[dateKey] ?? {}) as [
              Region,
              Course[],
            ][]
          ).some(([region, dayCourses]) =>
            dayCourses.some(
              (course) =>
                eligibleRegions.get(driver.name)?.has(region) &&
                canHandleCourseForGeneration(driver, region, course.course) &&
                isConfiguredCourse(driver.name, region, course.course) &&
                (!driver.fixedCourse ||
                  driver.fixedCourse === course.course),
            ),
          );

          if (hadEligibleCourse) missedRequiredWorkDays += 1;
        }
      });

      const countValues = uniqueDrivers
        .filter(shouldBalanceDriver)
        .map((driver) => workCounts.get(driver.name) ?? 0);
      const workloadSpread = countValues.length
        ? Math.max(...countValues) - Math.min(...countValues)
        : 0;

      // 月の前半・後半や特定の週に勤務が固まらない候補を優先する。
      // 特に清水國光さんは「必要な時だけ使う」条件は維持したまま、
      // 必要になった勤務日を月全体へできるだけ均等に散らす。
      let monthlyDistributionPenalty = 0;

      uniqueDrivers.forEach((driver) => {
        const workedDays: number[] = [];

        for (let checkDay = 1; checkDay <= lastDay; checkDay += 1) {
          const dateKey =
            `${autoMonth}-${String(checkDay).padStart(2, "0")}`;
          const worked = Object.values(generated[dateKey] ?? {})
            .flat()
            .some(
              (course) =>
                course.driver &&
                normalizeDriverName(course.driver) ===
                  normalizeDriverName(driver.name),
            );

          if (worked) workedDays.push(checkDay);
        }

        // 0～1日しか勤務しない人は「偏り」を評価できないので対象外。
        if (workedDays.length <= 1) return;

        // 月を4区画に分け、各区画の勤務数の差を見る。
        const quarterCounts = [0, 0, 0, 0];
        workedDays.forEach((workedDay) => {
          const quarter = Math.min(
            3,
            Math.floor(((workedDay - 1) * 4) / lastDay),
          );
          quarterCounts[quarter] += 1;
        });

        const quarterSpread =
          Math.max(...quarterCounts) - Math.min(...quarterCounts);

        // 前半・後半の偏りも別で評価する。
        const firstHalfCount = workedDays.filter(
          (workedDay) => workedDay <= Math.ceil(lastDay / 2),
        ).length;
        const secondHalfCount = workedDays.length - firstHalfCount;
        const halfImbalance = Math.abs(firstHalfCount - secondHalfCount);

        // 勤務間隔が極端に空いている場合も少し不利にする。
        let maxGap = 0;
        for (let index = 1; index < workedDays.length; index += 1) {
          maxGap = Math.max(
            maxGap,
            workedDays[index] - workedDays[index - 1],
          );
        }

        const isKunimitsu =
          normalizeDriverName(driver.name) ===
          normalizeDriverName("清水 國光");

        // 清水國光さんは後半集中を強く避ける。
        // その他のドライバーにも軽く分散評価をかける。
        const weight = isKunimitsu ? 5000 : 250;

        monthlyDistributionPenalty +=
          quarterSpread * weight +
          halfImbalance * weight +
          Math.max(0, maxGap - 10) * (isKunimitsu ? 1000 : 50);
      });

      let targetMismatchCount = 0;
      allRegions.forEach((region) => {
        if (!targetPlanCompleteByRegion.get(region)) return;

        uniqueDrivers.forEach((driver) => {
          const target =
            getGenerationTargetWorkDays(region, driver.name) ?? 0;
          const actual =
            regionalWorkCounts.get(
              regionalCountKey(region, driver.name),
            ) ?? 0;
          targetMismatchCount += Math.abs(target - actual);
        });
      });

      const trialScore =
        unassignedCount * 1000000 +
        targetMismatchCount * 100000 +
        duplicateCount * 100000 +
        sevenDayStreakCount * 10000 +
        missedRequiredWorkDays * 1000000 +
        monthlyDistributionPenalty +
        workloadSpread;

      if (trialScore < bestScore) {
        bestScore = trialScore;
        bestGenerated = generated;
        bestUnassignedCount = unassignedCount;
        bestDuplicateCount = duplicateCount;
        bestSevenDayStreakCount = sevenDayStreakCount;
        bestTrial = trial + 1;
      }

      if (bestScore === 0) break;
    }

    if (!bestGenerated) {
      setAutoMessage("シフト候補を作成できませんでした。");
      return;
    }

    const selectedGenerated = bestGenerated;

    // 【絶対条件】7連勤以上の候補をそのまま画面へ反映しない。
    // 代役を探しても残った連勤は、ロックされていない1日分の配置を
    // 未配置へ戻して必ず切る。ロック済みだけで7連勤になる場合は
    // 既存のシフトを変更せず、自動作成を中止する。
    const safetyDates = Array.from({ length: lastDay }, (_, i) =>
      `${autoMonth}-${String(i + 1).padStart(2, "0")}`,
    );
    const slotsForDriverOnDate = (name: string, dateKey: string) =>
      Object.entries(selectedGenerated[dateKey] ?? {}).flatMap(([region, courses]) =>
        courses
          .filter((course) =>
            Boolean(course.driver) &&
            normalizeDriverName(course.driver) === normalizeDriverName(name),
          )
          .map((course) => ({ course, region })),
      );
    let forcedUnassignedForStreak = 0;
    for (const driver of uniqueDrivers) {
      let streakDates: string[] = [];
      const dates = previousAndCurrentDates(safetyDates);
      for (const dateKey of dates) {
        const worked = previousSixDates.includes(dateKey)
          ? workedInPreviousMonth(driver.name, dateKey)
          : nextSixDates.includes(dateKey) ? workedInNextMonth(driver.name, dateKey)
          : slotsForDriverOnDate(driver.name, dateKey).length > 0;
        if (!worked) {
          streakDates = [];
          continue;
        }
        streakDates.push(dateKey);
        if (streakDates.length < 7) continue;
        streakDates = streakDates.slice(-7);
        if (!streakDates.some((key) => mutableDateSet.has(key))) continue;

        // 直近7日のうち、当該ドライバーの全枠が解除可能な日を選ぶ。
        // 同日に複数コースへ入っていても、1日分をまとめて解除する。
        const breakDate = [...streakDates].reverse().find((dayKey) =>
          mutableDateSet.has(dayKey) &&
          slotsForDriverOnDate(driver.name, dayKey).length > 0 &&
          slotsForDriverOnDate(driver.name, dayKey).every(({ course }) => !course.isLocked),
        );
        if (!breakDate) {
          setAutoMessage(
            `自動作成を中止しました。${driver.name}さんの${streakDates[0]}〜${dateKey}に` +
            `変更できない配置（公開済み・期間外・ロック済み）を含む7連勤があります。対象期間と配置を確認してください。` +
            `既存シフトは変更していません。`,
          );
          return;
        }
        for (const { course } of slotsForDriverOnDate(driver.name, breakDate)) {
          course.driver = "";
          course.status = "未配車";
          course.memo = "7連勤禁止：安全優先で未配置";
          forcedUnassignedForStreak += 1;
        }
        // 解除日より後に連続していた日だけを引き継ぐ。
        streakDates = streakDates.slice(streakDates.indexOf(breakDate) + 1);
      }
    }
    // 最終防御：想定外の連勤が残った場合も適用しない。
    for (const driver of uniqueDrivers) {
      let streak = 0;
      const dates = previousAndCurrentDates(safetyDates);
      for (const dateKey of dates) {
        const worked = previousSixDates.includes(dateKey)
          ? workedInPreviousMonth(driver.name, dateKey)
          : nextSixDates.includes(dateKey) ? workedInNextMonth(driver.name, dateKey)
          : slotsForDriverOnDate(driver.name, dateKey).length > 0;
        streak = worked ? streak + 1 : 0;
        if (streak >= 7 && dates.slice(dates.indexOf(dateKey) - 6, dates.indexOf(dateKey) + 1).some((key) => mutableDateSet.has(key))) {
          setAutoMessage(`自動作成を中止しました。${driver.name}さんの7連勤が解消できません。既存シフトは変更していません。`);
          return;
        }
      }
    }
    bestSevenDayStreakCount = 0;
    bestUnassignedCount = mutableDates.map((date) => selectedGenerated[date] ?? {}).reduce(
      (total, dayShifts) => total + Object.values(dayShifts).flat()
        .filter((course) => !course.driver && !isNonOperatingCourse(course)).length,
      0,
    );
    // 指定された未公開日だけを反映する。期間外の下書き・公開日・他月に触れない。
    const patch: ShiftsByDate = Object.fromEntries(mutableDates
      .map((date) => [date, selectedGenerated[date]]));
    setShiftsByDate((previous) => ({ ...previous, ...patch }));
    setSelectedDate(mutableDates[0]);
    setSelectedWeek(Math.floor((Number(mutableDates[0].slice(-2)) - 1) / 7));

    const warnings: string[] = [];
    if (bestUnassignedCount > 0)
      warnings.push(`未配置が${bestUnassignedCount}件`);
    if (forcedUnassignedForStreak > 0)
      warnings.push(`7連勤禁止のため${forcedUnassignedForStreak}枠を未配置に変更`);
    if (bestDuplicateCount > 0)
      warnings.push(`同日重複が${bestDuplicateCount}件`);
    if (bestSevenDayStreakCount > 0)
      warnings.push(`7連勤以上が${bestSevenDayStreakCount}件`);

    const selectedTargetShortages: string[] = [];
    allRegions.forEach((region) => {
      uniqueDrivers.forEach((driver) => {
        if (!hasGenerationTargetWorkDays(region, driver.name)) return;
        const target = getGenerationTargetWorkDays(region, driver.name);
        let actual = 0;
        for (let day = 1; day <= lastDay; day += 1) {
          const dateKey = `${autoMonth}-${String(day).padStart(2, "0")}`;
          if (
            (selectedGenerated[dateKey]?.[region] ?? []).some(
              (course) =>
                course.driver &&
                normalizeDriverName(course.driver) ===
                  normalizeDriverName(driver.name),
            )
          )
            actual += 1;
        }
        if (actual < target) {
          selectedTargetShortages.push(
            `${driver.name}（${region}${actual}/${target}日）`,
          );
        }
      });
    });
    const allMonthHasShifts = monthDatesForGeneration.every((date) =>
      mutableDateSet.has(date) || Object.values(fixedDays[date] ?? {}).some((courses) => courses.length > 0));
    if (selectedTargetShortages.length > 0 && allMonthHasShifts) {
      warnings.push(
        `301未達：${selectedTargetShortages.slice(0, 5).join("、")}${
          selectedTargetShortages.length > 5 ? "ほか" : ""
        }`,
      );
    }

    const supportSummary = autoSupportMoves.length
      ? ` 自動応援：${autoSupportMoves
          .map(
            (move) =>
              `${move.driverName}→${move.region}${move.addedDays}日`,
          )
          .join("、")}。`
      : "";

    const summary = `${start}〜${end}：未公開${mutableDates.length}日を自動作成しました。${skippedPublished ? `公開済み${skippedPublished}日は除外しました。` : ""}期間外は変更していません。`;
    setAutoMessage(summary +
      (warnings.length === 0
        ? `候補${bestTrial}を採用。未配置なし。`
        : `候補${bestTrial}を採用。${warnings.join("、")}があります。`) +
      (!allMonthHasShifts ? "月間301目標は残りの期間を作成するときにも使用します。" : "") +
      supportSummary + " 確認後に下書き保存・公開してください。");
  };
  const changeCourseDriver = (courseId: number, driverName: string) => {
    const selectedDriver = standbyDrivers.find(
      (driver) =>
        driver.name === driverName &&
        driver.area.replace("営業所", "") === activeTab,
    );
    if (selectedDriver && !employedDuring(selectedDriver, selectedDate, selectedDate)) {
      alert("この日は在籍期間外です。");
      return;
    }
    setCoursesByRegion((previous) => ({
      ...previous,
      [activeTab]: previous[activeTab].map((course) =>
        course.id === courseId
          ? {
            
              ...course,
              driver: driverName === NON_OPERATING_VALUE ? "" : driverName,
              status: driverName === NON_OPERATING_VALUE ? "休み" : driverName ? "配車済" : "未配車",
              memo: driverName === NON_OPERATING_VALUE ? "非稼働" : driverName ? "手動変更" : "",
              isLocked: driverName === NON_OPERATING_VALUE ? true : course.isLocked,
            }
          : course,
      ),
    }));
  };
const changeMonthlyCourseDriver = async (
  dateKey: string,
  region: Region,
  courseId: number,
  driverName: string,
) => {
  const isNonOperating = driverName === NON_OPERATING_VALUE;
  const assignedDriverName = isNonOperating ? "" : driverName;
  let previousSafetyForManual: Awaited<ReturnType<typeof fetchPreviousMonthSafety>> | null = null;
  if (assignedDriverName) {
    try {
      previousSafetyForManual = await fetchPreviousMonthSafety(autoMonth);
    } catch (error) {
      window.alert(`前月末の連勤確認ができないため変更を中止しました：${error instanceof Error ? error.message : String(error)}`);
      return;
    }
  }
  const selectedDriver = standbyDrivers.find(
    (driver) =>
      normalizeDriverName(driver.name) === normalizeDriverName(assignedDriverName) &&
      driver.area.replace("営業所", "") === region,
  );
  if (selectedDriver && !employedDuring(selectedDriver, dateKey, dateKey)) {
    alert("この日は在籍期間外です。");
    return;
  }
  const targetCourse = (
  shiftsByDate[dateKey]?.[region] ?? []
).find((course) => course.id === courseId);

if (
  assignedDriverName &&
  targetCourse &&
  selectedDriver &&
  !(
    dailyCourseOverrides[dateKey]?.[region]?.some(
      (name) => sameCourseName(name, targetCourse.course),
    ) &&
    !courseSettings.some(
      (setting) =>
        setting.region === region &&
        sameCourseName(setting.name, targetCourse.course),
    )
  ) &&
  !canDriverDriveCourse(selectedDriver, region, targetCourse.course)
) {  window.alert(
    `${driverName}さんは${region}の${targetCourse.course}を担当可能コースに登録していません。`,
  );
  return;
}
if (assignedDriverName) {
  const {
    data: manualDayOffRows,
    error: manualDayOffError,
  } = await supabase
    .from("shift_day_off_requests")
    .select("driver_name,requested_date")
    .eq("target_month", autoMonth)
    .eq("requested_date", dateKey);

  if (manualDayOffError) {
    window.alert(
      `希望休を確認できなかったため変更を中止しました：${manualDayOffError.message}`,
    );
    return;
  }

  const isRequestedDayOff = (manualDayOffRows ?? []).some(
    (row) =>
      String(row.driver_name).replace(/[\s　]/g, "") ===
      driverName.replace(/[\s　]/g, ""),
  );

  if (isRequestedDayOff) {
    window.alert(
      `${driverName}さんは${dateKey}を希望休に登録しています。`,
    );
    return;
  }
}
if (assignedDriverName) {
  const duplicateAssignment = Object.entries(
    shiftsByDate[dateKey] ?? {},
  ).some(([assignedRegion, courses]) =>
    courses.some(
      (course) =>
course.driver.replace(/[\s　]/g, "") ===
  driverName.replace(/[\s　]/g, "") &&        !(
          assignedRegion === region &&
          course.id === courseId
        ),
    ),
  );

  if (duplicateAssignment) {
    window.alert(
      `${driverName}さんは${dateKey}にすでに別のコースへ配置されています。`,
    );
    return;
  }
}
if (assignedDriverName) {
  const normalizedDriverName = driverName.replace(/[\s　]/g, "");
  const workedDates = new Set<string>();

  Object.entries(shiftsByDate).forEach(
    ([workDate, regions]) => {
      if (!workDate.startsWith(`${autoMonth}-`)) return;

      const alreadyWorked = Object.values(regions)
        .flat()
        .some(
          (course) =>
            course.driver.replace(/[\s　]/g, "") ===
            normalizedDriverName,
        );

      if (alreadyWorked) {
        workedDates.add(workDate);
      }
    },
  );

  workedDates.add(dateKey);
  // 前月の直近6勤務を判定対象に含める。
  Object.entries(previousSafetyForManual?.worked ?? {}).forEach(([date, names]) => {
    if (names.includes(normalizedDriverName)) workedDates.add(date);
  });

  const [year, month] = autoMonth.split("-").map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  let consecutiveDates: string[] = [];
  let createsSevenDayStreak = false;

  const previousSix = Array.from({ length: 6 }, (_, index) =>
    formatDateKey(new Date(year, month - 1, index - 5)),
  );
  const datesToCheck = [
    ...previousSix,
    ...Array.from({ length: lastDay }, (_, index) =>
      `${autoMonth}-${String(index + 1).padStart(2, "0")}`),
  ];
  for (const workDate of datesToCheck) {
    if (workedDates.has(workDate)) {
      consecutiveDates.push(workDate);

      if (
        consecutiveDates.length >= 7 &&
        consecutiveDates.includes(dateKey)
      ) {
        createsSevenDayStreak = true;
        break;
      }
    } else {
      consecutiveDates = [];
    }
  }

  if (createsSevenDayStreak) {
    window.alert(
      `${driverName}さんはこの変更で7連勤以上になります。`,
    );
    return;
  }
}
  setShiftsByDate((previous) => ({
    ...previous,
    [dateKey]: {
      ...previous[dateKey],
      [region]: (previous[dateKey]?.[region] ?? []).map((course) =>
        course.id === courseId
          ? {
              ...course,
              driver: assignedDriverName,
              status: isNonOperating ? "休み" : assignedDriverName ? "配車済" : "未配車",
              memo: isNonOperating ? "非稼働" : assignedDriverName ? "手動変更" : "",
              isLocked: true,
            }
          : course,
      ),
    },
  }));
};
const driverWorkedOnDate = (
  driverName: string,
  dateKey: string,
) =>
  Object.values(shiftsByDate[dateKey] ?? {})
    .flat()
    .some(
      (course) =>
        course.driver.replace(/[\s　]/g, "") ===
        driverName.replace(/[\s　]/g, ""),
    );

// 今月稼働は全営業所の実配置を合算する。
// 保存データの営業所キーが「伊勢」でも「伊勢営業所」でも拾えるよう、
// キーを normalizeRegion() してから集計する。
// 各営業所内では同じ日に複数コースへ入っていても1日として数える。
const getMonthlyWorkBreakdown = (driverName: string) => {
  const normalizedDriverName = normalizeDriverName(driverName);
  const workedDatesByRegion: Record<Region, Set<string>> = Object.fromEntries(
    allRegions.map((region) => [region, new Set<string>()]),
  );

  Object.entries(shiftsByDate).forEach(([dateKey, regionShifts]) => {
    if (!dateKey.startsWith(`${autoMonth}-`)) return;

    Object.entries(regionShifts ?? {}).forEach(([rawRegion, courses]) => {
      const region = normalizeRegion(rawRegion);
      if (!region) return;

      const workedInRegion = (courses ?? []).some(
        (course) =>
          Boolean(course.driver) &&
          normalizeDriverName(course.driver) === normalizedDriverName,
      );

      if (workedInRegion) (workedDatesByRegion[region] ??= new Set<string>()).add(dateKey);
    });
  });

  const counts: Record<string, number> = Object.fromEntries(
    Object.entries(workedDatesByRegion).map(([region, dates]) => [region, dates.size]),
  );
  return { ...counts, total: new Set(
    Object.values(workedDatesByRegion).flatMap((dates) => Array.from(dates)),
  ).size };
};

const getMonthlyWorkCount = (driverName: string) =>
  getMonthlyWorkBreakdown(driverName).total;

// 今月稼働の表示用。
// 1営業所だけのドライバーは「24日」のように合計だけ表示。
// 複数営業所に登録されているドライバーだけ
// 「24日（松阪20・伊勢4）」のように登録営業所別の内訳を表示する。
const getMonthlyWorkDisplayParts = (driverName: string) => {
  const work = getMonthlyWorkBreakdown(driverName);
  const driver = getUniqueDrivers().find(
    (item) => normalizeDriverName(item.name) === normalizeDriverName(driverName),
  );

  if (!driver) {
    return { total: `${work.total}日`, breakdown: "" };
  }

  const officeTabs = getDriverOfficeTabs(driver);
  if (officeTabs.length <= 1) {
    return { total: `${work.total}日`, breakdown: "" };
  }

  return {
    total: `${work.total}日`,
    breakdown: officeTabs
      .map((region) => `${region}${(work as Record<string, number>)[region] ?? 0}`)
      .join("・"),
  };
};

const formatMonthlyWorkDisplay = (driverName: string) => {
  const display = getMonthlyWorkDisplayParts(driverName);
  return display.breakdown
    ? `${display.total}（${display.breakdown}）`
    : display.total;
};

const getConsecutiveWorkCount = (
  driverName: string,
  dateKey: string,
) => {
  let count = 0;
  const currentDate = new Date(`${dateKey}T00:00:00`);

  for (let index = 0; index < 31; index += 1) {
    const currentDateKey = formatDateKey(currentDate);

    if (!driverWorkedOnDate(driverName, currentDateKey)) {
      break;
    }

    count += 1;
    currentDate.setDate(currentDate.getDate() - 1);
  }

  return count;
};
// 月間表の日付列は shiftsByDate にデータがある日だけではなく、
// 選択中の月の日付を1日〜月末まで必ず作る。
// これで15〜21日など、まだシフトデータが無い週でも日付列が消えない。
const [monthlyYear, monthlyMonth] = autoMonth.split("-").map(Number);
const daysInSelectedMonth =
  monthlyYear && monthlyMonth
    ? new Date(monthlyYear, monthlyMonth, 0).getDate()
    : 0;

const monthlyDateKeys = Array.from(
  { length: daysInSelectedMonth },
  (_, index) =>
    `${autoMonth}-${String(index + 1).padStart(2, "0")}`,
);
const weekLabels = [
  "1〜7日",
  "8〜14日",
  "15〜21日",
  "22〜28日",
  "29〜31日",
];

const displayedDateKeys = monthlyDateKeys.slice(
  selectedWeek * 7,
  selectedWeek * 7 + 7,
);
// 月間シフト表の行は「登録されている基本コース」を固定表示する。
// AB/BC/CDなどの結合コースは別行として増やさず、その日のセル側で扱う。
// これで A〜H + 追加コース（例: 高町）のシンプルな表を維持する。
const monthlyCourseNames = uniqueCourseNames([
  ...courseSettings
    .filter((setting) => setting.region === monthlyRegion)
    .map((setting) => setting.name),

  ...monthlyDateKeys.flatMap(
    (date) => dailyCourseOverrides[date]?.[monthlyRegion] ?? []
  ),
  ...monthlyDateKeys.flatMap(
    (date) => (shiftsByDate[date]?.[monthlyRegion] ?? [])
      .map((course) => course.course)
      .filter((name) => !["AB", "BC", "CD", "神久・朝熊", "御薗・高向"].includes(normalizeCourseName(name)))
  ),
]);
  const signIn = async () => {
    setCloudBusy(true);
    setCloudMessage("");
    const { error } = await supabase.auth.signInWithPassword({
      email: authEmail,
      password: authPassword,
    });
    setCloudBusy(false);
    setCloudMessage(
      error
        ? `ログインできません：${error.message}`
        : "管理者としてログインしました。",
    );
    if (!error) setAuthPassword("");
  };

  const canonicalMonthKey = (value: string) => {
    const match = String(value ?? "").trim().match(/^(\d{4})-(\d{1,2})$/);
    if (!match) return String(value ?? "").trim();
    return `${match[1]}-${match[2].padStart(2, "0")}`;
  };

  const loadCloudMonth = async (targetMonth: string = autoMonth) => {
    if (!session) return setCloudMessage("先に管理者ログインしてください。");
    setCloudBusy(true);
    setCloudMessage("");
    setPublicationRefresh((value) => value + 1);
    const cloudMonthKey = canonicalMonthKey(targetMonth);

    // 共有画面と同じ公開済み月を最優先で読む
    const { data: publishedMonth, error: publishedMonthError } = await supabase
      .from("shift_months")
      .select("id,status")
      .eq("month_key", cloudMonthKey)
      .eq("status", "published")
      .limit(1)
      .maybeSingle();

    if (publishedMonthError) {
      setCloudBusy(false);
      setCloudMessage(`読込エラー：${publishedMonthError.message}`);
      return;
    }

    let monthRow = publishedMonth;

    // 公開済みが無い月だけ下書きを読む
    if (!monthRow) {
      const { data: draftRows, error: draftError } = await supabase
        .from("shift_months")
        .select("id,status")
        .eq("month_key", cloudMonthKey)
        .eq("status", "draft")
        .limit(1);

      if (draftError) {
        setCloudBusy(false);
        setCloudMessage(`読込エラー：${draftError.message}`);
        return;
      }
      monthRow = draftRows?.[0] ?? null;
    }

    if (!monthRow) {
      setAutoMonth(cloudMonthKey);
      setSelectedDate(`${cloudMonthKey}-01`);
      setSelectedWeek(0);
      setCloudBusy(false);

      setCloudMessage(`${cloudMonthKey}のクラウドデータはまだありません。`);
      return;
    }

    const [
      { data: assignments, error: assignmentError },
      { data: conditions, error: conditionError },
    ] = await Promise.all([
      supabase
        .from("shift_assignments")
        .select("work_date,area,course,driver_name,status,memo,is_locked")
        .eq("shift_month_id", monthRow.id)
        .order("work_date")
        .range(0, 4999),
      supabase
        .from("shift_conditions")
        .select("driver_name,condition_text")
        .eq("shift_month_id", monthRow.id),
    ]);

    if (assignmentError || conditionError) {
      setCloudBusy(false);
      setCloudMessage(
        `読込エラー：${assignmentError?.message ?? conditionError?.message}`,
      );
      return;
    }

    // 0件データで現在の管理画面を消さない
    if ((assignments ?? []).length === 0) {
      setCloudBusy(false);
      setAutoMonth(cloudMonthKey);
      setSelectedDate(`${cloudMonthKey}-01`);
      setSelectedWeek(0);

      setCloudMessage(
        `${cloudMonthKey}のクラウド月は見つかりましたが、配置データが0件です。現在の画面は保持しました。`,
      );
      return;
    }

    const loaded: ShiftsByDate = {};
    (assignments ?? []).forEach((row, index) => {
      const date = String(row.work_date).slice(0, 10);
      const rawArea = String(row.area ?? "").replace("営業所", "");
      if (!rawArea) return;
      const region = rawArea as Region;

      if (!loaded[date]) loaded[date] = emptyOfficeCourses(allRegions);
      loaded[date][region] ??= [];

      const nextCourse: Course = {
        ...createCourse(Date.now() + index, String(row.course ?? "")),
        driver: row.driver_name ?? "",
        status: row.status as CourseStatus,
        memo: row.memo ?? "",
        isLocked: Boolean(row.is_locked),
      };

      const existing = loaded[date][region].findIndex((item) =>
        sameCourseName(item.course, nextCourse.course),
      );
      if (existing >= 0) loaded[date][region][existing] = nextCourse;
      else loaded[date][region].push(nextCourse);
    });

    const loadedConditions: RequestedDaysOff = {};
    (conditions ?? []).forEach((row) => {
      loadedConditions[row.driver_name] = row.condition_text;
    });

    const loadedOverrides: DailyCourseOverrides = {};
    Object.entries(loaded).forEach(([date, regions]) => {
      (Object.keys(regions) as Region[]).forEach((region) => {
        const actualNames = regions[region].map((course) => course.course);
        const presetNames = getCourseNamesForDate(date, region, coursePreset);
        if (actualNames.join("|") !== presetNames.join("|")) {
          loadedOverrides[date] = {
            ...(loadedOverrides[date] ?? {}),
            [region]: actualNames,
          };
        }
      });
    });

    // 選択月だけクラウドを正として完全置換。他の月は残す。
    setShiftsByDate((previous) => {
      const otherMonths = Object.fromEntries(
        Object.entries(previous).filter(([date]) => !date.startsWith(`${cloudMonthKey}-`)),
      ) as ShiftsByDate;
      return { ...otherMonths, ...loaded };
    });

    setDailyCourseOverrides((previous) => {
      const otherMonths = Object.fromEntries(
        Object.entries(previous).filter(([date]) => !date.startsWith(`${cloudMonthKey}-`)),
      ) as DailyCourseOverrides;
      return { ...otherMonths, ...loadedOverrides };
    });

    setAutoMonth(cloudMonthKey);
    setSelectedWeek(0);
    setRequestedDaysOff((previous) => ({ ...previous, ...loadedConditions }));

    setSelectedDate(`${cloudMonthKey}-01`);
    setCloudBusy(false);
    setCloudMessage(
      `${cloudMonthKey}をクラウドから読み込みました（${assignments?.length ?? 0}件）。`,
    );
  };

  const searchSavedMonth = async () => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(searchMonth)) {
      setMonthSearchMessage("確認したい年月を選んでください。");
      return;
    }
    setMonthSearchMessage("");
    const hasLocalMonth = Object.keys(shiftsByDate).some((date) => date.startsWith(`${searchMonth}-`));
    if (hasLocalMonth) {
      setAutoMonth(searchMonth);
      setSelectedDate(`${searchMonth}-01`);
      setSelectedWeek(0);

      setMonthSearchMessage(`${searchMonth}の端末保存シフトを表示しています。公開状態はクラウド読込で確認できます。`);
      return;
    }
    if (!session) {
      setMonthSearchMessage("この端末に保存がありません。管理者ログイン後に検索してください。");
      return;
    }
    await loadCloudMonth(searchMonth);
  };

  const finalChecks = useMemo(() => {
    const issues: string[] = [];
    const [checkYear, checkMonth] = autoMonth.split("-").map(Number);
    const checkDaysInMonth =
      checkYear && checkMonth ? new Date(checkYear, checkMonth, 0).getDate() : 0;
    const monthDates = Array.from(
      { length: checkDaysInMonth },
      (_, index) => `${autoMonth}-${String(index + 1).padStart(2, "0")}`,
    );
    const workedDates = new Map<string, Set<string>>();
    if (!previousMonthSafety || previousMonthSafety.month !== autoMonth) {
      issues.push("前月末6日間の勤務を確認中です。確認完了後に公開してください。");
    } else {
      Object.entries(previousMonthSafety.worked).forEach(([date, names]) => {
        names.forEach((name) => {
          const dates = workedDates.get(name) ?? new Set<string>();
          dates.add(date);
          workedDates.set(name, dates);
        });
      });
    }

    const findActualCourse = (
      dayCourses: Course[],
      requiredCourseName: string,
      region: Region,
    ) => {
      const exact = dayCourses.find((course) =>
        sameCourseName(course.course, requiredCourseName),
      );
      if (exact) return exact;

      const required = normalizeCourseName(requiredCourseName);
      if (region === "松阪") {
        const baseForMerged: Record<string, string> = {
          AB: "A",
          BC: "B",
          CD: "C",
        };
        const base = baseForMerged[required];
        if (base) {
          return dayCourses.find(
            (course) => normalizeCourseName(course.course) === base,
          );
        }
      }
      if (region === "伊勢") {
        if (required === "神久・朝熊") {
          return dayCourses.find(
            (course) => normalizeCourseName(course.course) === "神久",
          );
        }
        if (required === "御薗・高向") {
          return dayCourses.find(
            (course) => normalizeCourseName(course.course) === "御薗",
          );
        }
      }
      return undefined;
    };

    monthDates.forEach((date) => {
      const dayShift = shiftsByDate[date];
      const seen = new Map<string, string>();

      allRegions.forEach((region) => {
        const dayCourses = dayShift?.[region] ?? [];
        const requiredCourseNames = requiredCoursesForSavedDay(
          date, region, coursePreset,
          dailyCourseOverrides[date]?.[region], dayCourses,
        );

        requiredCourseNames.forEach((requiredCourseName) => {
          const course = findActualCourse(dayCourses, requiredCourseName, region);
          if (course && isNonOperatingCourse(course)) return;
          if (!course || !course.driver || course.status === "未配車") {
            issues.push(
              `${date} ${region} ${requiredCourseName}：未配置${
                course?.memo ? `（${course.memo}）` : ""
              }`,
            );
            return;
          }

          const driverKey = normalizeDriverName(course.driver);
          const previous = seen.get(driverKey);
          if (previous) {
            issues.push(
              `${date} ${course.driver}：重複配置（${previous}／${region} ${requiredCourseName}）`,
            );
          } else {
            seen.set(driverKey, `${region} ${requiredCourseName}`);
          }

          const dates = workedDates.get(driverKey) ?? new Set<string>();
          dates.add(date);
          workedDates.set(driverKey, dates);
        });
      });
    });

    workedDates.forEach((dates, driverKey) => {
      let streak = 0;
      const previousSix = Array.from({ length: 6 }, (_, index) =>
        formatDateKey(new Date(checkYear, checkMonth - 1, index - 5)),
      );
      [...previousSix, ...monthDates].forEach((date) => {
        streak = dates.has(date) ? streak + 1 : 0;
        if (streak >= 7) {
          const displayName =
            getUniqueDrivers().find(
              (driver) => normalizeDriverName(driver.name) === driverKey,
            )?.name ?? driverKey;
          issues.push(`${date} ${displayName}：7連勤`);
        }
      });
    });

    return issues;
  }, [
    autoMonth,
    coursePreset,
    dailyCourseOverrides,
    shiftsByDate,
    standbyDrivers,
    previousMonthSafety,
  ]);

  // 選択期間外の未配置で1週間分の公開が止まらないようにする。
  const rangeChecks = finalChecks.filter((issue) => {
    const date = issue.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    return !date || (date >= publishStart && date <= publishEnd);
  });
  // 選択期間外で既に公開された配置は、下書きではなく公開時点の配置を使って7連勤も確認。
  if (validPublicationRange && publicationReady && previousMonthSafety?.month === autoMonth) {
    const combined = new Map<string, Set<string>>();
    const addWorked = (date: string, names: string[]) => names.forEach((name) => {
      if (!name) return;
      const key = normalizeDriverName(name);
      const dates = combined.get(key) ?? new Set<string>();
      dates.add(date);
      combined.set(key, dates);
    });
    Object.entries(previousMonthSafety.worked).forEach(([date, names]) => addWorked(date, names));
    publicationDates.forEach((date) => {
      if (date >= publishStart && date <= publishEnd) {
        addWorked(date, Object.values(shiftsByDate[date] ?? {}).flat().filter((course) => Boolean(course.driver)).map((course) => course.driver));
      } else {
        const day = publicDays.find((item) => item.work_date === date);
        if (day) addWorked(date, day.assignments.map((row) => row.driver_name ?? ""));
      }
    });
    const dates = [...Object.keys(previousMonthSafety.worked).sort(), ...publicationDates];
    combined.forEach((worked, name) => {
      let streak = 0;
      dates.forEach((date, index) => {
        streak = worked.has(date) ? streak + 1 : 0;
        if (streak >= 7 && dates.slice(index - 6, index + 1).some((d) => d >= publishStart && d <= publishEnd)) {
          const issue = `${date} ${name}：公開済み配置と合わせて7連勤以上`;
          if (!rangeChecks.some((existing) => existing.startsWith(date) && normalizeDriverName(existing).includes(name) && existing.includes("7連勤"))) rangeChecks.push(issue);
        }
      });
    });
  }

  const saveCloudMonth = async (publish: boolean) => {
    if (!session) return setCloudMessage("先に管理者ログインしてください。");
    if (!validPublicationMonth || !publicationReady) return setCloudMessage("対象月と公開状況を確認してください。");
    if (publish && (!validPublicationRange || rangeChecks.length > 0)) {
      return setCloudMessage("公開期間と公開前チェックを確認してください。");
    }
    if (publish && !window.confirm(`${publishStart} ～ ${publishEnd} のシフトを公開しますか？\n指定期間以外の公開済みシフトはそのまま残ります。`)) return;
    const cloudMonthKey = canonicalMonthKey(autoMonth);
    const rows = Object.keys(shiftsByDate)
      .filter((date) => date.startsWith(`${cloudMonthKey}-`))
      .flatMap((date) => Object.entries(shiftsByDate[date]).flatMap(([region, courses]) =>
        courses.map((course) => ({
          work_date: date, area: region, course: course.course, driver_name: course.driver,
          status: course.status, memo: course.memo, is_locked: course.isLocked,
        })),
      ));
    if (rows.length === 0) return setCloudMessage("保存対象のシフトがありません。対象月を確認してください。");
    const conditionRows = Object.entries(requestedDaysOff).filter(([, value]) => value.trim())
      .map(([driverName, value]) => ({ driver_name: driverName, condition_text: value }));
    setCloudBusy(true);
    setCloudMessage("");
    try {
      const { data: monthId, error } = await supabase.rpc("fleet_save_shift_period", {
        p_month: cloudMonthKey, p_assignments: rows, p_conditions: conditionRows,
        p_start: publish ? publishStart : null, p_end: publish ? publishEnd : null,
      });
      if (error || !monthId) throw new Error(error?.message ?? "月データを保存できませんでした。");
      await supabase.from("shift_history").insert({ shift_month_id: monthId,
        action: publish ? "published" : "saved_draft", changed_by: session.user.id });
      setPublication(null);
      setPublicationRefresh((value) => value + 1);
      setCloudMessage(publish
        ? `${publishStart} ～ ${publishEnd} を公開しました。以前の公開分はそのまま残ります。`
        : `${cloudMonthKey}を下書き保存しました。公開済みシフトは変更していません。`);
    } catch (error) {
      setCloudMessage(`保存エラー：${error instanceof Error ? error.message : "保存できませんでした"}`);
    } finally { setCloudBusy(false); }
  };

  const withdrawPublication = async () => {
    if (!session || !publicationReady || !validPublicationRange) return;
    if (!window.confirm(`${publishStart} ～ ${publishEnd} の公開を停止しますか？\n管理画面のシフトは削除されません。`)) return;
    setCloudBusy(true);
    setCloudMessage("");
    try {
      const { error } = await supabase.rpc("fleet_withdraw_shift_period", {
        p_month: autoMonth, p_start: publishStart, p_end: publishEnd,
      });
      if (error) throw new Error(error.message);
      setPublication(null);
      setPublicationRefresh((value) => value + 1);
      setCloudMessage(`${publishStart} ～ ${publishEnd} の公開を停止しました。`);
    } catch (error) {
      setCloudMessage(`公開停止エラー：${error instanceof Error ? error.message : "更新できませんでした"}`);
    } finally { setCloudBusy(false); }
  };

  const toggleCourseLock = (courseId: number) => {
    setCoursesByRegion((previous) => ({
      ...previous,
      [activeTab]: previous[activeTab].map((course) =>
        course.id === courseId
          ? { ...course, isLocked: !course.isLocked }
          : course,
      ),
    }));
  };

  // 月間出勤日数も301入力欄と同じ営業所対象者で集計する。
  // メイン営業所が松阪でも、伊勢の対象として登録されている
  // 横溝・楠滝などの実配置日数を伊勢側で正しく表示する。
  const monthlyDriverSummary = driversForTargetRegion(activeTab)
    .map((driver) => ({
      name: driver.name,
      workDays: getMonthlyWorkCount(driver.name),
      workDisplay: formatMonthlyWorkDisplay(driver.name),
      workDisplayParts: getMonthlyWorkDisplayParts(driver.name),
    }))
    .sort(
      (a, b) =>
        b.workDays - a.workDays || a.name.localeCompare(b.name, "ja"),
    );

  // 月全体の営業所バランス診断。
  // 301の合計日数は変えず、「メイン営業所を最大限優先」したまま、
  // 未配置を解消するために必要な最小限だけサブ営業所へ振り替える。
  const officeBalanceAdvice = (() => {
    type BalanceRow = {
      name: string;
      mainRegion: Region;
      before: Record<Region, number>;
      recommended: Record<Region, number>;
      moved: string[];
      reserve: boolean;
    };

    const regions: Region[] = allRegions;
    const normalize = (value: string) => value.replace(/[\s　]/g, "");

    const rows = new Map<string, BalanceRow>();

    getUniqueDrivers().forEach((driver: DriverItem) => {
      const rawMain = driver.mainArea ?? driver.area.replace("営業所", "");
      const mainRegion: Region = normalizeRegion(rawMain) ?? allRegions[0] ?? "松阪";

      const before: Record<Region, number> = Object.fromEntries(
        regions.map((region) => [region, getTargetWorkDays(autoMonth, region, driver.name) ?? 0]),
      );

      rows.set(normalize(driver.name), {
        name: driver.name,
        mainRegion,
        before: { ...before },
        recommended: { ...before },
        moved: [],
        reserve:
          normalize(driver.name) === normalize("清水 國光") ||
          driver.assignmentMode === "自動除外",
      });
    });

    const unresolved: string[] = [];

    finalChecks
      .filter((issue) => issue.includes("未配置"))
      .forEach((issue) => {
        const match = issue.match(
          /^(\d{4}-\d{2}-\d{2})\s+(\S+)\s+(.+?)：(.*未配置.*)$/,
        );
        if (!match) return;

        const dateKey = match[1];
        const targetRegion = match[2] as Region;
        const courseName = match[3];

        const candidates = getUniqueDrivers()
          .filter((driver) => {
            const row = rows.get(normalize(driver.name));
            if (!row) return false;

            // メイン営業所からサブ営業所へ必要最小限だけ動かす。
            if (row.mainRegion === targetRegion) return false;
            if (row.recommended[row.mainRegion] <= 0) return false;

            if (!getDriverOfficeTabs(driver).includes(targetRegion))
              return false;
            if (!canDriverHandleCourse(driver, targetRegion, courseName))
              return false;
            if (!fixedCourseMatches(driver.fixedCourse, courseName))
              return false;

            const requested = dayOffRequestRows.some(
              (request) =>
                normalize(request.driver_name) === normalize(driver.name) &&
                request.requested_date === dateKey,
            );
            if (requested) return false;

            return true;
          })
          .sort((a, b) => {
            const aRow = rows.get(normalize(a.name))!;
            const bRow = rows.get(normalize(b.name))!;

            // 清水國光・自動除外は最後の最後。
            if (aRow.reserve !== bRow.reserve)
              return aRow.reserve ? 1 : -1;

            // 既にサブ営業所へ多く出している人より、
            // まだメイン中心で組めている人を優先。
            const aSub = regions
              .filter((region) => region !== aRow.mainRegion)
              .reduce((sum, region) => sum + aRow.recommended[region], 0);
            const bSub = regions
              .filter((region) => region !== bRow.mainRegion)
              .reduce((sum, region) => sum + bRow.recommended[region], 0);

            return (
              aSub - bSub ||
              bRow.recommended[bRow.mainRegion] -
                aRow.recommended[aRow.mainRegion] ||
              a.name.localeCompare(b.name, "ja")
            );
          });

        const selected = candidates[0];
        if (!selected) {
          unresolved.push(`${dateKey} ${targetRegion} ${courseName}`);
          return;
        }

        const row = rows.get(normalize(selected.name))!;
        row.recommended[row.mainRegion] -= 1;
        row.recommended[targetRegion] += 1;
        row.moved.push(
          `${row.mainRegion}→${targetRegion} 1日（${dateKey.slice(5).replace("-", "/")} ${courseName}対策）`,
        );
      });

    const changed = Array.from(rows.values())
      .filter((row) =>
        regions.some(
          (region) => row.before[region] !== row.recommended[region],
        ),
      )
      .sort((a, b) => {
        if (a.reserve !== b.reserve) return a.reserve ? 1 : -1;
        return a.name.localeCompare(b.name, "ja");
      });

    return { changed, unresolved };
  })();

  const dayOffRequestSummary = monthlyDriverSummary
    .map((driver) => {
      const normalizedName = driver.name.replace(/[\s　]/g, "");
      const dates = dayOffRequestRows
        .filter(
          (row) =>
            row.driver_name.replace(/[\s　]/g, "") === normalizedName,
        )
        .map((row) => row.requested_date)
        .sort();

      return { name: driver.name, dates };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));
  const [driverCalendarSearch, setDriverCalendarSearch] = useState("");
  const [monthlyDriverSearch, setMonthlyDriverSearch] = useState("");
  const normalizedMonthlySearch = normalizeDriverName(monthlyDriverSearch).toLowerCase();

  const calendarDrivers = driversForTargetRegion(activeTab)
  .filter((driver) =>
    driver.name
      .replace(/\s/g, "")
      .includes(driverCalendarSearch.replace(/\s/g, "").trim())
  )
  .map((driver) => {
    const entries: {
      date: string;
      office: string;
      course: string;
    }[] = [];

    Object.entries(shiftsByDate).forEach(([date, offices]) => {
      if (!date.startsWith(`${autoMonth}-`)) return;

      Object.entries(offices).forEach(([office, courses]) => {
        courses.forEach((course) => {
          if (
            course.driver.replace(/\s/g, "") ===
            driver.name.replace(/\s/g, "")
          ) {
            entries.push({
              date,
              office,
              course: course.course,
            });
          }
        });
      });
    });

    entries.sort((a, b) => a.date.localeCompare(b.date));

    return {
      name: driver.name,
      mainOffice: activeTab,
      entries,
    };
  });
  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_#111827,_#030712_70%)] text-slate-100">
      <div className="flex min-h-screen flex-col lg:flex-row">
        <section className="flex-1 p-3 sm:p-4 lg:p-5 xl:p-6">
          <div className="rounded-[28px] border border-white/10 bg-slate-950/80 p-4 shadow-[0_20px_60px_rgba(0,0,0,0.35)] sm:p-5">
            <div className="flex flex-col gap-3 border-b border-white/10 pb-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-sm font-medium text-sky-300">
                  Operations Planning
                </p>
                <h2 className="mt-1 text-2xl font-semibold text-white">
                  シフト管理
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(event) => setSelectedDate(event.target.value)}
                  className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-slate-200"
                />
                <div className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-slate-300">
                  {today}
                </div>
                <button
                  type="button"
                  onClick={() => applyCoursePreset("normal")}
                  className={`rounded-xl border px-3.5 py-2 text-sm font-semibold transition ${
                    coursePreset === "normal"
                      ? "border-sky-400 bg-sky-500/20 text-sky-200"
                      : "border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"
                  }`}
                >
                  通常版
                </button>
                <button
                  type="button"
                  onClick={() => applyCoursePreset("weekday")}
                  className={`rounded-xl border px-3.5 py-2 text-sm font-semibold transition ${
                    coursePreset === "weekday"
                      ? "border-amber-400 bg-amber-400/20 text-amber-200"
                      : "border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"
                  }`}
                >
                  曜日版
                </button>
                <button
                  type="button"
                  onClick={openCourseChange}
                  className="rounded-xl bg-sky-500 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-sky-400"
                >
                  コース変更
                </button>

                <Link
                  href="/shift/share"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-xl border border-sky-400 px-3.5 py-2 text-sm font-semibold text-sky-300 transition hover:bg-sky-400/10"
                >
                  🔗 ドライバー共有画面 ↗
                </Link>
              </div>
            </div>

            {courseChangeOpen && (
              <div className="mt-4 rounded-2xl border border-sky-400/30 bg-slate-900/90 p-4">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="font-bold text-white">
                      {selectedDate}・{activeTab}の必要コース
                    </h3>
                    <p className="text-sm text-slate-400">
                      この日だけ変更され、翌月には引き継がれません。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCourseChangeOpen(false)}
                    className="self-start rounded-lg border border-white/15 px-3 py-1.5 text-sm text-slate-300"
                  >
                    閉じる
                  </button>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
  <input
    type="text"
    value={temporaryCourseName}
    onChange={(e) => setTemporaryCourseName(e.target.value)}
    placeholder="例：臨時A"
    className="rounded-lg border border-white/20 bg-slate-800 px-3 py-2 text-sm text-white"
  />

  <button
    type="button"
    onClick={() => {
      const name = temporaryCourseName.trim();

      if (!name) {
        setAutoMessage("臨時コース名を入力してください。");
        return;
      }

      setCourseChangeSelection((previous) =>
        previous.includes(name) ? previous : [...previous, name]
      );

      setTemporaryCourseName("");
    }}
    className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-bold text-white"
  >
    ＋ 臨時コース追加
  </button>
</div>
                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {Array.from(
 　　　　　　　　　 new Set([...selectableCourseNames, ...courseChangeSelection])
　　　　　　　　　　).map((name) => {
                    const selected = courseChangeSelection.includes(name);
                    return (
                      <label
                        key={name}
                        className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold ${
                          selected
                            ? "border-sky-400 bg-sky-500/20 text-sky-200"
                            : "border-white/10 bg-white/5 text-slate-300"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() =>
                            setCourseChangeSelection((previous) =>
                              previous.includes(name)
                                ? previous.filter((item) => item !== name)
                                : [...previous, name],
                            )
                          }
                          className="h-4 w-4"
                        />
                        {name}
                      </label>
                    );
                  })}
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={applyDailyCourseChange}
                    className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950"
                  >
                    この日のコースを確定
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCourseChangeSelection(
                        getCourseNamesForDate(
                          selectedDate,
                          activeTab,
                          coursePreset,
                        ),
                      );
                    }}
                    className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-slate-300"
                  >
                    基本設定に戻す
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 rounded-2xl border border-sky-400/20 bg-sky-400/5 p-4">
              {session ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-emerald-500/15 px-3 py-2 text-sm font-semibold text-emerald-300">
                    管理者ログイン中
                  </span>
                  <span
                    className={`rounded-full px-3 py-2 text-sm font-semibold ${publicationReady && publicDays.length ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-200"}`}
                  >
                    {!publicationReady ? "公開状況確認中" : publicDays.length === publicationMonthDays ? "全日公開済み" : publicDays.length ? `${publicDays.length}/${publicationMonthDays}日 公開済み` : "未公開"}
                  </span>
                  <button
                    type="button"
                    disabled={cloudBusy}
                    onClick={() => void loadCloudMonth()}
                    className="rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-sm font-semibold hover:bg-white/10 disabled:opacity-50"
                  >
                    クラウドから読込
                  </button>
                  <button
                    type="button"
                    disabled={cloudBusy || !publicationReady}
                    onClick={() => saveCloudMonth(false)}
                    className="rounded-xl bg-slate-600 px-3.5 py-2 text-sm font-semibold hover:bg-slate-500 disabled:opacity-50"
                  >
                    下書き保存
                  </button>
                  <button
                    type="button"
                    onClick={() => supabase.auth.signOut()}
                    className="rounded-xl border border-rose-400/30 px-3.5 py-2 text-sm font-semibold text-rose-200"
                  >
                    ログアウト
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="text-sm text-slate-300">
                    管理者メール
                    <input
                      type="email"
                      value={authEmail}
                      onChange={(event) => setAuthEmail(event.target.value)}
                      className="mt-1 block rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-white"
                    />
                  </label>
                  <label className="text-sm text-slate-300">
                    パスワード
                    <input
                      type="password"
                      value={authPassword}
                      onChange={(event) => setAuthPassword(event.target.value)}
                      className="mt-1 block rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-white"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={cloudBusy || !authEmail || !authPassword}
                    onClick={signIn}
                    className="rounded-xl bg-sky-500 px-4 py-2.5 font-semibold text-white disabled:opacity-50"
                  >
                    管理者ログイン
                  </button>
                </div>
              )}
              {session && (
                <div className="mt-4 rounded-xl border border-white/15 bg-slate-900/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold text-white">📅 シフト公開期間（{autoMonth}）</h3>
                    <button type="button" disabled={cloudBusy} onClick={() => setPublicationRefresh((value) => value + 1)} className="rounded-lg border border-white/20 px-3 py-2 text-xs text-slate-200">公開状況を再読込</button>
                  </div>
                  {publicationError && <p className="mt-2 text-sm text-rose-200">{publicationError}</p>}
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <label className="text-sm text-slate-300">開始日<input type="date" disabled={cloudBusy} min={publicationDates[0]} max={publicationDates[publicationDates.length - 1]} value={publishStart} onChange={(event) => choosePublicationRange(event.target.value, publishEnd)} className="mt-1 block rounded-lg border border-white/20 bg-slate-800 px-3 py-2 text-white" /></label>
                    <label className="text-sm text-slate-300">終了日<input type="date" disabled={cloudBusy} min={publicationDates[0]} max={publicationDates[publicationDates.length - 1]} value={publishEnd} onChange={(event) => choosePublicationRange(publishStart, event.target.value)} className="mt-1 block rounded-lg border border-white/20 bg-slate-800 px-3 py-2 text-white" /></label>
                    <button type="button" disabled={cloudBusy || !publicationReady || publicDays.length === publicationMonthDays} onClick={selectNextWeek} className="rounded-lg border border-sky-400/40 px-3 py-2 text-sm font-semibold text-sky-200 disabled:opacity-40">次の7日間</button>
                    <button type="button" disabled={cloudBusy || !validPublicationMonth} onClick={() => choosePublicationRange(publicationDates[0], publicationDates[publicationDates.length - 1])} className="rounded-lg border border-sky-400/40 px-3 py-2 text-sm font-semibold text-sky-200 disabled:opacity-40">月全体</button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5" aria-label="各日の公開状況">
                    {publicationDates.map((date) => <span key={date} title={`${date} ${publicationReady ? publicDateSet.has(date) ? "公開済み" : "未公開" : "確認中"}`} className={`rounded-md border px-2 py-1 text-xs font-semibold ${publicationReady && publicDateSet.has(date) ? "border-emerald-400/40 bg-emerald-500/20 text-emerald-200" : "border-white/10 bg-slate-800 text-slate-400"} ${validPublicationRange && date >= publishStart && date <= publishEnd ? "ring-1 ring-sky-400" : ""}`}>{Number(date.slice(-2))}日</span>)}
                  </div>
                  <p className="mt-2 text-xs text-slate-300">緑：公開済み　灰色：未公開　青枠：選択期間。下書き保存では公開済みの配置は変わりません。</p>
                  {!validPublicationRange && <p className="mt-2 text-sm text-rose-200">対象月内で、開始日から終了日までを指定してください。</p>}
                  {validPublicationRange && rangeChecks.length > 0 && <details className="mt-3 text-sm text-rose-200"><summary className="cursor-pointer font-bold">選択期間の公開前チェック：{rangeChecks.length}件</summary><ul className="mt-2 max-h-40 list-disc overflow-y-auto pl-5">{rangeChecks.map((issue, index) => <li key={`${issue}-${index}`}>{issue}</li>)}</ul></details>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={cloudBusy || !publicationReady || !validPublicationRange || rangeChecks.length > 0} onClick={() => void saveCloudMonth(true)} className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-40">選択期間を確定・公開</button>
                    <button type="button" disabled={cloudBusy || !publicationReady || !validPublicationRange || !publicDays.some((day) => day.work_date >= publishStart && day.work_date <= publishEnd)} onClick={() => void withdrawPublication()} className="rounded-xl border border-rose-400/40 px-4 py-2 text-sm font-bold text-rose-200 disabled:opacity-40">選択期間の公開停止</button>
                  </div>
                </div>
              )}
              {cloudMessage && (
                <p className="mt-3 text-sm font-semibold text-sky-200">
                  {cloudMessage}
                </p>
              )}
            </div>

            <details
              className={`mt-4 rounded-2xl border p-4 ${finalChecks.length ? "border-rose-400/30 bg-rose-500/10" : "border-emerald-400/30 bg-emerald-500/10"}`}
            >
              <summary className="cursor-pointer font-semibold text-white">
                {finalChecks.length
                  ? `⚠️ 月全体チェック：${finalChecks.length}件`
                  : "✅ 月全体チェック：問題なし"}
              </summary>
              {finalChecks.length > 0 && (
                <ul className="mt-3 max-h-52 list-disc overflow-y-auto pl-5 text-sm text-rose-100">
                  {finalChecks.map((issue, index) => (
                    <li key={`${issue}-${index}`} className="py-0.5">
                      {issue}
                    </li>
                  ))}
                </ul>
              )}
            </details>

            {(officeBalanceAdvice.changed.length > 0 ||
              officeBalanceAdvice.unresolved.length > 0) && (
              <div className="mt-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
                <h3 className="font-bold text-amber-200">
                  💡 松阪・伊勢 営業所バランス診断
                </h3>
                <p className="mt-1 text-xs text-slate-300">
                  301の合計日数は変えず、メイン営業所をできるだけ優先したまま、
                  未配置解消に必要な日数だけサブ営業所へ振り替える推奨案です。
                  清水國光・自動除外ドライバーは他で解消できない場合だけ候補にします。
                </p>

                {officeBalanceAdvice.changed.length > 0 && (
                  <div className="mt-3 overflow-x-auto">
                    <table className="min-w-full text-sm">
                      <thead>
                        <tr className="border-b border-white/10 text-left text-slate-300">
                          <th className="px-2 py-2">ドライバー</th>
                          <th className="px-2 py-2">メイン</th>
                          <th className="px-2 py-2">現在301</th>
                          <th className="px-2 py-2">推奨301</th>
                          <th className="px-2 py-2">変更理由</th>
                        </tr>
                      </thead>
                      <tbody>
                        {officeBalanceAdvice.changed.map((row) => (
                          <tr
                            key={row.name}
                            className="border-b border-white/5 text-slate-100"
                          >
                            <td className="px-2 py-2 font-semibold">
                              {row.name}
                            </td>
                            <td className="px-2 py-2">{row.mainRegion}</td>
                            <td className="px-2 py-2">
                              松阪{row.before["松阪"]}日 / 伊勢
                              {row.before["伊勢"]}日 / 伊賀
                              {row.before["伊賀"]}日
                            </td>
                            <td className="px-2 py-2 font-bold text-emerald-300">
                              松阪{row.recommended["松阪"]}日 / 伊勢
                              {row.recommended["伊勢"]}日 / 伊賀
                              {row.recommended["伊賀"]}日
                            </td>
                            <td className="px-2 py-2 text-amber-100">
                              {row.moved.join("、")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {officeBalanceAdvice.unresolved.length > 0 && (
                  <div className="mt-3 rounded-xl border border-rose-400/20 bg-rose-500/10 p-3 text-sm text-rose-100">
                    <p className="font-bold">
                      このバランス変更だけでは候補が見つからない未配置
                    </p>
                    <ul className="mt-1 list-disc pl-5">
                      {officeBalanceAdvice.unresolved.map((issue) => (
                        <li key={issue}>{issue}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="mt-4 grid gap-3 md:grid-cols-4">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
                <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
                  未配車件数
                </p>
                <p className="mt-2 text-2xl font-semibold text-white">
                  {summary.unassigned}
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
                <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
                  応援件数
                </p>
                <p className="mt-2 text-2xl font-semibold text-white">
                  {summary.support}
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
                <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
                  休み人数
                </p>
                <p className="mt-2 text-2xl font-semibold text-white">
                  {summary.off}
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
                <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
                  稼働人数
                </p>
                <p className="mt-2 text-2xl font-semibold text-white">
                  {summary.active}
                </p>
              </div>
            </div>

            <details className="mt-5 rounded-2xl border border-violet-400/20 bg-violet-400/5 p-4">
              <summary className="cursor-pointer text-lg font-semibold text-white">
                🛠 コース設定
              </summary>
              <p className="mt-2 text-sm text-slate-300">
                コース名・固定休・固定担当者を変更できます。設定は次回の自動作成から反映されます。
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {allRegions.map((region) => (
                  <button
                    key={region}
                    type="button"
                    onClick={() => setActiveTab(region)}
                    className={`rounded-full px-4 py-2 text-sm font-semibold ${activeTab === region ? "bg-violet-500 text-white" : "bg-white/5 text-slate-300"}`}
                  >
                    {region}
                  </button>
                ))}
              </div>
              <div className="mt-3 space-y-2">
                {courseSettings
                  .filter((setting) => setting.region === activeTab)
                  .map((setting) => (
                    <div
                      key={setting.id}
                      className="grid gap-2 rounded-xl border border-white/10 bg-white/5 p-3 lg:grid-cols-[180px_1fr_220px_70px] lg:items-center"
                    >
                      <input
                        value={setting.name}
                        onChange={(event) =>
                          updateCourseSetting(setting.id, {
                            name: event.target.value,
                          })
                        }
                        className="rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-white"
                      />
                      <div className="flex flex-wrap gap-2">
                        {WEEKDAYS.map((label, weekday) => (
                          <label
                            key={label}
                            className="flex items-center gap-1 text-xs text-slate-300"
                          >
                            <input
                              type="checkbox"
                              checked={setting.closedWeekdays.includes(weekday)}
                              onChange={(event) =>
                                updateCourseSetting(setting.id, {
                                  closedWeekdays: event.target.checked
                                    ? [...setting.closedWeekdays, weekday]
                                    : setting.closedWeekdays.filter(
                                        (day) => day !== weekday,
                                      ),
                                })
                              }
                            />
                            {label}休
                          </label>
                        ))}
                      </div>
                      <select
                        value={setting.fixedDriver}
                        onChange={(event) =>
                          updateCourseSetting(setting.id, {
                            fixedDriver: event.target.value,
                          })
                        }
                        className="rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-white"
                      >
                        <option value="">固定担当者なし</option>
                        {Array.from(
                          new Set(
                            standbyDrivers
                              .filter(
                                (driver) =>
                                  driver.area.replace("営業所", "") ===
                                  activeTab,
                              )
                              .map((driver) => driver.name),
                          ),
                        ).map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => deleteCourseSetting(setting.id)}
                        className="rounded-lg bg-rose-500/20 px-3 py-2 text-sm font-semibold text-rose-200"
                      >
                        削除
                      </button>
                    </div>
                  ))}
              </div>
              <div className="mt-3 flex gap-2">
                <input
                  value={newCourseName}
                  onChange={(event) => setNewCourseName(event.target.value)}
                  placeholder="新しいコース名"
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-white"
                />
                <button
                  type="button"
                  onClick={addCourseSetting}
                  className="rounded-lg bg-violet-500 px-4 py-2 font-semibold text-white"
                >
                  コース追加
                </button>
              </div>

              <div className="mt-6 border-t border-white/10 pt-4">
                <h3 className="font-semibold text-white">
                  ドライバーの毎週固定休
                </h3>
                <p className="mt-1 text-sm text-slate-300">
                  ここで選んだ曜日は毎月引き継がれ、希望休より先に反映されます。
                </p>
                <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                  {Array.from(
                    new Map(
                      standbyDrivers.map((driver) => [driver.name, driver]),
                    ).values(),
                  ).map((driver) => (
                    <div
                      key={driver.name}
                      className="rounded-lg bg-white/5 px-3 py-2"
                    >
                      <div className="mb-2 text-sm font-semibold">
                        {driver.name}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {WEEKDAYS.map((label, weekday) => (
                          <label
                            key={label}
                            className="flex cursor-pointer items-center gap-1 text-xs text-slate-300"
                          >
                            <input
                              type="checkbox"
                              checked={(
                                fixedDaysOff[driver.name] ?? []
                              ).includes(weekday)}
                              onChange={(event) => {
                                const current = fixedDaysOff[driver.name] ?? [];
                                setFixedDaysOff((previous) => ({
                                  ...previous,
                                  [driver.name]: event.target.checked
                                    ? [...current, weekday]
                                    : current.filter((day) => day !== weekday),
                                }));
                              }}
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={saveMasterSettings}
                className="mt-4 w-full rounded-xl bg-violet-500 px-4 py-2.5 font-semibold text-white hover:bg-violet-400"
              >
                コース・固定休をクラウド保存
              </button>
              {cloudMessage && (
                <p className="mt-3 rounded-xl border border-violet-400/20 bg-violet-400/10 px-4 py-3 text-sm text-violet-100">
                  {cloudMessage}
                </p>
              )}
            </details>

            <details className="mt-5 rounded-2xl border border-emerald-400/20 bg-emerald-400/5 p-4">
              <summary className="cursor-pointer text-lg font-semibold text-white">
                👤 ドライバー担当可能コース
              </summary>
                <p className="mt-2 text-xs text-slate-400">
                  設定画面で保存した担当可能コースを表示しています。変更は「設定」から行ってください。
                </p>
              <p className="mt-2 text-sm text-slate-300">
                メイン営業所を先頭に表示します。サブ営業所はドライバー登録で設定した営業所だけ表示されます。
              </p>
              <div className="mt-4 space-y-4">
                {getUniqueDrivers().map((driver) => {
                  const officeTabs = getDriverOfficeTabs(driver);
                  const mainRegion =
                    (driver.mainArea as Region | undefined) ?? officeTabs[0];
                  const selectedOffice =
                    driverCourseOffice[driver.name] ?? mainRegion;
                  if (!selectedOffice) return null;
                  const supported = getSupportedCoursesForRegion(
                    driver,
                    selectedOffice,
                  );
                  const names = Array.from(
                    new Set([
                      ...(NORMAL_COURSE_NAMES[selectedOffice] ?? []),
                      ...courseSettings
                        .filter((setting) => setting.region === selectedOffice)
                        .map((setting) => setting.name),
                    ]),
                  );

                  return (
                    <div
                      key={driver.name}
                      className="rounded-2xl border border-white/10 bg-slate-900/70 p-4"
                    >
                      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                        <div>
                          <div className="font-bold text-white">{driver.name}</div>
                          <div className="mt-1 text-xs text-slate-400">
                            メイン営業所：{mainRegion ?? "未設定"}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {officeTabs.map((region) => {
                            const isMain = region === mainRegion;
                            const selected = region === selectedOffice;
                            return (
                              <button
                                key={region}
                                type="button"
                                onClick={() =>
                                  setDriverCourseOffice((previous) => ({
                                    ...previous,
                                    [driver.name]: region,
                                  }))
                                }
                                className={`rounded-xl border px-3 py-2 text-sm font-semibold ${
                                  selected
                                    ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                                    : "border-white/15 bg-white/5 text-slate-300"
                                }`}
                              >
                                {region}
                                {isMain ? "（メイン）" : "（サブ）"}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="mt-4">
                        <div className="mb-2 text-sm font-semibold text-slate-200">
                          {selectedOffice}の担当可能コース
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {names.map((courseName) => {
                            const selected = supported.includes(courseName);
                            return (
                              <button
                                key={courseName}
                                type="button"
                                disabled title="担当可能コースの変更は設定画面から行います"
                                className={`rounded-lg border px-3 py-2 text-sm font-bold ${
                                  selected
                                    ? "border-emerald-400 bg-emerald-500 text-white"
                                    : "border-white/20 bg-white/5 text-slate-300"
                                }`}
                              >
                                {courseName.replace(/コース$/, "")}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </details>

            <details className="mt-5 rounded-2xl border border-sky-400/20 bg-sky-400/5 p-4">
              <summary className="cursor-pointer text-lg font-semibold text-white">
                ⚙️ シフトを自動作成（月全体・期間指定）
              </summary>
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className="text-sm text-slate-300">
                  対象月
                  <input
                    type="month"
                    value={autoMonth}
                    disabled={cloudBusy || generationBusy}
                    onChange={(event) => setAutoMonth(event.target.value)}
                    className="mt-1 block rounded-lg border border-white/10 bg-slate-800 px-3 py-2 text-white"
                  />
                </label>
                <button
                  type="button"
                  disabled={cloudBusy || generationBusy || !validPublicationMonth}
                  onClick={() => void generateMonthlyShifts(false)}
                  className="rounded-xl bg-emerald-500 px-4 py-2.5 font-semibold text-white hover:bg-emerald-400 disabled:opacity-40"
                >
                  1か月分を自動作成
                </button>
              </div>
              <div className="mt-4 rounded-xl border border-sky-400/20 bg-slate-900/40 p-4">
                <div className="font-semibold text-sky-200">期間指定で自動作成</div>
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <label className="text-sm text-slate-300">開始日
                    <input type="date" min={publicationDates[0]} max={publicationDates[publicationDates.length - 1]}
                      disabled={cloudBusy || generationBusy} value={publishStart}
                      onChange={(event) => choosePublicationRange(event.target.value, publishEnd)}
                      className="mt-1 block rounded-lg border border-white/20 bg-slate-800 px-3 py-2 text-white" />
                  </label>
                  <label className="text-sm text-slate-300">終了日
                    <input type="date" min={publicationDates[0]} max={publicationDates[publicationDates.length - 1]}
                      disabled={cloudBusy || generationBusy} value={publishEnd}
                      onChange={(event) => choosePublicationRange(publishStart, event.target.value)}
                      className="mt-1 block rounded-lg border border-white/20 bg-slate-800 px-3 py-2 text-white" />
                  </label>
                  <button type="button" disabled={cloudBusy || !publicationReady || publicationDates.every((date) => publicDateSet.has(date))}
                    onClick={selectNextWeek}
                    className="rounded-xl border border-sky-400/40 px-3 py-2.5 font-semibold text-sky-200 disabled:opacity-40">次の7日間</button>
                  <button type="button" disabled={cloudBusy || generationBusy || !validPublicationRange}
                    onClick={() => void generateMonthlyShifts(true)}
                    className="rounded-xl bg-sky-600 px-4 py-2.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-40">
                    {generationBusy ? "作成中…" : "選択期間だけ自動作成"}
                  </button>
                </div>
                <p className="mt-3 text-xs text-slate-400">公開期間と日付選択を共通化しています。期間外・公開済みの日は変更しません。作成した配置は下書きです。</p>
              </div>

              <div className="mt-5 rounded-2xl border border-amber-400/30 bg-amber-400/5 p-4">
                {(() => {
                  const required = getMonthlyRequiredCourseCount(activeTab);
                  const targetDrivers = driversForTargetRegion(activeTab);
                  const assigned = targetDrivers.reduce(
                    (sum, driver) =>
                      sum +
                      (getTargetWorkDays(
                        autoMonth,
                        activeTab,
                        driver.name,
                      ) ?? 0),
                    0,
                  );
                  const remaining = required - assigned;

                  return (
                    <>
                      <div className="flex flex-wrap items-end justify-between gap-3">
                        <div>
                          <div className="text-sm font-semibold text-amber-200">
                            🎯 月間必要コース数（{activeTab}・{autoMonth}）
                          </div>
                          <div className="mt-1 text-4xl font-black text-white">
                            残り{" "}
                            <span
                              className={
                                remaining === 0
                                  ? "text-emerald-300"
                                  : remaining < 0
                                    ? "text-rose-300"
                                    : "text-amber-300"
                              }
                            >
                              {Math.abs(remaining)}
                            </span>
                            <span className="ml-2 text-lg font-bold text-slate-300">
                              {remaining < 0 ? "コース超過" : "コース"}
                            </span>
                          </div>
                        </div>
                        <div className="text-right text-sm text-slate-300">
                          <div>必要 {required}コース</div>
                          <div>指定済み {assigned}日</div>
                        </div>
                      </div>

                      <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full bg-amber-400 transition-all"
                          style={{
                            width: `${Math.min(
                              100,
                              required > 0 ? (assigned / required) * 100 : 0,
                            )}%`,
                          }}
                        />
                      </div>

                      <div className="mt-4 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                        {targetDrivers.map((driver) => {
                          const key = targetKey(
                            autoMonth,
                            activeTab,
                            driver.name,
                          );
                          const value = targetWorkDays[key] ?? "";

                          return (
                            <label
                              key={driver.name}
                              className="grid grid-cols-[1fr_90px] items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-sm"
                            >
                              <span>{driver.name}</span>
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={31}
                                  value={value}
                                  onChange={(event) => {
                                    const raw = event.target.value;
                                    setTargetWorkDays((previous) => ({
                                      ...previous,
                                      [key]:
                                        raw === ""
                                          ? ""
                                          : Math.max(
                                              0,
                                              Math.min(
                                                31,
                                                Number(raw) || 0,
                                              ),
                                            ),
                                    }));
                                  }}
                                  placeholder="25"
                                  className="w-full rounded-md border border-white/10 bg-slate-800 px-2 py-1.5 text-center font-bold text-white"
                                />
                                <span className="text-slate-400">日</span>
                              </div>
                            </label>
                          );
                        })}
                      </div>

                      <div
                        className={`mt-4 rounded-lg px-3 py-2 text-sm font-bold ${
                          remaining === 0
                            ? "bg-emerald-500/15 text-emerald-200"
                            : remaining < 0
                              ? "bg-rose-500/15 text-rose-200"
                              : "bg-amber-500/10 text-amber-100"
                        }`}
                      >
                        {remaining === 0
                          ? "✅ 必要コース数ぴったりです。この日数を目標に月全体へ分散して自動作成します。"
                          : remaining > 0
                            ? `あと${remaining}日分を各ドライバーへ振り分けてください。`
                            : `${Math.abs(remaining)}日分オーバーしています。`}
                      </div>
                    </>
                  );
                })()}
              </div>

              <p className="mt-4 text-sm text-slate-300">
               月間の休日日数など、日付を指定しない条件を入力します。希望する具体的な日付はドライバー用ページから登録してください。
              </p>
              <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                {Array.from(
                  new Map(
                    standbyDrivers.map((driver) => [driver.name, driver]),
                  ).values(),
                ).map((driver) => (
                  <label
                    key={driver.name}
                    className="grid grid-cols-[1fr_130px] items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-sm"
                  >
                    <span>{driver.name}</span>
                    <input
                      value={requestedDaysOff[driver.name] ?? ""}
                      onChange={(event) =>
                        setRequestedDaysOff((previous) => ({
                          ...previous,
                          [driver.name]: event.target.value,
                        }))
                      }
                      placeholder="例：月8日休み"
                      className="rounded-md border border-white/10 bg-slate-800 px-2 py-1.5 text-white"
                    />
                  </label>
                ))}
              </div>
              {autoMessage && (
                <p className="mt-4 rounded-lg bg-white/10 px-3 py-2 text-sm font-semibold text-sky-200">
                  {autoMessage}
                </p>
              )}
            </details>

            <div className="mt-5 flex flex-wrap gap-2">
              {allRegions.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
                    activeTab === tab
                      ? "bg-sky-500 text-white"
                      : "bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

<details className="mt-4 rounded-2xl border border-white/10 bg-slate-900/50 p-4">
  <summary className="cursor-pointer text-base font-semibold text-white">
    📅 ドライバー個人別カレンダー
  </summary>

  <div className="mt-4 space-y-4">
    <input
      type="text"
      placeholder="ドライバー名で検索"
      value={driverCalendarSearch}
      onChange={(event) =>
        setDriverCalendarSearch(event.target.value)
      }
      className="w-full rounded-xl border border-white/20 bg-slate-800 px-4 py-3 text-white placeholder:text-slate-400"
    />

    {calendarDrivers.map((driver) => (
      <DriverCalendar
        key={driver.name}
        driverName={driver.name}
        mainOffice={driver.mainOffice}
        month={autoMonth}
        entries={driver.entries}
      />
    ))}

    {calendarDrivers.length === 0 && (
      <p className="text-sm text-slate-400">
        該当するドライバーがいません。
      </p>
    )}
  </div>
</details>

            <details className="mt-4 rounded-2xl border border-cyan-400/20 bg-cyan-400/5 p-4">
             
              <summary className="cursor-pointer text-base font-semibold text-white">
                📅 月間出勤日数（{activeTab}・{autoMonth}）
              </summary>
              <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {monthlyDriverSummary.map((driver) => (
                  <div
                    key={driver.name}
                    className="rounded-xl border border-white/10 bg-slate-900/80 px-4 py-3"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="min-w-0 whitespace-nowrap font-medium text-slate-200">
                        {driver.name}
                      </span>
                      <span className="shrink-0 text-lg font-bold text-cyan-300">
                        {driver.workDisplayParts.total}
                      </span>
                    </div>
                    {driver.workDisplayParts.breakdown && (
                      <div className="mt-1 text-right text-sm font-semibold text-cyan-300/80">
                        {driver.workDisplayParts.breakdown}
                      </div>
                    )}
                  </div>
                ))}
                {monthlyDriverSummary.length === 0 && (
                  <p className="text-sm text-slate-400">
                    対象ドライバーがいません。
                  </p>
                )}
              </div>
            </details>

            <details className="mt-4 rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4">
              <summary className="cursor-pointer text-base font-semibold text-white">
                🗓️ ドライバー希望休一覧（{activeTab}・{dayOffListMonth}）
              </summary>
              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-slate-400">
                  ドライバー本人が登録した希望休です。
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="day-off-list-month"
                    className="text-sm font-semibold text-amber-100"
                  >
                    確認する月
                  </label>
                  <input
                    id="day-off-list-month"
                    type="month"
                    value={dayOffListMonth}
                    onChange={(event) => setDayOffListMonth(event.target.value)}
                    className="rounded-lg border border-amber-300/30 bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white [color-scheme:dark]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDayOffRequestRefreshKey((previous) => previous + 1)
                    }
                    className="rounded-lg border border-amber-300/30 bg-amber-300/10 px-3 py-1.5 text-sm font-semibold text-amber-200"
                  >
                    最新に更新
                  </button>
                </div>
              </div>
              {dayOffRequestMessage && (
                <p className="mt-3 text-sm text-amber-200">
                  {dayOffRequestMessage}
                </p>
              )}
              <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                {dayOffRequestSummary.map((driver) => (
                  <div
                    key={driver.name}
                    className="rounded-xl border border-white/10 bg-slate-900/80 px-4 py-3"
                  >
                    <p className="font-semibold text-slate-200">
                      {driver.name}
                    </p>
                    <p
                      className={`mt-1 text-sm ${
                        driver.dates.length
                          ? "font-semibold text-amber-300"
                          : "text-slate-500"
                      }`}
                    >
                      {driver.dates.length
                        ? driver.dates
                            .map(
                              (date) =>
                                `${Number(date.slice(8, 10))}日`,
                            )
                            .join("・")
                        : "登録なし"}
                    </p>
                  </div>
                ))}
              </div>
            </details>

            <div className="mt-4 overflow-x-auto rounded-2xl border border-white/10 bg-slate-900/70 p-2">
              <table className="min-w-full text-left text-sm">
<thead>
  <tr className="border-b border-white/10 text-slate-400">
    <th className="px-3 py-3 text-left font-semibold">
      コース
    </th>
    <th className="px-3 py-3 text-left font-semibold">
      担当ドライバー
    </th>
    <th className="px-3 py-3 text-center font-semibold">
      今月稼働
    </th>
    <th className="px-3 py-3 text-center font-semibold">
      連勤数
    </th>
    <th className="px-3 py-3 text-center font-semibold">
      配置方法
    </th>
    <th className="px-3 py-3 text-center font-semibold">
      固定
    </th>
  </tr>
</thead>
                <tbody>
                  {coursesByRegion[activeTab].map((course) => (
                    <tr
                      key={course.id}
                      className="border-b border-white/5 text-slate-200 last:border-b-0"
                    >
                      <td className="px-2 py-2 font-medium">{course.course}</td>
                      <td className="px-2 py-2">
                        <select
                          value={courseSelectValue(course)}
                          onChange={(event) =>
                            changeCourseDriver(course.id, event.target.value)
                          }
                          className="min-w-36 rounded-lg border border-white/10 bg-slate-800 px-2 py-1.5 text-slate-100"
                        >
                          <option value="">未割当</option>
                          <option value={NON_OPERATING_VALUE}>非稼働</option>
                          {course.driver && (
                            <option value={course.driver}>
                              {course.driver}
                            </option>
                          )}
                          {availableDrivers
                            .filter(
                              (driver) =>
                                driver.area.replace("営業所", "") === activeTab,
                            )
                            .map((driver) => (
                              <option key={driver.id} value={driver.name}>
                                {driver.name}
                              </option>
                            ))}
                        </select>
                      </td>
<td className="px-3 py-3 text-center font-bold text-cyan-300">
  {course.driver ? formatMonthlyWorkDisplay(course.driver) : "―"}
</td>

<td className="px-3 py-3 text-center">
  {course.driver
    ? `${getConsecutiveWorkCount(
        course.driver,
        selectedDate,
      )}連勤`
    : "―"}
</td>

<td className="px-3 py-3 text-center">
  <span
    className={`rounded-full px-3 py-1 text-xs font-bold ${
      course.memo === "手動変更"
        ? "bg-amber-500/20 text-amber-300"
        : "bg-blue-500/20 text-blue-300"
    }`}
  >
    {isNonOperatingCourse(course) ? "非稼働" : course.memo === "手動変更" ? "手動" : "自動"}
  </span>
</td>
                      <td className="px-2 py-2">
                        <button
                          type="button"
                          onClick={() => toggleCourseLock(course.id)}
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${course.isLocked ? "bg-amber-400 text-slate-950" : "border border-white/15 bg-white/5 text-slate-300"}`}
                        >
                          {course.isLocked ? "🔒 固定中" : "🔓 固定"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="mt-8 rounded-2xl border border-white/10 bg-slate-950/40 p-4">
  <div className="mb-4">
    <h2 className="text-xl font-bold text-white">
      {autoMonth} 月間シフト表
    </h2>
    <p className="mt-1 text-sm text-slate-400">
      ドライバー名を選択すると、その日のシフトを手動変更できます。
    </p>
    <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void searchSavedMonth(); }}>
      <label className="text-sm text-slate-300">
        確認する年月
        <input type="month" required value={searchMonth} disabled={cloudBusy}
          onChange={(event) => setSearchMonth(event.target.value)}
          className="ml-2 rounded-lg border border-white/20 bg-slate-800 px-3 py-2 text-white" />
      </label>
      <button type="submit" disabled={cloudBusy} className="rounded-lg bg-blue-600 px-4 py-2 font-bold text-white disabled:opacity-50">
        {cloudBusy ? "読込中…" : "検索"}
      </button>
    </form>
    <p role="status" className="mt-2 text-sm text-sky-200">{monthSearchMessage || cloudMessage}</p>
    {!Object.keys(shiftsByDate).some((date) => date.startsWith(`${autoMonth}-`)) && (
      <p className="mt-2 text-sm text-amber-200">{autoMonth}の保存済みシフトはありません。</p>
    )}
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <label htmlFor="monthly-driver-search" className="text-sm font-semibold text-slate-300">名前検索</label>
      <input
        id="monthly-driver-search"
        type="search"
        value={monthlyDriverSearch}
        onChange={(event) => setMonthlyDriverSearch(event.target.value)}
        placeholder="名前を入力すると配置が金色に光ります"
        className="w-full max-w-sm rounded-lg border border-amber-400/40 bg-slate-800 px-3 py-2 text-white placeholder:text-slate-400"
      />
      {normalizedMonthlySearch && <span className="text-sm text-amber-300">全営業所の対象者を強調中</span>}
    </div>
    <div className="mt-4 flex flex-wrap items-center gap-2" aria-label="月間シフト表の営業所切替">
      <span className="mr-1 text-sm font-semibold text-slate-300">営業所</span>
      {allRegions.map((region) => (
        <button
          key={region}
          type="button"
          onClick={() => setMonthlyRegion(region)}
          aria-pressed={monthlyRegion === region}
          className={`rounded-lg px-5 py-2 text-sm font-bold ${
            monthlyRegion === region
              ? "bg-blue-600 text-white"
              : "border border-white/10 bg-slate-900 text-slate-300 hover:bg-slate-800"
          }`}
        >
          {region}
        </button>
      ))}
    </div>
    <div className="mt-4 flex flex-wrap gap-2">
  {weekLabels.map((label, index) => (
    <button
      key={label}
      type="button"
      onClick={() => setSelectedWeek(index)}
      className={`rounded-lg px-4 py-2 text-sm font-bold ${
        selectedWeek === index
          ? "bg-blue-600 text-white"
          : "border border-white/10 bg-slate-900 text-slate-300 hover:bg-slate-800"
      }`}
    >
      {label}
    </button>
  ))}
</div>
  </div>

  {monthlyDateKeys.length === 0 ? (
    <p className="text-slate-400">
      先に「1か月分を自動作成」を押してください。
    </p>
  ) : (
    <div className="overflow-x-auto">
      <table className="min-w-max border-collapse text-sm">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 border border-white/10 bg-slate-900 px-3 py-2 text-left text-white">
              コース
            </th>

            {displayedDateKeys.map((dateKey) => (
              <th
                key={dateKey}
                className="border border-white/10 bg-slate-900 px-3 py-2 text-center text-white"
              >
{new Date(`${dateKey}T00:00:00`).getDate()}日
（
{new Date(`${dateKey}T00:00:00`).toLocaleDateString(
  "ja-JP",
  { weekday: "short" },
)}
）              </th>
            ))}
          </tr>
        </thead>

        <tbody>
          {monthlyCourseNames.map((courseName) => (
            <tr key={courseName}>
              <td className="sticky left-0 z-10 border border-white/10 bg-slate-900 px-3 py-2 font-bold text-white">
                {normalizeCourseName(courseName)}
              </td>

              {displayedDateKeys.map((dateKey) => {
const effectiveCourseNames = resolveCourseNamesForDate(
  dateKey,
  monthlyRegion,
  coursePreset,
  dailyCourseOverrides[dateKey]?.[monthlyRegion],
  courseSettings,
);                const baseName = normalizeCourseName(courseName);
                const dayCourses = shiftsByDate[dateKey]?.[monthlyRegion] ?? [];

                // 通常は同じ基本コースを表示。
                // 結合コースは別行を作らず、先頭側の基本行に表示する。
                // 例: AB→A行、BC→B行、CD→C行、神久・朝熊→神久行。
                const mergedCourseForBase = dayCourses.find((item) => {
                  const mergedName = normalizeCourseName(item.course);
                  if (sameCourseName(item.course, courseName)) return true;

                  if (monthlyRegion === "松阪") {
                    if (baseName === "A" && mergedName === "AB") return true;
                    if (baseName === "B" && mergedName === "BC") return true;
                    if (baseName === "C" && mergedName === "CD") return true;
                  }

                  if (monthlyRegion === "伊勢") {
                    if (baseName === "神久" && mergedName === "神久・朝熊")
                      return true;
                    if (baseName === "御薗" && mergedName === "御薗・高向")
                      return true;
                  }

                  return false;
                });

                const course =
  mergedCourseForBase ??
  (
    effectiveCourseNames.some((name) =>
      sameCourseName(name, courseName)
    )
      ? createCourse(
          Date.parse(dateKey) + monthlyCourseNames.indexOf(courseName),
          courseName
        )
      : null
  );

                const matchesSearch = Boolean(
                  normalizedMonthlySearch && course?.driver &&
                  normalizeDriverName(course.driver).toLowerCase().includes(normalizedMonthlySearch)
                );
                // 検索欄とは完全に独立して「未割当」を常時シルバー発光。
                // 実在するコースで、選択値が空（未割当）の場合だけ対象。
                // 非稼働は専用の選択値なので対象外。担当者を選べば即座に消える。
                const isUnassigned = Boolean(
                  course && courseSelectValue(course) === "" &&
                  !isNonOperatingCourse(course)
                );
                return (
                  <td
                    key={`${dateKey}-${courseName}`}
                    className={`border p-2 ${matchesSearch ? "border-amber-300 bg-amber-400/25 shadow-[inset_0_0_24px_rgba(251,191,36,0.6)]" : isUnassigned ? "border-slate-200 bg-slate-200/20 shadow-[inset_0_0_24px_rgba(226,232,240,0.5),0_0_14px_rgba(203,213,225,0.5)]" : "border-white/10"}`}
                  >
                    {course ? (
                      <div>
                      {!sameCourseName(course.course, courseName) && (
                        <div className="mb-1 text-xs text-cyan-300">{course.course}</div>
                      )}
                      <select
                        value={courseSelectValue(course)}
                        onChange={(event) =>
                          changeMonthlyCourseDriver(
                            dateKey,
                            monthlyRegion,
                            course.id,
                            event.target.value,
                          )
                        }
                        className={`w-32 rounded-lg border px-2 py-1.5 ${matchesSearch ? "border-amber-300 bg-amber-400 font-bold text-slate-950 shadow-[0_0_14px_rgba(251,191,36,0.9)]" : isUnassigned ? "border-slate-200 bg-gradient-to-b from-slate-200 via-slate-300 to-slate-400 font-bold text-slate-950 shadow-[0_0_14px_rgba(226,232,240,0.8)]" : "border-white/10 bg-slate-800 text-slate-100"}`}
                      >
                        <option value="">未割当</option>
                          <option value={NON_OPERATING_VALUE}>非稼働</option>

                        {course.driver && (
                          <option value={course.driver}>
                            {course.driver}
                          </option>
                        )}

                        {standbyDrivers
                          .filter((driver) => employedDuring(driver, dateKey, dateKey))
                          .filter(
                            (driver) =>
                              driver.area.replace("営業所", "") ===
                              monthlyRegion,
                          )
                          .map((driver) => (
                            <option
                              key={driver.id}
                              value={driver.name}
                            >
                              {driver.name}
                            </option>
                          ))}
                      </select>
                      </div>
                    ) : (
                      <span className="text-slate-600">―</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )}
</div>
        </section>
      </div>
    </main>
  );
}
