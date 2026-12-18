/**
 * @file Login.tsx
 * @module Frontend/Auth
 * @description Phân hệ Xác thực & Điều hướng Đa doanh nghiệp (Multi-Tenant Authentication Gateway).
 * 
 * KIẾN TRÚC & QUY TRÌNH XỬ LÝ (ARCHITECTURE & DATA FLOW):
 * 1. Multi-Tenant Context:
 *    - Xác thực người dùng dựa trên bộ 3 thông tin: Mã Doanh nghiệp (Company Code), Tên đăng nhập (Username), Mật khẩu (Password).
 *    - Hỗ trợ bí danh linh hoạt (Alias normalization: CTA2026/CTYA26 -> COMPANY_A).
 * 
 * 2. Phân quyền vai trò (Role-Based Access Control - RBAC):
 *    - TENANT_ADMIN: Toàn quyền quản trị chi nhánh (xem doanh thu, duyệt giá, cấu hình mã bảo mật, quản lý tài khoản nhân viên).
 *    - TENANT_STAFF: Nhân viên vận hành (giám sát xe, lập hợp đồng, tạo yêu cầu duyệt giá; ẩn thông tin doanh thu nhạy cảm).
 * 
 * 3. Cơ chế Khả dụng cao (Resilient Fallback Mechanism):
 *    - Hệ thống ưu tiên đọc CSDL tùy biến (Custom Accounts từ `sys_accounts`) do Admin tạo từ trang Settings.
 *    - Tự động fallback về bộ dữ liệu hạt nhân `DEMO_DB` cho môi trường kiểm thử/thuyết trình ngoại tuyến.
 *    - Kiểm tra trạng thái khóa tài khoản (`status === 'LOCKED'`) trước khi cấp quyền truy cập.
 * 
 * 4. Quản lý Phiên làm việc (Session Persistence):
 *    - Ghi nhận thông tin phiên vào `localStorage` (`tenantId`, `tenantCode`, `tenantName`, `username`, `userRole`).
 *    - Dữ liệu này được các Interceptor của Axios (`axiosClient.ts`) tự động trích xuất gắn vào header trong mọi request.
 */

import { useLanguage } from '../context/languageStore';
import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import authService from '../api/authService';
import { asApiError, getErrorMessage } from '../utils/errorUtils';
import {
  LOGIN_LOCKOUT_MINUTES,
  LOGIN_MAX_ATTEMPTS,
  clearLoginAttempts,
  formatCountdownMMSS,
  getLockoutRemainingSeconds,
  recordLocalFailedAttempt,
  setLockoutFromServer,
} from '../utils/loginRateLimit';
import {
  User, Lock, Building2, AlertCircle,
  Eye, EyeOff, CheckCircle2, ArrowRight, ShieldCheck,
  Loader2, Globe, FileText, X, Clock
} from 'lucide-react';

interface StoredTenantSummary {
  id: string;
  name: string;
  code: string;
}

interface StoredAccountSummary {
  username?: string;
  email?: string;
  password?: string;
  role?: string;
  status?: string;
  tenantId?: string;
}

interface AccessibleTenantItem {
  id: string;
  code: string;
  name: string;
  role: string;
}

// === CƠ SỞ DỮ LIỆU GIẢ LẬP (MOCK DATABASE FRONTEND CHO MÔI TRƯỜNG OFFLINE / TEST) ===
const DEMO_DB = {
  tenants: [
    { id: 'COMPANY_A', name: 'Demo CTY A', code: 'CTA2026' },
    { id: 'COMPANY_B', name: 'Demo CTY B', code: 'CTB2026' },
    { id: 'COMPANY_C', name: 'Demo CTY C', code: 'CTC2026' },
    { id: 'CORE', name: 'Admin chuẩn bị bảo vệ đồ án', code: 'ADMIN' }
  ],
  users: [
    // dữ liệu công ty A, B - chung 1 chủ nhưng sẽ có phân luồng ra 
    { username: 'owner.an', password: '123456', access: { 'COMPANY_A': 'TENANT_ADMIN', 'COMPANY_B': 'TENANT_ADMIN' } },
    // owner.binh chỉ được xem dữ liệu công ty B (khớp seed.ts)
    { username: 'owner.binh', password: '123456', access: { 'COMPANY_B': 'TENANT_ADMIN' } },
    // owner.long chỉ được xem dữ liệu công ty A
    { username: 'owner.long', password: '123456', access: { 'COMPANY_A': 'TENANT_ADMIN' } },
    // staff công ty a
    { username: 'staff.a', password: '123456', access: { 'COMPANY_A': 'TENANT_STAFF' } },
    //staff công ty b
    { username: 'staff.b', password: '123456', access: { 'COMPANY_B': 'TENANT_STAFF' } },
    // dữ liệu công ty C
    { username: 'owner.c', password: '123456', access: { 'COMPANY_C': 'TENANT_ADMIN' } },
    { username: 'staff.c', password: '123456', access: { 'COMPANY_C': 'TENANT_STAFF' } },
  ]
};
// ==================================================================================

