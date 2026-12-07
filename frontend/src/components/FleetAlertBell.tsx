/**
 * @file FleetAlertBell.tsx
 * @module Frontend/UI/Notifications
 * @description Chuông thông báo tổng hợp toàn bộ cảnh báo của các xe trong doanh nghiệp,
 * đặt ngay bên phải nút chuyển ngôn ngữ VI/EN trên thanh header.
 * Hiển thị số lượng thực tế (1–9) và tự động hiển thị "9+" khi có từ 10 thông báo trở lên.
 */

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell, Flame, AlertTriangle, CheckCircle2, ArrowUpRight,
  RefreshCw, Clock, Car, X
} from 'lucide-react';
import { useLanguage } from '../context/languageStore';
import { alertService } from '../api/dashboardService';
import { hasRealTenantToken, isKnownDemoTenant } from '../api/axiosClient';
import { subscribeCameraSync } from '../utils/cameraTabSync';

type AlertTier = 'RED' | 'ORANGE' | 'YELLOW';

export interface UnifiedFleetAlert {
  id: string;
  plate: string;
  driver: string;
  tier: AlertTier;
  reasonVi: string;
  reasonEn: string;
  timeLabel: string;
  timestampMs: number;
  status: string;
}

const DEMO_FLEET_ALERTS_BY_TENANT: Record<string, UnifiedFleetAlert[]> = {
  COMPANY_A: [
    {
      id: 'DEMO-A-1',
      plate: '15A-456.78',
      driver: 'Lê Văn C',
      tier: 'RED',
      reasonVi: 'Phát hiện ngủ gật nguy hiểm (Mắt nhắm >= 1.5s)',
      reasonEn: 'Dangerous drowsiness detected (Eyes closed >= 1.5s)',
      timeLabel: '10:20:00',
      timestampMs: 1796600400000,
      status: 'NEW',
    },
    {
      id: 'DEMO-A-2',
      plate: '51A-987.65',
      driver: 'Trần Thị B',
      tier: 'ORANGE',
      reasonVi: 'Ngáp sâu kéo dài dấu hiệu mệt mỏi (>= 3.0s)',
      reasonEn: 'Prolonged deep yawning fatigue detected (>= 3.0s)',
      timeLabel: '10:12:40',
      timestampMs: 1796599960000,
      status: 'NEW',
    },
    {
      id: 'DEMO-A-3',
      plate: '29A-123.45',
      driver: 'Nguyễn Văn A',
      tier: 'YELLOW',
      reasonVi: 'Chớp mắt chậm & dấu hiệu mất tập trung nhẹ',
      reasonEn: 'Slow blink & mild distraction warning',
      timeLabel: '09:55:18',
      timestampMs: 1796598918000,
      status: 'NEW',
    },
    {
      id: 'DEMO-A-4',
      plate: '43A-112.22',
      driver: 'Trần Văn Bình',
      tier: 'RED',
      reasonVi: 'Gục đầu nhắm mắt nguy hiểm (>= 0.7s)',
      reasonEn: 'Dangerous head drop with closed eyes (>= 0.7s)',
      timeLabel: '09:42:15',
      timestampMs: 1796598135000,
      status: 'IN_PROGRESS',
    },
  ],
  COMPANY_B: [
    {
      id: 'DEMO-B-1',
      plate: '51A-888.11',
      driver: 'Phạm Văn D',
      tier: 'ORANGE',
      reasonVi: 'Cảnh báo cam: Ngáp sâu kéo dài liên tục',
      reasonEn: 'Orange Alert: Continuous deep yawning detected',
      timeLabel: '14:20:00',
      timestampMs: 1796614800000,
      status: 'NEW',
    },
  ],
  COMPANY_C: [
    {
      id: 'DEMO-C-1',
      plate: '29A-111.11',
      driver: 'Vũ Thị H',
      tier: 'YELLOW',
      reasonVi: 'Chớp mắt chậm — cần chú ý tập trung lái xe',
      reasonEn: 'Slow blink detected — stay focused on road',
      timeLabel: '09:45:00',
      timestampMs: 1796598300000,
      status: 'NEW',
    },
  ],
};

