"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase as maybeSupabase } from "./supabase";

const supabase = maybeSupabase!;
export const CONTRACT_TABLE = "fleet_driver_contract_conditions";

export type ContractDriver = {
  id: string | number;
  name: string;
  office?: string;
  startDate?: string;
  retirementDate?: string;
  status?: string;
};

export type ContractCondition = {
  id: string;
  driver_id: string;
  driver_name: string;
  title: string;
  months: number;
  amount: number;
  paid_on: string | null;
  paid_due_on: string | null;
  created_at: string;
};

export type ContractStatus = "支払済み" | "対象外" | "日付確認" | "達成・未払い" | "達成間近" | "達成待ち";

export function todayJst() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const get = (key: string) => parts.find((part) => part.type === key)?.value ?? "";
  return [get("year"), get("month"), get("day")].join("-");
}

export function validDate(value?: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// 月末に同じ日がない場合は、その月の末日を達成日とする。
export function dueDate(startDate: string | undefined, months: number): string | null {
  if (!validDate(startDate) || !Number.isSafeInteger(months) || months < 1 || months > 1200) return null;
  const start = new Date(startDate + "T00:00:00Z");
  const target = new Date(start.getTime());
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  const last = new Date(target.getTime());
  last.setUTCMonth(last.getUTCMonth() + 1);
  last.setUTCDate(0);
  target.setUTCDate(Math.min(start.getUTCDate(), last.getUTCDate()));
  return target.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);
}

export function evaluateCondition(condition: ContractCondition, driver?: ContractDriver, today = todayJst()): { status: ContractStatus; due: string | null; remaining: number | null } {
  if (condition.paid_on) {
    return { status: "支払済み", due: condition.paid_due_on, remaining: null };
  }
  const due = dueDate(driver?.startDate, condition.months);
  if (!driver || !due || !validDate(today)) return { status: "日付確認", due, remaining: null };
  if (driver.status === "退職") {
    if (!validDate(driver.retirementDate) || driver.retirementDate < (driver.startDate ?? "")) {
      return { status: "日付確認", due, remaining: null };
    }
    if (driver.retirementDate < due) return { status: "対象外", due, remaining: null };
  }
  const remaining = daysBetween(today, due);
  const status = remaining <= 0 ? "達成・未払い" : remaining <= 30 ? "達成間近" : "達成待ち";
  return { status, due, remaining };
}

export const statusClass: Record<ContractStatus, string> = {
  "支払済み": "bg-green-100 text-green-800",
  "対象外": "bg-gray-200 text-gray-700",
  "日付確認": "bg-yellow-100 text-yellow-900",
  "達成・未払い": "bg-red-100 text-red-800",
  "達成間近": "bg-amber-100 text-amber-900",
  "達成待ち": "bg-blue-100 text-blue-800",
};

export const yen = (amount: number) => "¥" + Number(amount).toLocaleString("ja-JP");

type ContractData = {
  access: "loading" | "signedOut" | "denied" | "ready" | "error";
  drivers: ContractDriver[];
  conditions: ContractCondition[];
  error: string;
  today: string;
};

const emptyData = (access: ContractData["access"], error = ""): ContractData => ({
  access, drivers: [], conditions: [], error, today: todayJst(),
});

// 契約条件は名簿のJSONやlocalStorageとは別に、許可された管理者だけが取得する。
export function useContractData() {
  const [data, setData] = useState<ContractData>(() => emptyData("loading"));
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    const apply = (next: ContractData) => {
      if (request === sequence.current) setData(next);
    };
    try {
      const { data: auth, error: authError } = await supabase.auth.getSession();
      if (authError) throw authError;
      if (!auth.session) { apply(emptyData("signedOut")); return; }
      const { data: member, error: memberError } = await supabase
        .from("fleet_contract_admins").select("user_id").eq("user_id", auth.session.user.id).maybeSingle();
      if (memberError) throw memberError;
      if (!member) { apply(emptyData("denied")); return; }
      // Supabaseの1回の取得上限に依存しないよう、条件・支払履歴は分割取得する。
      const roster = await supabase.from("fleet_master").select("drivers").eq("id", "default").maybeSingle();
      if (roster.error) throw roster.error;
      const conditions: ContractCondition[] = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const page = await supabase.from(CONTRACT_TABLE).select("*")
          .order("created_at", { ascending: true }).order("id", { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (page.error) throw page.error;
        const rows = (page.data ?? []) as ContractCondition[];
        conditions.push(...rows);
        if (rows.length < pageSize) break;
      }
      if (!roster.data || !Array.isArray(roster.data.drivers)) {
        throw new Error("クラウドのドライバー名簿を確認できません");
      }
      apply({
        access: "ready",
        drivers: roster.data.drivers as ContractDriver[],
        conditions,
        error: "",
        today: todayJst(),
      });
    } catch (error) {
      apply(emptyData("error", (error as { message?: string })?.message ?? "取得に失敗しました"));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const focus = () => void refresh();
    const timer = window.setInterval(focus, 60000);
    let authTimer: number | undefined;
    const { data: auth } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" || event === "SIGNED_IN" || event === "USER_UPDATED") {
        ++sequence.current;
        setData(emptyData(event === "SIGNED_OUT" ? "signedOut" : "loading"));
        if (authTimer !== undefined) window.clearTimeout(authTimer);
        authTimer = window.setTimeout(focus, 0);
      }
    });
    window.addEventListener("focus", focus);
    return () => {
      ++sequence.current;
      auth.subscription.unsubscribe();
      window.removeEventListener("focus", focus);
      window.clearInterval(timer);
      if (authTimer !== undefined) window.clearTimeout(authTimer);
    };
  }, [refresh]);

  return { ...data, refresh };
}