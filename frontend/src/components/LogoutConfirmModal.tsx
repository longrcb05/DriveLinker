import { useEffect } from 'react';
import { LogOut, X, XCircle, Building2 } from 'lucide-react';

interface LogoutConfirmModalProps {
  isOpen: boolean;
  language?: 'vi' | 'en';
  isImpersonating?: boolean;
  accountLabel?: string;
  roleLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function LogoutConfirmModal({
  isOpen,
  language = 'vi',
  isImpersonating = false,
  accountLabel,
  roleLabel,
  onCancel,
  onConfirm,
}: LogoutConfirmModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  const isEn = language === 'en';
  const title = isImpersonating
    ? isEn
      ? 'Exit Admin View Mode?'
      : 'Thoát chế độ truy cập?'
    : isEn
      ? 'End Current Session?'
      : 'Kết thúc phiên làm việc?';

  const description = isImpersonating
    ? isEn
      ? 'You will close this enterprise view and return to Core Admin.'
      : 'Phiên xem doanh nghiệp sẽ kết thúc và bạn sẽ quay lại trang Quản trị lõi.'
    : isEn
      ? 'Are you sure you want to sign out of DriveLinker?'
      : 'Bạn có chắc chắn muốn đăng xuất khỏi tài khoản hiện tại không?';

  const cancelText = isEn ? 'Stay' : 'Ở lại';
  const confirmText = isImpersonating
    ? isEn
      ? 'Exit Mode'
      : 'Thoát chế độ'
    : isEn
      ? 'Sign Out'
      : 'Đăng xuất';

  const normalizedRole = String(roleLabel || '').toUpperCase();
  const roleBadgeStyle =
    normalizedRole.includes('ADMIN_HỆ_THỐNG') || normalizedRole.includes('SUPER')
      ? 'bg-rose-50 text-rose-600 border-rose-200/80'
      : normalizedRole.includes('ADMIN') || normalizedRole.includes('MANAGER')
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
        : 'bg-sky-50 text-sky-700 border-sky-200/80';

  return (
    <div
      className="fixed inset-0 z-[220] flex items-center justify-center bg-slate-900/50 backdrop-blur-[3px] p-4 animate-in fade-in duration-150"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="logout-confirm-title"
    >
      <div
        className="relative bg-white w-full max-w-[400px] rounded-3xl shadow-[0_24px_60px_-15px_rgba(15,23,42,0.3)] border border-slate-200/70 p-6 sm:p-7 animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onCancel}
          aria-label={isEn ? 'Close' : 'Đóng'}
          className="absolute top-4 right-4 p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Biểu tượng trung tâm */}
        <div className="flex flex-col items-center text-center pt-1">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-100 ring-8 ring-rose-50/60 text-rose-500 flex items-center justify-center mb-5">
            {isImpersonating ? <XCircle className="w-7 h-7" /> : <LogOut className="w-7 h-7" />}
          </div>

          <h3
            id="logout-confirm-title"
            className="text-lg font-bold text-slate-900 tracking-tight"
          >
            {title}
          </h3>
          <p className="text-[13px] text-slate-500 leading-relaxed mt-1.5 max-w-[300px]">
            {description}
          </p>
        </div>

        {/* Thẻ tài khoản hiện tại */}
        {(accountLabel || roleLabel) && (
          <div className="mt-5 px-3.5 py-2.5 rounded-2xl bg-slate-50/90 border border-slate-200/75 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-white border border-slate-200/80 text-sky-600 flex items-center justify-center shrink-0 shadow-2xs">
                <Building2 className="w-4 h-4" />
              </div>
              <div className="min-w-0 text-left">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 leading-none">
                  {isEn ? 'Current session' : 'Phiên đang hoạt động'}
                </p>
                <p className="text-[13px] font-bold text-slate-800 truncate mt-1 leading-none">
                  {accountLabel || 'DriveLinker'}
                </p>
              </div>
            </div>
            {roleLabel && (
              <span
                className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg border shrink-0 ${roleBadgeStyle}`}
              >
                {roleLabel}
              </span>
            )}
          </div>
        )}

        {/* Hai nút hành động cân đối 50/50 */}
        <div className="grid grid-cols-2 gap-3 mt-6 pt-5 border-t border-slate-100">
          <button
            type="button"
            onClick={onCancel}
            className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 transition-colors cursor-pointer"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 shadow-sm shadow-rose-600/20 flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer"
          >
            {isImpersonating ? <XCircle className="w-4 h-4" /> : <LogOut className="w-4 h-4" />}
            <span>{confirmText}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
