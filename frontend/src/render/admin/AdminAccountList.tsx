import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  getAdminAccounts,
  saveAdminAccounts,
  formatLastLogin,
  cleanAdminDisplayName
} from './adminAccounts';
import { recordAdminAction } from './adminAudit';
import type { AdminAccount, AdminRole } from './adminAccounts';
import { ArrowLeft, Search, ShieldCheck, Users, Globe } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../../context/languageStore';
import coreAdminService from '../../api/coreAdminService';
import { hasRealCoreToken } from '../../api/axiosClient';
import { getErrorMessage } from '../../utils/errorUtils';
import {
  PLATFORM_SYNC_EVENT,
  LEGACY_PLATFORM_SYNC_EVENT,
  emitPlatformSyncEvents,
} from './adminBillingShared';

type ExtendedAdminAccount = AdminAccount & {
  phone?: string;
  status?: 'ACTIVE' | 'LOCKED';
};

const roleNamesVi: Record<AdminRole, string> = {
  SUPER_ADMIN: 'Quản trị hệ thống',
  SUPPORT_ADMIN: 'Hỗ trợ kỹ thuật',
  BILLING_ADMIN: 'Quản lý thanh toán',
};

const roleNamesEn: Record<AdminRole, string> = {
  SUPER_ADMIN: 'System Administrator',
  SUPPORT_ADMIN: 'Technical Support',
  BILLING_ADMIN: 'Billing Manager',
};

const emitPlatformSync = (): void => {
  emitPlatformSyncEvents();
};

const isAccountLocked = (account: ExtendedAdminAccount): boolean => {
  if (typeof account.isLocked === 'boolean') return account.isLocked;
  return account.status === 'LOCKED';
};

interface AdminAccountListProps {
  embedded?: boolean;
}

export default function AdminAccountList({ embedded = false }: AdminAccountListProps) {
  const { language, toggleLanguage } = useLanguage();
  const isEn = language === 'en';
  const roleNames = isEn ? roleNamesEn : roleNamesVi;
  const formatDisplayLastLogin = (val?: string) => {
    const formatted = formatLastLogin(val);
    if (isEn && formatted === 'Chưa đăng nhập') return 'Never logged in';
    return formatted;
  };
  const [accounts, setAccounts] = useState<ExtendedAdminAccount[]>(() => {
    try { return getAdminAccounts() as ExtendedAdminAccount[]; } catch { return []; }
  });
  const [error, setError] = useState(() => {
    try { getAdminAccounts(); return ''; } catch { return 'Không thể đọc dữ liệu tài khoản mẫu trên trình duyệt.'; }
  });
  const [notice, setNotice] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [passwordTarget, setPasswordTarget] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [form, setForm] = useState({
    fullName: '',
    username: '',
    email: '',
    phone: '',
    role: 'SUPPORT_ADMIN' as AdminRole,
    password: ''
  });
  const currentUsername = sessionStorage.getItem('sys_core_username');
  const isSuperAdmin = sessionStorage.getItem('sys_core_role') === 'SUPER_ADMIN';
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('ALL');
  const [status, setStatus] = useState('ALL');

  useEffect(() => {
    const syncAccounts = () => {
      try {
        setAccounts(getAdminAccounts() as ExtendedAdminAccount[]);
      } catch {
        // Giữ danh sách hiện tại nếu không đọc được
      }
    };

    const loadRemoteAccounts = async () => {
      try {
        const res = await coreAdminService.getAccounts();
        const fetched = res?.data || res;
        if (Array.isArray(fetched) && fetched.length > 0) {
          const normalized = fetched.map((raw: Record<string, unknown>): ExtendedAdminAccount => {
            const roleVal = String(raw.role || 'SUPPORT_ADMIN') as AdminRole;
            const statusVal = String(raw.status || '').toUpperCase();
            return {
              id: String(raw.id ?? ''),
              username: String(raw.username ?? ''),
              fullName: cleanAdminDisplayName(String(raw.fullName ?? '')) || String(raw.username ?? ''),
              email: String(raw.email ?? ''),
              role: roleVal,
              lastLogin: String(raw.lastLogin ?? raw.lastLoginAt ?? 'Chưa đăng nhập'),
              password: String(raw.password ?? ''),
              phone: String(raw.phone ?? ''),
              status: statusVal === 'LOCKED' ? 'LOCKED' : 'ACTIVE',
              isLocked: typeof raw.isLocked === 'boolean' ? raw.isLocked : statusVal === 'LOCKED',
            };
          });
          setAccounts(normalized);
          saveAdminAccounts(normalized as AdminAccount[]);
        }
      } catch {
        // fallback to local
      }
    };

    syncAccounts();
    loadRemoteAccounts();

    window.addEventListener(PLATFORM_SYNC_EVENT, syncAccounts);
    window.addEventListener(LEGACY_PLATFORM_SYNC_EVENT, syncAccounts);
    window.addEventListener('storage', syncAccounts);
    return () => {
      window.removeEventListener(PLATFORM_SYNC_EVENT, syncAccounts);
      window.removeEventListener(LEGACY_PLATFORM_SYNC_EVENT, syncAccounts);
      window.removeEventListener('storage', syncAccounts);
    };
  }, []);
// Tìm tài khoản theo thông tin cá nhân và lọc theo vai trò, trạng thái.
  const filteredAccounts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('vi');
    return accounts.filter((account) => {
      const locked = isAccountLocked(account);
      const currentStatus = locked ? 'LOCKED' : 'ACTIVE';
      const matchesQuery = [
        account.fullName,
        account.username,
        account.email,
        account.phone || ''
      ].some((value) => (value ?? '').toLocaleLowerCase('vi').includes(query));

      return (
        matchesQuery &&
        (role === 'ALL' || account.role === role) &&
        (status === 'ALL' || currentStatus === status)
      );
    });
  }, [accounts, search, role, status]);

  const commit = (next: ExtendedAdminAccount[], message: string) => {
    try {
      getAdminAccounts();
      saveAdminAccounts(next as AdminAccount[]);
      setAccounts(next);
      setError('');
      setNotice(message);
      emitPlatformSync();
      return true;
    } catch {
      setError(
        isEn
          ? 'Could not save changes to browser storage. Please try again.'
          : 'Không thể lưu thay đổi trên trình duyệt. Vui lòng thử lại.'
      );
      return false;
    }
  };
