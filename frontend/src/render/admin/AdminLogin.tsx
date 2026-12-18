import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  Car,
  Eye,
  EyeOff,
  ArrowLeft,
  Loader2,
  AlertCircle,
  Clock
} from 'lucide-react';
import { useLanguage } from '../../context/languageStore';
import {
  getAdminAccounts,
  saveAdminAccounts,
  formatLastLogin,
  cleanAdminDisplayName
} from './adminAccounts';
import { recordAdminAction } from './adminAudit';
import {
  syncUnifiedPlatformData,
  PLATFORM_SYNC_EVENT
} from './adminBillingShared';
import coreAdminService from '../../api/coreAdminService';
import { asApiError, getErrorMessage } from '../../utils/errorUtils';
import {
  LOGIN_LOCKOUT_MINUTES,
  LOGIN_MAX_ATTEMPTS,
  clearLoginAttempts,
  formatCountdownMMSS,
  getLockoutRemainingSeconds,
  recordLocalFailedAttempt,
  setLockoutFromServer,
} from '../../utils/loginRateLimit';

// [SỬA NỘI DUNG ẢNH NỀN ĐĂNG NHẬP ADMIN] Thay link ảnh ô tô nền toàn màn hình ở mảng bên dưới
const CAR_RENTAL_IMAGES = [
  'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1920&q=85',
  'https://images.unsplash.com/photo-1580273916550-e323be2ae537?auto=format&fit=crop&w=1920&q=85',
  'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1920&q=85'
];

