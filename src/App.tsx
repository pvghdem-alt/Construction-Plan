import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Layers,
  Box,
  Columns2,
  SlidersHorizontal,
  Eye,
  Cloud,
  Undo2,
  Redo2,
  Calculator,
  Scissors,
  FileDown,
  Share2,
  Lock,
  Receipt,
  PackagePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  MoreHorizontal,
  X,
} from 'lucide-react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from './firebase';
import { formatFirebaseAuthError } from './utils/authErrorMessages';
import {
  deleteCloudFloorplan,
  ensureUserProfile,
  fetchPublicShareLink,
  revokeCloudFloorplanShareEmail,
  saveNewCloudFloorplan,
  shareCloudFloorplanWithEmails,
  subscribeMySharedFloorplans,
  subscribeSharedWithMeFloorplans,
  subscribeUserFloorplans,
  updateCloudFloorplan,
  updateSharedAccessLevel,
  updateSharedFloorplanByCollaborator,
  type CloudFloorplanRecord,
  type SharedCloudFloorplanRecord,
} from './services/cloudFloorplans';
import {
  resolveLatestFloorplanForOwner,
  type ShareAccessLevel,
} from './utils/cloudShareHelpers';
import { CloudStorageModal } from './components/CloudStorageModal';
import { AiComponentStudioView } from './components/AiComponentStudioView';
import { CabinetDesignerView } from './components/CabinetDesignerView';
import { ElementDimensionsModal } from './components/ElementDimensionsModal';
import { ElevationCanvas } from './components/ElevationCanvas';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Floorplan2DCanvas, type Floorplan2DHandle } from './components/Floorplan2DCanvas';
import { Floorplan3DCanvas, type Floorplan3DHandle } from './components/Floorplan3DCanvas';
import { ParameterSidebar } from './components/ParameterSidebar';
import { QuotationSheetView } from './components/QuotationSheetView';
import { ReadOnlySummarySidebar } from './components/ReadOnlySummarySidebar';
import { ShareModal } from './components/ShareModal';
import { SketchUpExportModal } from './components/SketchUpExportModal';
import { WallAreaModal } from './components/WallAreaModal';
import {
  deleteCloudCustomCabinet,
  subscribeUserCustomCabinets,
  upsertCloudCustomCabinet,
} from './services/customCabinets';
import {
  deleteCloudCustomComponent,
  subscribeUserCustomComponents,
  upsertCloudCustomComponent,
} from './services/customComponents';
import {
  CABINET_LOCAL_STORAGE_KEY,
  createElementFromCabinetTemplate,
  loadLocalCustomCabinets,
  mergeCustomCabinetLibraries,
  sanitizeCabinetSpec,
  saveLocalCustomCabinets,
} from './utils/cabinetDesigner';
import {
  createElementFromCustomComponent,
  loadLocalCustomComponents,
  mergeCustomComponentLibraries,
  sanitizeCustomComponentSpec,
  saveLocalCustomComponents,
} from './utils/customComponentDesigner';
import type {
  CustomCabinetTemplate,
  CustomComponentTemplate,
  FloorplanElement,
  FloorplanProject,
  FloorplanRuler,
  InteriorWall,
  QuoteLineItem,
  SectionLine,
  ViewMode,
  WindowSpec,
} from './types/floorplan';
import { sanitizeWindowSpec } from './utils/windowSpec';
import {
  applyAutoCloseToProject,
  applyLayersToPlacements,
  buildDoorSwing,
  computeWallSurfaceAreas,
  createAttachedInteriorWall,
  duplicateElementForPaste,
  flipDoorSwing,
  formatDimension,
  parseDoorSwing,
  resolveElementPlacements,
  solveFloorplan,
} from './utils/floorplanGeometry';
import {
  isRulerReferencingElement,
  isRulerReferencingWall,
} from './utils/rulerGeometry';
import { exportFloorplanBundlePdf } from './utils/pdfExporter';
import {
  commitBaselineToHistory,
  createHistory,
  pushHistory,
  redoHistory,
  replacePresentHistory,
  undoHistory,
  type HistoryState,
} from './utils/historyManager';
import {
  ATTACHED_SKETCH_PRESET,
  CARE_ROOM_PRESET,
  L_STUDIO_PRESET,
  ROOM_IN_ROOM_PRESET,
} from './utils/samplePresets';
import {
  decodeShareToken,
  decodeShareTokenSync,
  extractShareTokenFromLocation,
  extractShortShareIdFromLocation,
} from './utils/shareLink';

function resolveInitialSharedState(): {
  project: FloorplanProject;
  isReadOnly: boolean;
  pendingShortLink: boolean;
} {
  if (typeof window !== 'undefined') {
    const shortId = extractShortShareIdFromLocation(window.location.hash, window.location.search);
    if (shortId) {
      return { project: ATTACHED_SKETCH_PRESET, isReadOnly: true, pendingShortLink: true };
    }
    const token = extractShareTokenFromLocation(window.location.hash, window.location.search);
    if (token) {
      const syncDecoded = decodeShareTokenSync(token);
      if (syncDecoded) {
        return { project: syncDecoded, isReadOnly: true, pendingShortLink: false };
      }
      return { project: ATTACHED_SKETCH_PRESET, isReadOnly: true, pendingShortLink: false };
    }
  }
  return { project: ATTACHED_SKETCH_PRESET, isReadOnly: false, pendingShortLink: false };
}