// Kiểm tra thông tin và thêm tài khoản admin mới.
  const addAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sessionStorage.getItem('sys_core_role') !== 'SUPER_ADMIN') {
      setError(
        isEn
          ? 'Only Super Admin can create Core Admin accounts.'
          : 'Chỉ Super Admin mới có quyền thêm tài khoản Quản trị lõi.'
      );
      return;
    }
    const username = form.username.trim().toLowerCase();
    if (!form.fullName.trim() || !username || !form.email.trim() || !form.phone.trim()) {
      setError(
        isEn
          ? 'Please fill in all account details.'
          : 'Vui lòng nhập đầy đủ thông tin tài khoản.'
      );
      return;
    }
    if (!/^[a-z0-9._-]+$/.test(username)) {
      setError(
        isEn
          ? 'Username may only contain letters (a-z), numbers, dots, underscores, or hyphens.'
          : 'Username chỉ được chứa chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.'
      );
      return;
    }
    if (form.password.length < 8) {
      setError(
        isEn
          ? 'Password must be at least 8 characters.'
          : 'Mật khẩu phải có ít nhất 8 ký tự.'
      );
      return;
    }
    if (accounts.some((item) => item.username.toLowerCase() === username || item.email.toLowerCase() === form.email.trim().toLowerCase())) {
      setError(
        isEn
          ? 'Username or email already exists.'
          : 'Username hoặc email đã tồn tại.'
      );
      return;
    }

    const cleanPhone = form.phone.trim();
    const account: ExtendedAdminAccount = {
      id: `adm-${Date.now()}`,
      username,
      password: form.password,
      fullName: form.fullName.trim(),
      email: form.email.trim(),
      phone: cleanPhone,
      role: form.role,
      isLocked: false,
      lastLogin: 'Chưa đăng nhập'
    };

    if (hasRealCoreToken()) {
      try {
        const createdRes = await coreAdminService.createAccount({
          username,
          password: form.password,
          fullName: form.fullName.trim(),
          email: form.email.trim(),
          role: form.role
        });
        const createdData = createdRes?.data || createdRes;
        if (createdData?.id) {
          account.id = String(createdData.id);
        }
      } catch (apiErr: unknown) {
        setError(
          getErrorMessage(
            apiErr,
            isEn ? 'Failed to create account on server.' : 'Không thể tạo tài khoản trên hệ thống.'
          )
        );
        return;
      }
    }

    if (
      commit(
        [...accounts, account],
        isEn ? `Added account ${username}.` : `Đã thêm tài khoản ${username}.`
      )
    ) {
      recordAdminAction('THÊM MỚI', `Tạo tài khoản ${username} • ${form.role}`);
      emitPlatformSync();
      setForm({ fullName: '', username: '', email: '', phone: '', role: 'SUPPORT_ADMIN', password: '' });
      setShowAdd(false);
    }
  };