function classifyTier(rawSeverity?: unknown, rawType?: unknown, rawReason?: unknown): AlertTier {
  const combined = `${String(rawSeverity || '')} ${String(rawType || '')} ${String(rawReason || '')}`.toUpperCase();
  if (
    combined.includes('RED') ||
    combined.includes('HIGH') ||
    combined.includes('CRITICAL') ||
    combined.includes('DANGER') ||
    combined.includes('DROWS') ||
    combined.includes('MICROSLEEP') ||
    combined.includes('NGỦ GẬT') ||
    combined.includes('GỤC ĐẦU')
  ) {
    return 'RED';
  }
  if (
    combined.includes('ORANGE') ||
    combined.includes('NGÁP SÂU') ||
    combined.includes('DEEP_YAWN') ||
    combined.includes('5 LẦN VÀNG') ||
    combined.includes('TÍCH LŨY')
  ) {
    return 'ORANGE';
  }
  return 'YELLOW';
}

function buildLocalizedReasons(
  rawType: string,
  rawMessage: string,
  tier: AlertTier
): { reasonVi: string; reasonEn: string } {
  const msg = rawMessage.trim();
  const upper = `${rawType} ${msg}`.toUpperCase();

  if (upper.includes('DROWS') || upper.includes('MICROSLEEP') || upper.includes('NGỦ GẬT')) {
    return {
      reasonVi: msg || 'Phát hiện ngủ gật nguy hiểm',
      reasonEn: 'Dangerous drowsiness detected',
    };
  }
  if (upper.includes('HEAD_DROP') || upper.includes('GỤC ĐẦU')) {
    return {
      reasonVi: msg || 'Phát hiện gục đầu nguy hiểm',
      reasonEn: 'Dangerous head drop detected',
    };
  }
  if (upper.includes('5 LẦN VÀNG') || upper.includes('TÍCH LŨY')) {
    return {
      reasonVi: msg || 'Cảnh báo cam: Tích lũy 5 lần cảnh báo vàng trong 10 phút',
      reasonEn: 'Orange Alert: 5 Yellow warnings within 10 minutes',
    };
  }
  if (upper.includes('YAWN') || upper.includes('NGÁP')) {
    return {
      reasonVi: msg || 'Phát hiện ngáp kéo dài dấu hiệu mệt mỏi',
      reasonEn: tier === 'ORANGE' ? 'Prolonged deep yawning detected' : 'Continuous yawning warning',
    };
  }
  if (upper.includes('NO_FACE') || upper.includes('KHÔNG THẤY KHUÔN MẶT') || upper.includes('KHÔNG PHÁT HIỆN KHUÔN MẶT')) {
    return {
      reasonVi: msg || 'Không phát hiện khuôn mặt tài xế',
      reasonEn: 'Driver face not detected',
    };
  }
  if (upper.includes('SLOW_BLINK') || upper.includes('CHỚP MẮT')) {
    return {
      reasonVi: msg || 'Phát hiện chớp mắt chậm',
      reasonEn: 'Slow blink detected',
    };
  }
  if (upper.includes('DISTRACT') || upper.includes('MẤT TẬP TRUNG')) {
    return {
      reasonVi: msg || 'Phát hiện tài xế mất tập trung',
      reasonEn: 'Driver distraction detected',
    };
  }
  return {
    reasonVi: msg || rawType || 'Cảnh báo an toàn từ Camera AI',
    reasonEn: 'AI DMS safety alert detected',
  };
}

function formatAlertClock(iso?: string | null): { timeLabel: string; timestampMs: number } {
  if (!iso) return { timeLabel: '--:--:--', timestampMs: 0 };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { timeLabel: String(iso), timestampMs: 0 };
  return {
    timeLabel: d.toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }),
    timestampMs: d.getTime(),
  };
}

