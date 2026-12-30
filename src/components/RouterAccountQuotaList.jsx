import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2
} from 'lucide-react';
import {
  formatErrorTime,
  maskEmail,
  sanitizeSensitiveText
} from '../utils/accountErrors';

export function computeRouterQuotaSummary(accounts = []) {
  let totalFiveHourlyRemaining = 0;
  let totalFiveHourlyCap = 0;
  let totalWeeklyRemaining = 0;
  let totalWeeklyCap = 0;
  let quotaKnownAccounts = 0;
  let depletedAccounts = 0;
  let pausedAccounts = 0;
  let totalServedToday = 0;
  let totalServedSession = 0;
  let totalInFlight = 0;
  let latestFetchedAt = 0;

  for (const acc of Array.isArray(accounts) ? accounts : []) {
    totalServedToday += Number(acc?.served_today) || 0;
    totalServedSession += Number(acc?.served) || 0;
    totalInFlight += Number(acc?.in_flight) || 0;
    if (acc?.quota_depleted) depletedAccounts += 1;
    if (acc?.ready && acc?.paused && !acc?.quota_depleted) pausedAccounts += 1;

    const q = acc?.quota;
    if (!q || typeof q !== 'object') continue;
    if (Number(q.fetched_at) > latestFetchedAt) {
      latestFetchedAt = Number(q.fetched_at);
    }
    const fh = q.five_hourly;
    const wk = q.weekly;
    if (fh && typeof fh.remaining_credits === 'number') {
      quotaKnownAccounts += 1;
      totalFiveHourlyRemaining += fh.remaining_credits;
      totalFiveHourlyCap += Number(fh.total_credits) || fh.remaining_credits;
    }
    if (wk && typeof wk.remaining_credits === 'number') {
      totalWeeklyRemaining += wk.remaining_credits;
      totalWeeklyCap += Number(wk.total_credits) || wk.remaining_credits;
    }
  }

  const fiveHourlyRemainingPct =
    totalFiveHourlyCap > 0 ? Math.round((totalFiveHourlyRemaining / totalFiveHourlyCap) * 1000) / 10 : null;
  const weeklyRemainingPct =
    totalWeeklyCap > 0 ? Math.round((totalWeeklyRemaining / totalWeeklyCap) * 1000) / 10 : null;

  return {
    quotaKnownAccounts,
    depletedAccounts,
    pausedAccounts,
    totalFiveHourlyRemaining,
    totalFiveHourlyCap,
    fiveHourlyRemainingPct,
    totalWeeklyRemaining,
    totalWeeklyCap,
    weeklyRemainingPct,
    totalServedToday,
    totalServedSession,
    totalInFlight,
    latestFetchedAt
  };
}

function formatResetClock(tsSec, withDate = false) {
  const num = Number(tsSec);
  if (!Number.isFinite(num) || num <= 0) return '';
  try {
    const d = new Date(num * 1000);
    const timeStr = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
    if (!withDate) return timeStr;
    const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' });
    return `${dateStr} ${timeStr}`;
  } catch {
    return '';
  }
}