// Cho phép Super Admin khóa hoặc mở khóa tài khoản dưới quyền.
  const toggleLock = async (account: ExtendedAdminAccount) => {
    if (sessionStorage.getItem('sys_core_role') !== 'SUPER_ADMIN') {
      setError(
        isEn
          ? 'Only Super Admin can lock or unlock accounts.'
          : 'Chỉ Super Admin có quyền khóa hoặc mở khóa tài khoản.'
      );
      return;
    }
    if (account.role === 'SUPER_ADMIN') {
      setError(
        isEn
          ? 'Super Admin accounts cannot lock or unlock each other.'
          : 'Các tài khoản Super Admin không thể khóa hoặc mở khóa tài khoản của nhau.'
      );
      return;
    }
    if (account.username === currentUsername) {
      setError(
        isEn
          ? 'You cannot lock the currently signed-in account.'
          : 'Bạn không thể khóa tài khoản đang đăng nhập.'
      );
      return;
    }

    const currentlyLocked = isAccountLocked(account);
    const nextLocked = !currentlyLocked;
    if (
      !window.confirm(
        isEn
          ? `${nextLocked ? 'Lock' : 'Unlock'} account ${account.username}?`
          : `${nextLocked ? 'Khóa' : 'Mở khóa'} tài khoản ${account.username}?`
      )
    ) return;

    if (hasRealCoreToken() && /^\d+$/.test(String(account.id))) {
      try {
        await coreAdminService.toggleAccountLock(account.id, nextLocked ? 'LOCKED' : 'ACTIVE');
      } catch (apiErr: unknown) {
        setError(
          getErrorMessage(
            apiErr,
            isEn
              ? 'Could not update account status on server.'
              : 'Không thể cập nhật trạng thái tài khoản trên hệ thống.'
          )
        );
        return;
      }
    }

    const nextAccounts = accounts.map((item) =>
      item.username === account.username
        ? { ...item, isLocked: nextLocked }
        : item
    );

    if (
      commit(
        nextAccounts,
        isEn
          ? `${nextLocked ? 'Locked' : 'Unlocked'} account ${account.username}.`
          : `Đã ${nextLocked ? 'khóa' : 'mở khóa'} tài khoản ${account.username}.`
      )
    ) {
      recordAdminAction(nextLocked ? 'KHÓA' : 'MỞ KHÓA', `Tài khoản ${account.username}`);
      emitPlatformSync();
    }
  };