function normalizeDriverName(raw?: string | null): string {
  const val = String(raw || '').trim();
  if (!val || val === 'Chưa xếp tài' || val === 'Chưa phân công' || val.toLowerCase() === 'unassigned') {
    return '';
  }
  return val;
}

const AUTO_SYNC_SECONDS = 8;

interface FleetAlertBellProps {
  tenantId: string;
}

export default function FleetAlertBell({ tenantId }: FleetAlertBellProps) {
  const { language } = useLanguage();
  const navigate = useNavigate();

  const [isOpen, setIsOpen] = useState(false);
  const [tierFilter, setTierFilter] = useState<'ALL' | AlertTier>('ALL');
  const [alerts, setAlerts] = useState<UnifiedFleetAlert[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [countdownSec, setCountdownSec] = useState<number>(AUTO_SYNC_SECONDS);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const countdownRef = useRef<number>(AUTO_SYNC_SECONDS);

  const triggerReload = useCallback(() => {
    countdownRef.current = AUTO_SYNC_SECONDS;
    setCountdownSec(AUTO_SYNC_SECONDS);
    setReloadTick((t) => t + 1);
  }, []);

  // Đóng dropdown khi bấm ra ngoài hoặc nhấn Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  // Tổng hợp cảnh báo của toàn bộ các xe (Backend thật hoặc Demo) + polling 8s
  useEffect(() => {
    let cancelled = false;

    const loadAllFleetAlerts = async () => {
      await Promise.resolve();
      if (cancelled) return;

      const resolvedTenantId = tenantId || localStorage.getItem('tenantId') || 'COMPANY_A';

      if (hasRealTenantToken()) {
        setIsLoading(true);
        try {
          const res = await alertService.getAlerts('OPEN');
          if (cancelled) return;
          const rawList = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];

          const mapped: UnifiedFleetAlert[] = (rawList as Array<Record<string, unknown>>)
            .filter((item) => {
              const typeUpper = String(item.alertType || '').toUpperCase();
              return typeUpper !== 'SPEEDING' && typeUpper !== 'OVERSPEED';
            })
            .map((item, idx) => {
              const vehObj = (item.vehicle && typeof item.vehicle === 'object'
                ? item.vehicle
                : null) as Record<string, unknown> | null;
              const plate = String(
                item.licensePlate || item.vehiclePlate || item.plateNumber || vehObj?.licensePlate || '---'
              ).trim();
              const driver = normalizeDriverName(
                String(item.driverName || item.driver || vehObj?.driverName || '')
              );
              const rawType = String(item.alertType || '');
              const rawMsg = String(item.message || item.alertMessage || item.reason || item.description || '');
              const tier = classifyTier(item.warningTier || item.severityLevel || item.severity, rawType, rawMsg);
              const { reasonVi, reasonEn } = buildLocalizedReasons(rawType, rawMsg, tier);
              const { timeLabel, timestampMs } = formatAlertClock(
                String(item.occurredAt || item.createdAt || '')
              );
              return {
                id: String(item.id || item.eventId || `be-alert-${idx}`),
                plate,
                driver,
                tier,
                reasonVi,
                reasonEn,
                timeLabel,
                timestampMs,
                status: String(item.resolutionStatus || 'NEW'),
              };
            })
            .sort((a, b) => b.timestampMs - a.timestampMs);

          setAlerts(mapped);
        } catch {
          // Giữ nguyên danh sách hiện tại nếu tạm mất mạng
        } finally {
          if (!cancelled) setIsLoading(false);
        }
        return;
      }

      // Chế độ Demo: tổng hợp cảnh báo toàn bộ xe của doanh nghiệp hiện tại (loại trừ các sự kiện đã xác nhận xử lý)
      if (isKnownDemoTenant(resolvedTenantId)) {
        let resolvedKeys = new Set<string>();
        try {
          const rawResolved = localStorage.getItem(`analytics_resolved_events:${resolvedTenantId}`);
          if (rawResolved) {
            const parsedRes = JSON.parse(rawResolved);
            if (Array.isArray(parsedRes)) {
              resolvedKeys = new Set(parsedRes.map((k) => String(k)));
            }
          }
        } catch {
          // ignore
        }

        const isMarkedResolved = (id: string, dateStr?: string) =>
          resolvedKeys.has(id) ||
          (dateStr ? resolvedKeys.has(`${dateStr}:${id}`) : false) ||
          Array.from(resolvedKeys).some((k) => k.endsWith(`:${id}`));

        const base = (DEMO_FLEET_ALERTS_BY_TENANT[resolvedTenantId] || []).filter(
          (a) => !isMarkedResolved(a.id)
        );
        let extra: UnifiedFleetAlert[] = [];
        try {
          const rawStored = localStorage.getItem('sys_analytics_events');
          if (rawStored) {
            const parsed = JSON.parse(rawStored) as Array<Record<string, unknown>>;
            if (Array.isArray(parsed)) {
              extra = parsed
                .filter(
                  (ev) =>
                    String(ev.tenantId || resolvedTenantId) === resolvedTenantId &&
                    String(ev.status || 'UNRESOLVED').toUpperCase() !== 'RESOLVED' &&
                    !isMarkedResolved(String(ev.id || ''), String(ev.date || ''))
                )
                .map((ev, idx) => {
                  const rawType = String(ev.type || '');
                  const tier = classifyTier(ev.warningTier || ev.severity, rawType, '');
                  const { reasonVi, reasonEn } = buildLocalizedReasons(rawType, rawType, tier);
                  const dtStr = `${String(ev.date || '')}T${String(ev.time || '00:00:00')}`;
                  const parsedMs = new Date(dtStr).getTime();
                  return {
                    id: String(ev.id || `demo-ev-${idx}`),
                    plate: String(ev.vehicle || '---'),
                    driver: normalizeDriverName(String(ev.driver || '')),
                    tier,
                    reasonVi,
                    reasonEn,
                    timeLabel: String(ev.time || '--:--:--'),
                    timestampMs: Number.isNaN(parsedMs) ? 0 : parsedMs,
                    status: String(ev.status || 'UNRESOLVED'),
                  };
                });
            }
          }
        } catch {
          // ignore
        }

        const deduped = new Map<string, UnifiedFleetAlert>();
        [...base, ...extra].forEach((a) => deduped.set(a.id, a));
        const merged = Array.from(deduped.values()).sort((a, b) => b.timestampMs - a.timestampMs);
        setAlerts(merged);
        return;
      }

      setAlerts([]);
    };

    void loadAllFleetAlerts();

    return () => {
      cancelled = true;
    };
  }, [tenantId, reloadTick]);

  // Đồng hồ đếm ngược thực tế 8 -> 0 giây; khi chạm 0 sẽ tự động tải lại thông báo mới và đặt lại về 8
  useEffect(() => {
    let resetTimerId: number | undefined;
    const tickId = window.setInterval(() => {
      if (countdownRef.current <= 1) {
        countdownRef.current = 0;
        setCountdownSec(0);
        setReloadTick((t) => t + 1);
        resetTimerId = window.setTimeout(() => {
          countdownRef.current = AUTO_SYNC_SECONDS;
          setCountdownSec(AUTO_SYNC_SECONDS);
        }, 350);
      } else {
        countdownRef.current -= 1;
        setCountdownSec(countdownRef.current);
      }
    }, 1000);
    return () => {
      window.clearInterval(tickId);
      if (resetTimerId !== undefined) window.clearTimeout(resetTimerId);
    };
  }, []);

  // Cập nhật tức thì khi có sự kiện cảnh báo mới từ /camera hoặc LiveTracking
  useEffect(() => {
    const unsubCam = subscribeCameraSync((msg) => {
      if (msg.type === 'CAMERA_ALERT_SAVED') {
        triggerReload();
      }
    });
    const onCustomRefresh = () => triggerReload();
    window.addEventListener('dl_fleet_alerts_updated', onCustomRefresh);
    window.addEventListener('storage', onCustomRefresh);
    return () => {
      unsubCam();
      window.removeEventListener('dl_fleet_alerts_updated', onCustomRefresh);
      window.removeEventListener('storage', onCustomRefresh);
    };
  }, [triggerReload]);

  const counts = useMemo(() => {
    let red = 0;
    let orange = 0;
    let yellow = 0;
    for (const a of alerts) {
      if (a.tier === 'RED') red += 1;
      else if (a.tier === 'ORANGE') orange += 1;
      else yellow += 1;
    }
    return { total: alerts.length, red, orange, yellow };
  }, [alerts]);

  const filteredAlerts = useMemo(() => {
    if (tierFilter === 'ALL') return alerts;
    return alerts.filter((a) => a.tier === tierFilter);
  }, [alerts, tierFilter]);

  // Hiển thị số lượng: 1..9 hiện đúng số, từ 10 trở lên (> 9) hiển thị "9+"
  const badgeText = counts.total > 9 ? '9+' : String(counts.total);

  const handleOpenVehicle = (plate: string) => {
    setIsOpen(false);
    navigate(`/tracking?plate=${encodeURIComponent(plate)}&view=ai`);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={
          language === 'vi'
            ? `Thông báo cảnh báo đội xe (${counts.total})`
            : `Fleet safety alerts (${counts.total})`
        }
        title={
          language === 'vi'
            ? `Cảnh báo toàn đội xe (${counts.total})`
            : `All fleet alerts (${counts.total})`
        }
        className={`relative flex items-center justify-center w-9 h-[30px] rounded-lg border transition-all shadow-sm cursor-pointer ${
          isOpen
            ? 'border-sky-400 bg-sky-50 text-sky-700'
            : counts.red > 0
              ? 'border-rose-200 bg-rose-50/70 text-rose-600 hover:bg-rose-100/80'
              : 'border-slate-200 bg-white text-slate-600 hover:border-sky-300 hover:bg-sky-50/50 hover:text-sky-700'
        }`}
      >
        <Bell className={`w-4 h-4 ${counts.red > 0 ? 'animate-pulse' : ''}`} />
        {counts.total > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold leading-none flex items-center justify-center border-2 border-white shadow-xs tabular-nums">
            {badgeText}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="fixed left-3 right-3 top-[60px] sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[390px] max-h-[calc(100dvh-76px)] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200/90 z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          {/* Header dropdown */}
          <div className="px-4 py-3 bg-slate-50/90 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-lg bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Bell className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wide truncate">
                  {language === 'vi' ? 'Cảnh báo toàn đội xe' : 'Fleet Safety Alerts'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {counts.total > 0
                    ? language === 'vi'
                      ? `${counts.total} cảnh báo đang mở từ tất cả các xe`
                      : `${counts.total} active alerts across all vehicles`
                    : language === 'vi'
                      ? 'Toàn bộ đội xe đang vận hành an toàn'
                      : 'All vehicles operating safely'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={triggerReload}
                disabled={isLoading}
                title={language === 'vi' ? 'Làm mới' : 'Refresh'}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label={language === 'vi' ? 'Đóng' : 'Close'}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Bộ lọc nhanh theo 3 cấp độ cảnh báo */}
          <div className="px-3.5 py-2 border-b border-slate-100 bg-white flex items-center gap-1.5 overflow-x-auto">
            {(
              [
                { id: 'ALL', vi: 'Tất cả', en: 'All', count: counts.total, activeCls: 'bg-slate-900 text-white border-slate-900' },
                { id: 'RED', vi: 'Đỏ', en: 'Red', count: counts.red, activeCls: 'bg-rose-600 text-white border-rose-600' },
                { id: 'ORANGE', vi: 'Cam', en: 'Orange', count: counts.orange, activeCls: 'bg-orange-500 text-white border-orange-500' },
                { id: 'YELLOW', vi: 'Vàng', en: 'Yellow', count: counts.yellow, activeCls: 'bg-amber-500 text-white border-amber-500' },
              ] as const
            ).map((tab) => {
              const active = tierFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTierFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition cursor-pointer inline-flex items-center gap-1 shrink-0 ${
                    active
                      ? tab.activeCls
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>{language === 'vi' ? tab.vi : tab.en}</span>
                  <span className={`font-mono text-[10px] ${active ? 'opacity-90' : 'text-slate-400'}`}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Danh sách cảnh báo tổng hợp của các xe */}
          <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100 bg-white">
            {filteredAlerts.length === 0 ? (
              <div className="py-10 px-6 text-center">
                <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-2.5 border border-emerald-200/70">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <p className="text-xs font-bold text-slate-700">
                  {language === 'vi' ? 'Không có cảnh báo nào' : 'No active alerts'}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {language === 'vi'
                    ? 'Tất cả phương tiện trong nhóm lọc này đều ổn định.'
                    : 'All vehicles in this filter are operating normally.'}
                </p>
              </div>
            ) : (
              filteredAlerts.map((item) => {
                const isRed = item.tier === 'RED';
                const isOrange = item.tier === 'ORANGE';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenVehicle(item.plate)}
                    className="w-full text-left px-4 py-3 hover:bg-slate-50/90 transition-colors cursor-pointer group flex items-start gap-3"
                  >
                    <div
                      className={`mt-0.5 w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                        isRed
                          ? 'bg-rose-50 text-rose-600 border-rose-200'
                          : isOrange
                            ? 'bg-orange-50 text-orange-600 border-orange-200'
                            : 'bg-amber-50 text-amber-600 border-amber-200'
                      }`}
                    >
                      {isRed ? <Flame className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="inline-flex items-center gap-1 font-mono font-extrabold text-xs text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 shrink-0">
                            <Car className="w-3 h-3 text-slate-500" />
                            {item.plate}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                              isRed
                                ? 'bg-rose-100 text-rose-700'
                                : isOrange
                                  ? 'bg-orange-100 text-orange-700'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {isRed
                              ? language === 'vi'
                                ? 'Đỏ'
                                : 'Red'
                              : isOrange
                                ? language === 'vi'
                                  ? 'Cam'
                                  : 'Orange'
                                : language === 'vi'
                                  ? 'Vàng'
                                  : 'Yellow'}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 inline-flex items-center gap-1 shrink-0 tabular-nums">
                          <Clock className="w-3 h-3" />
                          {item.timeLabel}
                        </span>
                      </div>

                      <p className="text-xs font-semibold text-slate-800 mt-1 line-clamp-2 leading-snug">
                        {language === 'vi' ? item.reasonVi : item.reasonEn}
                      </p>

                      <div className="flex items-center justify-between mt-1.5 text-[11px] text-slate-500">
                        <span className="truncate">
                          {item.driver || (language === 'vi' ? 'Chưa phân công' : 'Unassigned')}
                        </span>
                        <span className="text-sky-600 font-bold inline-flex items-center gap-0.5 opacity-80 group-hover:opacity-100 shrink-0">
                          {language === 'vi' ? 'Xem xe' : 'Inspect'}
                          <ArrowUpRight className="w-3 h-3" />
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Footer link tới Phân tích & Báo cáo */}
          <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 font-medium tabular-nums">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isLoading ? 'bg-sky-500 animate-ping' : 'bg-emerald-500'
                }`}
              />
              {isLoading ? (
                <span>{language === 'vi' ? 'Đang tải thông báo mới...' : 'Refreshing alerts...'}</span>
              ) : (
                <span>
                  {language === 'vi' ? (
                    <>
                      Tự động làm mới sau <strong className="font-mono text-slate-700">{countdownSec}s</strong>
                    </>
                  ) : (
                    <>
                      Auto-refresh in <strong className="font-mono text-slate-700">{countdownSec}s</strong>
                    </>
                  )}
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                navigate('/analytics');
              }}
              className="text-xs font-bold text-sky-600 hover:text-sky-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <span>{language === 'vi' ? 'Xem tất cả báo cáo' : 'View all alerts'}</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