function formatResetEta(tsSec) {
  const num = Number(tsSec);
  if (!Number.isFinite(num) || num <= 0) return '';
  const diffSec = Math.round(num - Date.now() / 1000);
  if (diffSec <= 0) return 'រង់ចាំ Refresh';
  const totalMin = Math.floor(diffSec / 60);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function formatCompactCount(val) {
  const n = Number(val) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function getQuotaBarColor(pct) {
  if (!Number.isFinite(pct)) return 'bg-white/25';
  if (pct <= 10) return 'bg-gradient-to-r from-[#FF453A] to-[#FF6961]';
  if (pct <= 35) return 'bg-gradient-to-r from-[#FF9F0A] to-[#FFD60A]';
  return 'bg-gradient-to-r from-[#0A84FF] via-[#32ADE6] to-[#30D158]';
}

function getPlanBadgeInfo(acc) {
  const planRaw = String(acc?.plan_label || acc?.quota?.plan_label || '').trim();
  const tierRaw = String(acc?.subscription_tier || acc?.quota?.subscription_tier || '').trim().toUpperCase();
  const label = planRaw || (tierRaw === 'TIER1' ? 'Plus' : tierRaw === 'TIER0' ? 'Free' : tierRaw || '');
  if (!label) return null;

  let cls = 'border-white/[0.14] bg-white/[0.06] text-white/75';
  if (label === 'Pro') {
    cls = 'border-amber-400/45 bg-amber-500/15 text-amber-200';
  } else if (label === 'Plus' || tierRaw === 'TIER1') {
    cls = 'border-indigo-400/45 bg-indigo-500/18 text-indigo-200';
  }
  const title = tierRaw ? `${label} (${tierRaw})` : label;
  return { label, tierRaw, cls, title };
}

export function RouterQuotaSummaryBar({
  accounts = [],
  routerStatus = null,
  revealEmails = false,
  onToggleRevealEmails,
  onRefreshQuota,
  isRefreshingQuota = false,
  onOpenSettings
}) {
  const summary = computeRouterQuotaSummary(accounts);
  const readyCount = Number(routerStatus?.ready) || accounts.filter((a) => a?.ready).length;
  const totalCount = accounts.length || Number(routerStatus?.totalInPool) || Number(routerStatus?.savedCount) || 0;
  const lastUpdatedText = summary.latestFetchedAt > 0 ? formatResetClock(summary.latestFetchedAt) : '';

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-black/25 px-2.5 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-slate-300 font-medium khmer-safe">
            Mail ត្រៀម: <strong className="text-emerald-300 font-mono">{readyCount}/{totalCount}</strong>
          </span>
          {summary.totalFiveHourlyCap > 0 && (
            <span className="text-slate-300 khmer-safe">
              5h Quota:{' '}
              <strong className="text-[#30D158] font-mono">
                {summary.totalFiveHourlyRemaining.toLocaleString()}/{summary.totalFiveHourlyCap.toLocaleString()} (
                {summary.fiveHourlyRemainingPct?.toFixed(1)}%)
              </strong>
            </span>
          )}
          <span className="text-slate-300 khmer-safe">
            Req ថ្ងៃនេះ: <strong className="text-[#64D2FF] font-mono">{summary.totalServedToday}</strong>
            <span className="text-white/45 font-mono"> (Session: {summary.totalServedSession})</span>
          </span>
          {summary.pausedAccounts > 0 && (
            <span className="text-amber-300 font-semibold khmer-safe">
              ផ្អាក: {summary.pausedAccounts}
            </span>
          )}
          {summary.depletedAccounts > 0 && (
            <span className="text-rose-300 font-semibold khmer-safe">
              អស់ Quota: {summary.depletedAccounts}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {lastUpdatedText && (
            <span className="text-[10px] font-mono text-white/40 hidden sm:inline" title="Last Google /usage sync">
              @{lastUpdatedText}
            </span>
          )}
          {onRefreshQuota && (
            <button
              type="button"
              disabled={isRefreshingQuota}
              onClick={onRefreshQuota}
              title="ទាញ Quota ពិតប្រាកដពី Google (gemini.google.com/usage) តាម Mail នីមួយៗ"
              className="inline-flex items-center gap-1 rounded-md bg-[#0A84FF]/18 hover:bg-[#0A84FF]/30 border border-[#0A84FF]/45 px-2 py-0.5 text-[10.5px] font-semibold text-[#8acaff] transition disabled:opacity-50 khmer-safe"
            >
              <RefreshCw className={`w-3 h-3 ${isRefreshingQuota ? 'animate-spin' : ''}`} />
              <span>{isRefreshingQuota ? 'កំពុងទាញ...' : 'ពិនិត្យ Quota'}</span>
            </button>
          )}
          {onToggleRevealEmails && (
            <button
              type="button"
              onClick={onToggleRevealEmails}
              className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.10] px-2 py-0.5 text-[10.5px] text-slate-300 hover:text-white transition"
            >
              {revealEmails ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              <span>{revealEmails ? 'Hide' : 'Show Full'}</span>
            </button>
          )}
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.10] px-2 py-0.5 text-[10.5px] text-[#8acaff] transition khmer-safe"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>កំណត់</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function RouterAccountQuotaList({
  accounts = [],
  routerStatus = null,
  routerAccountErrors = {},
  revealEmails = false,
  compact = false,
  maxHeightClass = 'max-h-[300px]',
  isRouterBusy = false,
  isLoggingInRouter = false,
  onReloginAccount,
  onClearAccountError,
  onRemoveAccount
}) {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    return (
      <div className="text-[11.5px] text-slate-500 italic">
        No Google accounts in pool yet. Click "+ Login Google Account" to sign in on gemini.google.com (no API key needed).
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-1.5 overflow-y-auto pr-1 ${maxHeightClass}`}>
      {accounts.map((acc, accIdx) => {
        const trackedErr = routerAccountErrors?.[acc.email];
        const liveErr = String(acc.last_error || '').trim();
        const effectiveErr =
          (liveErr && liveErr !== 'Gateway stopped' ? liveErr : '') ||
          String(trackedErr?.message || '').trim() ||
          (liveErr === 'Gateway stopped' ? 'Gateway stopped' : '');
        const hasActionableErr = Boolean(effectiveErr && effectiveErr !== 'Gateway stopped');
        const errCount = Math.max(Number(trackedErr?.count) || 0, Number(acc.error_count) || 0);
        const errTime = formatErrorTime(
          trackedErr?.timestamp || (Number(acc.last_error_at) > 0 ? Number(acc.last_error_at) * 1000 : 0)
        );

        const q = acc?.quota && typeof acc.quota === 'object' ? acc.quota : null;
        const fh = q?.five_hourly || null;
        const wk = q?.weekly || null;
        const daily = q?.daily_bounded || null;
        const planInfo = getPlanBadgeInfo(acc);
        const inFlight = Number(acc?.in_flight) || 0;
        const servedToday = Number(acc?.served_today) || 0;
        const servedSession = Number(acc?.served) || 0;
        const errorsToday = Number(acc?.errors_today) || 0;
        const tokensToday = Number(acc?.tokens_today) || 0;
        const isDepleted = Boolean(acc?.quota_depleted);
        const fhPct = typeof fh?.remaining_pct === 'number' ? fh.remaining_pct : null;
        const wkPct = typeof wk?.remaining_pct === 'number' ? wk.remaining_pct : null;
        const isLowQuotaClient =
          (fhPct !== null && fhPct <= 30) || (wkPct !== null && wkPct <= 30);
        const pauseReason = typeof acc?.pause_reason === 'string'
          ? acc.pause_reason
          : isDepleted
            ? 'quota_depleted'
            : isLowQuotaClient && (errorsToday > 0 || hasActionableErr)
              ? 'low_quota_error'
              : isLowQuotaClient
                ? 'low_quota'
                : hasActionableErr
                  ? 'error'
                  : '';
        const isPaused = Boolean(acc?.paused || pauseReason);

        return (
          <div
            key={acc.email}
            className={[
              'flex flex-col gap-1.5 rounded-xl border transition-colors',
              compact ? 'px-2.5 py-2' : 'px-3 py-2',
              hasActionableErr || isDepleted || pauseReason === 'low_quota_error'
                ? 'border-[#FF453A]/55 bg-[#FF453A]/10'
                : pauseReason === 'low_quota'
                  ? 'border-amber-500/50 bg-amber-500/[0.08]'
                  : inFlight > 0
                    ? 'border-[#0A84FF]/65 bg-[#0A84FF]/12'
                    : acc.ready
                      ? 'border-[#5E5CE6]/40 bg-[#5E5CE6]/[0.09]'
                      : 'border-white/[0.09] bg-[#141417]'
            ].join(' ')}
          >
            {/* Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <Globe
                  className={`w-3.5 h-3.5 shrink-0 ${
                    hasActionableErr || isDepleted || pauseReason === 'low_quota_error'
                      ? 'text-rose-400'
                      : pauseReason === 'low_quota'
                        ? 'text-amber-300'
                        : inFlight > 0
                          ? 'text-[#64D2FF] animate-pulse'
                          : acc.ready
                            ? 'text-indigo-300'
                            : 'text-slate-500'
                  }`}
                />
                <span
                  className="text-[12px] font-medium text-slate-100 truncate"
                  title={revealEmails ? acc.email : undefined}
                >
                  {revealEmails ? acc.email : `Gmail #${accIdx + 1} (${maskEmail(acc.email)})`}
                </span>
                {planInfo && (
                  <span
                    title={planInfo.title}
                    className={`rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold tracking-wide shrink-0 ${planInfo.cls}`}
                  >
                    {planInfo.label}
                  </span>
                )}
                {acc.is_trusted === false && (
                  <span
                    title="Account Ready សម្រាប់បកប្រែអត្ថបទ (Google កំណត់ ACCOUNT_UNTRUSTED សម្រាប់មុខងារ Vision រូបភាព)"
                    className="rounded border border-amber-500/35 bg-amber-500/10 px-1 py-0.5 text-[9px] font-medium text-amber-200/85 shrink-0"
                  >
                    Text-Only
                  </span>
                )}
                {hasActionableErr && errCount > 1 && (
                  <span className="rounded bg-rose-500/25 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-200 shrink-0">
                    ×{errCount}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {inFlight > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#0A84FF]/20 border border-[#0A84FF]/55 px-2 py-0.5 text-[10px] font-semibold text-[#8acaff] khmer-safe">
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    <span>បកប្រែ ×{inFlight}</span>
                  </span>
                )}

                {!acc.ready && !acc.initializing && routerStatus?.running ? (
                  <span
                    title={effectiveErr || 'Google session offline or expired — click Re-login'}
                    className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-500/45 px-2 py-0.5 text-[10px] font-semibold text-rose-200"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>{/expired|auth|login/i.test(effectiveErr) ? 'Auth Expired' : 'Offline'}</span>
                  </span>
                ) : acc.cooldown_remaining > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                    <Clock className="w-2.5 h-2.5" />
                    <span>Cooldown {acc.cooldown_remaining}s</span>
                  </span>
                ) : isDepleted ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-500/45 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                    <AlertTriangle className="w-3 h-3" />
                    <span>Quota 0%</span>
                  </span>
                ) : isPaused && pauseReason === 'low_quota_error' ? (
                  <span
                    title="ផ្អាកបណ្ដោះអាសន្ន៖ Quota ធ្លាក់ ≤30% និងមាន Error — ប្ដូរទៅ Gmail លើស 30% ជំនួស"
                    className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-500/45 px-2 py-0.5 text-[10px] font-semibold text-rose-200 khmer-safe"
                  >
                    <Clock className="w-2.5 h-2.5" />
                    <span>ផ្អាក (≤30% + Err)</span>
                  </span>
                ) : isPaused && pauseReason === 'low_quota' ? (
                  <span
                    title="ផ្អាកបណ្ដោះអាសន្ន៖ Quota ធ្លាក់ ≤30% — ប្ដូរទៅ Gmail លើស 30% ជំនួស"
                    className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 border border-amber-500/45 px-2 py-0.5 text-[10px] font-semibold text-amber-200 khmer-safe"
                  >
                    <Clock className="w-2.5 h-2.5" />
                    <span>ផ្អាក (≤30%)</span>
                  </span>
                ) : hasActionableErr || pauseReason === 'error' ? (
                  <span
                    title="ផ្អាកបណ្ដោះអាសន្នដោយសារ Error — ប្ដូរទៅ Gmail គ្មាន Error ជំនួស"
                    className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-500/45 px-2 py-0.5 text-[10px] font-semibold text-rose-200 khmer-safe"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>{acc.ready ? 'ផ្អាក (Error)' : 'Error'}</span>
                  </span>
                ) : acc.ready ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Ready</span>
                  </span>
                ) : (
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400">
                    {acc.initializing ? 'Checking...' : routerStatus?.running ? 'Offline' : 'Saved'}
                  </span>
                )}

                {onReloginAccount && (hasActionableErr || !acc.ready) && (
                  <button
                    type="button"
                    disabled={isLoggingInRouter || isRouterBusy}
                    onClick={() => onReloginAccount(acc.email)}
                    title="Re-login Google Account"
                    className="rounded-md bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/45 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200 transition disabled:opacity-50"
                  >
                    Re-login
                  </button>
                )}

                {onClearAccountError && hasActionableErr && (
                  <button
                    type="button"
                    onClick={() =>
                      onClearAccountError({
                        kind: 'router',
                        email: acc.email,
                        identity: acc.email
                      })
                    }
                    title="Clear Error"
                    className="inline-flex items-center gap-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-600 px-1.5 py-0.5 text-[10px] text-slate-200 transition"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    <span>Clear</span>
                  </button>
                )}

                {onRemoveAccount && (
                  <button
                    type="button"
                    disabled={isRouterBusy}
                    onClick={() => onRemoveAccount(acc.email)}
                    title="Remove Google Account from Pool"
                    className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Real Quota & Translation Request Telemetry */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 rounded-lg bg-black/30 border border-white/[0.06] px-2 py-1.5">
              {/* 1. 5-Hour Rolling Compute Quota */}
              <div className="flex flex-col gap-1 min-w-0">
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="text-white/55 khmer-safe truncate">កូតា 5ម៉ោង (Live)</span>
                  <span
                    className={`font-mono font-semibold shrink-0 ${
                      fhPct === null
                        ? 'text-white/45'
                        : fhPct <= 10
                          ? 'text-rose-300'
                          : fhPct <= 35
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                    }`}
                  >
                    {fh ? `${fh.remaining_credits}${fh.total_credits ? `/${fh.total_credits}` : ''} (${fhPct?.toFixed(1)}%)` : '—'}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.09] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${getQuotaBarColor(fhPct)}`}
                    style={{ width: `${fhPct !== null ? Math.max(0, Math.min(100, fhPct)) : 0}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-1 text-[9.5px] text-white/45 font-mono truncate">
                  {fh?.refreshes_at_ts ? (
                    <>
                      <span>Reset {formatResetClock(fh.refreshes_at_ts)}</span>
                      <span>{formatResetEta(fh.refreshes_at_ts)}</span>
                    </>
                  ) : (
                    <span className="khmer-safe">
                      {acc.quota_error ? `Note: ${acc.quota_error}` : 'មិនទាន់ទាញ Quota'}
                    </span>
                  )}
                </div>
              </div>

              {/* 2. Weekly Compute Quota */}
              <div className="flex flex-col gap-1 min-w-0">
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="text-white/55 khmer-safe truncate">កូតាសប្តាហ៍</span>
                  <span
                    className={`font-mono font-semibold shrink-0 ${
                      wkPct === null
                        ? 'text-white/45'
                        : wkPct <= 10
                          ? 'text-rose-300'
                          : wkPct <= 35
                            ? 'text-amber-300'
                            : 'text-[#64D2FF]'
                    }`}
                  >
                    {wk
                      ? `${Number(wk.remaining_credits).toLocaleString()}${
                          wk.total_credits ? `/${Number(wk.total_credits).toLocaleString()}` : ''
                        }`
                      : '—'}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.09] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${getQuotaBarColor(wkPct)}`}
                    style={{ width: `${wkPct !== null ? Math.max(0, Math.min(100, wkPct)) : 0}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-1 text-[9.5px] text-white/45 font-mono truncate">
                  {wk ? (
                    <>
                      <span>
                        {wkPct !== null ? `${wkPct.toFixed(1)}% នៅសល់` : '—'}
                      </span>
                      {wk.refreshes_at_ts > 0 && <span>{formatResetClock(wk.refreshes_at_ts, true)}</span>}
                    </>
                  ) : (
                    <span>—</span>
                  )}
                </div>
              </div>

              {/* 3. Real Translation Request Counter */}
              <div className="flex flex-col justify-between gap-0.5 min-w-0 sm:border-l sm:border-white/[0.07] sm:pl-2">
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="text-white/55 khmer-safe truncate">Request បកប្រែ</span>
                  <span className="font-mono font-semibold text-[#64D2FF] shrink-0">
                    ថ្ងៃនេះ: {servedToday}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-white/75">
                  <span>Session: {servedSession}</span>
                  {daily && (
                    <span className="text-white/55" title="Google Daily Bounded Feature Cap (e.g. Deep Research / Pro Cap)">
                      Cap: {daily.remaining_credits}/{daily.total_credits ?? '?'}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-1 text-[9.5px] text-white/45 font-mono truncate">
                  <span>
                    {tokensToday > 0 ? `~${formatCompactCount(tokensToday)} tok` : '0 tok'}
                  </span>
                  {errorsToday > 0 ? (
                    <span className="text-rose-300">Err: {errorsToday}</span>
                  ) : acc.last_used_at > 0 ? (
                    <span>Last {formatResetClock(acc.last_used_at)}</span>
                  ) : (
                    <span className="khmer-safe">រួចរាល់</span>
                  )}
                </div>
              </div>
            </div>

            {hasActionableErr && (
              <div className="rounded bg-black/45 border border-[#FF453A]/25 px-2 py-1 text-[10.5px] font-mono text-[#ffb3ae] break-words select-text leading-snug">
                {errTime ? `[${errTime}] ` : ''}
                {revealEmails ? effectiveErr : sanitizeSensitiveText(effectiveErr)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