// Kiểm tra mật khẩu hiện tại trước khi lưu mật khẩu mới (đồng bộ Backend khi dùng JWT thật).
  const changePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const signedInUsername = sessionStorage.getItem('sys_core_username');
    if (!signedInUsername || passwordTarget !== signedInUsername) {
      setError(
        isEn
          ? 'You can only change your own password.'
          : 'Bạn chỉ có thể đổi mật khẩu của chính mình.'
      );
      return;
    }
    if (newPassword.length < 6) {
      setError(
        isEn
          ? 'Password must be at least 6 characters.'
          : 'Mật khẩu phải có ít nhất 6 ký tự.'
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(
        isEn
          ? 'Password confirmation does not match.'
          : 'Mật khẩu xác nhận không khớp.'
      );
      return;
    }

    let latestAccounts: ExtendedAdminAccount[];
    try {
      latestAccounts = getAdminAccounts() as ExtendedAdminAccount[];
    } catch {
      latestAccounts = accounts;
    }
    const account =
      accounts.find((item) => item.username === signedInUsername) ||
      latestAccounts.find((item) => item.username === signedInUsername);

    if (hasRealCoreToken()) {
      const targetId = account?.id && /^\d+$/.test(String(account.id)) ? String(account.id) : '';
      if (!targetId) {
        setError(
          isEn
            ? 'Admin account ID not found on server. Please reload.'
            : 'Không tìm thấy ID tài khoản quản trị trên máy chủ. Vui lòng tải lại trang.'
        );
        return;
      }
      try {
        await coreAdminService.updateAccount(targetId, {
          currentPassword,
          newPassword,
        });
      } catch (apiErr: unknown) {
        setError(
          getErrorMessage(
            apiErr,
            isEn ? 'Failed to change password on server.' : 'Không thể đổi mật khẩu trên máy chủ.'
          )
        );
        return;
      }
      recordAdminAction('ĐỔI MẬT KHẨU', `Đổi mật khẩu tài khoản ${signedInUsername}`);
      emitPlatformSync();
      setError('');
      setNotice(
        isEn
          ? `Password updated for ${passwordTarget}.`
          : `Đã đổi mật khẩu cho ${passwordTarget} trên hệ thống.`
      );
      setPasswordTarget(null);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      return;
    }

    if (!account || account.password !== currentPassword) {
      setError(isEn ? 'Current password is incorrect.' : 'Mật khẩu hiện tại không chính xác.');
      return;
    }
    if (
      commit(
        latestAccounts.map((item) =>
          item.username === passwordTarget ? { ...item, password: newPassword } : item
        ),
        isEn
          ? `Password updated for ${passwordTarget}.`
          : `Đã đổi mật khẩu cho ${passwordTarget}.`
      )
    ) {
      recordAdminAction('ĐỔI MẬT KHẨU', `Đổi mật khẩu tài khoản ${signedInUsername}`);
      emitPlatformSync();
      setPasswordTarget(null);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    }
  };

  const controlClass = 'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20';

  const content = (
    <div className={embedded ? 'w-full space-y-4 sm:space-y-5' : 'mx-auto max-w-6xl space-y-5'}>
      {!embedded && (
        <Link to="/overview/admin" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-600 hover:text-sky-600 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-600">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />{' '}
          {isEn ? 'Back to Admin Portal' : 'Quay lại doanh nghiệp'}
        </Link>
      )}
      <div className={`${embedded ? 'flex flex-wrap items-center justify-end gap-3' : 'mt-2 flex flex-wrap items-start justify-between gap-4'}`}>
        {!embedded && <div>
          <h1 className="flex items-center gap-3 text-2xl font-extrabold text-slate-900 sm:text-3xl"><Users className="h-7 w-7 text-sky-600" aria-hidden="true" /> {isEn ? 'Admin Accounts' : 'Tài khoản Admin'}</h1>
          <p className="mt-1.5 text-sm text-slate-500">{isEn ? 'System administrator accounts and access permissions.' : 'Danh sách tài khoản quản trị hệ thống và thông tin truy cập.'}</p>
        </div>}
        <div className="flex flex-wrap items-center gap-2.5">
          {!embedded && (
            <button
              type="button"
              onClick={toggleLanguage}
              className="h-9 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:border-sky-300 hover:bg-sky-50/50 transition-colors shadow-xs cursor-pointer"
              title={language === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
            >
              <Globe className="h-3.5 w-3.5 text-sky-500" />
              <span>{language === 'vi' ? 'VI' : 'EN'}</span>
            </button>
          )}
          {sessionStorage.getItem('sys_core_role') === 'SUPER_ADMIN' && (
            <button type="button" onClick={() => { setShowAdd(!showAdd); setPasswordTarget(null); setError(''); setNotice(''); }} className="h-9 rounded-xl bg-[var(--dl-admin-primary)] px-4 text-xs font-bold text-white hover:bg-[var(--dl-admin-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 transition-all shadow-xs shadow-sky-500/20 cursor-pointer active:scale-95">
              {showAdd ? (isEn ? 'Close Form' : 'Đóng biểu mẫu') : (isEn ? 'Add Account' : 'Thêm tài khoản')}
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      {showAdd && <form onSubmit={addAccount} className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-xs">
        <h2 className="text-base font-bold text-slate-900">{isEn ? 'Add Admin Account' : 'Thêm tài khoản Admin'}</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="text-xs font-semibold text-slate-700">{isEn ? 'Full Name' : 'Họ tên'}<input required value={form.fullName} onChange={e => setForm({ ...form, fullName: e.target.value })} className={`${controlClass} mt-1`} /></label>
          <label className="text-xs font-semibold text-slate-700">Username<input required value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} className={`${controlClass} mt-1`} autoComplete="off" /></label>
          <label className="text-xs font-semibold text-slate-700">Email<input required type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className={`${controlClass} mt-1`} /></label>
          <label className="text-xs font-semibold text-slate-700">{isEn ? 'Phone Number' : 'Số điện thoại'}<input required type="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} className={`${controlClass} mt-1`} /></label>
          <label className="text-xs font-semibold text-slate-700">{isEn ? 'Role' : 'Vai trò'}<select value={form.role} onChange={e => setForm({ ...form, role: e.target.value as AdminRole })} className={`${controlClass} mt-1`}><option value="SUPER_ADMIN">Super Admin</option><option value="SUPPORT_ADMIN">Support Admin</option><option value="BILLING_ADMIN">Billing Admin</option></select></label>
          <label className="text-xs font-semibold text-slate-700">{isEn ? 'Password · Min 8 characters' : 'Mật khẩu · Tối thiểu 8 ký tự'}<input required type="password" minLength={8} value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} className={`${controlClass} mt-1`} autoComplete="new-password" /></label>
        </div><div className="mt-5 flex gap-2.5"><button type="submit" className="h-9 rounded-xl bg-[var(--dl-admin-primary)] px-4 text-xs font-bold text-white hover:bg-[var(--dl-admin-primary-hover)] shadow-xs cursor-pointer">{isEn ? 'Save Account' : 'Lưu tài khoản'}</button><button type="button" onClick={() => { setShowAdd(false); setError(''); }} className="h-9 rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">{isEn ? 'Cancel' : 'Hủy'}</button></div>
      </form>}
      {passwordTarget && <form onSubmit={changePassword} className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-xs">
        <h2 className="text-base font-bold text-slate-900">{isEn ? `Change Password: ${passwordTarget}` : `Đổi mật khẩu: ${passwordTarget}`}</h2>
        <label className="mt-4 block text-xs font-semibold text-slate-700">{isEn ? 'Current Password' : 'Mật khẩu hiện tại'}<input type="password" required value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} autoComplete="current-password" className={`${controlClass} mt-1`} /></label>
        <div className="mt-4 grid gap-4 sm:grid-cols-2"><label className="text-xs font-semibold text-slate-700">{isEn ? 'New Password · Min 6 characters' : 'Mật khẩu mới · Tối thiểu 6 ký tự'}<input type="password" required minLength={6} value={newPassword} onChange={e => setNewPassword(e.target.value)} autoComplete="new-password" className={`${controlClass} mt-1`} /></label><label className="text-xs font-semibold text-slate-700">{isEn ? 'Confirm Password' : 'Xác nhận mật khẩu'}<input type="password" required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} autoComplete="new-password" className={`${controlClass} mt-1`} /></label></div>
        <div className="mt-5 flex gap-2.5"><button type="submit" className="h-9 rounded-xl bg-[var(--dl-admin-primary)] px-4 text-xs font-bold text-white hover:bg-[var(--dl-admin-primary-hover)] shadow-xs cursor-pointer">{isEn ? 'Save Password' : 'Lưu mật khẩu'}</button><button type="button" onClick={() => { setPasswordTarget(null); setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); setError(''); }} className="h-9 rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">{isEn ? 'Cancel' : 'Hủy'}</button></div>
      </form>}
      <div className="rounded-2xl border border-slate-200/80 bg-white shadow-xs overflow-hidden">
        <div className="border-b border-slate-100 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">{isEn ? 'Account List' : 'Danh sách tài khoản'}</h2>
              <p className="mt-0.5 text-xs text-slate-500">{filteredAccounts.length} / {accounts.length} {isEn ? 'accounts' : 'tài khoản'}</p>
            </div>
            <span className="p-2 rounded-xl bg-sky-50 text-sky-600 border border-sky-100/80">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-4 grid gap-3.5 md:grid-cols-[minmax(0,1fr)_200px_180px]">
            <div><label htmlFor="admin-search" className="mb-1.5 block text-xs font-semibold text-slate-700">{isEn ? 'Search' : 'Tìm kiếm'}</label><div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" /><input id="admin-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={isEn ? 'Name, username, email or phone' : 'Tên, username, email hoặc số điện thoại'} className={`${controlClass} pl-9`} /></div></div>
            <div><label htmlFor="admin-role" className="mb-1.5 block text-xs font-semibold text-slate-700">{isEn ? 'Role' : 'Vai trò'}</label><select id="admin-role" value={role} onChange={(event) => setRole(event.target.value)} className={controlClass}><option value="ALL">{isEn ? 'All Roles' : 'Tất cả vai trò'}</option><option value="SUPER_ADMIN">Super Admin</option><option value="SUPPORT_ADMIN">Support Admin</option><option value="BILLING_ADMIN">Billing Admin</option></select></div>
            <div><label htmlFor="admin-status" className="mb-1.5 block text-xs font-semibold text-slate-700">{isEn ? 'Status' : 'Trạng thái'}</label><select id="admin-status" value={status} onChange={(event) => setStatus(event.target.value)} className={controlClass}><option value="ALL">{isEn ? 'All Statuses' : 'Tất cả trạng thái'}</option><option value="ACTIVE">{isEn ? 'Active' : 'Đang hoạt động'}</option><option value="LOCKED">{isEn ? 'Locked' : 'Đã khóa'}</option></select></div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
              <tr>
                <th scope="col" className="px-5 py-4">{isEn ? 'Account' : 'Tài khoản'}</th>
                <th scope="col" className="px-5 py-4">{isEn ? 'Contact' : 'Liên hệ'}</th>
                <th scope="col" className="px-5 py-4">{isEn ? 'Role' : 'Vai trò'}</th>
                <th scope="col" className="px-5 py-4">{isEn ? 'Status' : 'Trạng thái'}</th>
                <th scope="col" className="px-5 py-4">{isEn ? 'Last Login' : 'Đăng nhập cuối'}</th>
                <th scope="col" className="px-5 py-4">{isEn ? 'Actions' : 'Thao tác'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredAccounts.map((account, idx) => {
                const locked = isAccountLocked(account);
                return (
                  <tr key={`admin-acc-${account.username}-${idx}`} className="align-top">
                    <td className="px-5 py-4"><div className="font-semibold text-slate-900">{cleanAdminDisplayName(account.fullName) || account.username}</div><div className="mt-1 text-slate-600">{account.username}</div></td>
                    <td className="px-5 py-4"><div>{account.email}</div><div className="mt-1 text-slate-600">{account.phone || '--'}</div></td>
                    <td className="px-5 py-4"><div className="font-medium">{roleNames[account.role]}</div><div className="mt-1 text-xs text-slate-600">{account.role}</div></td>
                    <td className="px-5 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${!locked ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{!locked ? (isEn ? 'Active' : 'Đang hoạt động') : (isEn ? 'Locked' : 'Đã khóa')}</span></td>
                    <td className="whitespace-nowrap px-5 py-4 text-slate-600">{formatDisplayLastLogin(account.lastLogin)}</td>
                    <td className="px-5 py-4">
                      <div className="flex flex-col items-start gap-2">
                        {isSuperAdmin && account.username !== currentUsername && account.role !== 'SUPER_ADMIN' && (
                          <button type="button" onClick={() => toggleLock(account)} className="text-sm font-semibold text-rose-700 underline underline-offset-2 cursor-pointer">
                            {!locked ? (isEn ? 'Lock' : 'Khóa') : (isEn ? 'Unlock' : 'Mở khóa')}
                          </button>
                        )}
                        {isSuperAdmin && account.role === 'SUPER_ADMIN' && account.username !== currentUsername && (
                          <span className="text-xs text-slate-400">{isEn ? 'Cannot lock' : 'Không thể khóa'}</span>
                        )}
                        {account.username === currentUsername && (
                          <button type="button" onClick={() => { setPasswordTarget(account.username); setShowAdd(false); setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); setError(''); setNotice(''); }} className="whitespace-nowrap text-sm font-semibold text-sky-600 hover:text-sky-700 underline underline-offset-2 cursor-pointer">
                            {isEn ? 'Change Password' : 'Đổi mật khẩu'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredAccounts.length === 0 && <tr><td colSpan={6} className="px-5 py-12 text-center text-slate-600">{isEn ? 'No matching accounts found. Try adjusting your filters.' : 'Không tìm thấy tài khoản phù hợp. Hãy thử thay đổi điều kiện lọc.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  if (embedded) return content;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-800 sm:px-8 sm:py-8">
      {content}
    </main>
  );
}
