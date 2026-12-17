import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Lock,
  LogIn,
  RefreshCw,
  Share2,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { FloorplanProject, SolvedFloorplan } from '../types/floorplan';
import { createPublicShareLink } from '../services/cloudFloorplans';
import {
  buildGitHubPagesShareUrl,
  buildShortShareUrl,
  encodeShareToken,
  encodeShareTokenSync,
} from '../utils/shareLink';

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: FloorplanProject;
  solved: SolvedFloorplan;
  user: User | null;
  onSignIn: () => Promise<void>;
  onOpenCloudAuth?: () => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  isOpen,
  onClose,
  project,
  solved,
  user,
  onSignIn,
  onOpenCloudAuth,
}) => {
  const [offlineUrl, setOfflineUrl] = useState('');
  const [shortUrl, setShortUrl] = useState('');
  const [linkMode, setLinkMode] = useState<'short' | 'offline'>('short');
  const [isCreatingShort, setIsCreatingShort] = useState(false);
  const [shortError, setShortError] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [copied, setCopied] = useState(false);

  // Cache short IDs by (uid + serialized project) during this session so reopening avoids duplicates
  const shortIdCacheRef = useRef<Map<string, string>>(new Map());
  const projectSignature = useMemo(() => JSON.stringify(project), [project]);
  const isVerifiedUser = Boolean(user && user.emailVerified);

  // Compute compact offline URL as immediate baseline/fallback
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setCopied(false);

    const syncToken = encodeShareTokenSync(project);
    setOfflineUrl(buildGitHubPagesShareUrl(window.location.href, syncToken));

    void encodeShareToken(project).then((token) => {
      if (!cancelled) {
        setOfflineUrl(buildGitHubPagesShareUrl(window.location.href, token));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, project]);

  const generateShortLink = useCallback(async () => {
    if (!user || !user.emailVerified) return;
    const cacheKey = `${user.uid}:${projectSignature}`;
    const cachedId = shortIdCacheRef.current.get(cacheKey);
    if (cachedId) {
      setShortUrl(buildShortShareUrl(window.location.href, cachedId));
      setShortError(null);
      setLinkMode('short');
      return;
    }

    setIsCreatingShort(true);
    setShortError(null);
    try {
      const shortId = await createPublicShareLink(user.uid, project, solved);
      shortIdCacheRef.current.set(cacheKey, shortId);
      setShortUrl(buildShortShareUrl(window.location.href, shortId));
      setLinkMode('short');
    } catch (err) {
      setShortError(
        err instanceof Error
          ? '無法建立雲端短連結，已暫時改用離線編碼網址。'
          : '建立短連結失敗，已暫時改用離線編碼網址。'
      );
      setLinkMode('offline');
    } finally {
      setIsCreatingShort(false);
    }
  }, [user, projectSignature, project, solved]);

  useEffect(() => {
    if (!isOpen) return;
    if (isVerifiedUser) {
      void generateShortLink();
    } else {
      setShortUrl('');
      setShortError(null);
      setLinkMode('offline');
    }
  }, [isOpen, isVerifiedUser, generateShortLink]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeUrl =
    linkMode === 'short' && shortUrl ? shortUrl : offlineUrl;

  const handleCopy = async () => {
    if (!activeUrl) return;
    try {
      await navigator.clipboard.writeText(activeUrl);
      setCopied(true);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = activeUrl;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
    }
    setTimeout(() => setCopied(false), 2200);
  };

  const handleQuickGoogleSignIn = async () => {
    setIsSigningIn(true);
    try {
      await onSignIn();
    } finally {
      setIsSigningIn(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-modal-title"
        className="w-full max-w-lg max-h-[92dvh] flex flex-col bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Share2 className="w-4 h-4 text-emerald-600" />
            <h2 id="share-modal-title" className="text-sm font-bold text-slate-900">
              分享唯讀檢視連結
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉分享視窗"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 leading-relaxed">
            <Lock className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">第三方僅能檢視，無法編輯或覆蓋您的圖稿</p>
              <p className="text-emerald-800 mt-0.5">
                {linkMode === 'short' && shortUrl
                  ? '已自動將目前空間配置儲存為極短分享網址，對方無須登入即可直接開啟檢視。'
                  : '支援 2D 平面圖、3D 空間、並排檢視、立面圖與估價單檢視，對方無須登入即可開啟。'}
              </p>
            </div>
          </div>

          {!isVerifiedUser && (
            <div className="p-3.5 rounded-lg bg-blue-50 border border-blue-200 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-blue-950">
                <Link2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">登入即可縮短為 8 碼極短網址（約 80 字元）</p>
                  <p className="text-blue-800 mt-0.5 leading-relaxed">
                    未登入時系統會將整個平面圖壓縮進網址，因此字數較長。登入雲端帳號後，連結會自動縮短為 <span className="font-mono font-semibold">?s=xxxxxxxx</span>。
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={handleQuickGoogleSignIn}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 transition-colors"
                >
                  {isSigningIn ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LogIn className="w-3.5 h-3.5" />
                  )}
                  <span>{isSigningIn ? '登入中...' : '登入 Google 產生極短連結'}</span>
                </button>
                {onOpenCloudAuth && (
                  <button
                    type="button"
                    onClick={onOpenCloudAuth}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-blue-800 bg-white border border-blue-200 hover:bg-blue-100/70 transition-colors"
                  >
                    使用 Email 登入
                  </button>
                )}
              </div>
            </div>
          )}

          {shortError && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <span>{shortError}</span>
              <button
                type="button"
                onClick={() => void generateShortLink()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 font-medium shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                <span>重試</span>
              </button>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label
                htmlFor="share-readonly-url-input"
                className="text-xs font-medium text-slate-700 flex items-center gap-1.5"
              >
                <span>
                  {linkMode === 'short' && shortUrl
                    ? '極短唯讀分享網址'
                    : '離線編碼分享網址'}
                </span>
                <span className="text-slate-500 font-mono tabular-nums">
                  （{activeUrl.length} 字元）
                </span>
              </label>

              {isVerifiedUser && shortUrl && (
                <button
                  type="button"
                  onClick={() =>
                    setLinkMode((prev) => (prev === 'short' ? 'offline' : 'short'))
                  }
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-800 underline underline-offset-2"
                >
                  {linkMode === 'short' ? '改用離線完整網址' : '切回極短網址'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <input
                  id="share-readonly-url-input"
                  type="text"
                  readOnly
                  value={isCreatingShort ? '正在產生極短分享網址...' : activeUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <button
                type="button"
                disabled={isCreatingShort || !activeUrl}
                onClick={handleCopy}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  copied
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                {isCreatingShort ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : copied ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copied ? '已複製連結' : '複製連結'}</span>
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 space-y-1">
            <p className="font-semibold text-slate-800">第三方檢視權限說明：</p>
            <p>✓ 可自由切換 2D 平面圖、3D 空間透視、並排檢視與立面圖</p>
            <p>✓ 可查看空間尺寸、內牆面積明細，並匯出 PDF / PNG / SVG</p>
            <p>✕ 無法拖曳、旋轉、改尺寸、刪除物件、繪製剖面線或存取雲端帳號</p>
          </div>

          <div className="flex items-center justify-between pt-1">
            <a
              href={activeUrl || '#'}
              target="_blank"
              rel="noreferrer"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 transition-colors ${
                isCreatingShort || !activeUrl ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>在新分頁預覽唯讀檢視</span>
            </a>

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors"
            >
              完成
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