export default function AdminLogin() {
  const { language, toggleLanguage } = useLanguage();
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [bgIndex, setBgIndex] = useState(0);

  const usernameInputRef = useRef<HTMLInputElement>(null);
  const currentCoreLockKey = username.trim() ? `core:${username.trim().toLowerCase()}` : '';

  useEffect(() => {
    const syncLock = () => {
      if (!currentCoreLockKey) {
        setLockoutSeconds(0);
        return;
      }
      setLockoutSeconds(getLockoutRemainingSeconds(currentCoreLockKey));
    };
    syncLock();
    const timer = window.setInterval(syncLock, 1000);
    return () => window.clearInterval(timer);
  }, [currentCoreLockKey]);

  useEffect(() => {
    usernameInputRef.current?.focus();
  }, []);

  const handleImageError = () => {
    setBgIndex((prev) =>
      prev + 1 < CAR_RENTAL_IMAGES.length ? prev + 1 : prev
    );
  };

  const handleKeyEvent = (e: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(e.getModifierState('CapsLock'));
  };

  // Đối chiếu tài khoản mẫu, từ chối tài khoản bị khóa, đồng bộ dữ liệu nền tảng và lưu thông tin phiên khi đăng nhập.
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;

    setIsLoading(true);
    setError('');

    const cleanUsername = username.trim();
    const lockKey = `core:${cleanUsername.toLowerCase()}`;
    const activeLockSec = getLockoutRemainingSeconds(lockKey);
    if (activeLockSec > 0) {
      setLockoutSeconds(activeLockSec);
      setError(
        language === 'en'
          ? `Account is temporarily locked for ${LOGIN_LOCKOUT_MINUTES} minutes after ${LOGIN_MAX_ATTEMPTS} failed attempts. Try again in ${formatCountdownMMSS(activeLockSec)}.`
          : `Tài khoản đang bị tạm khóa đăng nhập trong ${LOGIN_LOCKOUT_MINUTES} phút do nhập sai mật khẩu ${LOGIN_MAX_ATTEMPTS} lần liên tiếp. Vui lòng thử lại sau ${formatCountdownMMSS(activeLockSec)}.`
      );
      setIsLoading(false);
      return;
    }

    // 1. Thử xác thực trực tiếp với Backend API Core Admin
    try {
      const beRes = await coreAdminService.login(cleanUsername, password);
      const data = beRes?.data || beRes;
      if (data && (data.token || data.admin)) {
        clearLoginAttempts(lockKey);
        setLockoutSeconds(0);
        const token = data.token || `sys_core_token_${Date.now()}`;
        const admin = data.admin || { role: 'SUPER_ADMIN', fullName: 'Root Administrator', username: cleanUsername };

        sessionStorage.setItem('sys_core_token', token);
        sessionStorage.setItem('sys_core_role', admin.role || 'SUPER_ADMIN');
        sessionStorage.setItem(
          'sys_core_admin_name',
          cleanAdminDisplayName(admin.fullName) || 'Root Administrator'
        );
        sessionStorage.setItem('sys_core_username', admin.username || cleanUsername);

        try {
          syncUnifiedPlatformData();
          window.dispatchEvent(new CustomEvent(PLATFORM_SYNC_EVENT));
        } catch {
          // Ignore
        }

        recordAdminAction('ĐĂNG NHẬP', 'Đăng nhập hệ thống quản trị Core Admin (API)', admin);
        setIsLoading(false);
        navigate('/overview/admin');
        return;
      }
    } catch (apiErr: unknown) {
      const parsedErr = asApiError(apiErr);
      const errorMsg = getErrorMessage(apiErr, '');
      const isLocalDev =
        typeof window !== 'undefined' &&
        ['localhost', '127.0.0.1'].includes(window.location.hostname);

      // Khi Backend đã trả về lỗi nghiệp vụ thật (sai mật khẩu, giới hạn 429, tài khoản bị khóa, sai username) -> hiển thị ngay, KHÔNG fallback che lỗi
      if (parsedErr.response) {
        if (parsedErr.response.status === 429) {
          const payload = parsedErr.response.data?.data;
          const retryHeader = Number(parsedErr.response.headers?.['retry-after'] || 0);
          const sec = setLockoutFromServer(
            lockKey,
            payload?.retryAfterSeconds || (retryHeader > 0 ? retryHeader : undefined),
            payload?.lockedUntil
          );
          setLockoutSeconds(sec);
        }
        setError(
          errorMsg ||
            (language === 'en'
              ? 'Invalid administrator credentials.'
              : 'Tên đăng nhập hoặc mật khẩu Quản trị viên không chính xác.')
        );
        setIsLoading(false);
        return;
      }

      // Trên môi trường Production (Internet) không tạo phiên Core Admin giả khi Backend không phản hồi
      if (!isLocalDev) {
        setError(
          language === 'en'
            ? 'Unable to connect to authentication server. Please try again.'
            : 'Không thể kết nối máy chủ xác thực Core Admin. Vui lòng thử lại.'
        );
        setIsLoading(false);
        return;
      }

      console.warn('Backend Core login unreachable on localhost, using local offline fallback:', apiErr);
    }

    // 2. Cơ chế fallback ngoại tuyến (chỉ khi localhost offline)
    setTimeout(() => {
      let accounts;
      try {
        accounts = getAdminAccounts();
      } catch {
        setError('Không thể đọc dữ liệu tài khoản trên trình duyệt.');
        setIsLoading(false);
        return;
      }

      const account = accounts.find(
        (item) =>
          item.username.toLowerCase() === cleanUsername.toLowerCase() &&
          item.password === password
      );

      // Không cho tài khoản đã bị khóa đăng nhập vào hệ thống.
      if (account?.isLocked) {
        setError(
          language === 'vi'
            ? 'Tài khoản đã bị khóa.'
            : 'This account is locked.'
        );
        setIsLoading(false);
        return;
      }

      if (account) {
        try {
          syncUnifiedPlatformData();
          window.dispatchEvent(new CustomEvent(PLATFORM_SYNC_EVENT));
          saveAdminAccounts(
            accounts.map((item) =>
              item.username === account.username
                ? { ...item, lastLogin: formatLastLogin(new Date().toISOString()) }
                : item
            )
          );
        } catch {
          setError('Không thể lưu dữ liệu tài khoản hoặc đồng bộ hệ thống trên trình duyệt.');
          setIsLoading(false);
          return;
        }

        clearLoginAttempts(lockKey);
        setLockoutSeconds(0);
        // Cấp session token để bảo vệ route và cho phép gọi axiosClient
        sessionStorage.setItem('sys_core_token', `sys_core_token_${account.username}_${Date.now()}`);
        sessionStorage.setItem('sys_core_role', account.role);
        sessionStorage.setItem('sys_core_admin_name', account.fullName);
        sessionStorage.setItem('sys_core_username', account.username);
        recordAdminAction('ĐĂNG NHẬP', 'Đăng nhập hệ thống quản trị', account);
        navigate('/overview/admin');
      } else {
        const failState = recordLocalFailedAttempt(lockKey);
        if (failState.locked) {
          setLockoutSeconds(failState.retryAfterSeconds);
          setError(
            language === 'vi'
              ? `Bạn đã nhập sai mật khẩu ${LOGIN_MAX_ATTEMPTS} lần liên tiếp. Tài khoản bị tạm khóa đăng nhập trong ${LOGIN_LOCKOUT_MINUTES} phút.`
              : `Too many failed attempts (${LOGIN_MAX_ATTEMPTS}). Account is temporarily locked for ${LOGIN_LOCKOUT_MINUTES} minutes.`
          );
        } else {
          setError(
            language === 'vi'
              ? `Tài khoản hoặc mật khẩu không chính xác. Còn ${failState.remainingAttempts} lần thử trước khi bị tạm khóa ${LOGIN_LOCKOUT_MINUTES} phút.`
              : `Invalid credentials. ${failState.remainingAttempts} attempt(s) remaining before a ${LOGIN_LOCKOUT_MINUTES}-minute lockout.`
          );
        }
        setIsLoading(false);
      }
    }, 350);
  };

  return (
    <div className="min-h-screen w-full relative flex flex-col justify-between bg-[var(--dl-admin-login-bg)] font-sans overflow-x-hidden selection:bg-sky-600 selection:text-white">
      {/* 1. ẢNH NỀN XE Ô TÔ TRÀN TOÀN MÀN HÌNH */}
      <div className="fixed inset-0 z-0">
        <img
          src={CAR_RENTAL_IMAGES[bgIndex]}
          onError={handleImageError}
          alt="DriveLinker Car Rental Platform"
          className="w-full h-full object-cover object-center"
        />
        {/* Lớp phủ tối cân đối toàn khung hình */}
        <div className="absolute inset-0 bg-[#0B1324]/50" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B1324]/80 via-transparent to-[#0B1324]/50" />
      </div>

      {/* 2. THANH HEADER TRONG SUỐT */}
      <header className="relative z-10 w-full px-6 sm:px-10 lg:px-16 py-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-white/15 backdrop-blur-md border border-white/20 flex items-center justify-center text-white shrink-0">
            <Car className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-lg tracking-tight text-white leading-none">
                DRIVELINKER
              </span>
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-white/15 text-slate-200 border border-white/15 backdrop-blur-sm leading-none">
                Admin
              </span>
            </div>
            <p className="text-[11px] text-slate-300 font-medium mt-1 leading-none">
              Drive Safe - Arrive Alive
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleLanguage}
          title={language === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
          className="text-xs font-medium text-white/90 hover:text-white px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 backdrop-blur-md transition-colors cursor-pointer"
        >
          {language === 'vi' ? 'VI' : 'EN'}
        </button>
      </header>

      {/* 3. KHUNG XÁC THỰC ĐĂNG NHẬP CĂN CHÍNH GIỮA MÀN HÌNH */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-6 py-6">
        <div className="w-full max-w-[400px] bg-white/95 backdrop-blur-md rounded-xl shadow-2xl border border-white/40 p-7 sm:p-8 text-slate-900">
          {/* [SỬA NỘI DUNG TIÊU ĐỀ ĐĂNG NHẬP ADMIN] Đổi tiêu đề & mô tả cổng System Admin song ngữ VI/EN */}
          <div className="mb-6 text-center">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              {language === 'vi' ? 'Xác thực System Admin' : 'System Admin Login'}
            </h1>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              {language === 'vi'
                ? 'Dành cho quản trị viên vận hành hệ thống và quản lý các đơn vị cho thuê xe.'
                : 'For system operators managing platform operations and rental partners.'}
            </p>
          </div>

          {lockoutSeconds > 0 ? (
            <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-medium flex items-start gap-2">
              <Clock className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
              <span>
                {language === 'vi'
                  ? `Tài khoản đã bị tạm khóa 15 phút do nhập sai ${LOGIN_MAX_ATTEMPTS} lần liên tiếp. Thử lại sau `
                  : `Account temporarily locked for 15 min after ${LOGIN_MAX_ATTEMPTS} failed attempts. Retry in `}
                <strong className="font-mono text-rose-700">{formatCountdownMMSS(lockoutSeconds)}</strong>.
              </span>
            </div>
          ) : error ? (
            <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          ) : null}

          <form onSubmit={handleLogin} className="space-y-4" autoComplete="off">
            <div>
              <label
                htmlFor="admin-username"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                {language === 'vi' ? 'Tên đăng nhập' : 'Username'}
              </label>
              <input
                ref={usernameInputRef}
                id="admin-username"
                type="text"
                required
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value.toUpperCase());
                  if (error) setError('');
                }}
                placeholder={
                  language === 'vi' ? 'Nhập mã quản trị viên' : 'Enter admin ID'
                }
                className="w-full h-10 px-3.5 bg-white border border-slate-300 rounded-lg text-sm font-mono uppercase text-slate-900 placeholder:font-sans placeholder:normal-case placeholder:text-slate-400 focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-colors"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="admin-password"
                  className="block text-xs font-medium text-slate-700"
                >
                  {language === 'vi' ? 'Mật khẩu' : 'Password'}
                </label>
                {capsLockOn && (
                  <span className="text-[11px] font-medium text-amber-600">
                    Caps Lock
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  id="admin-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onKeyUp={handleKeyEvent}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="••••••••"
                  className="w-full h-10 pl-3.5 pr-10 bg-white border border-slate-300 rounded-lg text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading || lockoutSeconds > 0}
              className="w-full h-10 mt-2 bg-[var(--dl-admin-login-bg)] hover:bg-[var(--dl-admin-login-btn-hover)] text-white text-sm font-medium rounded-lg flex items-center justify-center gap-2 transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
            >
              {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              {!isLoading && lockoutSeconds > 0 && <Clock className="w-4 h-4" />}
              <span>
                {isLoading
                  ? language === 'vi'
                    ? 'Đang xác thực...'
                    : 'Signing in...'
                  : lockoutSeconds > 0
                    ? language === 'vi'
                      ? `Tạm khóa (${formatCountdownMMSS(lockoutSeconds)})`
                      : `Locked (${formatCountdownMMSS(lockoutSeconds)})`
                    : language === 'vi'
                      ? 'Đăng nhập'
                      : 'Sign in'}
              </span>
            </button>
          </form>

            {import.meta.env.DEV && (
              <div className="mt-4 p-3 bg-slate-50 border border-slate-200/90 rounded-xl text-left text-xs text-slate-600 space-y-1.5">
                <div className="font-bold text-slate-700 flex items-center justify-between">
                  <span>{language === 'vi' ? 'Tài khoản Quản trị mẫu (Dev):' : 'Demo Admin Accounts (Dev):'}</span>
                  <span className="text-[10px] text-slate-400 font-normal">Local Dev Only</span>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => { setUsername('adminan'); setPassword('123456'); }}
                    className="px-2 py-1 bg-white hover:bg-sky-50 hover:text-sky-700 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700 transition cursor-pointer"
                  >
                    adminan
                  </button>
                  <button
                    type="button"
                    onClick={() => { setUsername('adminlong'); setPassword('123456'); }}
                    className="px-2 py-1 bg-white hover:bg-sky-50 hover:text-sky-700 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700 transition cursor-pointer"
                  >
                    adminlong
                  </button>
                  <button
                    type="button"
                    onClick={() => { setUsername('superadmin'); setPassword('Password@123'); }}
                    className="px-2 py-1 bg-white hover:bg-sky-50 hover:text-sky-700 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700 transition cursor-pointer"
                  >
                    superadmin
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 pt-3 border-t border-slate-200/80 text-center">
            <Link
              to="/portal/login"
              className="inline-flex items-center justify-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>
                {language === 'vi'
                  ? 'Đăng nhập cổng doanh nghiệp'
                  : 'Enterprise portal login'}
              </span>
            </Link>
          </div>
        </div>
      </main>

      {/* 4. FOOTER */}
      <footer className="relative z-10 px-6 sm:px-10 lg:px-16 py-4 flex items-center justify-between text-xs text-slate-300/80">
        <span>© 2026 DriveLinker</span>
        <span className="hidden md:inline text-slate-300/70">
          {language === 'vi'
            ? 'Nền tảng quản lý điều hành và cho thuê xe ô tô'
            : 'Car rental operations and fleet management platform'}
        </span>
        <span className="font-mono">v2.6</span>
      </footer>
    </div>
  );
}
