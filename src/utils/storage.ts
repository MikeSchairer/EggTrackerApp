import { Coop, Chicken, EggLog, FlockState } from '../types/flock';
import { 
  INITIAL_COOPS, 
  INITIAL_CHICKENS, 
  generateInitialEggLogs,
  INITIAL_FEED_INVENTORY,
  INITIAL_EGG_BATCHES,
  INITIAL_INCUBATION_BATCHES,
  INITIAL_HEALTH_RECORDS,
  INITIAL_TRANSACTIONS,
  INITIAL_PREDATOR_INCIDENTS,
  INITIAL_SECURITY_CHECKLISTS,
  INITIAL_REMINDERS,
  INITIAL_COOP_ENV_LOGS,
  INITIAL_COOP_MAINTENANCE
} from '../data/initialData';

import { compareEggLogsDesc } from './dateUtils';

const STORAGE_KEY = 'flocker_homestead_state_v2';
const LEGACY_STORAGE_KEY = 'cluck_and_clutch_data_v1';
const PENDING_SYNC_KEY = 'flocker_pending_cloud_sync_v1';
const RECOVERY_SNAPSHOTS_KEY = 'flocker_recovery_snapshots_v1';

export interface PendingSyncState {
  dirty: boolean;
  deletedIds: Record<string, string[]>;
  updatedAt: string;
}

export const EMPTY_FLOCK_STATE: FlockState = {
  coops: [],
  chickens: [],
  eggLogs: [],
  selectedCoopId: 'all',
  feedInventory: [],
  eggBatches: [],
  incubationBatches: [],
  healthRecords: [],
  transactions: [],
  predatorIncidents: [],
  securityChecklists: [],
  reminders: [],
  coopEnvironmentLogs: [],
  coopMaintenanceItems: [],
  timezone: undefined,
};

export function loadFlockState(): FlockState {
  try {
    // Clear legacy example data if present
    if (localStorage.getItem(LEGACY_STORAGE_KEY)) {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    }

    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      // If stored data contains previous example chickens or demo coops, purge to clean slate
      const hasDemoData = (
        (Array.isArray(parsed.chickens) && parsed.chickens.some((c: any) => 
          c.id === 'hen-pebble' || c.id === 'hen-dotty' || c.id === 'hen-winnie' ||
          c.id === 'hen-ruby' || c.id === 'hen-celeste' || c.id === 'hen-maple' ||
          c.id === 'hen-clover' || c.id === 'hen-opal' || c.id === 'hen-copper'
        )) ||
        (Array.isArray(parsed.coops) && parsed.coops.some((coop: any) => 
          coop.id === 'coop-meadow' || coop.id === 'coop-heritage-barn' || coop.id === 'coop-pullet-nursery'
        ))
      );
      if (hasDemoData) {
        saveFlockState(EMPTY_FLOCK_STATE);
        return { ...EMPTY_FLOCK_STATE };
      }

      if (Array.isArray(parsed.coops) && Array.isArray(parsed.chickens) && Array.isArray(parsed.eggLogs)) {
        const sortedEggLogs = [...parsed.eggLogs].sort(compareEggLogsDesc);
        return {
          coops: parsed.coops,
          chickens: parsed.chickens,
          eggLogs: sortedEggLogs,
          selectedCoopId: parsed.selectedCoopId || 'all',
          feedInventory: Array.isArray(parsed.feedInventory) ? parsed.feedInventory : [],
          eggBatches: Array.isArray(parsed.eggBatches) ? parsed.eggBatches : [],
          incubationBatches: Array.isArray(parsed.incubationBatches) ? parsed.incubationBatches : [],
          healthRecords: Array.isArray(parsed.healthRecords) ? parsed.healthRecords : [],
          transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
          predatorIncidents: Array.isArray(parsed.predatorIncidents) ? parsed.predatorIncidents : [],
          securityChecklists: Array.isArray(parsed.securityChecklists) ? parsed.securityChecklists : [],
          reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
          coopEnvironmentLogs: Array.isArray(parsed.coopEnvironmentLogs) ? parsed.coopEnvironmentLogs : [],
          coopMaintenanceItems: Array.isArray(parsed.coopMaintenanceItems) ? parsed.coopMaintenanceItems : [],
          timezone: typeof parsed.timezone === 'string' ? parsed.timezone : undefined,
          tabCustomization: parsed.tabCustomization && typeof parsed.tabCustomization === 'object' ? parsed.tabCustomization : undefined,
          lastModified: typeof parsed.lastModified === 'string' ? parsed.lastModified : undefined,
        };
      }
    }
  } catch (err) {
    console.error('Failed to parse saved flock state from localStorage', err);
  }

  // Default to clean empty state (no example data)
  const emptyState: FlockState = { ...EMPTY_FLOCK_STATE };
  saveFlockState(emptyState);
  return emptyState;
}

