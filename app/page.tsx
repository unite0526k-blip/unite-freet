"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase as maybeSupabase } from "../lib/supabase";
import { evaluateCondition, statusClass, useContractData, yen } from "../lib/driver-contracts";

const supabase = maybeSupabase!;

const VEHICLES_STORAGE_KEY = "unite-fleet-vehicles";
const DRIVERS_STORAGE_KEY = "unite-fleet-drivers";
const FINANCE_STORAGE_KEY = "unite-fleet-finance-transactions";

function getSavedCount(key: string) {
  try {
    const saved = localStorage.getItem(key);
    if (!saved) return 0;
    const data = JSON.parse(saved);
    return Array.isArray(data) ? data.length : 0;
  } catch {
    return 0;
  }
}

function getCurrentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export default function Home() {
  const [vehicleCount, setVehicleCount] = useState(0);
  const [driverCount, setDriverCount] = useState(0);
  const [financeIncome, setFinanceIncome] = useState(0);
  const [financeExpense, setFinanceExpense] = useState(0);

  const contractData = useContractData();
  const contractNotices = contractData.conditions
    .map((condition) => {
      const driver = contractData.drivers.find((item) => String(item.id) === condition.driver_id);
      return { condition, driver, ...evaluateCondition(condition, driver, contractData.today) };
    })
    .filter((notice) => ["達成・未払い", "達成間近", "日付確認"].includes(notice.status))
    .sort((a, b) => {
      const priority = { "達成・未払い": 0, "日付確認": 1, "達成間近": 2, "達成待ち": 3, "対象外": 4, "支払済み": 5 };
      return priority[a.status] - priority[b.status] || (a.due ?? "").localeCompare(b.due ?? "");
    });

  useEffect(() => {
    const loadCounts = async () => {
      // 車両
      setVehicleCount(getSavedCount(VEHICLES_STORAGE_KEY));
      // ドライバー
      setDriverCount(getSavedCount(DRIVERS_STORAGE_KEY));

      // 資金・損益
      try {
        const savedFinance = localStorage.getItem(FINANCE_STORAGE_KEY);
        if (savedFinance) {
          const transactions = JSON.parse(savedFinance);
          if (Array.isArray(transactions)) {
            const currentMonth = getCurrentMonth();
            const thisMonth = transactions.filter(
              (item: any) => typeof item?.date === "string" && item.date.startsWith(currentMonth)
            );
            const income = thisMonth
              .filter((item: any) => item.type === "入金")
              .reduce((sum: number, item: any) => sum + Number(item.amount || 0), 0);
            const expense = thisMonth
              .filter((item: any) => item.type === "出金")
              .reduce((sum: number, item: any) => sum + Number(item.amount || 0), 0);
            setFinanceIncome(income);
            setFinanceExpense(expense);
          }
        }
      } catch (error) {
        console.error("資金データの取得に失敗しました", error);
      }

      // Supabaseからドライバー取得
      try {
        const { data, error } = await supabase
          .from("fleet_master")
          .select("drivers")
          .eq("id", "default")
          .maybeSingle();
        if (!error && data && Array.isArray(data.drivers)) {
          const activeDrivers = data.drivers.filter((driver: any) => driver?.status !== "退職");
          setDriverCount(activeDrivers.length);
          localStorage.setItem(DRIVERS_STORAGE_KEY, JSON.stringify(data.drivers));
        }
      } catch (error) {
        console.error("ドライバー数の取得に失敗しました", error);
      }
    };

    void loadCounts();
  }, []);

  const financeBalance = financeIncome - financeExpense;
  const currentMonth = getCurrentMonth();
  const [year, month] = currentMonth.split("-");

  return (
    <main className="min-h-screen bg-gray-100 p-8">
      <h1 className="text-4xl font-bold text-blue-600">UNITE Fleet</h1>
      <p className="mt-4 text-gray-600">車両・ドライバー・資金管理システム</p>

      {/* 個別契約条件：許可された管理者だけに表示 */}
      {contractData.access === "ready" && (
        <section className="mt-8 rounded-xl border border-blue-200 bg-white p-5 shadow">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-blue-800">🔔 個別契約条件のお知らせ</h2>
              {contractNotices.length > 0 && (
                <span className="rounded-full bg-red-600 px-2 py-1 text-xs font-bold text-white">{contractNotices.length}件</span>
              )}
            </div>
            <Link href="/drivers" className="text-sm font-semibold text-blue-600">ドライバー管理 →</Link>
          </div>
          {contractNotices.length > 0 ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {contractNotices.map((notice) => (
                <Link key={notice.condition.id} href={`/drivers?contractDriver=${encodeURIComponent(notice.condition.driver_id)}`}
                  className={`rounded-lg border p-4 transition hover:shadow ${notice.status === "達成・未払い" ? "border-red-300 bg-red-50" : "border-amber-200 bg-amber-50"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`rounded px-2 py-1 text-xs font-bold ${statusClass[notice.status]}`}>{notice.status}</span>
                    <span className="text-xs text-gray-600">{notice.driver?.office ?? ""}</span>
                  </div>
                  <p className="mt-2 font-bold">{notice.driver?.name ?? notice.condition.driver_name}</p>
                  <p className="text-sm text-gray-700">{notice.condition.title}・{notice.condition.months}ヶ月</p>
                  <p className="mt-2 text-xl font-bold">{yen(notice.condition.amount)}</p>
                  <p className="mt-1 text-sm text-gray-600">達成日：{notice.due ?? "要確認"}{notice.status === "達成間近" ? `（あと${notice.remaining}日）` : ""}</p>
                  <p className="mt-2 text-xs font-semibold text-blue-700">条件・支払履歴を確認 →</p>
                </Link>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-sm text-gray-600">現在、達成間近・未払いの契約条件はありません。</p>
          )}
        </section>
      )}
      {contractData.access === "error" && (
        <p className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          個別契約条件を確認できません。ドライバー管理で設定を確認してください。
          <button type="button" className="ml-2 rounded border px-2 py-1" onClick={() => void contractData.refresh()}>再読込</button>
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-8">

        {/* 車両管理 */}
        <Link href="/vehicles" className="block bg-white rounded-xl shadow p-6 hover:shadow-lg transition">
          <h2 className="text-xl font-bold">🚗 車両管理</h2>
          <p className="mt-2">{vehicleCount}台登録</p>
        </Link>

        {/* ドライバー管理 */}
        <Link href="/drivers" className="block bg-white rounded-xl shadow p-6 hover:shadow-lg transition">
          <h2 className="text-xl font-bold">👤 ドライバー</h2>
          <p className="mt-2">{driverCount}名登録</p>
        </Link>

        {/* 通知 */}
        <Link href="/notices" className="block bg-white rounded-xl shadow p-6 hover:shadow-lg transition cursor-pointer">
          <h2 className="text-xl font-bold">🔔 通知</h2>
          <p className="mt-2">車検・保険期限</p>
        </Link>

        {/* 資金・損益管理 */}
        <Link href="/finance" className="block bg-white rounded-xl shadow p-6 hover:shadow-lg transition cursor-pointer md:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold">💰 資金・損益管理</h2>
              <p className="mt-1 text-sm text-gray-500">{year}年{Number(month)}月</p>
            </div>
            <span className="text-sm text-gray-400">詳細を見る →</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-5">
            <div className="rounded-lg bg-gray-50 p-4">
              <p className="text-sm text-gray-500">入金</p>
              <p className="mt-1 text-xl font-bold text-green-600">¥{financeIncome.toLocaleString()}</p>
            </div>

            <div className="rounded-lg bg-gray-50 p-4">
              <p className="text-sm text-gray-500">出金</p>
              <p className="mt-1 text-xl font-bold text-red-600">¥{financeExpense.toLocaleString()}</p>
            </div>

            <div className="rounded-lg bg-gray-50 p-4">
              <p className="text-sm text-gray-500">収支</p>
              <p className={`mt-1 text-xl font-bold ${financeBalance < 0 ? "text-red-600" : "text-blue-600"}`}>
                {financeBalance >= 0 ? "+" : ""}¥{financeBalance.toLocaleString()}
              </p>
            </div>
          </div>
        </Link>

        {/* シフト管理 */}
        <Link href="/shift" className="block bg-white rounded-xl shadow p-6 hover:shadow-lg transition">
          <h2 className="text-xl font-bold">📅 シフト管理</h2>
          <p className="mt-2">月間シフト・配置管理</p>
        </Link>

        {/* コース別引き継ぎノート */}
        <Link href="/handover" className="block bg-white rounded-xl shadow p-6 hover:shadow-lg transition">
          <h2 className="text-xl font-bold">📒 コース別引き継ぎノート</h2>
          <p className="mt-2">営業所・コース別の配達注意事項</p>
        </Link>
      </div>
    </main>
  );
}