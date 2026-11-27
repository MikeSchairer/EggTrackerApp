import { doc, getDoc, setDoc, onSnapshot } from 'firebase/firestore';
import { db, auth } from '../firebase/config';
import { handleFirestoreError, OperationType } from '../firebase/errorHandling';
import { FlockState } from '../types/flock';
import { loadFlockState, saveFlockState } from '../utils/storage';

const MAX_CLOUD_JSON_CHARS = 740000; // Safety margin below 800,000 rule limit

export interface CloudFlockEnvelope {
  state: FlockState;
  updatedAt?: string;
}

async function downscaleDataUrl(dataUrl: string, maxDim: number, quality: number): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > height && width > maxDim) {
          height = Math.max(1, Math.round((height * maxDim) / width));
          width = maxDim;
        } else if (height > maxDim) {
          width = Math.max(1, Math.round((width * maxDim) / height));
          height = maxDim;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
          return;
        }
      } catch {}
      resolve(dataUrl);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function fitStateForCloudDocument(state: FlockState): Promise<string> {
  let jsonStr = JSON.stringify(state);
  if (jsonStr.length <= MAX_CLOUD_JSON_CHARS) {
    return jsonStr;
  }

  // Pass 1: Compress embedded base64 chicken photos moderately so ledger records always sync cleanly
  const compressedChickens = await Promise.all(
    state.chickens.map(async (c) => {
      if (c.photoUrl && c.photoUrl.startsWith('data:image/') && c.photoUrl.length > 25000) {
        const smaller = await downscaleDataUrl(c.photoUrl, 280, 0.65);
        return { ...c, photoUrl: smaller };
      }
      return c;
    })
  );
  jsonStr = JSON.stringify({ ...state, chickens: compressedChickens });
  if (jsonStr.length <= MAX_CLOUD_JSON_CHARS) {
    return jsonStr;
  }

  // Pass 2: Further shrink thumbnails for cloud payload if user has many birds with photos
  const thumbChickens = await Promise.all(
    compressedChickens.map(async (c) => {
      if (c.photoUrl && c.photoUrl.startsWith('data:image/')) {
        const smaller = await downscaleDataUrl(c.photoUrl, 160, 0.55);
        return { ...c, photoUrl: smaller };
      }
      return c;
    })
  );
  jsonStr = JSON.stringify({ ...state, chickens: thumbChickens });
  if (jsonStr.length <= MAX_CLOUD_JSON_CHARS) {
    return jsonStr;
  }

  // Last resort: strip heaviest inline base64 photos from cloud copy (keep local copy intact in localStorage)
  // so egg logs and production records are never blocked from saving to Firestore.
  const cloudSafeChickens = thumbChickens.map((c) => {
    if (c.photoUrl && c.photoUrl.startsWith('data:image/')) {
      return { ...c, photoUrl: undefined };
    }
    return c;
  });
  return JSON.stringify({ ...state, chickens: cloudSafeChickens });
}

export async function fetchUserFlockEnvelope(userId: string): Promise<CloudFlockEnvelope | null> {
  if (!auth.currentUser || auth.currentUser.uid !== userId) {
    return { state: loadFlockState() };
  }
  const docPath = `users/${userId}/flockData/current`;
  try {
    const docRef = doc(db, 'users', userId, 'flockData', 'current');
    const snap = await getDoc(docRef);

    if (snap.exists()) {
      const data = snap.data();
      if (data.flockDataJson) {
        try {
          const parsed = JSON.parse(data.flockDataJson) as FlockState;
          return {
            state: parsed,
            updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : parsed.lastModified,
          };
        } catch (e) {
          console.error('Error parsing flockDataJson:', e);
        }
      }
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

export async function fetchUserFlockData(userId: string): Promise<FlockState | null> {
  const envelope = await fetchUserFlockEnvelope(userId);
  return envelope ? envelope.state : null;
}

export async function saveUserFlockData(
  userId: string,
  state: FlockState
): Promise<{ cloudSaved: boolean; updatedAt: string }> {
  const updatedAt = state.lastModified || new Date().toISOString();
  // Always update local cache synchronously
  saveFlockState(state);

  if (!auth.currentUser || auth.currentUser.uid !== userId) {
    return { cloudSaved: false, updatedAt };
  }
  const docPath = `users/${userId}/flockData/current`;
  try {
    const docRef = doc(db, 'users', userId, 'flockData', 'current');
    const jsonStr = await fitStateForCloudDocument(state);

    await setDoc(docRef, {
      userId,
      flockDataJson: jsonStr,
      updatedAt,
    });

    return { cloudSaved: true, updatedAt };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export function subscribeToUserFlockEnvelope(
  userId: string,
  onData: (envelope: CloudFlockEnvelope) => void,
  onError?: (error: unknown) => void
) {
  const docPath = `users/${userId}/flockData/current`;
  const docRef = doc(db, 'users', userId, 'flockData', 'current');

  return onSnapshot(
    docRef,
    (snap) => {
      if (snap.metadata.hasPendingWrites) {
        return;
      }
      if (snap.exists()) {
        const data = snap.data();
        if (data.flockDataJson) {
          try {
            const parsed = JSON.parse(data.flockDataJson) as FlockState;
            onData({
              state: parsed,
              updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : parsed.lastModified,
            });
          } catch (e) {
            console.error('Snapshot JSON parse error:', e);
          }
        }
      }
    },
    (err) => {
      if (onError) onError(err);
      handleFirestoreError(err, OperationType.GET, docPath);
    }
  );
}

export function subscribeToUserFlockData(
  userId: string,
  onData: (state: FlockState) => void,
  onError?: (error: unknown) => void
) {
  return subscribeToUserFlockEnvelope(
    userId,
    (envelope) => onData(envelope.state),
    onError
  );
}