export function saveFlockState(state: FlockState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error('Failed to save flock state to localStorage', err);
  }
}

export function clearAllFlockData(): FlockState {
  const empty = { ...EMPTY_FLOCK_STATE, lastModified: new Date().toISOString() };
  saveFlockState(empty);
  clearPendingCloudSync();
  return empty;
}

export function getPendingCloudSync(): PendingSyncState {
  try {
    const raw = localStorage.getItem(PENDING_SYNC_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        dirty: Boolean(parsed.dirty),
        deletedIds: parsed.deletedIds && typeof parsed.deletedIds === 'object' ? parsed.deletedIds : {},
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
      };
    }
  } catch {}
  return { dirty: false, deletedIds: {}, updatedAt: '' };
}

export function markPendingCloudSync(deletedCollection?: keyof FlockState, deletedId?: string): void {
  try {
    const current = getPendingCloudSync();
    const deletedIds = { ...current.deletedIds };
    if (deletedCollection && deletedId) {
      const key = String(deletedCollection);
      const existingList = deletedIds[key] || [];
      if (!existingList.includes(deletedId)) {
        deletedIds[key] = [...existingList, deletedId].slice(-200);
      }
    }
    const next: PendingSyncState = {
      dirty: true,
      deletedIds,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(PENDING_SYNC_KEY, JSON.stringify(next));
  } catch (err) {
    console.warn('Could not persist pending sync marker', err);
  }
}

export function clearPendingCloudSync(): void {
  try {
    localStorage.removeItem(PENDING_SYNC_KEY);
  } catch {}
}

export function saveRecoverySnapshot(state: FlockState, reason: string): void {
  try {
    if (state.eggLogs.length === 0 && state.chickens.length === 0 && state.coops.length === 0) {
      return;
    }
    const raw = localStorage.getItem(RECOVERY_SNAPSHOTS_KEY);
    const existing: Array<{ savedAt: string; reason: string; eggCount: number; state: FlockState }> = raw ? JSON.parse(raw) : [];
    const latest = existing[0];
    // Avoid duplicate consecutive snapshots with identical eggLog ids & counts
    if (
      latest &&
      latest.state.eggLogs.length === state.eggLogs.length &&
      latest.state.eggLogs[0]?.id === state.eggLogs[0]?.id &&
      latest.state.chickens.length === state.chickens.length
    ) {
      return;
    }
    const lightChickens = state.chickens.map(c => ({ ...c, photoUrl: undefined }));
    const lightState: FlockState = { ...state, chickens: lightChickens };
    const next = [
      {
        savedAt: new Date().toISOString(),
        reason,
        eggCount: state.eggLogs.reduce((sum, l) => sum + l.totalEggs, 0),
        state: lightState,
      },
      ...existing,
    ].slice(0, 8);
    localStorage.setItem(RECOVERY_SNAPSHOTS_KEY, JSON.stringify(next));
  } catch {}
}

function extractCreatedMsFromId(id?: string): number {
  if (!id) return 0;
  const match = id.match(/(\d{13})/);
  return match ? Number(match[1]) : 0;
}

function mergeArrayById<T extends { id: string }>(
  localItems: T[] = [],
  cloudItems: T[] = [],
  deletedIds: string[] = [],
  preferLocalOnConflict: boolean,
  cloudTimestampMs: number
): { merged: T[]; rescuedLocalCount: number } {
  const deletedSet = new Set(deletedIds);
  const map = new Map<string, T>();
  let rescuedLocalCount = 0;

  // Start with cloud items (excluding items deleted locally before sync)
  for (const item of cloudItems) {
    if (!deletedSet.has(item.id)) {
      map.set(item.id, item);
    }
  }

  for (const localItem of localItems) {
    if (deletedSet.has(localItem.id)) continue;
    const existsInCloud = map.has(localItem.id);
    if (!existsInCloud) {
      // Keep local item if we have pending local changes OR its embedded ID timestamp is newer than cloud snapshot
      const createdMs = extractCreatedMsFromId(localItem.id);
      const createdAfterCloud = cloudTimestampMs > 0 && createdMs > cloudTimestampMs;
      if (preferLocalOnConflict || createdAfterCloud || cloudTimestampMs === 0) {
        map.set(localItem.id, localItem);
        rescuedLocalCount++;
      }
    } else if (preferLocalOnConflict) {
      map.set(localItem.id, localItem);
    }
  }

  return { merged: Array.from(map.values()), rescuedLocalCount };
}

/**
 * Safely merges local FlockState with cloud FlockState so unsynced local additions
 * (or logs recorded before cloud overwrite) are never lost when loading or syncing.
 */
export function mergeFlockStates(
  local: FlockState,
  cloud: FlockState,
  cloudUpdatedAt?: string
): { merged: FlockState; shouldPushToCloud: boolean } {
  const pending = getPendingCloudSync();
  const localTimeMs = local.lastModified ? Date.parse(local.lastModified) : 0;
  const cloudTimeStr = cloud.lastModified || cloudUpdatedAt || '';
  const cloudTimeMs = cloudTimeStr ? Date.parse(cloudTimeStr) : 0;
  const preferLocal = pending.dirty || (localTimeMs > 0 && (cloudTimeMs === 0 || localTimeMs > cloudTimeMs));

  const eggRes = mergeArrayById(
    local.eggLogs,
    cloud.eggLogs,
    pending.deletedIds.eggLogs,
    preferLocal,
    cloudTimeMs
  );
  eggRes.merged.sort(compareEggLogsDesc);

  const coopsRes = mergeArrayById(local.coops, cloud.coops, pending.deletedIds.coops, preferLocal, cloudTimeMs);
  const chickensRes = mergeArrayById(local.chickens, cloud.chickens, pending.deletedIds.chickens, preferLocal, cloudTimeMs);
  const localPhotoByChickenId = new Map(
    local.chickens.filter(c => Boolean(c.photoUrl)).map(c => [c.id, c.photoUrl])
  );
  const chickensWithPhotos = chickensRes.merged.map(c =>
    !c.photoUrl && localPhotoByChickenId.has(c.id)
      ? { ...c, photoUrl: localPhotoByChickenId.get(c.id) }
      : c
  );
  const feedRes = mergeArrayById(local.feedInventory, cloud.feedInventory, pending.deletedIds.feedInventory, preferLocal, cloudTimeMs);
  const batchRes = mergeArrayById(local.eggBatches, cloud.eggBatches, pending.deletedIds.eggBatches, preferLocal, cloudTimeMs);
  const incRes = mergeArrayById(local.incubationBatches, cloud.incubationBatches, pending.deletedIds.incubationBatches, preferLocal, cloudTimeMs);
  const healthRes = mergeArrayById(local.healthRecords, cloud.healthRecords, pending.deletedIds.healthRecords, preferLocal, cloudTimeMs);
  const txRes = mergeArrayById(local.transactions, cloud.transactions, pending.deletedIds.transactions, preferLocal, cloudTimeMs);
  const predRes = mergeArrayById(local.predatorIncidents, cloud.predatorIncidents, pending.deletedIds.predatorIncidents, preferLocal, cloudTimeMs);
  const secRes = mergeArrayById(local.securityChecklists, cloud.securityChecklists, pending.deletedIds.securityChecklists, preferLocal, cloudTimeMs);
  const remRes = mergeArrayById(local.reminders, cloud.reminders, pending.deletedIds.reminders, preferLocal, cloudTimeMs);
  const envRes = mergeArrayById(local.coopEnvironmentLogs, cloud.coopEnvironmentLogs, pending.deletedIds.coopEnvironmentLogs, preferLocal, cloudTimeMs);
  const maintRes = mergeArrayById(local.coopMaintenanceItems, cloud.coopMaintenanceItems, pending.deletedIds.coopMaintenanceItems, preferLocal, cloudTimeMs);

  const rescuedTotal =
    eggRes.rescuedLocalCount +
    coopsRes.rescuedLocalCount +
    chickensRes.rescuedLocalCount +
    feedRes.rescuedLocalCount +
    batchRes.rescuedLocalCount +
    incRes.rescuedLocalCount +
    healthRes.rescuedLocalCount +
    txRes.rescuedLocalCount +
    predRes.rescuedLocalCount +
    secRes.rescuedLocalCount +
    remRes.rescuedLocalCount +
    envRes.rescuedLocalCount +
    maintRes.rescuedLocalCount;

  const hasDeletedPending = Object.values(pending.deletedIds).some(list => list && list.length > 0);
  const mergedTimeMs = Math.max(localTimeMs || 0, cloudTimeMs || 0);

  const merged: FlockState = {
    coops: coopsRes.merged,
    chickens: chickensWithPhotos,
    eggLogs: eggRes.merged,
    selectedCoopId: (preferLocal ? local.selectedCoopId : cloud.selectedCoopId) || 'all',
    feedInventory: feedRes.merged,
    eggBatches: batchRes.merged,
    incubationBatches: incRes.merged,
    healthRecords: healthRes.merged,
    transactions: txRes.merged,
    predatorIncidents: predRes.merged,
    securityChecklists: secRes.merged,
    reminders: remRes.merged,
    coopEnvironmentLogs: envRes.merged,
    coopMaintenanceItems: maintRes.merged,
    timezone: preferLocal ? (local.timezone || cloud.timezone) : (cloud.timezone || local.timezone),
    tabCustomization: preferLocal
      ? (local.tabCustomization || cloud.tabCustomization)
      : (cloud.tabCustomization || local.tabCustomization),
    lastModified: mergedTimeMs > 0 ? new Date(mergedTimeMs).toISOString() : new Date().toISOString(),
  };

  return {
    merged,
    shouldPushToCloud: preferLocal || rescuedTotal > 0 || hasDeletedPending,
  };
}

export function resetToSampleData(): FlockState {
  const sampleState: FlockState = {
    coops: INITIAL_COOPS,
    chickens: INITIAL_CHICKENS,
    eggLogs: generateInitialEggLogs(),
    selectedCoopId: 'all',
    feedInventory: INITIAL_FEED_INVENTORY,
    eggBatches: INITIAL_EGG_BATCHES,
    incubationBatches: INITIAL_INCUBATION_BATCHES,
    healthRecords: INITIAL_HEALTH_RECORDS,
    transactions: INITIAL_TRANSACTIONS,
    predatorIncidents: INITIAL_PREDATOR_INCIDENTS,
    securityChecklists: INITIAL_SECURITY_CHECKLISTS,
    reminders: INITIAL_REMINDERS,
    coopEnvironmentLogs: INITIAL_COOP_ENV_LOGS,
    coopMaintenanceItems: INITIAL_COOP_MAINTENANCE,
  };
  saveFlockState(sampleState);
  return sampleState;
}

export function exportBackupJson(state: FlockState): void {
  const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(state, null, 2));
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute('href', dataStr);
  downloadAnchor.setAttribute('download', `flocker-backup-${new Date().toISOString().split('T')[0]}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
}

export function exportEggsCsv(eggLogs: EggLog[], coops: Coop[]): void {
  const coopMap = new Map(coops.map(c => [c.id, c.name]));
  const headers = ['Log ID', 'Date', 'Time', 'Coop Name', 'Total Eggs', 'Broken Count', 'Weather', 'Egg Sizes', 'Egg Colors'];
  
  const rows = eggLogs.map(log => {
    const coopName = coopMap.get(log.coopId) || 'Unknown Coop';
    const sizes = log.eggs.map(e => e.size).join('; ');
    const colors = log.eggs.map(e => e.color).join('; ');

    return [
      log.id,
      log.date,
      log.time || '',
      `"${coopName}"`,
      log.totalEggs,
      log.brokenCount,
      log.weather || '',
      `"${sizes}"`,
      `"${colors}"`
    ].join(',');
  });

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute('href', encodeURI(csvContent));
  downloadAnchor.setAttribute('download', `flocker-eggs-${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
}
