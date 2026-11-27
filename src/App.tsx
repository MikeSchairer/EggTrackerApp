import React, { useState, useEffect, useRef } from 'react';
import { Header } from './components/Header';
import { DashboardTab } from './components/tabs/DashboardTab';
import { EggsTab } from './components/tabs/EggsTab';
import { FlockTab } from './components/tabs/FlockTab';
import { CoopsTab } from './components/tabs/CoopsTab';
import { FeedInventoryTab } from './components/tabs/FeedInventoryTab';
import { IncubationTab } from './components/tabs/IncubationTab';
import { HealthTab } from './components/tabs/HealthTab';
import { FinancesTab } from './components/tabs/FinancesTab';
import { BreedsTab } from './components/tabs/BreedsTab';
import { AnalyticsTab } from './components/tabs/AnalyticsTab';

import { EggLoggerModal } from './components/EggLoggerModal';
import { ChickenModal } from './components/ChickenModal';
import { CoopModal } from './components/CoopModal';
import { PrintReportModal } from './components/PrintReportModal';
import { ThemeModal } from './components/ThemeModal';
import { LoginModal } from './components/LoginModal';
import { LoginScreen } from './components/LoginScreen';
import { TimeZoneModal } from './components/TimeZoneModal';
import { MobileSplashPage } from './components/MobileSplashPage';
import { TabCustomizeModal } from './components/TabCustomizeModal';
import { Egg, RefreshCw, Download, AlertTriangle, X } from 'lucide-react';
import { getTimeZone, setTimeZone, getTodayDateStr, compareEggLogsDesc } from './utils/dateUtils';

import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CustomizationProvider } from './context/CustomizationContext';
import {
  loadFlockState,
  saveFlockState,
  clearAllFlockData,
  exportBackupJson,
  markPendingCloudSync,
  clearPendingCloudSync,
  getPendingCloudSync,
  saveRecoverySnapshot,
  mergeFlockStates,
} from './utils/storage';
import {
  fetchUserFlockEnvelope,
  saveUserFlockData,
  subscribeToUserFlockEnvelope,
} from './services/flockSyncService';
import { 
  FlockState, 
  Chicken, 
  Coop, 
  EggLog, 
  WeightRecord, 
  FeedItem, 
  EggBatch, 
  IncubationBatch, 
  HealthRecord, 
  FinancialTransaction, 
  PredatorIncident, 
  SecurityChecklist, 
  CoopEnvironmentLog, 
  CoopMaintenanceItem 
} from './types/flock';

