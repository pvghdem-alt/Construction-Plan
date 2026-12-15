import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { CustomComponentTemplate, ElementCategoryId } from '../types/floorplan';
import {
  ALLOWED_COMPONENT_CATEGORIES,
  sanitizeCustomComponentSpec,
  sanitizeCustomComponentTemplate,
} from '../utils/customComponentDesigner';
import { sanitizeHexColor } from '../utils/floorplanGeometry';

function sanitizeTemplateId(rawId: string): string {
  const cleaned = rawId.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return cleaned || `comp_${Date.now().toString(36)}`;
}

function buildCustomComponentPayload(
  userId: string,
  template: CustomComponentTemplate,
  includeCreateFields: boolean
): Record<string, unknown> {
  const safeId = sanitizeTemplateId(template.id);
  const category: ElementCategoryId = ALLOWED_COMPONENT_CATEGORIES.includes(template.category)
    ? template.category
    : 'furniture';
  const widthCm = Math.max(8, Math.min(600, Math.round(template.widthCm * 10) / 10));
  const depthCm = Math.max(6, Math.min(600, Math.round(template.depthCm * 10) / 10));
  const heightCm = Math.max(4, Math.min(400, Math.round(template.heightCm * 10) / 10));
  const elevationCm = Math.max(0, Math.min(350, Math.round(template.elevationCm * 10) / 10));
  const cleanColor = sanitizeHexColor(template.color);

  const payload: Record<string, unknown> = {
    name: (template.name.trim() || 'AI 自訂元件').slice(0, 60),
    category,
    prompt: (template.prompt.trim() || template.name.trim() || '自訂元件').slice(0, 1000),
    widthCm,
    depthCm,
    heightCm,
    elevationCm,
    defaultPlacement: template.defaultPlacement === 'wall' ? 'wall' : 'free',
    spec: sanitizeCustomComponentSpec(template.spec, { widthCm, depthCm, heightCm }, cleanColor),
    updatedAt: serverTimestamp(),
  };

  if (cleanColor) {
    payload.color = cleanColor;
  }

  if (includeCreateFields) {
    payload.id = safeId;
    payload.ownerId = userId;
    payload.createdAt = serverTimestamp();
  }

  return payload;
}

export function subscribeUserCustomComponents(
  userId: string,
  onData: (templates: CustomComponentTemplate[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const colPath = `users/${userId}/custom_components`;
  const q = query(
    collection(db, 'users', userId, 'custom_components'),
    where('ownerId', '==', userId)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: CustomComponentTemplate[] = [];
      snapshot.docs.forEach((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        const updatedMs =
          d.updatedAt instanceof Timestamp ? d.updatedAt.toMillis() : Date.now();
        const createdMs =
          d.createdAt instanceof Timestamp ? d.createdAt.toMillis() : updatedMs;
        const parsed = sanitizeCustomComponentTemplate(
          {
            ...d,
            id: typeof d.id === 'string' && d.id ? d.id : docSnap.id,
            createdAtMs: createdMs,
            updatedAtMs: updatedMs,
          },
          docSnap.id
        );
        if (parsed) {
          list.push(parsed);
        }
      });
      list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function upsertCloudCustomComponent(
  userId: string,
  template: CustomComponentTemplate,
  isNew: boolean
): Promise<void> {
  const safeId = sanitizeTemplateId(template.id);
  const docPath = `users/${userId}/custom_components/${safeId}`;
  const ref = doc(db, 'users', userId, 'custom_components', safeId);

  if (isNew) {
    try {
      await setDoc(ref, buildCustomComponentPayload(userId, template, true));
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
    return;
  }

  try {
    await updateDoc(ref, buildCustomComponentPayload(userId, template, false));
  } catch {
    try {
      await setDoc(ref, buildCustomComponentPayload(userId, template, true));
    } catch (createErr) {
      handleFirestoreError(createErr, OperationType.WRITE, docPath);
    }
  }
}

export async function deleteCloudCustomComponent(
  userId: string,
  componentId: string
): Promise<void> {
  const safeId = sanitizeTemplateId(componentId);
  const docPath = `users/${userId}/custom_components/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'custom_components', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
