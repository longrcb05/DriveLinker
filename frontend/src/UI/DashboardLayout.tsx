/**
 * @file DashboardLayout.tsx
 * @description Layout chính của toàn bộ hệ thống sau khi người dùng đăng nhập.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Truck, Map as MapIcon,
  BarChart3, Settings, Handshake, LogOut, Settings2, RefreshCw, XCircle,
  ClipboardCheck, Globe, Building2, ChevronDown, Check, Menu, X
} from 'lucide-react';
import { useLanguage } from '../context/languageStore';
import { recordAdminAction } from '../render/admin/adminAudit';
import { hasAllowedRole, isManagerRole, isActiveImpersonationSession } from '../utils/roleUtils';
import authService, { clearTenantSession } from '../api/authService';
import tenantService from '../api/tenantService';
import { hasRealTenantToken } from '../api/axiosClient';
import { getErrorMessage } from '../utils/errorUtils';
import LogoutConfirmModal from '../components/LogoutConfirmModal';
import FleetAlertBell from '../components/FleetAlertBell';

export default function DashboardLayout() {
  const { language, toggleLanguage, t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();

  const [userRole, setUserRole] = useState(localStorage.getItem('userRole') || 'TENANT_STAFF');
  const [tenantId, setTenantId] = useState(localStorage.getItem('tenantId') || '');
  const [tenantCode, setTenantCode] = useState(localStorage.getItem('tenantCode') || '');
  const [tenantName, setTenantName] = useState(localStorage.getItem('tenantName') || 'DriveLinker');
  const [isCompanyDropdownOpen, setIsCompanyDropdownOpen] = useState(false);
  const [isSwitchingTenant, setIsSwitchingTenant] = useState(false);
  const isAdminImpersonating = isActiveImpersonationSession(userRole);
  const [syncState, setSyncState] = useState<'IDLE' | 'STAGED' | 'SYNCING'>('IDLE');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);

  const mobileDrawerRef = useRef<HTMLDialogElement | null>(null);
  const mobileScrollerRef = useRef<HTMLDivElement | null>(null);
  const mobileSheetRef = useRef<HTMLElement | null>(null);

  const openMobileDrawer = useCallback(async () => {
    const drawer = mobileDrawerRef.current;
    const scroller = mobileScrollerRef.current;
    if (!drawer || !scroller) return;
    if (!drawer.open) {
      drawer.showModal();
    }
    if (!CSS.supports('scroll-initial-target', 'nearest')) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' });
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
    }
    scroller.scrollTo({ left: 0, behavior: 'auto' });
  }, []);

  const closeMobileDrawer = useCallback(() => {
    const scroller = mobileScrollerRef.current;
    const drawer = mobileDrawerRef.current;
    if (!drawer || !drawer.open) return;
    if (scroller) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
    } else {
      drawer.close();
      setIsMobileMenuOpen(false);
    }
  }, []);

  // Đồng bộ trạng thái mở/đóng drawer bằng IntersectionObserver + fallback backdrop cho trình duyệt chưa hỗ trợ scroll-driven animation
  useEffect(() => {
    const drawer = mobileDrawerRef.current;
    const scroller = mobileScrollerRef.current;
    const sheet = mobileSheetRef.current;
    if (!drawer || !scroller || !sheet) return;

    const visibleThreshold = 1 / Math.max(320, window.innerWidth);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        if (entry.intersectionRatio < visibleThreshold && drawer.open) {
          drawer.close();
          setIsMobileMenuOpen(false);
        } else if (entry.intersectionRatio >= 0.99 && drawer.open) {
          setIsMobileMenuOpen(true);
        }
      },
      { root: drawer, threshold: [visibleThreshold, 0.99] }
    );
    observer.observe(sheet);

    const handleCancel = (e: Event) => {
      if (e.cancelable) {
        e.preventDefault();
        closeMobileDrawer();
      }
    };
    const handleBackdropClick = (e: MouseEvent) => {
      if (e.target instanceof Node && !sheet.contains(e.target)) {
        closeMobileDrawer();
      }
    };
    const supportsScrollTimeline = CSS.supports('animation-timeline: scroll()');
    const handleScrollFallback = () => {
      if (sheet.offsetWidth <= 0) return;
      const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / sheet.offsetWidth));
      drawer.style.setProperty('--drawer-backdrop', String(ratio));
    };

    drawer.addEventListener('cancel', handleCancel);
    drawer.addEventListener('click', handleBackdropClick);
    if (!supportsScrollTimeline) {
      scroller.addEventListener('scroll', handleScrollFallback, { passive: true });
    }

    return () => {
      observer.disconnect();
      drawer.removeEventListener('cancel', handleCancel);
      drawer.removeEventListener('click', handleBackdropClick);
      if (!supportsScrollTimeline) {
        scroller.removeEventListener('scroll', handleScrollFallback);
      }
    };
  }, [closeMobileDrawer]);

  /**
   * Truy xuất danh sách các doanh nghiệp mà tài khoản hiện tại được cấp quyền từ Backend (`accessibleTenants`).
   * Khi đang nhập vai xem hộ (SUPER_ADMIN_VIEW) sẽ không hiển thị danh sách chuyển chi nhánh.
   */
  const getAccessibleTenants = (): Array<{ id: string; code: string; name: string; role: string; organizationId?: number }> => {
    if (isAdminImpersonating) return [];
    try {
      const raw = localStorage.getItem('accessibleTenants');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Bỏ qua lỗi parse
    }
    return [];
  };

  const accessibleTenants = getAccessibleTenants();

  useEffect(() => {
    const syncSessionState = () => {
      setUserRole(localStorage.getItem('userRole') || 'TENANT_STAFF');
      setTenantId(localStorage.getItem('tenantId') || '');
      setTenantCode(localStorage.getItem('tenantCode') || '');
      setTenantName(localStorage.getItem('tenantName') || 'DriveLinker');
    };
    window.addEventListener('storage', syncSessionState);
    window.addEventListener('dl_tenant_changed', syncSessionState);
    return () => {
      window.removeEventListener('storage', syncSessionState);
      window.removeEventListener('dl_tenant_changed', syncSessionState);
    };
  }, [location.pathname]);

  // Tự động ghi nhận lịch sử truy cập từng hạng mục trong ứng dụng vào Nhật ký thao tác
  useEffect(() => {
    void tenantService.recordModuleAccess(location.pathname);
  }, [location.pathname]);

  const menuItems = [
    { id: 'overview', label: t('nav.overview'), icon: LayoutDashboard, path: '/overview', roles: ['ADMIN', 'STAFF', 'TENANT_ADMIN', 'TENANT_STAFF', 'SUPER_ADMIN_VIEW'] },
    { id: 'fleet', label: t('nav.fleet'), icon: Truck, path: '/fleet', roles: ['ADMIN', 'STAFF', 'TENANT_ADMIN', 'TENANT_STAFF', 'SUPER_ADMIN_VIEW'] },
    { id: 'tracking', label: t('nav.tracking'), icon: MapIcon, path: '/tracking', roles: ['ADMIN', 'STAFF', 'TENANT_ADMIN', 'TENANT_STAFF', 'SUPER_ADMIN_VIEW'] },
    { id: 'analytics', label: t('nav.analytics'), icon: BarChart3, path: '/analytics', roles: ['ADMIN', 'STAFF', 'TENANT_ADMIN', 'TENANT_STAFF', 'SUPER_ADMIN_VIEW'] },
    { id: 'partners', label: t('nav.contract'), icon: Handshake, path: '/partners', roles: ['ADMIN', 'STAFF', 'TENANT_ADMIN', 'TENANT_STAFF', 'SUPER_ADMIN_VIEW'] },
    { id: 'approvals', label: t('nav.approvals'), icon: ClipboardCheck, path: '/approvals', roles: ['ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN_VIEW'] },
    { id: 'settings', label: t('nav.settings'), icon: Settings, path: '/settings', roles: ['ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN_VIEW'] },
  ];

  const filteredMenu = menuItems.filter(item => !item.roles || hasAllowedRole(userRole, item.roles));

  /**
   * Phương thức chuyển đổi ngữ cảnh doanh nghiệp (Company Context Switcher)
   * dành cho các tài khoản liên kết đa doanh nghiệp (ví dụ: owner.an quản lý cả CTA2026 và CTB2026).
   * 
   * THUẬT TOÁN & QUY TRÌNH XỬ LÝ (ALGORITHM & EXECUTION FLOW):
   * 1. Kiểm tra tính hợp lệ: Nếu doanh nghiệp đích trùng với doanh nghiệp đang hoạt động, bỏ qua để tránh render thừa.
   * 2. Cập nhật đồng bộ các khóa phiên làm việc trong localStorage:
   *    - `tenantId`: Khóa chính để phân tách và truy vấn dữ liệu (VD: 'COMPANY_A' -> 'COMPANY_B').
   *    - `tenantCode`: Mã doanh nghiệp phục vụ API và Header (VD: 'CTA2026' -> 'CTB2026').
   *    - `tenantName`: Tên công ty hiển thị trên giao diện người dùng.
   *    - `userRole`: Vai trò tương ứng của tài khoản tại doanh nghiệp đó.
   *    - `organizationId`: ID tổ chức trong cơ sở dữ liệu backend (nếu có).
   * 3. Đồng bộ state cục bộ của DashboardLayout.
   * 4. Phát sự kiện `storage` và `dl_tenant_changed` toàn cục để thông báo cho các component lắng nghe.
   * 5. Làm mới lại trang (`window.location.reload()`) nhằm:
   *    - Xóa bỏ toàn bộ dữ liệu tạm thời/bộ nhớ cache của doanh nghiệp trước đó.
   *    - Tải lại 100% dữ liệu xe, hợp đồng, cảnh báo AI và bản đồ GIS của đúng doanh nghiệp mới.
   *    - Đảm bảo tuyệt đối không xảy ra tình trạng trộn lẫn hay rò rỉ dữ liệu giữa 2 công ty.
   * 
   * @param {Object} targetTenant - Thông tin doanh nghiệp đích cần chuyển tới
   */
  const handleSwitchCompany = async (targetTenant: { id: string; code: string; name: string; role: string; organizationId?: number }) => {
    setIsCompanyDropdownOpen(false);
    if (isSwitchingTenant || isAdminImpersonating) return;
    if (targetTenant.id === tenantId || targetTenant.code === tenantCode) {
      return;
    }

    // Nếu đang dùng phiên JWT thật -> bắt buộc gọi Backend cấp lại JWT mới gắn đúng organizationId đích
    if (hasRealTenantToken()) {
      setIsSwitchingTenant(true);
      try {
        const res = await authService.switchTenant({
          companyCode: targetTenant.code,
          organizationId: targetTenant.organizationId,
        });
        const data = res?.data || res;
        if (!data?.token) {
          throw new Error('Backend không trả về JWT mới khi chuyển doanh nghiệp.');
        }

        localStorage.setItem('token', data.token);
        if (data.organizationId) {
          localStorage.setItem('organizationId', String(data.organizationId));
        }
        if (data.username) {
          localStorage.setItem('username', data.username);
        }
        if (data.role) {
          localStorage.setItem('userRole', data.role);
        }
        if (Array.isArray(data.accessibleTenants) && data.accessibleTenants.length > 0) {
          localStorage.setItem('accessibleTenants', JSON.stringify(data.accessibleTenants));
        }
      } catch (err: unknown) {
        const msg = getErrorMessage(
          err,
          'Không thể chuyển đổi doanh nghiệp. Vui lòng thử lại hoặc đăng nhập lại.'
        );
        alert(msg);
        setIsSwitchingTenant(false);
        return;
      } finally {
        setIsSwitchingTenant(false);
      }
    }

    localStorage.setItem('tenantId', targetTenant.id);
    localStorage.setItem('tenantCode', targetTenant.code);
    localStorage.setItem('tenantName', targetTenant.name);
    if (targetTenant.role && !hasRealTenantToken()) {
      localStorage.setItem('userRole', targetTenant.role);
    }
    if (targetTenant.organizationId && !localStorage.getItem('organizationId')) {
      localStorage.setItem('organizationId', String(targetTenant.organizationId));
    }

    setTenantId(targetTenant.id);
    setTenantCode(targetTenant.code);
    setTenantName(targetTenant.name);
    setUserRole(localStorage.getItem('userRole') || targetTenant.role || userRole);

    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new CustomEvent('dl_tenant_changed', { detail: targetTenant }));

    // Tải lại trang để làm mới toàn bộ luồng dữ liệu theo JWT & doanh nghiệp mới
    window.location.reload();
  };

  // Mở popup xác nhận kết thúc phiên làm việc trước khi đăng xuất
  const handleRequestLogout = () => {
    setIsLogoutModalOpen(true);
  };

  // Thoát nhập vai trở về admin (xóa sạch phiên tenant impersonate); đăng xuất doanh nghiệp xóa toàn bộ phiên làm việc.
  const handleConfirmLogout = () => {
    setIsLogoutModalOpen(false);
    if (isAdminImpersonating) {
      recordAdminAction('TRUY CẬP', `Thoát chế độ truy cập doanh nghiệp ${tenantName}`);
      clearTenantSession();
      navigate('/overview/admin', { replace: true });
    } else {
      clearTenantSession();
      navigate('/portal/login', { replace: true });
    }
  };

  const handleFixSystem = () => {
    if (isAdminImpersonating) recordAdminAction('CẤU HÌNH', `Thiết lập cấu hình vá lỗi cho ${tenantName}`);
    setSyncState('STAGED');
    alert('Đã thiết lập cấu hình vá lỗi cho doanh nghiệp này. Vui lòng bấm Đồng bộ để lưu thay đổi.');
  };

  const handleSync = () => {
    setSyncState('SYNCING');
    setTimeout(() => {
      setSyncState('IDLE');
      if (isAdminImpersonating) recordAdminAction('ĐỒNG BỘ', `Đồng bộ cấu hình cho ${tenantName} (mô phỏng)`);
      alert('Đồng bộ hoàn tất! Manager và Staff của doanh nghiệp đã nhận được bản cập nhật.');
    }, 2000);
  };

  return (
    <div className="flex h-dvh bg-[var(--dl-page-bg)] font-sans overflow-hidden relative print:bg-white print:h-auto print:overflow-visible">
      <style>{`
        @media print {
          aside, header, .core-toolbar, .no-print { display: none !important; }
          main { margin: 0 !important; padding: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; }
        }
      `}</style>

      {/* Mobile Navigation Drawer (< 1024px) dùng top-layer <dialog> + CSS scroll-snap vuốt đóng tự nhiên */}
      <dialog
        ref={mobileDrawerRef}
        id="mobile-nav-drawer"
        className="MobileDrawer lg:hidden"
        aria-label="Menu điều hướng DriveLinker"
      >
        <div ref={mobileScrollerRef} className="MobileDrawer-scroller">
          <nav ref={mobileSheetRef} className="MobileDrawer-sheet justify-between">
            <div>
              <div className="h-16 flex items-center justify-between px-5 border-b border-slate-800">
                <div
                  className="flex items-center gap-2.5 cursor-pointer"
                  onClick={() => {
                    closeMobileDrawer();
                    navigate('/overview');
                  }}
                >
                  <div className="w-9 h-9 bg-gradient-to-tr from-[var(--dl-logo-from)] to-[var(--dl-logo-to)] rounded-xl flex items-center justify-center shadow-md shadow-sky-500/20">
                    <Truck className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <div className="text-white font-bold text-base leading-tight tracking-wide">DriveLinker</div>
                    <div className="text-[9px] text-slate-400 font-semibold tracking-widest uppercase">
                      Drive Safe - Arrive Alive
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  autoFocus
                  onClick={closeMobileDrawer}
                  aria-label="Đóng menu"
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="py-4 px-3 space-y-1">
                {accessibleTenants.length > 1 && !isAdminImpersonating && (
                  <div className="mb-3 pb-3 border-b border-slate-800/80 px-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 mb-1.5">
                      {language === 'vi' ? 'Chuyển doanh nghiệp' : 'Switch Enterprise'}
                    </div>
                    <div className="space-y-1">
                      {accessibleTenants.map((item) => {
                        const isActive = item.id === tenantId || item.code === tenantCode;
                        return (
                          <button
                            key={`drawer-tenant-${item.id}`}
                            type="button"
                            onClick={() => {
                              closeMobileDrawer();
                              handleSwitchCompany(item);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${isActive
                              ? 'bg-sky-500/20 text-sky-300 font-bold border border-sky-500/30'
                              : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                              }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <Building2 className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                              <span className="truncate">{item.name}</span>
                            </span>
                            {isActive && <Check className="w-3.5 h-3.5 shrink-0 text-sky-400" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {filteredMenu.map((item) => {
                  const Icon = item.icon;
                  const isCurrent =
                    (item.path === '/overview' && location.pathname === '/overview') ||
                    location.pathname === item.path;
                  return (
                    <NavLink
                      key={item.id}
                      to={item.path}
                      onClick={closeMobileDrawer}
                      className={({ isActive }) => {
                        const active = isActive || isCurrent;
                        return `w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-medium transition-colors ${active
                          ? 'bg-[var(--dl-menu-active-bg)] text-[var(--dl-menu-active-text)] font-bold'
                          : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                          }`;
                      }}
                    >
                      <Icon className="w-5 h-5 shrink-0" />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </div>

            <div className="p-4 border-t border-slate-800/80 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={() => {
                  closeMobileDrawer();
                  handleRequestLogout();
                }}
                className="w-full flex items-center gap-3 px-4 py-3 text-slate-300 hover:text-rose-400 hover:bg-rose-500/10 rounded-xl transition-colors font-medium text-sm cursor-pointer"
              >
                {isAdminImpersonating ? <XCircle className="w-5 h-5" /> : <LogOut className="w-5 h-5" />}
                <span>{isAdminImpersonating ? 'Thoát chế độ Admin' : t('auth.logout')}</span>
              </button>
            </div>
          </nav>
        </div>
      </dialog>

      <aside className="hidden lg:flex w-[var(--dl-sidebar-width,16.25rem)] bg-[var(--dl-sidebar-bg)] text-[var(--dl-sidebar-text)] flex-col justify-between shrink-0 z-50">
        <div className="flex-1 overflow-auto overflow-x-hidden">
          <div className="h-16 flex items-center px-6 border-b border-slate-800 shrink-0">
            <div className="flex items-center gap-3 group cursor-pointer" onClick={() => navigate('/overview')}>
              <div className="w-9 h-9 bg-gradient-to-tr from-[var(--dl-logo-from)] to-[var(--dl-logo-to)] rounded-xl flex items-center justify-center shadow-md shadow-sky-500/20 transition-all duration-300 group-hover:scale-105 group-hover:shadow-sky-500/40">
                <Truck className="w-5 h-5 text-white transition-transform duration-300 group-hover:translate-x-0.5" />
              </div>
              {/* [SỬA NỘI DUNG TÊN THƯƠNG HIỆU & SLOGAN] Đổi chữ DriveLinker và slogan bên dưới (tương tự ở Mobile Drawer phía trên) */}
              <div>
                <h1 className="text-white font-bold text-lg leading-tight tracking-wide flex items-center gap-1.5">
                  DriveLinker
                </h1>
                <p className="text-[10px] text-slate-400 font-semibold tracking-widest uppercase">Drive Safe - Arrive Alive</p>
              </div>
            </div>
          </div>

          <div className="py-6 px-3">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-4 px-3 flex items-center justify-between">
              <span>{t('auth.menu')}</span>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            </p>
            <nav className="space-y-1.5">
              {filteredMenu.map((item) => {
                const Icon = item.icon;
                const isCurrent = (item.path === '/overview' && location.pathname === '/overview') || location.pathname === item.path;

                const getIconAnimation = (id: string) => {
                  switch (id) {
                    case 'overview':
                      return 'group-hover:rotate-12 group-hover:scale-125 group-hover:text-sky-400';
                    case 'fleet':
                      return 'group-hover:translate-x-1 group-hover:scale-125 group-hover:text-cyan-400';
                    case 'tracking':
                      return 'group-hover:-translate-y-1 group-hover:scale-125 group-hover:text-emerald-400';
                    case 'analytics':
                      return 'group-hover:scale-125 group-hover:text-amber-400';
                    case 'partners':
                      return 'group-hover:-rotate-12 group-hover:scale-125 group-hover:text-indigo-400';
                    case 'approvals':
                      return 'group-hover:scale-125 group-hover:rotate-6 group-hover:text-emerald-400';
                    case 'settings':
                      return 'group-hover:rotate-90 group-hover:scale-125 group-hover:text-rose-400 duration-500';
                    default:
                      return 'group-hover:scale-125 group-hover:text-sky-400';
                  }
                };

                return (
                  <NavLink
                    key={item.id}
                    to={item.path}
                    className={({ isActive }) => {
                      const active = isActive || isCurrent;
                      return `group w-full flex items-center justify-between px-3.5 py-3 font-medium transition-all duration-300 rounded-xl relative overflow-hidden select-none ${active
                        ? 'bg-[var(--dl-menu-active-bg)] text-[var(--dl-menu-active-text)] font-bold shadow-sm'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                        }`;
                    }}
                  >
                    {({ isActive }) => {
                      const active = isActive || isCurrent;
                      return (
                        <>
                          {active && (
                            <span
                              className="absolute left-0 top-1/2 -translate-y-1/2 w-1.5 h-6 bg-[var(--dl-menu-active-bar)] rounded-r-full"
                              style={{ boxShadow: '0 0 10px var(--dl-menu-active-bar)' }}
                            />
                          )}
                          <div className="flex items-center gap-3">
                            <div className={`p-1.5 rounded-lg transition-all duration-300 ${active ? 'bg-[var(--dl-menu-active-bg)] text-[var(--dl-menu-active-text)]' : 'text-slate-400 group-hover:text-white group-hover:bg-slate-800'
                              }`}>
                              <Icon className={`w-5 h-5 transition-transform duration-300 ease-out ${getIconAnimation(item.id)}`} />
                            </div>
                            <span className="text-sm tracking-wide">{item.label}</span>
                          </div>
                        </>
                      );
                    }}
                  </NavLink>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="p-4 flex flex-col gap-3 shrink-0 border-t border-slate-800/80">
          <button
            onClick={handleRequestLogout}
            className="group w-full flex items-center gap-3 px-4 py-3 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-xl transition-all duration-300 font-medium text-sm border border-transparent hover:border-rose-500/20 cursor-pointer"
          >
            <div className="p-1 rounded-lg text-slate-400 group-hover:text-rose-400 transition-colors">
              {isAdminImpersonating ? (
                <XCircle className="w-5 h-5 transition-transform duration-300 group-hover:rotate-90 group-hover:scale-110" />
              ) : (
                <LogOut className="w-5 h-5 transition-transform duration-300 group-hover:-translate-x-1 group-hover:scale-110" />
              )}
            </div>
            <span>{isAdminImpersonating ? 'Thoát chế độ Admin' : t('auth.logout')}</span>
          </button>
        </div>
      </aside>

      <main className="flex-1 flex flex-col h-dvh min-w-0 overflow-hidden relative">
        <header className="h-14 sm:h-16 bg-[var(--dl-header-bg)] border-b border-[var(--dl-header-border)] flex items-center justify-between lg:justify-end gap-2 px-3 sm:px-6 shrink-0 z-40 shadow-sm">
          {/* Nút mở Menu Mobile + Logo gọn trên điện thoại (< 1024px) */}
          <div className="flex lg:hidden items-center gap-2 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => void openMobileDrawer()}
              aria-label="Mở menu điều hướng"
              aria-expanded={isMobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer shrink-0 active:scale-95 transition-transform"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div
              className="flex items-center gap-2 cursor-pointer shrink-0"
              onClick={() => navigate('/overview')}
            >
              <div className="w-8 h-8 bg-gradient-to-tr from-[#0284C7] to-[#0EA5E9] rounded-lg flex items-center justify-center shrink-0 shadow-xs">
                <Truck className="w-4 h-4 text-white" />
              </div>
              <span className="hidden sm:inline font-bold text-sm text-slate-900 whitespace-nowrap">DriveLinker</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            {/* Bộ chuyển đổi Doanh nghiệp Đa chi nhánh (Multi-Tenant Company Switcher) */}
            {accessibleTenants.length > 1 && !isAdminImpersonating && (
              <div className="relative min-w-0">
                <button
                  type="button"
                  onClick={() => setIsCompanyDropdownOpen(!isCompanyDropdownOpen)}
                  className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50/70 hover:bg-sky-100 text-[11px] sm:text-xs font-semibold text-sky-900 transition-all shadow-2xs cursor-pointer max-w-[126px] sm:max-w-[190px]"
                  title={language === 'vi' ? 'Chuyển đổi doanh nghiệp' : 'Switch Enterprise'}
                >
                  <Building2 className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                  <span className="truncate">{tenantName}</span>
                  <ChevronDown className={`w-3.5 h-3.5 text-sky-600 shrink-0 transition-transform ${isCompanyDropdownOpen ? 'rotate-180' : ''}`} />
                </button>
                {isCompanyDropdownOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setIsCompanyDropdownOpen(false)}
                    />
                    <div className="fixed left-3 right-3 top-[60px] sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-64 rounded-xl bg-white p-1.5 shadow-xl border border-slate-200 z-50 animate-in fade-in zoom-in-95 duration-150">
                      <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 mb-1">
                        {language === 'vi' ? 'Doanh nghiệp liên kết' : 'Linked Enterprises'}
                      </div>
                      {accessibleTenants.map((item) => {
                        const isActive = item.id === tenantId || item.code === tenantCode;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSwitchCompany(item)}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${isActive
                              ? 'bg-sky-50 text-sky-800 font-bold'
                              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                              }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Building2 className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-sky-600' : 'text-slate-400'}`} />
                              <div className="text-left min-w-0">
                                <div className="leading-tight truncate">{item.name}</div>
                                <div className="text-[10px] text-slate-400 font-mono truncate">{item.code} • {item.role}</div>
                              </div>
                            </div>
                            {isActive && <Check className="w-3.5 h-3.5 shrink-0 text-sky-600" />}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Language Switcher */}
            <button
              type="button"
              onClick={toggleLanguage}
              className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg border border-slate-200 hover:border-sky-300 hover:bg-sky-50/50 text-[11px] sm:text-xs font-bold text-slate-700 transition-all shadow-2xs shrink-0 cursor-pointer"
              title="Chuyển đổi ngôn ngữ / Switch Language"
            >
              <Globe className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span>{language === 'vi' ? 'VI' : 'EN'}</span>
            </button>

            {/* Chuông tổng hợp cảnh báo toàn đội xe (1..9, >9 => 9+) */}
            <FleetAlertBell tenantId={tenantId} />

            <div className="hidden sm:block w-px h-6 bg-slate-200 shrink-0"></div>

            <div className="flex items-center gap-2.5 cursor-pointer hover:bg-slate-50 p-0.5 sm:p-1.5 rounded-lg transition-colors shrink-0">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${isAdminImpersonating ? 'bg-rose-100 text-rose-600 border border-rose-200' : 'bg-sky-100 text-sky-600 border border-sky-200'}`}>
                {isAdminImpersonating ? 'A' : 'U'}
              </div>
              <div className="hidden md:block">
                <p className="text-xs font-bold text-slate-700 leading-none">{t('common.account')}</p>
                <p className="text-[10px] text-slate-500 mt-1 font-medium tracking-wide">
                  {tenantName} •
                  <span className={isAdminImpersonating ? 'text-rose-600 font-bold ml-1' : isManagerRole(userRole) ? 'text-emerald-600 font-bold ml-1' : 'text-sky-600 font-bold ml-1'}>
                    {isAdminImpersonating ? 'ADMIN_HỆ_THỐNG' : userRole}
                  </span>
                </p>
              </div>
            </div>
          </div>
        </header>

        <Outlet />

        {isAdminImpersonating && (
          <div className="core-toolbar fixed sm:absolute bottom-3 sm:bottom-6 left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 bg-slate-900 border border-slate-700 shadow-2xl rounded-2xl sm:rounded-full px-3 sm:px-6 py-2.5 sm:py-3 flex flex-wrap items-center justify-center gap-2 sm:gap-4 z-50 animate-in slide-in-from-bottom-10">
            <div className="flex items-center gap-2 sm:mr-2 sm:border-r border-slate-700 sm:pr-4">
              <div className="w-2 h-2 bg-rose-500 rounded-full animate-ping absolute"></div>
              <div className="w-2 h-2 bg-rose-500 rounded-full relative"></div>
              <span className="text-[11px] sm:text-xs font-bold text-rose-400 uppercase tracking-widest">Core Mode</span>
            </div>
            <button onClick={handleFixSystem} className="text-slate-300 hover:text-white text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors">
              <Settings2 className="w-4 h-4 text-sky-400" /> Cấu hình & Sửa lỗi
            </button>
            <button
              onClick={handleSync}
              disabled={syncState === 'IDLE' || syncState === 'SYNCING'}
              className={`px-3 sm:px-4 py-1.5 sm:py-2 rounded-full text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-all ${syncState === 'STAGED' ? 'bg-rose-600 text-white hover:bg-rose-700 shadow-lg shadow-rose-500/30' : 'bg-slate-800 text-slate-500 cursor-not-allowed'}`}
            >
              <RefreshCw className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${syncState === 'SYNCING' ? 'animate-spin' : ''}`} />
              {syncState === 'SYNCING' ? 'Đang đẩy...' : 'Đồng bộ hệ thống'}
            </button>
          </div>
        )}
      </main>

      <LogoutConfirmModal
        isOpen={isLogoutModalOpen}
        language={language}
        isImpersonating={isAdminImpersonating}
        accountLabel={tenantName}
        roleLabel={isAdminImpersonating ? 'ADMIN_HỆ_THỐNG' : userRole}
        onCancel={() => setIsLogoutModalOpen(false)}
        onConfirm={handleConfirmLogout}
      />
    </div>
  );
}