function FlockAppContent() {
  const { user, loading } = useAuth();
  const [guestMode, setGuestMode] = useState<boolean>(false);
  const [state, setState] = useState<FlockState>(() => loadFlockState());
  const [activeTab, setActiveTab] = useState<string>('dashboard');

  // Modals state
  const [isLogEggsOpen, setIsLogEggsOpen] = useState<boolean>(false);
  const [editingEggLog, setEditingEggLog] = useState<EggLog | null>(null);
  const [isChickenModalOpen, setIsChickenModalOpen] = useState<boolean>(false);
  const [editingChicken, setEditingChicken] = useState<Chicken | null>(null);
  const [isCoopModalOpen, setIsCoopModalOpen] = useState<boolean>(false);
  const [editingCoop, setEditingCoop] = useState<Coop | null>(null);
  const [isPrintReportOpen, setIsPrintReportOpen] = useState<boolean>(false);
  const [isThemeModalOpen, setIsThemeModalOpen] = useState<boolean>(false);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState<boolean>(false);
  const [isTimeZoneModalOpen, setIsTimeZoneModalOpen] = useState<boolean>(false);
  const [healthInitialSubTab, setHealthInitialSubTab] = useState<'health' | 'weather' | 'predators' | 'lockdown'>('health');

  const [syncError, setSyncError] = useState<string | null>(null);

  // Refs to coordinate latest state across async syncs, unmount flushes, and snapshot echoes
  const isCloudLoadedRef = useRef<boolean>(false);
  const isApplyingRemoteRef = useRef<boolean>(false);
  const latestStateRef = useRef<FlockState>(state);
  latestStateRef.current = state;

  const commitLocalMutation = React.useCallback(
    (
      updater: (prev: FlockState) => FlockState,
      deletedMeta?: { collection: keyof FlockState; id: string },
      snapshotReason?: string
    ) => {
      setState(prev => {
        const nextCore = updater(prev);
        const next: FlockState = {
          ...nextCore,
          lastModified: new Date().toISOString(),
        };
        saveFlockState(next);
        markPendingCloudSync(deletedMeta?.collection, deletedMeta?.id);
        if (snapshotReason) {
          saveRecoverySnapshot(next, snapshotReason);
        }
        latestStateRef.current = next;
        return next;
      });
    },
    []
  );

  const pushStateToCloud = React.useCallback(
    async (targetUid: string, targetState: FlockState) => {
      try {
        const result = await saveUserFlockData(targetUid, targetState);
        if (result.cloudSaved) {
          clearPendingCloudSync();
          setSyncError(null);
        }
      } catch (err) {
        console.error('Cloud sync write failed (kept safely in local storage):', err);
        setSyncError('Could not reach cloud database right now. Your latest changes are saved on this device.');
      }
    },
    []
  );

  const handleSaveTimeZone = (newTz: string) => {
    setTimeZone(newTz);
    commitLocalMutation(prev => ({ ...prev, timezone: newTz }));
  };

  const handleSyncCustomization = React.useCallback(
    (nextCustomization: FlockState['tabCustomization']) => {
      setState(prev => {
        if (JSON.stringify(prev.tabCustomization) === JSON.stringify(nextCustomization)) {
          return prev;
        }
        const next: FlockState = {
          ...prev,
          tabCustomization: nextCustomization,
          lastModified: new Date().toISOString(),
        };
        saveFlockState(next);
        markPendingCloudSync();
        latestStateRef.current = next;
        return next;
      });
    },
    []
  );

  // When user logs in or changes, merge with their private Firestore record & subscribe live
  useEffect(() => {
    if (!user) {
      isCloudLoadedRef.current = false;
      setSyncError(null);
      return;
    }

    let isMounted = true;
    let unsubscribeSnapshot: (() => void) | undefined;

    const applyIncomingCloudEnvelope = async (cloudState: FlockState, cloudUpdatedAt?: string) => {
      const hasDemoData =
        (Array.isArray(cloudState.chickens) && cloudState.chickens.some((c: any) =>
          c.id === 'hen-pebble' || c.id === 'hen-dotty' || c.id === 'hen-winnie' ||
          c.id === 'hen-ruby' || c.id === 'hen-celeste' || c.id === 'hen-maple' ||
          c.id === 'hen-clover' || c.id === 'hen-opal' || c.id === 'hen-copper'
        )) ||
        (Array.isArray(cloudState.coops) && cloudState.coops.some((coop: any) =>
          coop.id === 'coop-meadow' || coop.id === 'coop-heritage-barn' || coop.id === 'coop-pullet-nursery'
        ));

      const currentLocal = loadFlockState();
      if (hasDemoData) {
        saveFlockState(currentLocal);
        await pushStateToCloud(user.uid, currentLocal);
        isCloudLoadedRef.current = true;
        return;
      }

      if (currentLocal.eggLogs.length > 0 || currentLocal.chickens.length > 0) {
        saveRecoverySnapshot(currentLocal, 'pre_cloud_merge');
      }

      const { merged, shouldPushToCloud } = mergeFlockStates(
        latestStateRef.current.eggLogs.length >= currentLocal.eggLogs.length ? latestStateRef.current : currentLocal,
        cloudState,
        cloudUpdatedAt
      );

      saveFlockState(merged);
      latestStateRef.current = merged;

      if (!shouldPushToCloud) {
        clearPendingCloudSync();
        isApplyingRemoteRef.current = true;
      }
      setState(merged);
      isCloudLoadedRef.current = true;

      if (shouldPushToCloud) {
        await pushStateToCloud(user.uid, merged);
      } else {
        setSyncError(null);
      }
    };

    async function syncUserData() {
      if (!user) return;
      try {
        const cloudEnvelope = await fetchUserFlockEnvelope(user.uid);
        if (!isMounted) return;

        if (cloudEnvelope && Array.isArray(cloudEnvelope.state.coops)) {
          await applyIncomingCloudEnvelope(cloudEnvelope.state, cloudEnvelope.updatedAt);
        } else {
          // New user account: seed their cloud record with current local state
          const localInitial = latestStateRef.current;
          isCloudLoadedRef.current = true;
          await pushStateToCloud(user.uid, localInitial);
        }

        if (isMounted && !user.isDemo) {
          unsubscribeSnapshot = subscribeToUserFlockEnvelope(
            user.uid,
            (envelope) => {
              if (!isMounted) return;
              applyIncomingCloudEnvelope(envelope.state, envelope.updatedAt).catch(console.warn);
            },
            (err) => {
              console.warn('Live snapshot listener notice:', err);
            }
          );
        }
      } catch (err) {
        console.warn('Initial cloud sync error (keeping local device records):', err);
        setSyncError('Cloud connection unavailable. Working from your local device backup.');
      }
    }

    syncUserData();

    return () => {
      isMounted = false;
      if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
      }
    };
  }, [user, pushStateToCloud]);

  // Sync state to local storage immediately and push pending changes to Firestore with pagehide/online flush
  useEffect(() => {
    saveFlockState(state);

    if (isApplyingRemoteRef.current) {
      isApplyingRemoteRef.current = false;
      return;
    }

    if (user && isCloudLoadedRef.current) {
      const timeout = setTimeout(() => {
        pushStateToCloud(user.uid, latestStateRef.current);
      }, 150);
      return () => clearTimeout(timeout);
    }
  }, [state, user, pushStateToCloud]);

  // Flush pending cloud writes immediately when mobile PWA backgrounds, tab closes, or network reconnects
  useEffect(() => {
    if (!user) return;

    const flushIfDirty = () => {
      if (!isCloudLoadedRef.current) return;
      const pending = getPendingCloudSync();
      if (pending.dirty) {
        pushStateToCloud(user.uid, latestStateRef.current);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushIfDirty();
      }
    };

    window.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushIfDirty);
    window.addEventListener('beforeunload', flushIfDirty);
    window.addEventListener('online', flushIfDirty);

    return () => {
      window.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushIfDirty);
      window.removeEventListener('beforeunload', flushIfDirty);
      window.removeEventListener('online', flushIfDirty);
    };
  }, [user, pushStateToCloud]);

  // Handlers for Eggs
  const handleOpenLogEggs = (logToEdit?: EggLog | null) => {
    setEditingEggLog(logToEdit || null);
    setIsLogEggsOpen(true);
  };

  const handleCloseLogEggs = () => {
    setIsLogEggsOpen(false);
    setEditingEggLog(null);
  };

  const handleSaveEggLog = (log: EggLog) => {
    commitLocalMutation(
      prev => {
        const exists = prev.eggLogs.some(l => l.id === log.id);
        const nextLogs = exists
          ? prev.eggLogs.map(l => (l.id === log.id ? log : l))
          : [log, ...prev.eggLogs];
        nextLogs.sort(compareEggLogsDesc);
        return {
          ...prev,
          eggLogs: nextLogs,
        };
      },
      undefined,
      'egg_log_saved'
    );
  };

  const handleDeleteEggLog = (logId: string) => {
    commitLocalMutation(
      prev => ({
        ...prev,
        eggLogs: prev.eggLogs.filter(l => l.id !== logId),
      }),
      { collection: 'eggLogs', id: logId },
      'egg_log_deleted'
    );
  };

  const handleSaveEggBatch = (batch: EggBatch) => {
    commitLocalMutation(prev => {
      const existing = prev.eggBatches || [];
      const index = existing.findIndex(b => b.id === batch.id);
      return {
        ...prev,
        eggBatches: index >= 0
          ? existing.map(b => (b.id === batch.id ? batch : b))
          : [batch, ...existing],
      };
    });
  };

  // Handlers for Chickens
  const handleOpenAddChicken = () => {
    setEditingChicken(null);
    setIsChickenModalOpen(true);
  };

  const handleEditChicken = (chicken: Chicken) => {
    setEditingChicken(chicken);
    setIsChickenModalOpen(true);
  };

  const handleSaveChicken = (chicken: Chicken) => {
    commitLocalMutation(
      prev => {
        const exists = prev.chickens.some(c => c.id === chicken.id);
        return {
          ...prev,
          chickens: exists
            ? prev.chickens.map(c => (c.id === chicken.id ? chicken : c))
            : [chicken, ...prev.chickens],
        };
      },
      undefined,
      'chicken_saved'
    );
  };

  const handleDeleteChicken = (chickenId: string) => {
    commitLocalMutation(
      prev => ({
        ...prev,
        chickens: prev.chickens.filter(c => c.id !== chickenId),
      }),
      { collection: 'chickens', id: chickenId }
    );
  };

  const handleSaveWeight = (chickenId: string, record: WeightRecord) => {
    commitLocalMutation(prev => ({
      ...prev,
      chickens: prev.chickens.map(c => {
        if (c.id !== chickenId) return c;
        const existing = c.weightRecords || [];
        return {
          ...c,
          weightRecords: [...existing, record],
        };
      }),
    }));
  };

  const handleTransferChicken = (chickenId: string, targetCoopId: string) => {
    commitLocalMutation(prev => ({
      ...prev,
      chickens: prev.chickens.map(c => {
        if (c.id !== chickenId) return c;
        return { ...c, coopId: targetCoopId };
      }),
    }));
  };

  // Handlers for Coops
  const handleOpenAddCoop = () => {
    setEditingCoop(null);
    setIsCoopModalOpen(true);
  };

  const handleEditCoop = (coop: Coop) => {
    setEditingCoop(coop);
    setIsCoopModalOpen(true);
  };

  const handleSaveCoop = (coop: Coop) => {
    commitLocalMutation(prev => {
      const exists = prev.coops.some(c => c.id === coop.id);
      return {
        ...prev,
        coops: exists
          ? prev.coops.map(c => (c.id === coop.id ? coop : c))
          : [...prev.coops, coop],
      };
    });
  };

  const handleDeleteCoop = (coopId: string) => {
    commitLocalMutation(
      prev => ({
        ...prev,
        coops: prev.coops.filter(c => c.id !== coopId),
      }),
      { collection: 'coops', id: coopId }
    );
  };

  const handleCleanCoop = (coopId: string) => {
    const todayStr = getTodayDateStr(state.timezone);
    commitLocalMutation(prev => ({
      ...prev,
      coops: prev.coops.map(c => (c.id === coopId ? { ...c, lastCleanedDate: todayStr } : c)),
    }));
  };

  const handleSaveEnvLog = (log: CoopEnvironmentLog) => {
    commitLocalMutation(prev => ({
      ...prev,
      coopEnvironmentLogs: [log, ...(prev.coopEnvironmentLogs || [])],
    }));
  };

  const handleToggleMaintenance = (taskId: string) => {
    commitLocalMutation(prev => ({
      ...prev,
      coopMaintenanceItems: (prev.coopMaintenanceItems || []).map(m =>
        m.id === taskId ? { ...m, completed: !m.completed } : m
      ),
    }));
  };

  const handleSaveMaintenanceTask = (task: CoopMaintenanceItem) => {
    commitLocalMutation(prev => ({
      ...prev,
      coopMaintenanceItems: [task, ...(prev.coopMaintenanceItems || [])],
    }));
  };

  // Handlers for Feed Inventory
  const handleSaveFeedItem = (item: FeedItem) => {
    commitLocalMutation(prev => {
      const existing = prev.feedInventory || [];
      const index = existing.findIndex(f => f.id === item.id);
      return {
        ...prev,
        feedInventory: index >= 0
          ? existing.map(f => (f.id === item.id ? item : f))
          : [item, ...existing],
      };
    });
  };

  const handleDeleteFeedItem = (itemId: string) => {
    commitLocalMutation(
      prev => ({
        ...prev,
        feedInventory: (prev.feedInventory || []).filter(f => f.id !== itemId),
      }),
      { collection: 'feedInventory', id: itemId }
    );
  };

  // Handlers for Incubation
  const handleSaveIncubationBatch = (batch: IncubationBatch) => {
    commitLocalMutation(prev => {
      const existing = prev.incubationBatches || [];
      const index = existing.findIndex(b => b.id === batch.id);
      return {
        ...prev,
        incubationBatches: index >= 0
          ? existing.map(b => (b.id === batch.id ? batch : b))
          : [batch, ...existing],
      };
    });
  };

  const handleDeleteIncubationBatch = (batchId: string) => {
    commitLocalMutation(
      prev => ({
        ...prev,
        incubationBatches: (prev.incubationBatches || []).filter(b => b.id !== batchId),
      }),
      { collection: 'incubationBatches', id: batchId }
    );
  };

  // Handlers for Health & Security
  const handleSaveHealthRecord = (record: HealthRecord) => {
    commitLocalMutation(prev => ({
      ...prev,
      healthRecords: [record, ...(prev.healthRecords || [])],
    }));
  };

  const handleSavePredatorIncident = (incident: PredatorIncident) => {
    commitLocalMutation(prev => ({
      ...prev,
      predatorIncidents: [incident, ...(prev.predatorIncidents || [])],
    }));
  };

  const handleSaveSecurityChecklist = (checklist: SecurityChecklist) => {
    commitLocalMutation(prev => {
      const existing = prev.securityChecklists || [];
      const index = existing.findIndex(c => c.date === checklist.date);
      return {
        ...prev,
        securityChecklists: index >= 0
          ? existing.map(c => (c.date === checklist.date ? checklist : c))
          : [checklist, ...existing],
      };
    });
  };

  // Handlers for Finances
  const handleSaveTransaction = (tx: FinancialTransaction) => {
    commitLocalMutation(prev => ({
      ...prev,
      transactions: [tx, ...(prev.transactions || [])],
    }));
  };

  const handleDeleteTransaction = (txId: string) => {
    commitLocalMutation(
      prev => ({
        ...prev,
        transactions: (prev.transactions || []).filter(t => t.id !== txId),
      }),
      { collection: 'transactions', id: txId }
    );
  };

  // Handlers for Smart Reminders
  const handleToggleReminder = (reminderId: string) => {
    commitLocalMutation(prev => ({
      ...prev,
      reminders: (prev.reminders || []).map(r =>
        r.id === reminderId ? { ...r, completed: !r.completed } : r
      ),
    }));
  };

  // Clear all data to fresh slate
  const handleResetData = () => {
    if (window.confirm('Clear all flock data to a fresh clean slate?')) {
      const clean = clearAllFlockData();
      setState(clean);
      if (user) {
        saveUserFlockData(user.uid, clean).catch(console.error);
      }
    }
  };

  // Show sleek splash loading while resolving auth status
  if (loading) {
    return (
      <div 
        className="min-h-screen w-full flex flex-col items-center justify-between p-8 bg-stone-950 text-stone-100"
        style={{
          backgroundImage: 'radial-gradient(circle at 50% 38%, rgba(217, 119, 6, 0.15) 0%, rgba(28, 25, 23, 0.95) 60%, #0c0a09 100%)',
        }}
      >
        <div className="pt-6">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-amber-950/70 text-amber-300 border border-amber-900/60 shadow-xs">
            <span>Homestead Poultry &amp; Egg Manager</span>
          </span>
        </div>

        <div className="flex flex-col items-center text-center space-y-3.5 my-auto animate-in zoom-in-95 duration-300">
          <img
            src="/pwa-192x192.png"
            alt="Flocker Icon"
            className="w-20 h-20 sm:w-24 sm:h-24 rounded-3xl shadow-2xl border-2 border-amber-500/30 ring-4 ring-amber-500/10 animate-pulse"
          />
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white font-sans">
              Flocker
            </h1>
            <p className="text-xs text-stone-400">
              Connecting to your homestead...
            </p>
          </div>
          <div className="w-28 h-1 rounded-full bg-stone-800 overflow-hidden mt-2">
            <div className="w-full h-full bg-gradient-to-r from-amber-600 to-amber-400 animate-pulse" />
          </div>
        </div>

        <div className="pb-4 text-center">
          <span className="text-[10px] uppercase tracking-widest text-stone-600 font-semibold">
            Flocker Mobile App
          </span>
        </div>
      </div>
    );
  }

  // Ask for login before loading app
  if (!user && !guestMode) {
    return <LoginScreen onContinueAsGuest={() => setGuestMode(true)} />;
  }

  return (
    <CustomizationProvider
      externalCustomization={state.tabCustomization}
      onSyncCustomization={handleSyncCustomization}
    >
    <div className="min-h-screen flex flex-col bg-[var(--theme-bg-canvas)] dark:bg-stone-950 text-stone-900 dark:text-stone-100 selection:bg-amber-200 selection:text-amber-950 font-sans transition-colors duration-200 overflow-x-hidden w-full max-w-full">
      {/* Mobile Home Screen Standalone Splash Page */}
      <MobileSplashPage />

      {/* Universal Top Bar */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenLogEggs={() => handleOpenLogEggs()}
        onOpenAddChicken={handleOpenAddChicken}
        onResetData={handleResetData}
        onExportBackup={() => exportBackupJson(state)}
        onOpenThemeModal={() => setIsThemeModalOpen(true)}
        onOpenLoginModal={() => setIsLoginModalOpen(true)}
        onOpenTimeZoneModal={() => setIsTimeZoneModalOpen(true)}
        currentTimeZone={state.timezone || getTimeZone()}
      />

      {/* Main Workspace Canvas */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 lg:pb-8 min-w-0 overflow-x-hidden">
        {syncError && (
          <div className="mb-5 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 dark:text-amber-100">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="font-medium">{syncError}</span>
            </div>
            <div className="flex items-center gap-2">
              {user && (
                <button
                  type="button"
                  onClick={() => pushStateToCloud(user.uid, latestStateRef.current)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry Sync</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => exportBackupJson(state)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-stone-800 border border-amber-300 dark:border-stone-700 font-semibold cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>Backup JSON</span>
              </button>
              <button
                type="button"
                onClick={() => setSyncError(null)}
                className="p-1 text-amber-700 dark:text-amber-300 hover:opacity-75 cursor-pointer"
                aria-label="Dismiss sync notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {activeTab === 'dashboard' && (
          <DashboardTab
            coops={state.coops}
            chickens={state.chickens}
            eggLogs={state.eggLogs}
            feedInventory={state.feedInventory || []}
            healthRecords={state.healthRecords || []}
            reminders={state.reminders || []}
            incubationBatches={state.incubationBatches || []}
            timezone={state.timezone || getTimeZone()}
            onOpenLogEggs={() => handleOpenLogEggs()}
            onEditEggLog={handleOpenLogEggs}
            onOpenAddChicken={handleOpenAddChicken}
            onSelectCoop={(coopId) => setState(prev => ({ ...prev, selectedCoopId: coopId }))}
            onNavigateToTab={setActiveTab}
            onSelectHealthSubTab={(subTab) => {
              setHealthInitialSubTab(subTab);
              setActiveTab('health');
            }}
            onToggleReminder={handleToggleReminder}
            onOpenTimeZoneModal={() => setIsTimeZoneModalOpen(true)}
          />
        )}

        {activeTab === 'eggs' && (
          <EggsTab
            coops={state.coops}
            chickens={state.chickens}
            eggLogs={state.eggLogs}
            eggBatches={state.eggBatches || []}
            timezone={state.timezone || getTimeZone()}
            onOpenLogEggs={() => handleOpenLogEggs()}
            onEditLog={handleOpenLogEggs}
            onDeleteLog={handleDeleteEggLog}
            onSaveEggBatch={handleSaveEggBatch}
          />
        )}

        {activeTab === 'flock' && (
          <FlockTab
            coops={state.coops}
            chickens={state.chickens}
            eggLogs={state.eggLogs}
            onOpenAddChicken={handleOpenAddChicken}
            onEditChicken={handleEditChicken}
            onDeleteChicken={handleDeleteChicken}
            onSaveWeight={handleSaveWeight}
            onTransferChicken={handleTransferChicken}
          />
        )}

        {activeTab === 'coops' && (
          <CoopsTab
            coops={state.coops}
            chickens={state.chickens}
            eggLogs={state.eggLogs}
            coopEnvLogs={state.coopEnvironmentLogs || []}
            coopMaintenanceItems={state.coopMaintenanceItems || []}
            onOpenAddCoop={handleOpenAddCoop}
            onEditCoop={handleEditCoop}
            onDeleteCoop={handleDeleteCoop}
            onTransferChicken={handleTransferChicken}
            onCleanCoop={handleCleanCoop}
            onSaveEnvLog={handleSaveEnvLog}
            onToggleMaintenance={handleToggleMaintenance}
            onSaveMaintenanceTask={handleSaveMaintenanceTask}
          />
        )}

        {activeTab === 'feed' && (
          <FeedInventoryTab
            feedItems={state.feedInventory || []}
            chickens={state.chickens}
            eggLogs={state.eggLogs}
            onSaveFeedItem={handleSaveFeedItem}
            onDeleteFeedItem={handleDeleteFeedItem}
          />
        )}

        {activeTab === 'incubation' && (
          <IncubationTab
            batches={state.incubationBatches || []}
            onSaveBatch={handleSaveIncubationBatch}
          />
        )}

        {activeTab === 'health' && (
          <HealthTab
            healthRecords={state.healthRecords || []}
            chickens={state.chickens}
            predatorIncidents={state.predatorIncidents || []}
            securityChecklists={state.securityChecklists || []}
            onSaveHealthRecord={handleSaveHealthRecord}
            onSavePredatorIncident={handleSavePredatorIncident}
            onSaveSecurityChecklist={handleSaveSecurityChecklist}
            initialSubTab={healthInitialSubTab}
            timezone={state.timezone || getTimeZone()}
          />
        )}

        {activeTab === 'finances' && (
          <FinancesTab
            transactions={state.transactions || []}
            eggLogs={state.eggLogs}
            onSaveTransaction={handleSaveTransaction}
            onDeleteTransaction={handleDeleteTransaction}
          />
        )}

        {activeTab === 'breeds' && (
          <BreedsTab
            chickens={state.chickens}
            onRegisterBreedBird={() => handleOpenAddChicken()}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsTab
            coops={state.coops}
            chickens={state.chickens}
            eggLogs={state.eggLogs}
            onOpenPrintReport={() => setIsPrintReportOpen(true)}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-stone-200 dark:border-stone-800 bg-white/70 dark:bg-stone-900/70 py-6 text-stone-500 dark:text-stone-400 text-xs transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-stone-700 dark:text-stone-200">Flocker</span>
            <span>·</span>
            <span>Homestead Poultry & Egg Production Management</span>
          </div>
          <div className="flex items-center gap-4 text-stone-400 dark:text-stone-500">
            <span>{user ? `Cloud Protected (${user.email})` : 'Offline / Guest Mode'}</span>
            <span>·</span>
            <span>CSV & JSON Export Supported</span>
          </div>
        </div>
      </footer>

      {/* Modals */}
      {isLogEggsOpen && (
        <EggLoggerModal
          isOpen={isLogEggsOpen}
          onClose={handleCloseLogEggs}
          onSaveLog={handleSaveEggLog}
          coops={state.coops}
          chickens={state.chickens}
          defaultCoopId={editingEggLog ? editingEggLog.coopId : (state.selectedCoopId !== 'all' ? state.selectedCoopId : undefined)}
          initialLog={editingEggLog}
          timezone={state.timezone || getTimeZone()}
        />
      )}

      {isChickenModalOpen && (
        <ChickenModal
          isOpen={isChickenModalOpen}
          onClose={() => {
            setIsChickenModalOpen(false);
            setEditingChicken(null);
          }}
          onSaveChicken={handleSaveChicken}
          editingChicken={editingChicken}
          coops={state.coops}
        />
      )}

      {isCoopModalOpen && (
        <CoopModal
          isOpen={isCoopModalOpen}
          onClose={() => {
            setIsCoopModalOpen(false);
            setEditingCoop(null);
          }}
          onSaveCoop={handleSaveCoop}
          editingCoop={editingCoop}
        />
      )}

      {isPrintReportOpen && (
        <PrintReportModal
          isOpen={isPrintReportOpen}
          onClose={() => setIsPrintReportOpen(false)}
          coops={state.coops}
          chickens={state.chickens}
          eggLogs={state.eggLogs}
        />
      )}

      {isThemeModalOpen && (
        <ThemeModal
          isOpen={isThemeModalOpen}
          onClose={() => setIsThemeModalOpen(false)}
        />
      )}

      {isLoginModalOpen && (
        <LoginModal
          isOpen={isLoginModalOpen}
          onClose={() => setIsLoginModalOpen(false)}
        />
      )}

      {isTimeZoneModalOpen && (
        <TimeZoneModal
          isOpen={isTimeZoneModalOpen}
          onClose={() => setIsTimeZoneModalOpen(false)}
          currentTimeZone={state.timezone || getTimeZone()}
          onSaveTimeZone={handleSaveTimeZone}
        />
      )}

      <TabCustomizeModal />
    </div>
    </CustomizationProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ThemeProvider>
        <FlockAppContent />
      </ThemeProvider>
    </AuthProvider>
  );
}