export default function Login() {
  const { language, toggleLanguage } = useLanguage();

  // Khởi tạo từ thông tin đã chọn "Ghi nhớ" (chỉ lưu mã công ty & username, tuyệt đối không lưu mật khẩu)
  const [tenantCode, setTenantCode] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('dl_remembered_login_v1') || 'null');
      return typeof saved?.tenantCode === 'string' ? saved.tenantCode : '';
    } catch {
      return '';
    }
  });
  const [username, setUsername] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('dl_remembered_login_v1') || 'null');
      return typeof saved?.username === 'string' ? saved.username : '';
    } catch {
      return '';
    }
  });
  const [password, setPassword] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => {
    try {
      return Boolean(localStorage.getItem('dl_remembered_login_v1'));
    } catch {
      return false;
    }
  });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);

  const navigate = useNavigate();

  const currentLockKey =
    tenantCode.trim() && username.trim()
      ? `tenant:${tenantCode.trim().toUpperCase()}:${username.trim().toLowerCase()}`
      : '';

  // Đồng bộ đồng hồ đếm ngược khóa tạm thời 15 phút theo tài khoản đang nhập
  useEffect(() => {
    const syncRemaining = () => {
      if (!currentLockKey) {
        setLockoutSeconds(0);
        return;
      }
      setLockoutSeconds(getLockoutRemainingSeconds(currentLockKey));
    };
    syncRemaining();
    const timer = window.setInterval(syncRemaining, 1000);
    return () => window.clearInterval(timer);
  }, [currentLockKey]);

  useEffect(() => {
    if (!legalModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLegalModal(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [legalModal]);

  useEffect(() => {
    try {
      const stored: StoredTenantSummary[] = JSON.parse(localStorage.getItem('sys_tenants') || '[]');
      if (stored.length === 0 || stored.some((t) => t.code === 'CTYA26')) {
        localStorage.setItem('sys_tenants', JSON.stringify([
          { id: 'COMPANY_A', name: 'Demo CTY A', code: 'CTA2026' },
          { id: 'COMPANY_B', name: 'Demo CTY B', code: 'CTB2026' },
          { id: 'COMPANY_C', name: 'Demo CTY C', code: 'CTC2026' }
        ]));
      }
      // Đồng bộ mật khẩu cho các tài khoản hệ thống (sys_accounts)
      const accounts: StoredAccountSummary[] = JSON.parse(localStorage.getItem('sys_accounts') || '[]');
      if (accounts.length > 0 && accounts.some((a) => !a.password)) {
        const fixedAccounts = accounts.map((a) => ({ ...a, password: a.password || '123456' }));
        localStorage.setItem('sys_accounts', JSON.stringify(fixedAccounts));
      }
    } catch {
      // ignore
    }
  }, []);

  /**
   * Tự động nhận diện và truy xuất thông tin Doanh nghiệp thời gian thực (Realtime Lookup)
   * khi người dùng nhập Mã đăng nhập (Company Code).
   * @returns {Object|null} Thông tin tenant khớp với mã hoặc null nếu chưa hợp lệ
   */
  const getMatchedTenant = () => {
    if (!tenantCode || !tenantCode.trim()) return null;
    const code = tenantCode.trim().toUpperCase();
    const stored: StoredTenantSummary[] = JSON.parse(localStorage.getItem('sys_tenants') || '[]');
    let match = DEMO_DB.tenants.find(t => t.code === code) || stored.find((t) => t.code === code);
    if (!match) {
      if (code === 'CTA2026' || code === 'CTYA26') match = DEMO_DB.tenants.find(t => t.id === 'COMPANY_A');
      else if (code === 'CTB2026' || code === 'CTYB26') match = DEMO_DB.tenants.find(t => t.id === 'COMPANY_B');
      else if (code === 'CTC2026' || code === 'CTYC26') match = DEMO_DB.tenants.find(t => t.id === 'COMPANY_C');
    }
    return match;
  };
  const matchedTenant = getMatchedTenant();

  /**
   * Xử lý xác thực đăng nhập (Form Submission Handler) cho hệ thống Đa doanh nghiệp (Multi-Tenant).
   * 
   * THUẬT TOÁN & CÁC BƯỚC XỬ LÝ (ALGORITHM & CONTROL FLOW):
   * 
   * Bước 1: Chuẩn hóa dữ liệu đầu vào:
   *   - Mã doanh nghiệp (tenantCode) được chuyển sang chữ hoa (in hoa), loại bỏ khoảng trắng thừa.
   *   - Tên đăng nhập (username) được chuyển sang chữ thường (lowercase) để so sánh không phân biệt hoa thường.
   * 
   * Bước 2: Thử xác thực trực tiếp qua Backend API:
   *   - Gửi yêu cầu đăng nhập { companyCode, username, password } tới endpoint `/api/auth/login`.
   *   - Khi thành công: Lưu JWT token, định danh người dùng, vai trò (userRole), mã định danh doanh nghiệp (tenantId, tenantCode, tenantName).
   *   - Trích xuất danh sách doanh nghiệp liên kết (`accessibleTenants`) từ phản hồi backend. Nếu tài khoản có quyền truy cập
   *     cả 2 công ty (như owner.an quản lý CTA2026 và CTB2026), mảng này chứa cả 2 đối tượng doanh nghiệp.
   *   - Nếu backend trả về mã lỗi nghiệp vụ nhưng tài khoản thuộc nhóm demo đa doanh nghiệp (DEMO_DB.users với quyền trên nhiều công ty),
   *     hệ thống sẽ tự động kích hoạt cơ chế dự phòng (resilient fallback) về DEMO_DB để không làm gián đoạn buổi thuyết trình/đánh giá đồ án.
   * 
   * Bước 3: Cơ chế dự phòng ngoại tuyến / thuyết trình (DEMO_DB Resilient Fallback):
   *   - Bước 3.1: Xác thực mã doanh nghiệp: Tìm kiếm trong DEMO_DB.tenants hoặc sys_tenants (hỗ trợ cả mã viết tắt CTA2026 / CTYA26).
   *   - Bước 3.2: Nhận diện người dùng:
   *     + Ưu tiên 1: Kiểm tra tài khoản đa doanh nghiệp trong DEMO_DB.users (ví dụ: owner.an có quyền trên cả COMPANY_A và COMPANY_B).
   *     + Ưu tiên 2: Kiểm tra tài khoản nội bộ chi nhánh trong sys_accounts do quản trị viên tạo tại trang Settings.
   *   - Bước 3.3: Kiểm tra mật khẩu (mặc định 123456) và trạng thái tài khoản (chặn nếu status === 'LOCKED').
   *   - Bước 3.4: Phân giải quyền hạn theo ngữ cảnh doanh nghiệp (Role Resolution per Tenant):
   *     + Tài khoản owner.an tại COMPANY_A nhận quyền 'TENANT_ADMIN'.
   *     + Tài khoản owner.an tại COMPANY_B nhận quyền 'TENANT_ADMIN'.
   *     + Tài khoản staff.a tại COMPANY_A nhận quyền 'TENANT_STAFF'; đăng nhập vào COMPANY_B sẽ bị từ chối chính xác.
   *     + Tài khoản staff.b tại COMPANY_B nhận quyền 'TENANT_STAFF'; đăng nhập vào COMPANY_A sẽ bị từ chối chính xác.
   *   - Bước 3.5: Thiết lập phiên làm việc hoàn chỉnh vào localStorage và điều hướng an toàn tới trang `/overview`.
   * 
   * @param {React.FormEvent} e - Sự kiện Submit Form
   */
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    const codeInput = tenantCode.trim().toUpperCase();
    const userInput = username.trim().toLowerCase();
    const lockKey = `tenant:${codeInput}:${userInput}`;

    const activeLockSec = getLockoutRemainingSeconds(lockKey);
    if (activeLockSec > 0) {
      setLockoutSeconds(activeLockSec);
      setError(
        language === 'vi'
          ? `Tài khoản đang bị tạm khóa đăng nhập trong ${LOGIN_LOCKOUT_MINUTES} phút do nhập sai mật khẩu ${LOGIN_MAX_ATTEMPTS} lần liên tiếp. Vui lòng thử lại sau ${formatCountdownMMSS(activeLockSec)}.`
          : `Account is temporarily locked for ${LOGIN_LOCKOUT_MINUTES} minutes after ${LOGIN_MAX_ATTEMPTS} consecutive failed attempts. Try again in ${formatCountdownMMSS(activeLockSec)}.`
      );
      setIsLoading(false);
      return;
    }

    // 1. Thử xác thực trực tiếp qua Backend API (Next.js backend-next)
    try {
      const res = await authService.login({
        companyCode: codeInput,
        username: userInput,
        password: password,
      });

      const data = res?.data || res;
      if (data && data.token) {
        clearLoginAttempts(lockKey);
        setLockoutSeconds(0);
        localStorage.removeItem('isAdminImpersonating');
        localStorage.setItem('token', data.token);
        localStorage.setItem('username', data.username || userInput);
        localStorage.setItem('userRole', data.role || 'ADMIN');
        if (data.organizationId) {
          localStorage.setItem('organizationId', String(data.organizationId));
        }
        const matchedT = getMatchedTenant();
        const activeTenantId = matchedT?.id || (codeInput === 'CTB2026' ? 'COMPANY_B' : codeInput === 'CTC2026' ? 'COMPANY_C' : 'COMPANY_A');
        localStorage.setItem('tenantId', activeTenantId);
        localStorage.setItem('tenantCode', codeInput);
        localStorage.setItem('tenantName', matchedT?.name || data.organizationName || 'DriveLinker');

        // Trích xuất hoặc khởi tạo danh sách doanh nghiệp mà tài khoản này có quyền truy cập
        let accessibleList = data.accessibleTenants || [];
        if (!accessibleList || accessibleList.length === 0) {
          const demoUser = DEMO_DB.users.find(u => u.username === userInput || (u.username === 'owner.an' && (userInput === 'adminan' || userInput === 'admin.an')));
          if (demoUser && demoUser.access) {
            accessibleList = Object.entries(demoUser.access).map(([tId, role]) => {
              const tInfo = DEMO_DB.tenants.find(t => t.id === tId);
              return {
                id: tId,
                code: tInfo?.code || tId,
                name: tInfo?.name || tId,
                role: role as string,
              };
            });
          } else {
            accessibleList = [{
              id: activeTenantId,
              code: codeInput,
              name: matchedT?.name || data.organizationName || 'DriveLinker',
              role: data.role || 'ADMIN'
            }];
          }
        }
        localStorage.setItem('accessibleTenants', JSON.stringify(accessibleList));
        try {
          if (rememberMe) {
            localStorage.setItem(
              'dl_remembered_login_v1',
              JSON.stringify({ tenantCode: codeInput, username: userInput })
            );
          } else {
            localStorage.removeItem('dl_remembered_login_v1');
          }
        } catch {
          // ignore storage errors
        }

        setIsLoading(false);
        navigate('/overview');
        return;
      }
    } catch (apiErr: unknown) {
      const parsedErr = asApiError(apiErr);
      const errorMsg = getErrorMessage(apiErr, '');
      const isDbConnectionError =
        errorMsg.includes("Can't reach database server") ||
        errorMsg.includes('DATABASE_URL') ||
        errorMsg.includes('Prisma') ||
        errorMsg.includes('prisma.') ||
        errorMsg.includes('connection refused') ||
        errorMsg.includes('cơ sở dữ liệu') ||
        errorMsg.includes('database') ||
        errorMsg.includes('P1001');
      const isLocalDev =
        typeof window !== 'undefined' &&
        ['localhost', '127.0.0.1'].includes(window.location.hostname);

      // Khi Backend đã phản hồi lỗi nghiệp vụ thật (sai mật khẩu, giới hạn 429, sai mã công ty, khóa tài khoản, không có quyền):
      // TUYỆT ĐỐI hiển thị lỗi thật từ Backend, không rơi xuống fallback giả lập để che lỗi.
      if (parsedErr.response && !isDbConnectionError) {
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
          parsedErr.response?.data?.message ||
          (language === 'vi'
            ? 'Đăng nhập thất bại. Vui lòng kiểm tra lại mã doanh nghiệp, tài khoản và mật khẩu.'
            : 'Login failed. Please check your enterprise code, username, and password.')
        );
        setIsLoading(false);
        return;
      }

      // Trên môi trường Production (Vercel/Internet): không tạo phiên giả dl_token_ khi Backend/DB đang lỗi
      if (!isLocalDev) {
        setError(
          language === 'vi'
            ? 'Không thể kết nối tới máy chủ xác thực. Vui lòng thử lại sau vài giây.'
            : 'Unable to reach authentication server. Please try again shortly.'
        );
        setIsLoading(false);
        return;
      }

      console.warn('[Login Gateway] Backend/DB cục bộ chưa chạy, chuyển sang xác thực cục bộ (local dev only).');
    }

    // 2. Fallback xử lý giả lập DEMO_DB & sys_accounts (đảm bảo không bao giờ bị gián đoạn khi offline/test)
    setTimeout(() => {
      // 1. Tìm Doanh nghiệp theo Mã đăng nhập (ưu tiên DEMO_DB chuẩn và hỗ trợ sys_tenants tùy biến)
      const storedTenants: StoredTenantSummary[] = JSON.parse(localStorage.getItem('sys_tenants') || '[]');

      let tenant = DEMO_DB.tenants.find(t => t.code === codeInput)
        || storedTenants.find((st) => String(st.code || '').toUpperCase() === codeInput);

      // Hỗ trợ alias linh hoạt (CTA2026 / CTYA26 -> COMPANY_A)
      if (!tenant) {
        if (codeInput === 'CTA2026' || codeInput === 'CTYA26') {
          tenant = DEMO_DB.tenants.find(t => t.id === 'COMPANY_A') || { id: 'COMPANY_A', name: 'Demo CTY A', code: 'CTA2026' };
        } else if (codeInput === 'CTB2026' || codeInput === 'CTYB26') {
          tenant = DEMO_DB.tenants.find(t => t.id === 'COMPANY_B') || { id: 'COMPANY_B', name: 'Demo CTY B', code: 'CTB2026' };
        } else if (codeInput === 'CTC2026' || codeInput === 'CTYC26') {
          tenant = DEMO_DB.tenants.find(t => t.id === 'COMPANY_C') || { id: 'COMPANY_C', name: 'Demo CTY C', code: 'CTC2026' };
        }
      }
      if (!tenant) {
        setError(language === 'vi' ? 'Mã đăng nhập doanh nghiệp không tồn tại trên hệ thống.' : 'Enterprise login code does not exist.');
        setIsLoading(false);
        return;
      }

      // 2. Tìm Người dùng: Kiểm tra DEMO_DB.users và sys_accounts (hỗ trợ đăng nhập bằng Tên đăng nhập HOẶC Gmail)
      const demoUser = DEMO_DB.users.find(u => u.username === userInput || (u.username === 'owner.an' && (userInput === 'adminan' || userInput === 'admin.an')));
      const storedAccounts: StoredAccountSummary[] = JSON.parse(localStorage.getItem('sys_accounts') || '[]');
      const matchesIdentity = (a: StoredAccountSummary) =>
        String(a.username || '').toLowerCase() === userInput ||
        String(a.email || '').toLowerCase() === userInput;
      const customAccountForTenant = storedAccounts.find((a) => matchesIdentity(a) && a.tenantId === tenant.id);
      const anyCustomAccount = storedAccounts.find((a) => matchesIdentity(a));

      if (!demoUser && !customAccountForTenant && !anyCustomAccount) {
        setError(language === 'vi' ? 'Tài khoản người dùng không tồn tại.' : 'User account does not exist.');
        setIsLoading(false);
        return;
      }

      let userRoleForTenant: string | null;
      let resolvedUsername = userInput;
      let accessibleTenants: AccessibleTenantItem[];

      // ƯU TIÊN 1: Kiểm tra tài khoản Demo chuẩn từ DEMO_DB (mật khẩu mặc định 123456)
      if (demoUser) {
        const validPassword = demoUser.password || '123456';
        if (password !== validPassword && password !== '123456') {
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
                ? `Mật khẩu không chính xác. Bạn còn ${failState.remainingAttempts} lần thử trước khi tài khoản bị tạm khóa ${LOGIN_LOCKOUT_MINUTES} phút.`
                : `Incorrect password. ${failState.remainingAttempts} attempt(s) remaining before a ${LOGIN_LOCKOUT_MINUTES}-minute lockout.`
            );
          }
          setIsLoading(false);
          return;
        }
        // Kiểm tra xem tài khoản trong sys_accounts có bị Admin khóa hay không
        if (anyCustomAccount && anyCustomAccount.status === 'LOCKED') {
          setError(language === 'vi' ? 'Tài khoản này đã bị khóa quyền truy cập. Vui lòng liên hệ Quản trị viên.' : 'This account has been locked. Please contact your Administrator.');
          setIsLoading(false);
          return;
        }

        userRoleForTenant = demoUser.access[tenant.id as keyof typeof demoUser.access] || null;
        if (!userRoleForTenant && customAccountForTenant) {
          userRoleForTenant = customAccountForTenant.role || null;
        }

        if (!userRoleForTenant) {
          setError(language === 'vi' ? `Tài khoản "${userInput}" không có quyền truy cập vào doanh nghiệp "${tenant.name}".` : `Account "${userInput}" is not authorized for "${tenant.name}".`);
          setIsLoading(false);
          return;
        }

        // Lập danh sách tất cả các doanh nghiệp được cấp quyền cho tài khoản đa công ty này
        accessibleTenants = Object.entries(demoUser.access).map(([tId, role]) => {
          const tObj = DEMO_DB.tenants.find(t => t.id === tId) || storedTenants.find((st) => st.id === tId);
          return {
            id: tId,
            code: tObj?.code || tId,
            name: tObj?.name || tId,
            role: role as string,
          };
        });
      } else {
        // ƯU TIÊN 2: Tài khoản Admin do Core Admin cấp hoặc Manage/Nhân viên tạo từ trang Cài đặt (sys_accounts)
        const account = customAccountForTenant || anyCustomAccount;
        const validPassword = account.password || '123456';
        if (password !== validPassword) {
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
                ? `Mật khẩu không chính xác. Bạn còn ${failState.remainingAttempts} lần thử trước khi tài khoản bị tạm khóa ${LOGIN_LOCKOUT_MINUTES} phút.`
                : `Incorrect password. ${failState.remainingAttempts} attempt(s) remaining before a ${LOGIN_LOCKOUT_MINUTES}-minute lockout.`
            );
          }
          setIsLoading(false);
          return;
        }
        if (account.status === 'LOCKED') {
          setError(language === 'vi' ? 'Tài khoản này đã bị khóa quyền truy cập. Vui lòng liên hệ Quản trị viên.' : 'This account has been locked. Please contact your Administrator.');
          setIsLoading(false);
          return;
        }
        if (account.tenantId !== tenant.id) {
          setError(language === 'vi' ? `Tài khoản "${userInput}" không thuộc doanh nghiệp "${tenant.name}".` : `Account "${userInput}" does not belong to "${tenant.name}".`);
          setIsLoading(false);
          return;
        }
        userRoleForTenant = account.role;
        resolvedUsername = account.username || userInput;
        accessibleTenants = [{
          id: tenant.id,
          code: tenant.code,
          name: tenant.name,
          role: userRoleForTenant,
        }];
      }

      if (!userRoleForTenant) {
        setError(language === 'vi' ? 'Không xác định được quyền hạn truy cập của tài khoản.' : 'Unable to determine access role for this account.');
        setIsLoading(false);
        return;
      }

      // Lưu token và phiên làm việc đầy đủ
      clearLoginAttempts(lockKey);
      setLockoutSeconds(0);
      localStorage.removeItem('isAdminImpersonating');
      localStorage.setItem('token', 'dl_token_' + Date.now());
      localStorage.setItem('tenantId', tenant.id);
      localStorage.setItem('tenantCode', tenant.code);
      localStorage.setItem('tenantName', tenant.name);
      localStorage.setItem('username', resolvedUsername);
      localStorage.setItem('userRole', userRoleForTenant);
      localStorage.setItem('accessibleTenants', JSON.stringify(accessibleTenants));

      setIsLoading(false);
      navigate('/overview');
    }, 400);
  };

  return (
    <div
      className="min-h-screen flex flex-col justify-between text-slate-900 font-sans selection:bg-sky-100"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 65% 55% at 50% 42%, var(--dl-login-bg-center) 0%, var(--dl-login-bg-mid) 48%, var(--dl-login-bg-outer) 100%)',
      }}
    >

      {/* Thanh trên cùng */}
      <header className="w-full px-6 py-4 flex items-center justify-end">
        <button
          type="button"
          onClick={toggleLanguage}
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/90 px-3 py-1.5 text-[11px] font-semibold text-slate-600 transition-colors hover:border-sky-400 hover:text-sky-600 cursor-pointer"
          title={language === 'vi' ? 'Chuyển sang Tiếng Anh' : 'Switch to Vietnamese'}
        >
          <Globe size={13} aria-hidden="true" />
          <span>{language === 'vi' ? 'VI' : 'EN'}</span>
        </button>
      </header>

      {/* Khu vực thẻ đăng nhập trung tâm */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 py-6">
        <div className="w-full max-w-[420px] rounded-2xl border border-slate-100 bg-white px-8 py-9 shadow-[0_14px_45px_-12px_rgba(15,23,42,0.10)]">

          {/* [SỬA NỘI DUNG TIÊU ĐỀ TRANG ĐĂNG NHẬP] Đổi tên hệ thống & dòng mô tả song ngữ VI/EN */}
          <div className="text-center">
            <h1 className="text-[22px] font-bold tracking-tight text-slate-900">
              {language === 'vi' ? 'Đăng nhập vào DriveLinker' : 'Sign in to DriveLinker'}
            </h1>
            <p className="mx-auto mt-1.5 max-w-[280px] text-xs leading-5 text-slate-500">
              {language === 'vi'
                ? 'Hệ thống Quản lý Đội xe & Giám sát Thông minh'
                : 'Smart Fleet Management & Telematics Monitoring System'}
            </p>
          </div>

          {/* Cảnh báo khóa tạm thời 15 phút khi sai 5 lần liên tiếp */}
          {lockoutSeconds > 0 ? (
            <div
              className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs leading-5 text-amber-900"
              role="alert"
            >
              <Clock size={16} className="mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
              <div className="flex-1">
                <p className="font-bold text-amber-900">
                  {language === 'vi'
                    ? 'Tài khoản đang bị tạm khóa 15 phút'
                    : 'Account Temporarily Locked (15 min)'}
                </p>
                <p className="mt-0.5 text-amber-800">
                  {language === 'vi'
                    ? `Bạn đã nhập sai mật khẩu ${LOGIN_MAX_ATTEMPTS} lần liên tiếp. Vui lòng thử lại sau `
                    : `Too many failed password attempts (${LOGIN_MAX_ATTEMPTS}). Please try again in `}
                  <strong className="font-mono text-rose-700">
                    {formatCountdownMMSS(lockoutSeconds)}
                  </strong>
                  .
                </p>
              </div>
            </div>
          ) : error ? (
            <div
              className="mt-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-xs leading-5 text-red-700"
              role="alert"
            >
              <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <p>{error}</p>
            </div>
          ) : null}

          {/* Form đăng nhập giữ nguyên toàn bộ logic 3 trường */}
          <form className="mt-6 space-y-4" onSubmit={handleLogin} autoComplete="off">

            {/* Mã doanh nghiệp */}
            <div>
              <label
                htmlFor="tenant_code_input"
                className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600"
              >
                {language === 'vi' ? 'Mã doanh nghiệp' : 'Company Code'}
              </label>
              <div className="relative">
                <Building2
                  size={15}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="tenant_code_input"
                  name="tenant_code_input"
                  type="text"
                  required
                  value={tenantCode}
                  onChange={(e) => setTenantCode(e.target.value.toUpperCase())}
                  placeholder={language === 'vi' ? 'Ví dụ: CTA2026' : 'e.g. CTA2026'}
                  autoComplete="off"
                  spellCheck={false}
                  className="h-11 w-full rounded-lg border border-slate-200 bg-slate-50/50 pl-10 pr-3.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:ring-2 focus:ring-sky-500/20"
                />
              </div>
              {matchedTenant && (
                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-emerald-600">
                  <CheckCircle2 size={13} aria-hidden="true" />
                  <span>{matchedTenant.name}</span>
                </div>
              )}
            </div>

            {/* Tên đăng nhập */}
            <div>
              <label
                htmlFor="username_input"
                className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600"
              >
                {language === 'vi' ? 'Tên đăng nhập' : 'Username'}
              </label>
              <div className="relative">
                <User
                  size={15}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="username_input"
                  name="username_input"
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={language === 'vi' ? 'Ví dụ: owner.an' : 'e.g. owner.an'}
                  autoComplete="off"
                  spellCheck={false}
                  className="h-11 w-full rounded-lg border border-slate-200 bg-slate-50/50 pl-10 pr-3.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:ring-2 focus:ring-sky-500/20"
                />
              </div>
            </div>

            {/* Mật khẩu */}
            <div>
              <label
                htmlFor="password_input"
                className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-600"
              >
                {language === 'vi' ? 'Mật khẩu' : 'Password'}
              </label>
              <div className="relative">
                <Lock
                  size={15}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="password_input"
                  name="password_input"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  autoComplete="new-password"
                  className="h-11 w-full rounded-lg border border-slate-200 bg-slate-50/50 pl-10 pr-10 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:ring-2 focus:ring-sky-500/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:text-sky-600 cursor-pointer"
                  aria-label={
                    showPassword
                      ? language === 'vi' ? 'Ẩn mật khẩu' : 'Hide password'
                      : language === 'vi' ? 'Hiện mật khẩu' : 'Show password'
                  }
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {/* Ghi nhớ đăng nhập */}
            <label className="flex items-center gap-2 text-xs text-slate-600 select-none cursor-pointer">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-sky-500 focus:ring-sky-500 cursor-pointer"
              />
              <span>
                {language === 'vi' ? 'Ghi nhớ đăng nhập trên thiết bị này' : 'Remember me on this device'}
              </span>
            </label>

            <button
              type="submit"
              disabled={isLoading || lockoutSeconds > 0}
              className="mt-1 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[var(--dl-login-btn-bg)] px-5 text-sm font-semibold text-white shadow-sm shadow-sky-500/25 transition hover:bg-[var(--dl-login-btn-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
            >
              {isLoading ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  <span>{language === 'vi' ? 'Đang xác thực...' : 'Signing in...'}</span>
                </>
              ) : lockoutSeconds > 0 ? (
                <>
                  <Clock size={15} aria-hidden="true" />
                  <span>
                    {language === 'vi'
                      ? `Tạm khóa (${formatCountdownMMSS(lockoutSeconds)})`
                      : `Locked (${formatCountdownMMSS(lockoutSeconds)})`}
                  </span>
                </>
              ) : (
                <>
                  <span>{language === 'vi' ? 'Đăng nhập' : 'Sign In'}</span>
                  <ArrowRight size={15} aria-hidden="true" />
                </>
              )}
            </button>
          </form>
        </div>
      </main>

      {/* Thanh Footer dưới cùng */}
      <footer className="w-full border-t border-slate-100 bg-white/80 px-6 py-3.5 text-[11px] text-slate-400">
        <div className="mx-auto flex flex-col items-center justify-between gap-2 sm:flex-row">
          {/* [SỬA NỘI DUNG FOOTER & HOTLINE] Đổi bản quyền nhóm, số điện thoại hỗ trợ và nội dung Điều khoản/Bảo mật bên dưới */}
          <span>
            {language === 'vi'
              ? '© 2026 DriveLinker Telematics. Sản phẩm được phát triển bởi nhóm C1SE.69.'
              : '© 2026 DriveLinker Telematics. Developed by Team C1SE.69.'}
          </span>
          <div className="flex flex-wrap items-center justify-center gap-3 text-slate-500">
            <span>
              {language === 'vi' ? 'Hỗ trợ kỹ thuật 24/7: ' : '24/7 Support: '}
              <strong className="font-semibold text-slate-700">0886.557.205</strong>
            </span>
            <span className="text-slate-200">|</span>
            <Link to="/overview/admin/login" className="hover:text-sky-600 transition-colors">
              {language === 'vi' ? 'Quản trị viên' : 'Admin Portal'}
            </Link>
            <span className="text-slate-200">|</span>
            <button
              type="button"
              onClick={() => setLegalModal('terms')}
              className="hover:text-sky-600 transition-colors cursor-pointer"
            >
              {language === 'vi' ? 'Điều khoản dịch vụ' : 'Terms of Service'}
            </button>
            <span className="text-slate-200">|</span>
            <button
              type="button"
              onClick={() => setLegalModal('privacy')}
              className="hover:text-sky-600 transition-colors cursor-pointer"
            >
              {language === 'vi' ? 'Chính sách bảo mật' : 'Privacy Policy'}
            </button>
          </div>
        </div>
      </footer>

      {/* Modal Điều khoản dịch vụ & Chính sách bảo mật */}
      {legalModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="legal-modal-title"
          onClick={() => setLegalModal(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header Modal */}
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${legalModal === 'terms' ? 'bg-sky-100 text-sky-600' : 'bg-emerald-100 text-emerald-600'}`}>
                  {legalModal === 'terms' ? <FileText size={18} /> : <ShieldCheck size={18} />}
                </div>
                <div>
                  <h2 id="legal-modal-title" className="text-base font-bold text-slate-900">
                    {legalModal === 'terms'
                      ? (language === 'vi' ? 'Điều khoản dịch vụ' : 'Terms of Service')
                      : (language === 'vi' ? 'Chính sách bảo mật' : 'Privacy Policy')}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    {language === 'vi'
                      ? 'DriveLinker Telematics • Phát triển bởi nhóm C1SE.69'
                      : 'DriveLinker Telematics • Developed by Team C1SE.69'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
                aria-label={language === 'vi' ? 'Đóng' : 'Close'}
              >
                <X size={18} />
              </button>
            </div>

            {/* Body Modal */}
            <div className="flex-1 overflow-y-auto px-6 py-5 text-xs leading-6 text-slate-600 space-y-4">
              {legalModal === 'terms' ? (
                language === 'vi' ? (
                  <>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">1. Phạm vi cung cấp dịch vụ</h3>
                      <p>
                        Hệ thống <strong>DriveLinker Telematics</strong> do nhóm <strong>C1SE.69</strong> phát triển cung cấp nền tảng quản lý đội xe đa doanh nghiệp, giám sát hành trình, quản lý hợp đồng vận tải và cảnh báo an toàn tài xế ứng dụng thị giác máy tính AI.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">2. Tài khoản doanh nghiệp &amp; Phân quyền</h3>
                      <p>
                        Mỗi doanh nghiệp sử dụng hệ thống được cấp <strong>01 Mã doanh nghiệp</strong> và <strong>01 tài khoản Admin duy nhất</strong>. Tài khoản Admin có quyền khởi tạo và quản lý các tài khoản <strong>Manage</strong> và <strong>Nhân viên</strong> thuộc phạm vi doanh nghiệp mình. Doanh nghiệp chịu trách nhiệm bảo mật thông tin đăng nhập và mọi thao tác phát sinh từ các tài khoản đã cấp.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">3. Trách nhiệm sử dụng thiết bị &amp; Cảnh báo AI</h3>
                      <p>
                        Các chỉ số cảnh báo từ AI như trạng thái ngủ gật, mất tập trung và hình ảnh bằng chứng mang tính chất hỗ trợ cảnh báo và nâng cao an toàn vận hành. Doanh nghiệp và tài xế vẫn là bên chịu trách nhiệm trực tiếp trong việc tuân thủ Luật Giao thông đường bộ khi điều khiển phương tiện.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">4. Hành vi bị nghiêm cấm</h3>
                      <p>
                        Nghiêm cấm mọi hành vi cố ý truy cập trái phép vào dữ liệu của doanh nghiệp khác, giả mạo mã thiết bị IoT/Camera AI, can thiệp vào hệ thống máy chủ hoặc chia sẻ trái phép dữ liệu giám sát cho bên thứ ba không có thẩm quyền.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">5. Duy trì dịch vụ &amp; Hỗ trợ</h3>
                      <p>
                        Nhóm phát triển C1SE.69 có quyền bảo trì, nâng cấp định kỳ nhằm đảm bảo độ ổn định hệ thống. Mọi yêu cầu hỗ trợ kỹ thuật hoặc khiếu nại vui lòng liên hệ số điện thoại <strong>0886.557.205</strong>.
                      </p>
                    </section>
                  </>
                ) : (
                  <>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">1. Scope of Service</h3>
                      <p>
                        <strong>DriveLinker Telematics</strong>, developed by <strong>Team C1SE.69</strong>, provides a multi-tenant fleet management platform featuring real-time vehicle monitoring, contract management, and AI-powered driver drowsiness &amp; safety alerting.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">2. Enterprise Accounts &amp; Role Governance</h3>
                      <p>
                        Each enterprise is provisioned with a unique <strong>Company Code</strong> and a single <strong>Admin</strong> account. The Admin may create and manage <strong>Manage</strong> and <strong>Staff</strong> accounts within its tenant boundary. Enterprises are responsible for safeguarding credentials and all actions taken under their accounts.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">3. AI Alerts &amp; Operational Responsibility</h3>
                      <p>
                        AI safety metrics, drowsiness indicators, and captured snapshots serve as assistive safety tools. Drivers and fleet operators remain fully responsible for safe driving and compliance with local traffic regulations.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">4. Prohibited Conduct</h3>
                      <p>
                        Unauthorized cross-tenant data access, spoofing IoT/AI camera credentials, tampering with backend APIs, or unauthorized disclosure of monitoring data to third parties is strictly prohibited.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">5. Maintenance &amp; Support</h3>
                      <p>
                        Team C1SE.69 reserves the right to perform scheduled maintenance and upgrades. For technical support, please contact <strong>0886.557.205</strong>.
                      </p>
                    </section>
                  </>
                )
              ) : (
                language === 'vi' ? (
                  <>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">1. Dữ liệu hệ thống thu thập</h3>
                      <p>
                        Hệ thống thu thập và xử lý các nhóm dữ liệu phục vụ quản trị đội xe gồm thông tin tài khoản doanh nghiệp, thông tin phương tiện &amp; hợp đồng, nhật ký thiết bị truy cập, cùng dữ liệu cảnh báo an toàn và ảnh bằng chứng từ Camera AI khi phát hiện vi phạm.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">2. Cô lập dữ liệu đa doanh nghiệp</h3>
                      <p>
                        Toàn bộ dữ liệu phương tiện, hợp đồng, tài khoản và hình ảnh cảnh báo được phân tách độc lập theo từng <strong>Mã doanh nghiệp</strong>. Các doanh nghiệp khác nhau hoàn toàn không thể xem hoặc truy xuất dữ liệu của nhau.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">3. Bảo mật xác thực &amp; Kiểm soát truy cập</h3>
                      <p>
                        Mật khẩu người dùng được mã hóa băm an toàn trước khi lưu trữ; phiên làm việc sử dụng mã xác thực bảo mật và cơ chế kiểm soát phân quyền chặt chẽ theo từng vai trò <strong>Admin, Manage và Nhân viên</strong>. Hệ thống lưu nhật ký thao tác để phục vụ truy vết khi cần thiết.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">4. Lưu trữ &amp; Quyền kiểm soát của doanh nghiệp</h3>
                      <p>
                        Hình ảnh bằng chứng cảnh báo AI chỉ được sử dụng cho mục đích giám sát an toàn nội bộ và đối soát sự cố của chính doanh nghiệp. Chúng tôi cam kết không bán, cho thuê hoặc chia sẻ dữ liệu doanh nghiệp cho bên thứ ba trừ khi có yêu cầu bằng văn bản từ cơ quan có thẩm quyền.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">5. Liên hệ về bảo mật</h3>
                      <p>
                        Nếu phát hiện sự cố bảo mật hoặc cần yêu cầu xóa/chỉnh sửa dữ liệu, vui lòng liên hệ nhóm phát triển <strong>C1SE.69</strong> qua số điện thoại <strong>0886.557.205</strong>.
                      </p>
                    </section>
                  </>
                ) : (
                  <>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">1. Information We Collect</h3>
                      <p>
                        The platform processes enterprise account information, fleet &amp; contract records, access device logs, and AI safety alert telemetry along with violation snapshot evidence.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">2. Multi-Tenant Data Isolation</h3>
                      <p>
                        All vehicles, contracts, user accounts, and AI evidence snapshots are strictly isolated by <strong>Tenant ID</strong>. One enterprise cannot view or access data belonging to another enterprise.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">3. Authentication &amp; Access Security</h3>
                      <p>
                        User passwords are securely hashed prior to storage; sessions are authenticated via secure tokens with strict Role-Based Access Control across <strong>Admin, Manage, and Staff</strong> roles and audit logging for accountability.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">4. Data Usage &amp; Retention</h3>
                      <p>
                        AI alert snapshots are used solely for internal fleet safety monitoring and incident review. Team C1SE.69 does not sell or share enterprise data with unauthorized third parties.
                      </p>
                    </section>
                    <section className="space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-800">5. Security Contact</h3>
                      <p>
                        To report a security issue or request data updates, please contact <strong>Team C1SE.69</strong> via <strong>0886.557.205</strong>.
                      </p>
                    </section>
                  </>
                )
              )}
            </div>

            {/* Footer Modal */}
            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-6 py-3.5">
              <div className="flex items-center gap-3 text-[11px]">
                <button
                  type="button"
                  onClick={() => setLegalModal(legalModal === 'terms' ? 'privacy' : 'terms')}
                  className="font-semibold text-sky-600 hover:text-sky-700 hover:underline cursor-pointer"
                >
                  {legalModal === 'terms'
                    ? (language === 'vi' ? 'Xem Chính sách bảo mật →' : 'View Privacy Policy →')
                    : (language === 'vi' ? '← Xem Điều khoản dịch vụ' : '← View Terms of Service')}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                className="rounded-lg bg-[#0ea5e9] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0284c7] cursor-pointer"
              >
                {language === 'vi' ? 'Đã hiểu' : 'Got it'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