export default function App() {
  const initialShared = useMemo(() => resolveInitialSharedState(), []);
  const [isReadOnly, setIsReadOnly] = useState<boolean>(initialShared.isReadOnly);
  const [isLoadingSharedLink, setIsLoadingSharedLink] = useState<boolean>(
    initialShared.pendingShortLink
  );
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [history, setHistory] = useState<HistoryState<FloorplanProject>>(() =>
    createHistory(initialShared.project)
  );
  const project = history.present;
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  const projectRef = useRef(project);
  projectRef.current = project;
  const interactionBaselineRef = useRef<FloorplanProject | null>(null);

  const setProject = useCallback(
    (
      updater:
        | FloorplanProject
        | ((prev: FloorplanProject) => FloorplanProject)
    ) => {
      setHistory((prev) => {
        const next =
          typeof updater === 'function' ? updater(prev.present) : updater;
        return pushHistory(prev, next);
      });
    },
    []
  );

  const previewProject = useCallback(
    (updater: (prev: FloorplanProject) => FloorplanProject) => {
      setHistory((prev) => replacePresentHistory(prev, updater(prev.present)));
    },
    []
  );

  const handleBeginElementInteraction = useCallback(() => {
    interactionBaselineRef.current = projectRef.current;
  }, []);

  const handleEndElementInteraction = useCallback(() => {
    const baseline = interactionBaselineRef.current;
    interactionBaselineRef.current = null;
    if (!baseline) return;
    setHistory((prev) =>
      commitBaselineToHistory(prev, baseline, prev.present)
    );
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((prev) => undoHistory(prev));
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((prev) => redoHistory(prev));
  }, []);

  const [viewMode, setViewMode] = useState<ViewMode>('2d');
  const [mobilePanel, setMobilePanel] = useState<'editor' | 'canvas'>('canvas');
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [leftSidebarCollapsed, setLeftSidebarCollapsed] = useState<boolean>(false);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(
    () => initialShared.project.sectionLines?.[0]?.id ?? null
  );
  const [selectedRulerId, setSelectedRulerId] = useState<string | null>(null);
  const [sectionDrawMode, setSectionDrawMode] = useState(false);
  const [partitionDrawMode, setPartitionDrawMode] = useState(false);
  const [rulerMode, setRulerMode] = useState(false);
  const [partitionDrawHeightCm, setPartitionDrawHeightCm] = useState<number | null>(110);
  const [magneticSnapEnabled, setMagneticSnapEnabled] = useState(true);
  const [showDimensions3D, setShowDimensions3D] = useState(true);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [editingElementId, setEditingElementId] = useState<string | null>(null);
  const [wallAreaModalOpen, setWallAreaModalOpen] = useState(false);
  const [sketchupModalOpen, setSketchupModalOpen] = useState(false);
  const [interiorWallFaces, setInteriorWallFaces] = useState<1 | 2>(2);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  // Firebase Auth & Cloud Storage State
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authRefreshTick, setAuthRefreshTick] = useState(0);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [cloudRecords, setCloudRecords] = useState<CloudFloorplanRecord[]>([]);
  const [mySharedRecords, setMySharedRecords] = useState<SharedCloudFloorplanRecord[]>([]);
  const [sharedWithMeRecords, setSharedWithMeRecords] = useState<SharedCloudFloorplanRecord[]>([]);
  const [isLoadingCloud, setIsLoadingCloud] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [activeCloudId, setActiveCloudId] = useState<string | null>(null);
  const [activeSharedId, setActiveSharedId] = useState<string | null>(null);

  // Reusable Custom Cabinet Library (localStorage + Firestore sync)
  const [customCabinets, setCustomCabinets] = useState<CustomCabinetTemplate[]>(() =>
    loadLocalCustomCabinets()
  );
  const [cabinetDesignElementId, setCabinetDesignElementId] = useState<string | null>(null);

  // Reusable AI Custom Component Database (localStorage + Firestore sync)
  const [customComponents, setCustomComponents] = useState<CustomComponentTemplate[]>(() =>
    loadLocalCustomComponents()
  );
  const [componentDesignElementId, setComponentDesignElementId] = useState<string | null>(null);

  const canvas2DRef = useRef<Floorplan2DHandle | null>(null);
  const canvas3DRef = useRef<Floorplan3DHandle | null>(null);
  const clipboardElementRef = useRef<FloorplanElement | null>(null);
  const pasteCountRef = useRef<number>(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setActionToast(message);
    toastTimerRef.current = setTimeout(() => {
      setActionToast(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Load short-link (?s=...) or compressed (#share=z:...) read-only tokens on mount and hashchange
  useEffect(() => {
    let active = true;
    const applyReadOnlyProject = (decoded: FloorplanProject) => {
      setIsReadOnly(true);
      setShareModalOpen(false);
      setCloudModalOpen(false);
      setEditingElementId(null);
      setSectionDrawMode(false);
      setSelectedEdgeId(null);
      setSelectedElementId(null);
      setSelectedSectionId(decoded.sectionLines?.[0]?.id ?? null);
      setHistory(createHistory(decoded));
    };

    const applyFromLocation = async () => {
      const shortId = extractShortShareIdFromLocation(
        window.location.hash,
        window.location.search
      );
      if (shortId) {
        setIsReadOnly(true);
        setIsLoadingSharedLink(true);
        try {
          const fetched = await fetchPublicShareLink(shortId);
          if (!active) return;
          if (fetched) {
            applyReadOnlyProject(fetched);
          } else {
            setIsReadOnly(false);
            showToast('找不到此分享連結，或該連結已被移除');
          }
        } catch {
          if (!active) return;
          setIsReadOnly(false);
          showToast('讀取分享短網址失敗，已切換回一般編輯模式');
        } finally {
          if (active) {
            setIsLoadingSharedLink(false);
          }
        }
        return;
      }

      const token = extractShareTokenFromLocation(window.location.hash, window.location.search);
      if (!token) {
        setIsLoadingSharedLink(false);
        setIsReadOnly(false);
        return;
      }
      const decoded = await decodeShareToken(token);
      if (!active) return;
      setIsLoadingSharedLink(false);
      if (decoded) {
        applyReadOnlyProject(decoded);
      } else {
        setIsReadOnly(false);
        showToast('分享連結無效或已損毀，已切換回一般編輯模式');
      }
    };

    void applyFromLocation();
    const onHashChange = () => {
      void applyFromLocation();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      active = false;
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [showToast]);

  const solved = useMemo(() => solveFloorplan(project), [project]);
  const placements = useMemo(
    () => resolveElementPlacements(project.elements, solved),
    [project.elements, solved]
  );
  const visiblePlacements = useMemo(
    () => applyLayersToPlacements(placements, project.layers),
    [placements, project.layers]
  );
  const wallAreaSummary = useMemo(
    () =>
      computeWallSurfaceAreas(project, solved, placements, {
        interiorWallFaces,
      }),
    [project, solved, placements, interiorWallFaces]
  );
  const editingElement = useMemo(
    () =>
      editingElementId
        ? project.elements.find((el) => el.id === editingElementId) ?? null
        : null,
    [project.elements, editingElementId]
  );
  const cabinetDesignElement = useMemo(
    () =>
      cabinetDesignElementId
        ? project.elements.find((el) => el.id === cabinetDesignElementId) ?? null
        : null,
    [project.elements, cabinetDesignElementId]
  );
  const componentDesignElement = useMemo(
    () =>
      componentDesignElementId
        ? project.elements.find((el) => el.id === componentDesignElementId) ?? null
        : null,
    [project.elements, componentDesignElementId]
  );

  // Persist custom cabinet library to localStorage whenever modified
  useEffect(() => {
    saveLocalCustomCabinets(customCabinets);
  }, [customCabinets]);

  // Persist AI custom component database to localStorage whenever modified
  useEffect(() => {
    saveLocalCustomComponents(customComponents);
  }, [customComponents]);

  // Auth listener + conditional Firestore onSnapshot listener (requires verified email per firestore.rules)
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setCloudRecords([]);
        setMySharedRecords([]);
        setSharedWithMeRecords([]);
        setActiveCloudId(null);
        setActiveSharedId(null);
        setCloudError(null);
        setIsLoadingCloud(false);
      } else if (nextUser.emailVerified) {
        void ensureUserProfile(nextUser).catch((err) => {
          setCloudError(err instanceof Error ? err.message : '無法建立使用者資料');
        });
      } else {
        setCloudRecords([]);
        setMySharedRecords([]);
        setSharedWithMeRecords([]);
        setActiveCloudId(null);
        setActiveSharedId(null);
        setCloudError(null);
        setIsLoadingCloud(false);
      }
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) return;
    setIsLoadingCloud(true);
    setCloudError(null);
    void ensureUserProfile(user).catch((err) => {
      setCloudError(err instanceof Error ? err.message : '無法建立使用者資料');
    });
    const unsubOwn = subscribeUserFloorplans(
      user.uid,
      (records) => {
        setCloudRecords(records);
        setIsLoadingCloud(false);
      },
      (err) => {
        setCloudError(err.message);
        setIsLoadingCloud(false);
      }
    );
    const unsubMyShares = subscribeMySharedFloorplans(
      user.uid,
      (records) => {
        setMySharedRecords(records);
      },
      (err) => {
        setCloudError(err.message);
      }
    );
    const unsubSharedWithMe = user.email
      ? subscribeSharedWithMeFloorplans(
          user.email,
          (records) => {
            setSharedWithMeRecords(records.filter((r) => r.ownerId !== user.uid));
          },
          (err) => {
            setCloudError(err.message);
          }
        )
      : () => {};
    const unsubCustomCabinets = subscribeUserCustomCabinets(
      user.uid,
      (cloudTemplates) => {
        setCustomCabinets((prev) => mergeCustomCabinetLibraries(prev, cloudTemplates));
      },
      (err) => {
        setCloudError(err.message);
      }
    );
    const unsubCustomComponents = subscribeUserCustomComponents(
      user.uid,
      (cloudComponents) => {
        setCustomComponents((prev) => mergeCustomComponentLibraries(prev, cloudComponents));
      },
      (err) => {
        setCloudError(err.message);
      }
    );
    return () => {
      unsubOwn();
      unsubMyShares();
      unsubSharedWithMe();
      unsubCustomCabinets();
      unsubCustomComponents();
    };
  }, [authReady, user, authRefreshTick]);

  const handleSignIn = useCallback(async () => {
    setCloudError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      setCloudError(formatFirebaseAuthError(err, host));
    }
  }, []);

  const handleSignInWithEmail = useCallback(async (email: string, password: string) => {
    setCloudError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      const msg = formatFirebaseAuthError(err, host);
      setCloudError(msg);
      throw new Error(msg);
    }
  }, []);

  const handleRegisterWithEmail = useCallback(async (email: string, password: string) => {
    setCloudError(null);
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (cred.user && !cred.user.emailVerified) {
        await sendEmailVerification(cred.user);
      }
    } catch (err) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      const msg = formatFirebaseAuthError(err, host);
      setCloudError(msg);
      throw new Error(msg);
    }
  }, []);

  const handleSendPasswordReset = useCallback(async (email: string) => {
    setCloudError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      const msg = formatFirebaseAuthError(err, host);
      setCloudError(msg);
      throw new Error(msg);
    }
  }, []);

  const handleSendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) throw new Error('請先登入帳號。');
    setCloudError(null);
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (err) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      const msg = formatFirebaseAuthError(err, host);
      setCloudError(msg);
      throw new Error(msg);
    }
  }, []);

  const handleReloadVerification = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    setCloudError(null);
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    setUser(auth.currentUser);
    setAuthRefreshTick((t) => t + 1);
    return auth.currentUser.emailVerified;
  }, []);

  const handleSignOut = useCallback(async () => {
    setCloudError(null);
    await signOut(auth);
  }, []);

  const handleSaveNewCloud = useCallback(
    async (titleOverride?: string) => {
      if (!user) throw new Error('請先登入 Google 帳號。');
      const nextProject: FloorplanProject = titleOverride
        ? { ...project, projectName: titleOverride }
        : project;
      const nextSolved = solveFloorplan(nextProject);
      const newId = await saveNewCloudFloorplan(user.uid, nextProject, nextSolved);
      setProject(nextProject);
      setActiveCloudId(newId);
      setActiveSharedId(null);
    },
    [user, project, setProject]
  );

  const handleUpdateCloud = useCallback(
    async (titleOverride?: string) => {
      if (!user || !activeCloudId) throw new Error('沒有連結中的雲端專案。');
      const nextProject: FloorplanProject = titleOverride
        ? { ...project, projectName: titleOverride }
        : project;
      const nextSolved = solveFloorplan(nextProject);
      const hasActiveShare = mySharedRecords.some((s) => s.sourcePlanId === activeCloudId);
      await updateCloudFloorplan(
        user.uid,
        activeCloudId,
        nextProject,
        nextSolved,
        user.displayName || user.email,
        hasActiveShare,
        user.email
      );
      setProject(nextProject);
    },
    [user, activeCloudId, project, mySharedRecords, setProject]
  );

  const handleUpdateSharedCollaborator = useCallback(
    async (titleOverride?: string) => {
      if (!user || !activeSharedId) throw new Error('沒有連結中的共同編輯專案。');
      const targetShare = sharedWithMeRecords.find((r) => r.id === activeSharedId);
      if (!targetShare) throw new Error('找不到此共用專案，可能已被擁有者移除權限。');
      if (targetShare.accessLevel !== 'editor') {
        throw new Error('擁有者目前設定此專案為「僅供檢視」，無法同步寫入。');
      }
      const nextProject: FloorplanProject = titleOverride
        ? { ...project, projectName: titleOverride }
        : project;
      const nextSolved = solveFloorplan(nextProject);
      await updateSharedFloorplanByCollaborator(user, targetShare, nextProject, nextSolved);
      setProject(nextProject);
    },
    [user, activeSharedId, sharedWithMeRecords, project, setProject]
  );

  const handleLoadCloudRecord = useCallback((record: CloudFloorplanRecord) => {
    const shareRec = mySharedRecords.find((s) => s.sourcePlanId === record.id);
    const latest = resolveLatestFloorplanForOwner(record, shareRec);
    setAnalyzeError(null);
    setSelectedEdgeId(null);
    setSelectedElementId(null);
    setSelectedSectionId(latest.project.sectionLines?.[0]?.id ?? null);
    setSelectedRulerId(null);
    setSectionDrawMode(false);
    setRulerMode(false);
    setProject(latest.project);
    setActiveCloudId(record.id);
    setActiveSharedId(null);
    setMobilePanel('canvas');
    if (latest.useSharedVersion) {
      showToast(`已載入最新共同編輯版本（由 ${latest.editedByLabel} 更新）`);
    }
  }, [mySharedRecords, setProject, showToast]);

  const handleLoadSharedRecord = useCallback((record: SharedCloudFloorplanRecord) => {
    setAnalyzeError(null);
    setSelectedEdgeId(null);
    setSelectedElementId(null);
    setSelectedSectionId(record.project.sectionLines?.[0]?.id ?? null);
    setSelectedRulerId(null);
    setSectionDrawMode(false);
    setRulerMode(false);
    setProject(record.project);
    setActiveCloudId(null);
    setActiveSharedId(record.id);
    setMobilePanel('canvas');
    if (record.accessLevel === 'editor') {
      showToast(`已載入共同編輯專案「${record.project.projectName}」，修改後可於雲端專案庫同步更新`);
    } else {
      showToast(`已載入唯讀共用專案「${record.project.projectName}」（如需保留修改請另存至個人雲端）`);
    }
  }, [setProject, showToast]);

  const handleShareCloudRecords = useCallback(
    async (
      recordsToShare: CloudFloorplanRecord[],
      recipientEmails: string[],
      accessLevel: ShareAccessLevel
    ) => {
      if (!user) throw new Error('請先登入帳號。');
      const shareMap = new Map(mySharedRecords.map((s) => [s.sourcePlanId, s]));
      await Promise.all(
        recordsToShare.map((rec) =>
          shareCloudFloorplanWithEmails(user, rec, recipientEmails, shareMap.get(rec.id), accessLevel)
        )
      );
    },
    [user, mySharedRecords]
  );

  const handleToggleShareAccessLevel = useCallback(
    async (shareRecord: SharedCloudFloorplanRecord, nextLevel: ShareAccessLevel) => {
      if (!user) throw new Error('請先登入帳號。');
      await updateSharedAccessLevel(shareRecord, nextLevel);
    },
    [user]
  );

  const handleRevokeShareEmail = useCallback(
    async (shareRecord: SharedCloudFloorplanRecord, email: string) => {
      if (!user) return;
      await revokeCloudFloorplanShareEmail(shareRecord, email);
    },
    [user]
  );

  const handleDeleteCloudRecord = useCallback(
    async (record: CloudFloorplanRecord) => {
      if (!user) return;
      const hasActiveShare = mySharedRecords.some((s) => s.sourcePlanId === record.id);
      await deleteCloudFloorplan(user.uid, record.id, hasActiveShare);
      if (activeCloudId === record.id) {
        setActiveCloudId(null);
      }
    },
    [user, activeCloudId, mySharedRecords]
  );

  const handleAutoClose = useCallback(() => {
    setProject((prev) => applyAutoCloseToProject(prev));
  }, [setProject]);

  const handleLoadPreset = useCallback(
    (preset: 'attached' | 'l-studio' | 'care-room' | 'room-in-room') => {
      setAnalyzeError(null);
      setSelectedEdgeId(null);
      setSelectedElementId(null);
      setSelectedSectionId(null);
      setSelectedRulerId(null);
      setSectionDrawMode(false);
      setRulerMode(false);
      setActiveCloudId(null);
      setActiveSharedId(null);
      if (preset === 'care-room') {
        setProject(CARE_ROOM_PRESET);
      } else if (preset === 'l-studio') {
        setProject(L_STUDIO_PRESET);
      } else if (preset === 'room-in-room') {
        setProject(ROOM_IN_ROOM_PRESET);
      } else {
        setProject(ATTACHED_SKETCH_PRESET);
      }
    },
    [setProject]
  );

  const handleMoveElement = useCallback(
    (elementId: string, xCm: number, yCm: number) => {
      const apply = interactionBaselineRef.current ? previewProject : setProject;
      apply((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId ? { ...el, xCm, yCm } : el
        ),
      }));
    },
    [previewProject, setProject]
  );

  const handleSlideWallElement = useCallback(
    (elementId: string, offsetCm: number) => {
      const apply = interactionBaselineRef.current ? previewProject : setProject;
      apply((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId ? { ...el, offsetCm } : el
        ),
      }));
    },
    [previewProject, setProject]
  );

  const handleDetachWallElement = useCallback(
    (elementId: string, xCm: number, yCm: number, rotationDeg: number) => {
      const apply = interactionBaselineRef.current ? previewProject : setProject;
      apply((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId
            ? { ...el, placement: 'free', xCm, yCm, rotationDeg }
            : el
        ),
      }));
    },
    [previewProject, setProject]
  );

  const handleRotateElement = useCallback(
    (elementId: string, rotationDeg: number) => {
      const apply = interactionBaselineRef.current ? previewProject : setProject;
      apply((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId ? { ...el, rotationDeg } : el
        ),
      }));
    },
    [previewProject, setProject]
  );

  const handleFlipDoor = useCallback(
    (elementId: string, axis: 'hinge' | 'side' | 'type' | 'swing' | 'sliding' | 'double') => {
      if (isReadOnly) return;
      setProject((prev) => ({
        ...prev,
        elements: prev.elements.map((el) => {
          if (el.id !== elementId) return el;
          if (axis === 'swing' || axis === 'sliding' || axis === 'double') {
            const parsed = parseDoorSwing(el.swingDirection);
            return { ...el, swingDirection: buildDoorSwing(axis, parsed.side, parsed.dir) };
          }
          return { ...el, swingDirection: flipDoorSwing(el.swingDirection, axis) };
        }),
      }));
    },
    [isReadOnly, setProject]
  );

  const handleUpdateWindowSpec = useCallback(
    (elementId: string, spec: WindowSpec) => {
      if (isReadOnly) return;
      setProject((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId
            ? { ...el, windowSpec: sanitizeWindowSpec(spec, el.heightCm) }
            : el
        ),
      }));
    },
    [isReadOnly, setProject]
  );

  const handleDeleteElement = useCallback(
    (elementId: string) => {
      const removedRuler = (projectRef.current.rulers ?? []).find(
        (r) => r.id === selectedRulerId && isRulerReferencingElement(r, elementId)
      );
      setProject((prev) => ({
        ...prev,
        elements: prev.elements.filter((el) => el.id !== elementId),
        ...(prev.rulers
          ? {
              rulers: prev.rulers.filter((r) => !isRulerReferencingElement(r, elementId)),
            }
          : {}),
      }));
      setSelectedElementId((prev) => (prev === elementId ? null : prev));
      setEditingElementId((prev) => (prev === elementId ? null : prev));
      if (removedRuler) {
        setSelectedRulerId(null);
      }
    },
    [selectedRulerId, setProject]
  );

  const handleUpdateElement = useCallback(
    (elementId: string, patch: Partial<FloorplanElement>) => {
      setProject((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId ? { ...el, ...patch } : el
        ),
      }));
    },
    [setProject]
  );

  const handleToggleWallDistances = useCallback(
    (elementId: string) => {
      setProject((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId
            ? { ...el, showWallDistances: !el.showWallDistances }
            : el
        ),
      }));
    },
    [setProject]
  );

  const handleUpdateElementClearanceOffsets = useCallback(
    (elementId: string, offsetU: number, offsetV: number) => {
      const clampedU = Math.round(Math.max(-0.5, Math.min(0.5, offsetU)) * 1000) / 1000;
      const clampedV = Math.round(Math.max(-0.5, Math.min(0.5, offsetV)) * 1000) / 1000;
      const apply = interactionBaselineRef.current ? previewProject : setProject;
      apply((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId
            ? {
                ...el,
                wallDistanceOffsetU: clampedU,
                wallDistanceOffsetV: clampedV,
              }
            : el
        ),
      }));
    },
    [previewProject, setProject]
  );

  const handleToggleLight = useCallback(
    (elementId: string) => {
      setProject((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId ? { ...el, lightOn: el.lightOn === false } : el
        ),
      }));
    },
    [setProject]
  );

  const handleCopyElement = useCallback(
    (elementId?: string | null) => {
      const targetId = elementId ?? selectedElementId;
      if (!targetId) return;
      const found = projectRef.current.elements.find((el) => el.id === targetId);
      if (!found) return;
      clipboardElementRef.current = { ...found };
      pasteCountRef.current = 0;
      showToast(`已複製「${found.name}」`);
    },
    [selectedElementId, showToast]
  );

  const handlePasteElement = useCallback(() => {
    const source = clipboardElementRef.current;
    if (!source) return;
    pasteCountRef.current += 1;
    const seq = pasteCountRef.current;
    const currentProj = projectRef.current;
    const currentSolved = solveFloorplan(currentProj);
    const pasted = duplicateElementForPaste(source, currentProj, currentSolved, seq);
    setProject((prev) => ({
      ...prev,
      elements: [...prev.elements, pasted],
    }));
    setSelectedElementId(pasted.id);
    setSelectedEdgeId(null);
    setSelectedSectionId(null);
    showToast(`已貼上「${pasted.name}」`);
  }, [setProject, showToast]);

  const handleCreateSectionLine = useCallback(
    (section: SectionLine) => {
      setProject((prev) => ({
        ...prev,
        sectionLines: [...(prev.sectionLines ?? []), section],
      }));
      setSelectedSectionId(section.id);
      setSelectedElementId(null);
      setSelectedEdgeId(null);
      setSectionDrawMode(false);
      showToast(`已新增剖面線 ${section.label}`);
    },
    [setProject, showToast]
  );

  const handleUpdateSectionLine = useCallback(
    (sectionId: string, patch: Partial<SectionLine>) => {
      const apply = interactionBaselineRef.current ? previewProject : setProject;
      apply((prev) => ({
        ...prev,
        sectionLines: (prev.sectionLines ?? []).map((s) =>
          s.id === sectionId ? { ...s, ...patch } : s
        ),
      }));
    },
    [previewProject, setProject]
  );

  const handleFlipSectionDirection = useCallback(
    (sectionId: string) => {
      setProject((prev) => ({
        ...prev,
        sectionLines: (prev.sectionLines ?? []).map((s) =>
          s.id === sectionId
            ? { ...s, viewDirection: s.viewDirection === -1 ? 1 : -1 }
            : s
        ),
      }));
    },
    [setProject]
  );

  const handleDeleteSectionLine = useCallback(
    (sectionId: string) => {
      setProject((prev) => {
        const remaining = (prev.sectionLines ?? []).filter((s) => s.id !== sectionId);
        return {
          ...prev,
          sectionLines: remaining,
        };
      });
      setSelectedSectionId((prev) => (prev === sectionId ? null : prev));
    },
    [setProject]
  );

  const handleSetSectionDrawMode = useCallback((active: boolean) => {
    setSectionDrawMode(active);
    if (active) {
      setPartitionDrawMode(false);
      setRulerMode(false);
    }
  }, []);

  const handleSetPartitionDrawMode = useCallback((active: boolean, heightCm?: number | null) => {
    setPartitionDrawMode(active);
    if (heightCm !== undefined) {
      setPartitionDrawHeightCm(heightCm);
    }
    if (active) {
      setSectionDrawMode(false);
      setRulerMode(false);
    }
  }, []);

  const handleSetRulerMode = useCallback((active: boolean) => {
    setRulerMode(active);
    if (active) {
      setSectionDrawMode(false);
      setPartitionDrawMode(false);
      setSelectedElementId(null);
      setSelectedEdgeId(null);
      setSelectedSectionId(null);
    }
  }, []);

  const handleCreateRuler = useCallback(
    (ruler: FloorplanRuler) => {
      setProject((prev) => ({
        ...prev,
        rulers: [...(prev.rulers ?? []).slice(-39), ruler],
      }));
      setSelectedRulerId(ruler.id);
      setSelectedElementId(null);
      setSelectedEdgeId(null);
      setSelectedSectionId(null);
      setRulerMode(false);
      showToast('已建立動態尺規，移動或旋轉物體時距離將即時更新');
    },
    [setProject, showToast]
  );

  const handleDeleteRuler = useCallback(
    (rulerId: string) => {
      setProject((prev) => ({
        ...prev,
        rulers: (prev.rulers ?? []).filter((r) => r.id !== rulerId),
      }));
      setSelectedRulerId((prev) => (prev === rulerId ? null : prev));
      showToast('已刪除尺規');
    },
    [setProject, showToast]
  );

  const handleClearRulers = useCallback(() => {
    setProject((prev) => ({
      ...prev,
      rulers: [],
    }));
    setSelectedRulerId(null);
    showToast('已清除全部尺規');
  }, [setProject, showToast]);

  const handleCreateInteriorWall = useCallback(
    (wall: InteriorWall) => {
      setProject((prev) => ({
        ...prev,
        interiorWalls: [...(prev.interiorWalls ?? []), wall],
      }));
      setSelectedEdgeId(wall.id);
      setSelectedElementId(null);
      setSelectedSectionId(null);
      setPartitionDrawMode(false);
      showToast(`已新增${wall.heightCm !== undefined ? ` ${Math.round(wall.heightCm)}cm 矮` : ''}隔間牆 ${wall.label}`);
    },
    [setProject, showToast]
  );

  const handleUpdateInteriorWall = useCallback(
    (wallId: string, patch: Partial<InteriorWall>) => {
      const apply = interactionBaselineRef.current ? previewProject : setProject;
      apply((prev) => ({
        ...prev,
        interiorWalls: (prev.interiorWalls ?? []).map((w) =>
          w.id === wallId ? { ...w, ...patch } : w
        ),
      }));
    },
    [previewProject, setProject]
  );

  const handleDeleteInteriorWall = useCallback(
    (wallId: string) => {
      const removedRuler = (projectRef.current.rulers ?? []).find(
        (r) => r.id === selectedRulerId && isRulerReferencingWall(r, wallId)
      );
      setProject((prev) => {
        const remainingIw = (prev.interiorWalls ?? []).filter((w) => w.id !== wallId);
        const fallbackId = prev.edges[0]?.id ?? remainingIw[0]?.id ?? '';
        return {
          ...prev,
          interiorWalls: remainingIw,
          elements: prev.elements
            .map((el) => (el.edgeId === wallId ? { ...el, edgeId: fallbackId } : el))
            .filter((el) => el.edgeId !== ''),
          ...(prev.rulers
            ? {
                rulers: prev.rulers.filter((r) => !isRulerReferencingWall(r, wallId)),
              }
            : {}),
        };
      });
      setSelectedEdgeId((curr) => (curr === wallId ? null : curr));
      if (removedRuler) {
        setSelectedRulerId(null);
      }
      showToast('已刪除隔間牆');
    },
    [selectedRulerId, setProject, showToast]
  );

  const handleGrowPartitionFromWall = useCallback(
    (hostWallId: string, heightCm?: number, lengthCm = 150) => {
      const currentProj = projectRef.current;
      const currentSolved = solveFloorplan(currentProj);
      const created = createAttachedInteriorWall({
        solved: currentSolved,
        hostWallId,
        lengthCm,
        heightCm,
        existingWalls: currentProj.interiorWalls,
      });
      setProject((prev) => ({
        ...prev,
        interiorWalls: [...(prev.interiorWalls ?? []), created],
      }));
      setSelectedEdgeId(created.id);
      setSelectedElementId(null);
      setSelectedSectionId(null);
      const hostLabel =
        [...currentSolved.solvedEdges, ...currentSolved.solvedInteriorWalls].find(
          (w) => w.id === hostWallId
        )?.label ?? '牆面';
      showToast(
        `已從「${hostLabel}」新增${heightCm !== undefined ? ` ${Math.round(heightCm)}cm 矮` : ''}隔間牆`
      );
    },
    [setProject, showToast]
  );

  const handleViewSectionElevation = useCallback((sectionId: string) => {
    setSelectedSectionId(sectionId);
    setViewMode('elevation');
  }, []);

  const handleUpdateQuoteItems = useCallback(
    (updater: (prev: QuoteLineItem[]) => QuoteLineItem[]) => {
      setProject((prev) => ({
        ...prev,
        quoteItems: updater(prev.quoteItems ?? []),
      }));
    },
    [setProject]
  );

  const handleSaveCustomCabinet = useCallback(
    async (template: CustomCabinetTemplate, isNew: boolean) => {
      setCustomCabinets((prev) => {
        const next = mergeCustomCabinetLibraries(
          prev.filter((t) => t.id !== template.id),
          [template]
        );
        if (typeof window !== 'undefined' && window.localStorage) {
          try {
            window.localStorage.setItem(CABINET_LOCAL_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
        }
        return next;
      });
      if (user && user.emailVerified) {
        try {
          await upsertCloudCustomCabinet(user.uid, template, isNew);
        } catch (err) {
          showToast(
            err instanceof Error
              ? `已儲存在本機，雲端同步失敗：${err.message}`
              : '已儲存在本機，雲端同步失敗'
          );
          return;
        }
      }
      showToast(isNew ? `已儲存自訂櫃體「${template.name}」` : `已更新自訂櫃體「${template.name}」`);
    },
    [user, showToast]
  );

  const handleDeleteCustomCabinet = useCallback(
    async (templateId: string) => {
      setCustomCabinets((prev) => prev.filter((t) => t.id !== templateId));
      if (user && user.emailVerified) {
        try {
          await deleteCloudCustomCabinet(user.uid, templateId);
        } catch (err) {
          showToast(
            err instanceof Error ? `雲端刪除失敗：${err.message}` : '雲端刪除失敗'
          );
          return;
        }
      }
      showToast('已刪除自訂櫃體範本');
    },
    [user, showToast]
  );

  const handleInsertCustomCabinet = useCallback(
    (template: CustomCabinetTemplate) => {
      const currentProj = projectRef.current;
      const currentSolved = solveFloorplan(currentProj);
      const created =
        createElementFromCabinetTemplate(template, currentProj, currentSolved, {
          selectedEdgeId,
        }) ??
        createElementFromCabinetTemplate(
          { ...template, defaultPlacement: 'free' },
          currentProj,
          currentSolved,
          { selectedEdgeId }
        );
      if (!created) return;
      setProject((prev) => ({
        ...prev,
        elements: [...prev.elements, created],
      }));
      setSelectedElementId(created.id);
      setSelectedEdgeId(null);
      setSelectedSectionId(null);
      showToast(`已將「${template.name}」加入目前平面圖`);
    },
    [selectedEdgeId, setProject, showToast]
  );

  const handleApplyCabinetToElement = useCallback(
    (elementId: string, draft: CustomCabinetTemplate) => {
      setProject((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId
            ? {
                ...el,
                kind: draft.baseKind,
                name: draft.name,
                widthCm: draft.widthCm,
                depthCm: draft.depthCm,
                heightCm: draft.heightCm,
                elevationCm: draft.elevationCm,
                ...(draft.color ? { color: draft.color } : {}),
                cabinetSpec: sanitizeCabinetSpec(
                  draft.cabinetSpec,
                  draft.baseKind,
                  draft.widthCm
                ),
                customCabinetId: draft.id,
              }
            : el
        ),
      }));
      setCabinetDesignElementId(null);
      setSelectedElementId(elementId);
      showToast(`已套用「${draft.name}」櫃體規格至空間元件`);
    },
    [setProject, showToast]
  );

  const handleOpenCabinetDesigner = useCallback((editElement?: FloorplanElement | null) => {
    setCabinetDesignElementId(editElement ? editElement.id : null);
    setViewMode('cabinet');
    setMobilePanel('canvas');
  }, []);

  const handleSaveCustomComponent = useCallback(
    async (template: CustomComponentTemplate, isNew: boolean) => {
      setCustomComponents((prev) =>
        mergeCustomComponentLibraries(
          prev.filter((t) => t.id !== template.id),
          [template]
        )
      );
      if (user && user.emailVerified) {
        try {
          await upsertCloudCustomComponent(user.uid, template, isNew);
        } catch (err) {
          showToast(
            err instanceof Error
              ? `已儲存在本機，雲端同步失敗：${err.message}`
              : '已儲存在本機，雲端同步失敗'
          );
          return;
        }
      }
      showToast(isNew ? `已儲存元件「${template.name}」至資料庫` : `已更新資料庫元件「${template.name}」`);
    },
    [user, showToast]
  );

  const handleDeleteCustomComponent = useCallback(
    async (templateId: string) => {
      setCustomComponents((prev) => prev.filter((t) => t.id !== templateId));
      if (user && user.emailVerified) {
        try {
          await deleteCloudCustomComponent(user.uid, templateId);
        } catch (err) {
          showToast(err instanceof Error ? `雲端刪除失敗：${err.message}` : '雲端刪除失敗');
          return;
        }
      }
      showToast('已從元件資料庫刪除');
    },
    [user, showToast]
  );

  const handleInsertCustomComponent = useCallback(
    (template: CustomComponentTemplate) => {
      const currentProj = projectRef.current;
      const currentSolved = solveFloorplan(currentProj);
      const created = createElementFromCustomComponent({
        template,
        project: currentProj,
        solved: currentSolved,
        selectedEdgeId,
      });
      setProject((prev) => ({
        ...prev,
        elements: [...prev.elements, created],
      }));
      setSelectedElementId(created.id);
      setSelectedEdgeId(null);
      setSelectedSectionId(null);
      showToast(`已將「${template.name}」加入目前平面圖`);
    },
    [selectedEdgeId, setProject, showToast]
  );

  const handleApplyComponentToElement = useCallback(
    (elementId: string, draft: CustomComponentTemplate) => {
      setProject((prev) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === elementId
            ? {
                ...el,
                kind: 'custom_component',
                name: draft.name,
                widthCm: draft.widthCm,
                depthCm: draft.depthCm,
                heightCm: draft.heightCm,
                elevationCm: draft.elevationCm,
                ...(draft.color ? { color: draft.color } : {}),
                customComponentId: draft.id,
                customComponentSpec: sanitizeCustomComponentSpec(
                  draft.spec,
                  { widthCm: draft.widthCm, depthCm: draft.depthCm, heightCm: draft.heightCm },
                  draft.color
                ),
              }
            : el
        ),
      }));
      setComponentDesignElementId(null);
      setSelectedElementId(elementId);
      showToast(`已套用「${draft.name}」至空間元件`);
    },
    [setProject, showToast]
  );

  const handleOpenAiComponentStudio = useCallback((editElement?: FloorplanElement | null) => {
    setComponentDesignElementId(editElement ? editElement.id : null);
    setViewMode('ai_component');
    setMobilePanel('canvas');
  }, []);

  const handleExportPdf = useCallback(async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      const result = await exportFloorplanBundlePdf({
        project,
        solved,
        placements: visiblePlacements,
        selectedEdgeId,
        selectedElementId,
        showDimensions3D,
        captureLive3DPng: () => canvas3DRef.current?.capturePngDataUrl() ?? null,
      });
      showToast(`已匯出 ${result.pageCount} 頁 PDF：${result.fileName}`);
    } catch (err) {
      showToast(
        err instanceof Error ? `PDF 匯出失敗：${err.message}` : 'PDF 匯出失敗，請稍後再試'
      );
    } finally {
      setIsExportingPdf(false);
    }
  }, [
    isExportingPdf,
    project,
    solved,
    visiblePlacements,
    selectedEdgeId,
    selectedElementId,
    showDimensions3D,
    showToast,
  ]);

  // Global keyboard shortcuts: Escape, Ctrl/Cmd+C, Ctrl/Cmd+V, Delete, Ctrl/Cmd+Z undo, Ctrl/Cmd+Y redo
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        isReadOnly ||
        viewMode === 'quote' ||
        viewMode === 'cabinet' ||
        viewMode === 'ai_component' ||
        shareModalOpen ||
        cloudModalOpen ||
        wallAreaModalOpen ||
        editingElementId !== null
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.key === 'Escape' && (sectionDrawMode || partitionDrawMode)) {
        e.preventDefault();
        setSectionDrawMode(false);
        setPartitionDrawMode(false);
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const keyLower = e.key.toLowerCase();
      if (mod && keyLower === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((mod && keyLower === 'y') || (mod && e.shiftKey && keyLower === 'z')) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && keyLower === 'c' && selectedElementId) {
        e.preventDefault();
        handleCopyElement(selectedElementId);
        return;
      }
      if (mod && keyLower === 'v' && clipboardElementRef.current) {
        e.preventDefault();
        handlePasteElement();
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedRulerId) {
          e.preventDefault();
          handleDeleteRuler(selectedRulerId);
          return;
        }
        if (selectedElementId) {
          e.preventDefault();
          handleDeleteElement(selectedElementId);
          return;
        }
        if (selectedSectionId) {
          e.preventDefault();
          handleDeleteSectionLine(selectedSectionId);
          return;
        }
        if (selectedEdgeId) {
          const isInterior = (projectRef.current.interiorWalls ?? []).some(
            (w) => w.id === selectedEdgeId
          );
          if (isInterior) {
            e.preventDefault();
            const wallToDelete = selectedEdgeId;
            setProject((prev) => {
              const remainingIw = (prev.interiorWalls ?? []).filter(
                (w) => w.id !== wallToDelete
              );
              const fallbackId = prev.edges[0]?.id ?? remainingIw[0]?.id ?? '';
              return {
                ...prev,
                interiorWalls: remainingIw,
                elements: prev.elements
                  .map((el) =>
                    el.edgeId === wallToDelete ? { ...el, edgeId: fallbackId } : el
                  )
                  .filter((el) => el.edgeId !== ''),
                ...(prev.rulers
                  ? {
                      rulers: prev.rulers.filter(
                        (r) => !isRulerReferencingWall(r, wallToDelete)
                      ),
                    }
                  : {}),
              };
            });
            setSelectedEdgeId(null);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isReadOnly,
    viewMode,
    shareModalOpen,
    cloudModalOpen,
    wallAreaModalOpen,
    editingElementId,
    sectionDrawMode,
    partitionDrawMode,
    selectedRulerId,
    selectedElementId,
    selectedSectionId,
    selectedEdgeId,
    handleUndo,
    handleRedo,
    handleCopyElement,
    handlePasteElement,
    handleDeleteElement,
    handleDeleteSectionLine,
    handleDeleteRuler,
    setProject,
  ]);

  const runAnalysisRequest = useCallback(async (bodyPayload: Record<string, unknown>) => {
    setIsAnalyzing(true);
    setAnalyzeError(null);
    try {
      const res = await fetch('/api/analyze-floorplan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json();
      if (!res.ok) {
        setAnalyzeError(data.error || '草圖辨識發生錯誤，請稍後再試。');
        return;
      }
      if (data.project) {
        setProject(data.project);
        setSelectedEdgeId(null);
        setSelectedElementId(null);
        setSelectedSectionId(null);
        setSelectedRulerId(null);
        setSectionDrawMode(false);
        setRulerMode(false);
        setMobilePanel('canvas');
      }
    } catch {
      setAnalyzeError('無法連線至分析伺服器，請確認網路狀態或稍後再試。');
    } finally {
      setIsAnalyzing(false);
    }
  }, [setProject]);

  const handleAnalyzeUpload = useCallback(
    async (payload: { mimeType: string; dataBase64: string; fileName: string }) => {
      await runAnalysisRequest(payload);
    },
    [runAnalysisRequest]
  );

  const handleAnalyzeSamplePdf = useCallback(async () => {
    await runAnalysisRequest({ useSamplePdf: true, fileName: '範例手寫平面圖.pdf' });
  }, [runAnalysisRequest]);

  useEffect(() => {
    if (!mobileActionsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileActionsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileActionsOpen]);

  return (
    <ErrorBoundary>
      <div
        className="h-[100dvh] w-full flex flex-col bg-slate-50 text-slate-900 overflow-hidden"
        data-view-mode={viewMode}
        data-readonly={isReadOnly ? 'true' : 'false'}
      >
        {/* Top Bar Contract: Single-row responsive header */}
        <header className="h-11 lg:h-14 shrink-0 bg-white border-b border-slate-200 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 lg:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
            <h1 className="text-sm sm:text-base lg:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              圖稿空間轉換器
            </h1>
            {isReadOnly && (
              <span
                data-testid="readonly-badge"
                className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md text-[11px] sm:text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap shrink-0"
              >
                <Lock className="w-3 h-3 text-amber-700" />
                <span>唯讀檢視</span>
                <span className="hidden sm:inline">（僅供瀏覽）</span>
              </span>
            )}
          </div>

          {/* Clean Unboxed Space Metrics (Zero Pills) */}
          <div className="hidden md:flex items-center gap-2.5 text-xs text-slate-600 tabular-nums whitespace-nowrap overflow-hidden">
            <span className="font-medium text-slate-800 truncate max-w-[180px]">
              {project.projectName}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              地板 {solved.areaSqMeters.toFixed(2)} m² ({solved.areaPing.toFixed(2)} 坪)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              內牆淨面積 {wallAreaSummary.totalNetAreaM2.toFixed(2)} m²
            </span>
            <span aria-hidden="true">·</span>
            <span className="hidden xl:inline">
              總周長 {formatDimension(solved.perimeterCm, project.unit)}
            </span>
            <span aria-hidden="true" className="hidden xl:inline">·</span>
            <span className="hidden xl:inline">
              天花板 {formatDimension(project.ceilingHeightCm, project.unit)}
            </span>
          </div>

          {/* Desktop Action Cluster */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            {!isReadOnly && (
              <>
                <button
                  type="button"
                  onClick={() => setShareModalOpen(true)}
                  aria-label="分享唯讀連結"
                  title="產生 GitHub Pages 第三方唯讀檢視連結"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition-colors whitespace-nowrap shrink-0"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>分享連結</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCloudModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>
                    {user
                      ? `雲端專案 (${cloudRecords.length + sharedWithMeRecords.length})`
                      : '雲端儲存 / 讀取'}
                  </span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setSketchupModalOpen(true)}
              data-testid="open-sketchup-export-btn"
              aria-label="匯出 SketchUp 3D 模型"
              title="匯出 COLLADA (.dae) / GLB / OBJ / STL 檔案讓 SketchUp 開啟編輯"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Box className="w-3.5 h-3.5" />
              <span>匯出 SketchUp</span>
            </button>

            <button
              type="button"
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              aria-label="匯出完整圖面 PDF"
              title="輸出 2D 平面圖、多視角 3D、剖面立面圖與剖面 3D 透視至單一 PDF"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>{isExportingPdf ? '匯出中...' : '匯出 PDF'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (
                  viewMode === '3d' ||
                  viewMode === 'elevation' ||
                  viewMode === 'quote' ||
                  viewMode === 'cabinet' ||
                  viewMode === 'ai_component'
                ) {
                  setViewMode('2d');
                  setTimeout(() => canvas2DRef.current?.exportPng(), 80);
                } else {
                  canvas2DRef.current?.exportPng();
                }
              }}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>匯出 2D PNG</span>
            </button>
          </div>

          {/* Mobile / Tablet Compact Header Actions (< lg) */}
          <div className="flex lg:hidden items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              aria-label="匯出完整圖面 PDF"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>{isExportingPdf ? '匯出中...' : '匯出 PDF'}</span>
            </button>

            <button
              type="button"
              data-testid="mobile-actions-menu-btn"
              aria-label="開啟分享、雲端與匯出功能選單"
              aria-expanded={mobileActionsOpen}
              onClick={() => setMobileActionsOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
              <span>功能</span>
            </button>
          </div>
        </header>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left Sidebar: Editable Parameter Panel or Read-Only Summary */}
        <div
          data-testid="left-sidebar-wrapper"
          className={`${
            mobilePanel === 'editor'
              ? leftSidebarCollapsed
                ? 'flex lg:hidden'
                : 'flex'
              : leftSidebarCollapsed
                ? 'hidden'
                : 'hidden lg:flex'
          } flex-1 lg:flex-none min-h-0`}
        >
          {isReadOnly ? (
            <ReadOnlySummarySidebar
              project={project}
              solved={solved}
              selectedEdgeId={selectedEdgeId}
              selectedElementId={selectedElementId}
              selectedSectionId={selectedSectionId}
              onSelectEdge={setSelectedEdgeId}
              onSelectElement={setSelectedElementId}
              onViewSection={handleViewSectionElevation}
              onCollapseSidebar={() => setLeftSidebarCollapsed(true)}
            />
          ) : (
            <ParameterSidebar
              project={project}
              solved={solved}
              selectedEdgeId={selectedEdgeId}
              selectedElementId={selectedElementId}
              onSelectEdge={setSelectedEdgeId}
              onSelectElement={setSelectedElementId}
              onUpdateProject={setProject}
              onAutoClose={handleAutoClose}
              onLoadPreset={handleLoadPreset}
              onAnalyzeUpload={handleAnalyzeUpload}
              onAnalyzeSamplePdf={handleAnalyzeSamplePdf}
              isAnalyzing={isAnalyzing}
              analyzeError={analyzeError}
              customCabinets={customCabinets}
              onAddCustomCabinet={handleInsertCustomCabinet}
              onOpenCabinetDesigner={handleOpenCabinetDesigner}
              customComponents={customComponents}
              onAddCustomComponent={handleInsertCustomComponent}
              onOpenAiComponentStudio={handleOpenAiComponentStudio}
              onCollapseSidebar={() => setLeftSidebarCollapsed(true)}
              onStartPartitionDraw={(heightCm) => {
                setViewMode('2d');
                setMobilePanel('canvas');
                handleSetPartitionDrawMode(true, heightCm ?? null);
              }}
              onGrowPartitionFromWall={handleGrowPartitionFromWall}
            />
          )}
        </div>

        {/* Right Workspace: Toolbar + 2D / 3D Interactive Canvas */}
        <main
          className={`${
            mobilePanel === 'canvas' ? 'flex' : 'hidden'
          } lg:flex flex-1 min-w-0 min-h-0 flex-col bg-slate-100`}
        >
          {/* Workspace Mode, History, Wall Area & Export Toolbar */}
          <div className="h-10 lg:h-12 shrink-0 bg-white border-b border-slate-200 px-2 sm:px-3 lg:px-4 flex items-center justify-between gap-2 overflow-x-auto">
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                data-testid="toggle-left-sidebar-btn"
                aria-expanded={!leftSidebarCollapsed}
                aria-label={leftSidebarCollapsed ? '展開左側欄' : '收合左側欄'}
                title={leftSidebarCollapsed ? '展開左側參數與元件欄' : '收合左側欄以擴大工作畫布'}
                onClick={() => setLeftSidebarCollapsed((prev) => !prev)}
                className={`hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                  leftSidebarCollapsed
                    ? 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {leftSidebarCollapsed ? (
                  <>
                    <PanelLeftOpen className="w-3.5 h-3.5" />
                    <span>展開側欄</span>
                  </>
                ) : (
                  <>
                    <PanelLeftClose className="w-3.5 h-3.5" />
                    <span>收合</span>
                  </>
                )}
              </button>
              <div
                role="tablist"
                aria-label="檢視模式切換"
                className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === '2d'}
                  onClick={() => setViewMode('2d')}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === '2d'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>2D 平面圖</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === '3d'}
                  onClick={() => setViewMode('3d')}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === '3d'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Box className="w-3.5 h-3.5" />
                  <span>3D 空間檢視</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'split'}
                  onClick={() => setViewMode('split')}
                  className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === 'split'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>並排檢視</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'elevation'}
                  onClick={() => setViewMode('elevation')}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === 'elevation'
                      ? 'bg-white text-rose-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>
                    立面圖
                    {(project.sectionLines?.length ?? 0) > 0
                      ? ` (${project.sectionLines!.length})`
                      : ''}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'quote'}
                  onClick={() => setViewMode('quote')}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === 'quote'
                      ? 'bg-white text-emerald-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Receipt className="w-3.5 h-3.5" />
                  <span>
                    空白標單
                    {(project.quoteItems?.length ?? 0) > 0
                      ? ` (${project.quoteItems!.length})`
                      : ''}
                  </span>
                </button>
                {!isReadOnly && (
                  <>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={viewMode === 'cabinet'}
                      onClick={() => setViewMode('cabinet')}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        viewMode === 'cabinet'
                          ? 'bg-white text-amber-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <PackagePlus className="w-3.5 h-3.5" />
                      <span>
                        櫃體設計
                        {customCabinets.length > 0 ? ` (${customCabinets.length})` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={viewMode === 'ai_component'}
                      data-testid="tab-ai-component"
                      onClick={() => setViewMode('ai_component')}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        viewMode === 'ai_component'
                          ? 'bg-white text-indigo-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        AI 元件生成
                        {customComponents.length > 0 ? ` (${customComponents.length})` : ''}
                      </span>
                    </button>
                  </>
                )}
              </div>

              {/* Undo / Redo History Controls */}
              {!isReadOnly && (
                <div className="flex items-center gap-1 pl-1 border-l border-slate-200">
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={handleUndo}
                    aria-label="復原上一步"
                    title="復原上一步 (Ctrl+Z)"
                    className="flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    <span className="hidden 2xl:inline">上一步</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canRedo}
                    onClick={handleRedo}
                    aria-label="重做下一步"
                    title="重做下一步 (Ctrl+Y / Ctrl+Shift+Z)"
                    className="flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                    <span className="hidden 2xl:inline">下一步</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-600 shrink-0">
              <span className="hidden 2xl:inline tabular-nums">
                {solved.isClosed
                  ? '幾何狀態：已閉合'
                  : project.forceClose
                    ? `幾何狀態：已強制分配誤差 (${formatDimension(solved.gapCm, project.unit)})`
                    : `幾何狀態：缺口 ${formatDimension(solved.gapCm, project.unit)}`}
              </span>
              <button
                type="button"
                onClick={() => setWallAreaModalOpen(true)}
                aria-label="檢視空間內牆面面積明細"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0 tabular-nums"
              >
                <Calculator className="w-3.5 h-3.5" />
                <span>牆面面積 {wallAreaSummary.totalNetAreaM2.toFixed(2)} m²</span>
              </button>
              {(viewMode === '2d' || viewMode === 'split') && (
                <button
                  type="button"
                  onClick={() => canvas2DRef.current?.exportSvg()}
                  className="px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                >
                  匯出 SVG
                </button>
              )}
            </div>
          </div>

          {/* Interactive Canvas Container */}
          <div className="flex-1 min-h-0 relative">
            {viewMode === '2d' && (
              <Floorplan2DCanvas
                ref={canvas2DRef}
                project={project}
                solved={solved}
                placements={visiblePlacements}
                selectedEdgeId={selectedEdgeId}
                selectedElementId={selectedElementId}
                selectedSectionId={selectedSectionId}
                selectedRulerId={selectedRulerId}
                sectionDrawMode={isReadOnly ? false : sectionDrawMode}
                partitionDrawMode={isReadOnly ? false : partitionDrawMode}
                rulerMode={isReadOnly ? false : rulerMode}
                partitionDrawHeightCm={partitionDrawHeightCm}
                readOnly={isReadOnly}
                magneticSnapEnabled={magneticSnapEnabled}
                onToggleMagneticSnap={() => setMagneticSnapEnabled((v) => !v)}
                onSetSectionDrawMode={isReadOnly ? undefined : handleSetSectionDrawMode}
                onSetPartitionDrawMode={isReadOnly ? undefined : handleSetPartitionDrawMode}
                onSetRulerMode={isReadOnly ? undefined : handleSetRulerMode}
                onSetPartitionDrawHeightCm={isReadOnly ? undefined : setPartitionDrawHeightCm}
                onSelectEdge={setSelectedEdgeId}
                onSelectElement={setSelectedElementId}
                onSelectSection={setSelectedSectionId}
                onSelectRuler={setSelectedRulerId}
                onMoveElement={isReadOnly ? undefined : handleMoveElement}
                onSlideWallElement={isReadOnly ? undefined : handleSlideWallElement}
                onDetachWallElement={isReadOnly ? undefined : handleDetachWallElement}
                onRotateElement={isReadOnly ? undefined : handleRotateElement}
                onFlipDoor={isReadOnly ? undefined : handleFlipDoor}
                onUpdateWindowSpec={isReadOnly ? undefined : handleUpdateWindowSpec}
                onBeginElementInteraction={isReadOnly ? undefined : handleBeginElementInteraction}
                onEndElementInteraction={isReadOnly ? undefined : handleEndElementInteraction}
                onDoubleClickElement={isReadOnly ? undefined : setEditingElementId}
                onDeleteElement={isReadOnly ? undefined : handleDeleteElement}
                onToggleWallDistances={isReadOnly ? undefined : handleToggleWallDistances}
                onUpdateElementClearanceOffsets={
                  isReadOnly ? undefined : handleUpdateElementClearanceOffsets
                }
                onToggleLight={isReadOnly ? undefined : handleToggleLight}
                onCopyElement={isReadOnly ? undefined : handleCopyElement}
                onCreateSectionLine={isReadOnly ? undefined : handleCreateSectionLine}
                onUpdateSectionLine={isReadOnly ? undefined : handleUpdateSectionLine}
                onFlipSectionDirection={isReadOnly ? undefined : handleFlipSectionDirection}
                onDeleteSectionLine={isReadOnly ? undefined : handleDeleteSectionLine}
                onViewSectionElevation={handleViewSectionElevation}
                onCreateInteriorWall={isReadOnly ? undefined : handleCreateInteriorWall}
                onUpdateInteriorWall={isReadOnly ? undefined : handleUpdateInteriorWall}
                onDeleteInteriorWall={isReadOnly ? undefined : handleDeleteInteriorWall}
                onGrowPartitionFromWall={isReadOnly ? undefined : handleGrowPartitionFromWall}
                onCreateRuler={isReadOnly ? undefined : handleCreateRuler}
                onDeleteRuler={isReadOnly ? undefined : handleDeleteRuler}
                onClearRulers={isReadOnly ? undefined : handleClearRulers}
              />
            )}

            {viewMode === '3d' && (
              <Floorplan3DCanvas
                ref={canvas3DRef}
                project={project}
                solved={solved}
                placements={visiblePlacements}
                selectedEdgeId={selectedEdgeId}
                selectedElementId={selectedElementId}
                showDimensions3D={showDimensions3D}
                onToggleDimensions3D={setShowDimensions3D}
              />
            )}

            {viewMode === 'split' && (
              <div className="w-full h-full grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200">
                <div className="min-h-0 relative">
                  <Floorplan2DCanvas
                    ref={canvas2DRef}
                    project={project}
                    solved={solved}
                    placements={visiblePlacements}
                    selectedEdgeId={selectedEdgeId}
                    selectedElementId={selectedElementId}
                    selectedSectionId={selectedSectionId}
                    selectedRulerId={selectedRulerId}
                    sectionDrawMode={isReadOnly ? false : sectionDrawMode}
                    partitionDrawMode={isReadOnly ? false : partitionDrawMode}
                    rulerMode={isReadOnly ? false : rulerMode}
                    partitionDrawHeightCm={partitionDrawHeightCm}
                    readOnly={isReadOnly}
                    magneticSnapEnabled={magneticSnapEnabled}
                    onToggleMagneticSnap={() => setMagneticSnapEnabled((v) => !v)}
                    onSetSectionDrawMode={isReadOnly ? undefined : handleSetSectionDrawMode}
                    onSetPartitionDrawMode={isReadOnly ? undefined : handleSetPartitionDrawMode}
                    onSetRulerMode={isReadOnly ? undefined : handleSetRulerMode}
                    onSetPartitionDrawHeightCm={isReadOnly ? undefined : setPartitionDrawHeightCm}
                    onSelectEdge={setSelectedEdgeId}
                    onSelectElement={setSelectedElementId}
                    onSelectSection={setSelectedSectionId}
                    onSelectRuler={setSelectedRulerId}
                    onMoveElement={isReadOnly ? undefined : handleMoveElement}
                    onSlideWallElement={isReadOnly ? undefined : handleSlideWallElement}
                    onDetachWallElement={isReadOnly ? undefined : handleDetachWallElement}
                    onRotateElement={isReadOnly ? undefined : handleRotateElement}
                    onFlipDoor={isReadOnly ? undefined : handleFlipDoor}
                    onUpdateWindowSpec={isReadOnly ? undefined : handleUpdateWindowSpec}
                    onBeginElementInteraction={isReadOnly ? undefined : handleBeginElementInteraction}
                    onEndElementInteraction={isReadOnly ? undefined : handleEndElementInteraction}
                    onDoubleClickElement={isReadOnly ? undefined : setEditingElementId}
                    onDeleteElement={isReadOnly ? undefined : handleDeleteElement}
                    onToggleWallDistances={isReadOnly ? undefined : handleToggleWallDistances}
                    onUpdateElementClearanceOffsets={
                      isReadOnly ? undefined : handleUpdateElementClearanceOffsets
                    }
                    onToggleLight={isReadOnly ? undefined : handleToggleLight}
                    onCopyElement={isReadOnly ? undefined : handleCopyElement}
                    onCreateSectionLine={isReadOnly ? undefined : handleCreateSectionLine}
                    onUpdateSectionLine={isReadOnly ? undefined : handleUpdateSectionLine}
                    onFlipSectionDirection={isReadOnly ? undefined : handleFlipSectionDirection}
                    onDeleteSectionLine={isReadOnly ? undefined : handleDeleteSectionLine}
                    onViewSectionElevation={handleViewSectionElevation}
                    onCreateInteriorWall={isReadOnly ? undefined : handleCreateInteriorWall}
                    onUpdateInteriorWall={isReadOnly ? undefined : handleUpdateInteriorWall}
                    onDeleteInteriorWall={isReadOnly ? undefined : handleDeleteInteriorWall}
                    onGrowPartitionFromWall={isReadOnly ? undefined : handleGrowPartitionFromWall}
                    onCreateRuler={isReadOnly ? undefined : handleCreateRuler}
                    onDeleteRuler={isReadOnly ? undefined : handleDeleteRuler}
                    onClearRulers={isReadOnly ? undefined : handleClearRulers}
                  />
                </div>
                <div className="min-h-0 relative">
                  <Floorplan3DCanvas
                    ref={canvas3DRef}
                    project={project}
                    solved={solved}
                    placements={visiblePlacements}
                    selectedEdgeId={selectedEdgeId}
                    selectedElementId={selectedElementId}
                    showDimensions3D={showDimensions3D}
                    onToggleDimensions3D={setShowDimensions3D}
                  />
                </div>
              </div>
            )}

            {viewMode === 'elevation' && (
              <ElevationCanvas
                project={project}
                solved={solved}
                placements={visiblePlacements}
                selectedSectionId={selectedSectionId}
                selectedElementId={selectedElementId}
                readOnly={isReadOnly}
                onSelectSection={setSelectedSectionId}
                onSelectElement={setSelectedElementId}
                onAddSectionLine={isReadOnly ? undefined : handleCreateSectionLine}
                onFlipSectionDirection={isReadOnly ? undefined : handleFlipSectionDirection}
                onDeleteSectionLine={isReadOnly ? undefined : handleDeleteSectionLine}
                onSwitchToDraw2D={
                  isReadOnly
                    ? undefined
                    : () => {
                        setViewMode('2d');
                        setSectionDrawMode(true);
                      }
                }
              />
            )}

            {viewMode === 'quote' && (
              <QuotationSheetView
                project={project}
                solved={solved}
                wallAreaSummary={wallAreaSummary}
                interiorWallFaces={interiorWallFaces}
                readOnly={isReadOnly}
                onChangeInteriorWallFaces={setInteriorWallFaces}
                onUpdateQuoteItems={handleUpdateQuoteItems}
                onNotify={showToast}
              />
            )}

            {viewMode === 'cabinet' && (
              <CabinetDesignerView
                customCabinets={customCabinets}
                editingElement={cabinetDesignElement}
                readOnly={isReadOnly}
                onSaveTemplate={handleSaveCustomCabinet}
                onDeleteTemplate={handleDeleteCustomCabinet}
                onInsertTemplate={handleInsertCustomCabinet}
                onApplyToFloorplanElement={handleApplyCabinetToElement}
                onClearEditingElement={() => setCabinetDesignElementId(null)}
              />
            )}

            {viewMode === 'ai_component' && (
              <AiComponentStudioView
                customComponents={customComponents}
                editingElement={componentDesignElement}
                readOnly={isReadOnly}
                onSaveTemplate={handleSaveCustomComponent}
                onDeleteTemplate={handleDeleteCustomComponent}
                onInsertTemplate={handleInsertCustomComponent}
                onApplyToFloorplanElement={handleApplyComponentToElement}
                onClearEditingElement={() => setComponentDesignElementId(null)}
              />
            )}

            {isLoadingSharedLink && (
              <div
                role="status"
                aria-live="polite"
                className="absolute inset-0 z-40 flex items-center justify-center bg-slate-50/90 backdrop-blur-[2px]"
              >
                <div className="px-4 py-3 rounded-xl bg-white border border-slate-200 shadow-sm text-xs font-medium text-slate-700">
                  正在載入分享平面圖...
                </div>
              </div>
            )}

            {actionToast && (
              <div
                role="status"
                aria-live="polite"
                data-testid="action-toast"
                className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-slate-900 text-white text-xs font-medium px-3.5 py-2 rounded-lg shadow-md"
              >
                {actionToast}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Mobile Bottom Thumb Zone Switcher (< lg) */}
      <nav
        aria-label="手機工作區切換"
        className="lg:hidden shrink-0 h-10 bg-white/95 backdrop-blur-md border-t border-slate-200 px-2 py-1 grid grid-cols-2 gap-1.5 z-20"
      >
        <button
          type="button"
          data-testid="mobile-tab-editor"
          aria-pressed={mobilePanel === 'editor'}
          onClick={() => setMobilePanel('editor')}
          className={`flex items-center justify-center gap-1.5 h-full px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            mobilePanel === 'editor'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>{isReadOnly ? '空間資訊總覽' : '草圖與參數編輯'}</span>
        </button>
        <button
          type="button"
          data-testid="mobile-tab-canvas"
          aria-pressed={mobilePanel === 'canvas'}
          onClick={() => setMobilePanel('canvas')}
          className={`flex items-center justify-center gap-1.5 h-full px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            mobilePanel === 'canvas'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>2D / 3D 畫布</span>
        </button>
      </nav>

      {/* Mobile Bottom Action Sheet (< lg) */}
      {mobileActionsOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end bg-slate-900/45 backdrop-blur-[1px]"
          role="presentation"
          onClick={() => setMobileActionsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="專案功能與匯出選單"
            data-testid="mobile-actions-sheet"
            className="bg-white rounded-t-3xl border-t border-slate-200 shadow-2xl px-4 pt-2.5 pb-5 max-h-[85dvh] overflow-y-auto space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto" />
            <div className="flex items-start justify-between gap-3 pb-2 border-b border-slate-100">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">
                  {project.projectName}
                </div>
                <div className="text-xs text-slate-600 tabular-nums mt-0.5">
                  地板 {solved.areaSqMeters.toFixed(2)} m² ({solved.areaPing.toFixed(2)} 坪) · 內牆淨面積{' '}
                  {wallAreaSummary.totalNetAreaM2.toFixed(2)} m²
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                  周長 {formatDimension(solved.perimeterCm, project.unit)} · 天高{' '}
                  {formatDimension(project.ceilingHeightCm, project.unit)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileActionsOpen(false)}
                aria-label="關閉功能選單"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {!isReadOnly && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileActionsOpen(false);
                      setShareModalOpen(true);
                    }}
                    className="flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 transition-colors"
                  >
                    <Share2 className="w-4 h-4 shrink-0" />
                    <span>分享連結</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMobileActionsOpen(false);
                      setCloudModalOpen(true);
                    }}
                    className="flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold bg-blue-50 text-blue-800 border border-blue-200 hover:bg-blue-100 transition-colors"
                  >
                    <Cloud className="w-4 h-4 shrink-0" />
                    <span>
                      {user
                        ? `雲端專案 (${cloudRecords.length + sharedWithMeRecords.length})`
                        : '雲端儲存 / 讀取'}
                    </span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setMobileActionsOpen(false);
                  setSketchupModalOpen(true);
                }}
                className="flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors"
              >
                <Box className="w-4 h-4 shrink-0" />
                <span>匯出 SketchUp</span>
              </button>

              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() => {
                  setMobileActionsOpen(false);
                  void handleExportPdf();
                }}
                className="flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 transition-colors"
              >
                <FileDown className="w-4 h-4 shrink-0" />
                <span>{isExportingPdf ? '匯出中...' : '匯出完整 PDF'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileActionsOpen(false);
                  setMobilePanel('canvas');
                  if (
                    viewMode === '3d' ||
                    viewMode === 'elevation' ||
                    viewMode === 'quote' ||
                    viewMode === 'cabinet' ||
                    viewMode === 'ai_component'
                  ) {
                    setViewMode('2d');
                    setTimeout(() => canvas2DRef.current?.exportPng(), 80);
                  } else {
                    canvas2DRef.current?.exportPng();
                  }
                }}
                className="flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 transition-colors"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>匯出 2D PNG</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileActionsOpen(false);
                  setWallAreaModalOpen(true);
                }}
                className="flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-800 hover:bg-slate-200 transition-colors"
              >
                <Calculator className="w-4 h-4 shrink-0 text-blue-600" />
                <span>牆面面積明細</span>
              </button>

              {(viewMode === '2d' || viewMode === 'split') && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileActionsOpen(false);
                    canvas2DRef.current?.exportSvg();
                  }}
                  className="col-span-2 flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-800 hover:bg-slate-200 transition-colors"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>匯出 2D 向量 SVG</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {!isReadOnly && (
        <>
          <ShareModal
            isOpen={shareModalOpen}
            onClose={() => setShareModalOpen(false)}
            project={project}
            solved={solved}
            user={user}
            onSignIn={handleSignIn}
            onOpenCloudAuth={() => {
              setShareModalOpen(false);
              setCloudModalOpen(true);
            }}
          />

          <CloudStorageModal
            isOpen={cloudModalOpen}
            onClose={() => setCloudModalOpen(false)}
            user={user}
            authReady={authReady}
            onSignIn={handleSignIn}
            onSignInWithEmail={handleSignInWithEmail}
            onRegisterWithEmail={handleRegisterWithEmail}
            onSendPasswordReset={handleSendPasswordReset}
            onSendVerificationEmail={handleSendVerificationEmail}
            onReloadVerification={handleReloadVerification}
            onSignOut={handleSignOut}
            currentProject={project}
            currentSolved={solved}
            activeCloudId={activeCloudId}
            activeSharedId={activeSharedId}
            records={cloudRecords}
            mySharedRecords={mySharedRecords}
            sharedWithMeRecords={sharedWithMeRecords}
            isLoadingRecords={isLoadingCloud}
            cloudError={cloudError}
            onSaveNew={handleSaveNewCloud}
            onUpdateExisting={handleUpdateCloud}
            onUpdateShared={handleUpdateSharedCollaborator}
            onLoadRecord={handleLoadCloudRecord}
            onLoadSharedRecord={handleLoadSharedRecord}
            onShareRecords={handleShareCloudRecords}
            onToggleShareAccessLevel={handleToggleShareAccessLevel}
            onRevokeShareEmail={handleRevokeShareEmail}
            onDeleteRecord={handleDeleteCloudRecord}
          />

          <ElementDimensionsModal
            element={editingElement}
            unit={project.unit}
            onClose={() => setEditingElementId(null)}
            onSave={handleUpdateElement}
            onDelete={handleDeleteElement}
          />
        </>
      )}

      <WallAreaModal
        isOpen={wallAreaModalOpen}
        onClose={() => setWallAreaModalOpen(false)}
        summary={wallAreaSummary}
        unit={project.unit}
        interiorWallFaces={interiorWallFaces}
        onChangeInteriorWallFaces={setInteriorWallFaces}
        onSelectWall={(wallId) => {
          setSelectedEdgeId(wallId);
          setSelectedElementId(null);
        }}
      />

      <SketchUpExportModal
        isOpen={sketchupModalOpen}
        onClose={() => setSketchupModalOpen(false)}
        project={project}
        solved={solved}
        placements={visiblePlacements}
        onExportSuccess={showToast}
      />
    </div>
    </ErrorBoundary>
  );
}
