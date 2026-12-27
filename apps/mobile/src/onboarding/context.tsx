import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { useAuth } from '../auth/AuthContext';
import { useDriverProfile } from '../hooks/driver';
import { uploadDriverDoc, type UploadResult } from '../lib/uploadDoc';
import { isValidPkMobile, subscriberDigits } from '../lib/pkMobile';
import { api, type DriverDocumentPrecheckResult } from '../api/client';
import type { RideType } from '../domain/types';

/**
 * `faceScan` is a section like the others on the checklist, but unlike the
 * others it is not satisfied by anything in `OnboardingData`: the only thing
 * that completes it is a `passed` verdict the backend wrote onto the driver
 * document. There is deliberately no local state for it — a flag the handset
 * could set would be a flag a patched handset could set.
 *
 * It is also the only section that cannot be done out of order. The scan is
 * compared with the photographs on the CNIC and the licence, so those have to
 * be uploaded before it is worth taking at all: `submit()` stores the papers
 * and the scan comes straight after, as the step that actually sends the
 * application off to be decided. The backend enforces the same order.
 */
export type SectionKey = 'basic' | 'license' | 'cnic' | 'vehicle' | 'faceScan';

export interface OnboardingData {
  photo: string | null;
  firstName: string;
  lastName: string;
  dob: string;
  email: string;
  /** WhatsApp number, subscriber digits ("3001234567"). Required: ride alerts go there. */
  whatsapp: string;
  licensePhoto: string | null;
  licenseExpiry: string;
  cnicFront: string | null;
  cnicBack: string | null;
  cnicNumber: string;
  cnicExpiry: string;
  vehicleType: RideType | null;
  vehicleMake: string;
  color: string;
  plate: string;
  vehicleDoc: string | null;
  vehicleDocExpiry: string;
  /** Required: front of the vehicle with the number plate clearly visible. */
  vehiclePhoto: string | null;
  /** Optional extra angles of the vehicle. */
  vehiclePhotos: string[];
}

const EMPTY: OnboardingData = {
  photo: null,
  firstName: '',
  lastName: '',
  dob: '',
  email: '',
  whatsapp: '',
  licensePhoto: null,
  licenseExpiry: '',
  cnicFront: null,
  cnicBack: null,
  cnicNumber: '',
  cnicExpiry: '',
  vehicleType: null,
  vehicleMake: '',
  color: '',
  plate: '',
  vehicleDoc: null,
  vehicleDocExpiry: '',
  vehiclePhoto: null,
  vehiclePhotos: [],
};

const CNIC_RE = /^\d{5}-\d{7}-\d$/;

const DRIVER_DOCUMENT_UPLOADS = [
  { field: 'photo', kind: 'selfie', uploadKind: 'photo', pathField: 'photoDocPath', urlField: 'photoDocUrl' },
  { field: 'licensePhoto', kind: 'license', uploadKind: 'license', pathField: 'licenseDocPath', urlField: 'licenseDocUrl', expiryField: 'licenseExpiry' },
  { field: 'cnicFront', kind: 'cnicFront', uploadKind: 'cnic-front', pathField: 'cnicDocPath', urlField: 'cnicDocUrl', expiryField: 'cnicExpiry' },
  { field: 'cnicBack', kind: 'cnicBack', uploadKind: 'cnic-back', pathField: 'cnicBackDocPath', urlField: 'cnicBackDocUrl' },
  { field: 'vehicleDoc', kind: 'vehicleRegistration', uploadKind: 'vehicle', pathField: 'vehicleDocPath', urlField: 'vehicleDocUrl', expiryField: 'vehicleDocExpiry' },
  { field: 'vehiclePhoto', kind: 'vehiclePhoto', uploadKind: 'vehicle-photo', pathField: 'vehiclePhotoDocPath', urlField: 'vehiclePhotoDocUrl' },
] as const;

type DocumentUploadField = (typeof DRIVER_DOCUMENT_UPLOADS)[number]['field'];
type DocumentUploadConfig = (typeof DRIVER_DOCUMENT_UPLOADS)[number];

interface DocumentUploadCheck {
  uri: string;
  status: 'checking' | DriverDocumentPrecheckResult['outcome'];
  message: string;
}

function typedExpiryFor(config: DocumentUploadConfig, values: OnboardingData): string | undefined {
  if (!('expiryField' in config)) return undefined;
  return values[config.expiryField] || undefined;
}

function uploadedDocKey(uid: string, field: DocumentUploadField, uri: string): string {
  return `${uid}:${field}:${uri}`;
}

interface OnboardingState {
  data: OnboardingData;
  set: (patch: Partial<OnboardingData>) => void;
  documentChecks: Partial<Record<DocumentUploadField, DocumentUploadCheck>>;
  prechecksComplete: boolean;
  complete: Record<SectionKey, boolean>;
  /** The four paper sections. What `submit()` needs, and all it needs. */
  documentsComplete: boolean;
  /** The papers AND a passed face scan — a finished application. */
  allComplete: boolean;
  submitting: boolean;
  error: string | null;
  /**
   * Upload the papers and store them.
   *
   * Returns `'face_scan'` when the backend has taken the documents and is
   * waiting for the face scan (the normal path on this build), `'submitted'`
   * when it went straight to the engine, and `null` when nothing was sent.
   */
  submit: () => Promise<'face_scan' | 'submitted' | null>;
  /** Records the WhatsApp number for ride alerts; needs the driver record to exist. */
  saveWhatsApp: () => Promise<void>;
}

const OnboardingContext = createContext<OnboardingState | undefined>(undefined);

export function OnboardingProvider({ children }: { children: React.ReactNode }) {
  const { user, refreshRole } = useAuth();
  const profile = useDriverProfile(user?.uid);
  const [data, setData] = useState<OnboardingData>(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [documentChecks, setDocumentChecks] = useState<
    Partial<Record<DocumentUploadField, DocumentUploadCheck>>
  >({});
  const uploadedDocs = useRef(new Map<string, UploadResult>());
  const checkGeneration = useRef(new Map<DocumentUploadField, number>());

  const precheckDocument = useCallback(async (
    config: DocumentUploadConfig,
    uri: string,
    savedPath?: string,
    typedExpiry?: string,
  ): Promise<void> => {
    const uid = user?.uid;
    const generation = (checkGeneration.current.get(config.field) ?? 0) + 1;
    checkGeneration.current.set(config.field, generation);
    setDocumentChecks((current) => ({
      ...current,
      [config.field]: {
        uri,
        status: uid ? 'checking' : 'unavailable',
        message: uid
          ? 'Uploading and checking this photo…'
          : 'Sign in again to check this upload. The full review will run after submission.',
      },
    }));
    if (!uid) return;

    try {
      const cacheKey = uploadedDocKey(uid, config.field, uri);
      let upload = uploadedDocs.current.get(cacheKey);
      if (!upload) {
        upload = savedPath
          ? { path: savedPath, url: uri }
          : await uploadDriverDoc(uid, config.uploadKind, uri);
        uploadedDocs.current.set(cacheKey, upload);
      }
      if (checkGeneration.current.get(config.field) !== generation) return;

      const result = await api.precheckDriverDocument({
        path: upload.path,
        kind: config.kind,
        ...(typedExpiry ? { typedExpiry } : {}),
      });
      if (checkGeneration.current.get(config.field) !== generation) return;
      setDocumentChecks((current) => ({
        ...current,
        [config.field]: {
          uri,
          status: result.outcome,
          message: result.message,
        },
      }));
    } catch (e) {
      if (checkGeneration.current.get(config.field) !== generation) return;
      const message = e instanceof Error ? e.message : 'The photo could not be checked right now.';
      setDocumentChecks((current) => ({
        ...current,
        [config.field]: {
          uri,
          status: 'unavailable',
          message: `Could not check this upload: ${message}. The full review will run after submission.`,
        },
      }));
    }
  }, [user?.uid]);

  function set(patch: Partial<OnboardingData>): void {
    const nextData = { ...data, ...patch };
    setData(nextData);

    for (const config of DRIVER_DOCUMENT_UPLOADS) {
      const photoChanged = Object.prototype.hasOwnProperty.call(patch, config.field);
      const expiryChanged =
        'expiryField' in config &&
        Object.prototype.hasOwnProperty.call(patch, config.expiryField);
      if (!photoChanged && !expiryChanged) continue;

      const uri = nextData[config.field];
      if (!uri) {
        if (photoChanged) {
          setDocumentChecks((current) => {
            const next = { ...current };
            delete next[config.field];
            return next;
          });
        }
        continue;
      }

      const savedUrl = profile?.[config.urlField];
      const savedPath = savedUrl === uri ? profile?.[config.pathField] : undefined;
      void precheckDocument(config, uri, savedPath, typedExpiryFor(config, nextData));
    }
  }

  // Re-fill the forms from the previously submitted application (pending or
  // rejected) so a rejection only costs the driver the rejected sections —
  // everything else keeps its ✓. Stored download URLs stand in for the local
  // image URIs; submit() recognises them and skips re-uploading those files.
  const hydrated = useRef(false);
  useEffect(() => {
    if (hydrated.current || !profile || !profile.licenseDocUrl) return;
    hydrated.current = true;
    const p = profile;
    const [firstName = '', ...restName] = (p.fullName ?? '').trim().split(/\s+/);
    const [color = '', ...makeParts] = (p.vehicleLabel ?? '').trim().split(/\s+/);
    setData((d) => ({
      ...d,
      photo: d.photo ?? p.photoDocUrl ?? null,
      firstName: d.firstName || firstName,
      lastName: d.lastName || restName.join(' '),
      dob: d.dob || (p.dob ?? ''),
      email: d.email || (p.email ?? ''),
      whatsapp: d.whatsapp || subscriberDigits(p.whatsappAlerts?.number),
      licensePhoto: d.licensePhoto ?? p.licenseDocUrl ?? null,
      licenseExpiry: d.licenseExpiry || (p.licenseExpiry ?? ''),
      cnicFront: d.cnicFront ?? p.cnicDocUrl ?? null,
      cnicBack: d.cnicBack ?? p.cnicBackDocUrl ?? null,
      cnicNumber: d.cnicNumber || (p.cnic ?? ''),
      cnicExpiry: d.cnicExpiry || (p.cnicExpiry ?? ''),
      vehicleType: d.vehicleType ?? ((p.vehicleType as RideType | undefined) ?? null),
      vehicleMake: d.vehicleMake || (makeParts.length ? makeParts.join(' ') : color),
      color: d.color || (makeParts.length ? color : ''),
      plate: d.plate || (p.plate ?? ''),
      vehicleDoc: d.vehicleDoc ?? p.vehicleDocUrl ?? null,
      vehicleDocExpiry: d.vehicleDocExpiry || (p.vehicleDocExpiry ?? ''),
      vehiclePhoto: d.vehiclePhoto ?? p.vehiclePhotoDocUrl ?? null,
      vehiclePhotos: d.vehiclePhotos.length ? d.vehiclePhotos : (p.extraVehiclePhotoDocUrls ?? []),
    }));
  }, [profile]);

  const complete: Record<SectionKey, boolean> = {
    basic: !!data.photo && data.firstName.trim().length > 0 && data.lastName.trim().length > 0
      && isValidPkMobile(data.whatsapp),
    license: !!data.licensePhoto,
    cnic: !!data.cnicFront && !!data.cnicBack && CNIC_RE.test(data.cnicNumber),
    vehicle:
      !!data.vehicleType &&
      data.vehicleMake.trim().length > 0 &&
      data.color.trim().length > 0 &&
      data.plate.trim().length > 2 &&
      !!data.vehicleDoc &&
      !!data.vehiclePhoto,
    // Read straight off the server's verdict, never from local state. The
    // backend refuses the submission too, so this is the courteous half of a
    // rule that is enforced somewhere a patched build cannot reach.
    faceScan: profile?.faceScan?.status === 'passed',
  };
  const documentsComplete = complete.basic && complete.license && complete.cnic && complete.vehicle;
  const prechecksComplete = DRIVER_DOCUMENT_UPLOADS.every((config) => {
    const uri = data[config.field];
    const check = documentChecks[config.field];
    if (!uri) return false;
    if (check?.uri === uri) return check.status !== 'checking';
    return profile?.[config.urlField] === uri;
  });
  const allComplete = documentsComplete && complete.faceScan;

  /**
   * The number they typed under "rides come to this WhatsApp" is their own
   * opt-in, through the one callable allowed to set it. The same number as
   * already stored is left alone, so a driver who replied STOP stays stopped.
   * Best-effort: a driver it misses is asked again on the home screen.
   */
  async function saveWhatsApp(): Promise<void> {
    const wa = `92${data.whatsapp}`;
    if (!isValidPkMobile(data.whatsapp) || profile?.whatsappAlerts?.number === wa) return;
    await api.setWhatsAppAlerts({ enabled: true, phone: wa }).catch(() => {});
  }

  async function submit(): Promise<'face_scan' | 'submitted' | null> {
    if (!user || !documentsComplete || !prechecksComplete) return null;
    setSubmitting(true);
    setError(null);
    try {
      const uid = user.uid;

      // A URI that still equals the stored download URL is the file the driver
      // already submitted — reuse its storage path instead of re-uploading.
      const uploadOrKeep = (
        field: DocumentUploadField,
        kind: string,
        uri: string,
        path?: string,
        url?: string,
      ): Promise<UploadResult> => {
        const cached = uploadedDocs.current.get(uploadedDocKey(uid, field, uri));
        if (cached) return Promise.resolve(cached);
        return url && path && uri === url
          ? Promise.resolve({ path, url })
          : uploadDriverDoc(uid, kind, uri);
      };

      const p = profile;
      const [licenseResult, cnicResult, cnicBackResult, vehicleDocResult, photoResult, vehiclePhotoResult] =
        await Promise.all([
          uploadOrKeep('licensePhoto', 'license',       data.licensePhoto!,  p?.licenseDocPath,      p?.licenseDocUrl),
          uploadOrKeep('cnicFront',    'cnic-front',    data.cnicFront!,     p?.cnicDocPath,         p?.cnicDocUrl),
          uploadOrKeep('cnicBack',     'cnic-back',     data.cnicBack!,      p?.cnicBackDocPath,     p?.cnicBackDocUrl),
          uploadOrKeep('vehicleDoc',   'vehicle',       data.vehicleDoc!,    p?.vehicleDocPath,      p?.vehicleDocUrl),
          uploadOrKeep('photo',        'photo',         data.photo!,         p?.photoDocPath,        p?.photoDocUrl),
          uploadOrKeep('vehiclePhoto', 'vehicle-photo', data.vehiclePhoto!,  p?.vehiclePhotoDocPath, p?.vehiclePhotoDocUrl),
        ]);

      const extraResults = await Promise.all(
        data.vehiclePhotos.map((uri, i) => {
          const idx = p?.extraVehiclePhotoDocUrls?.indexOf(uri) ?? -1;
          const keptPath = idx >= 0 ? p?.extraVehiclePhotoDocPaths?.[idx] : undefined;
          return keptPath
            ? Promise.resolve({ path: keptPath, url: uri })
            : uploadDriverDoc(uid, `vehicle-photo-${i + 1}`, uri);
        }),
      );

      const res = await api.submitDriverOnboarding({
        /**
         * This build has a face-scan screen and is about to open it. The
         * backend stores the papers and holds the verdict for the scan, so the
         * driver gets ONE decision taken on all the evidence rather than an
         * approval that has to be taken back a minute later.
         */
        withFaceScan:       true,
        fullName:           `${data.firstName} ${data.lastName}`.trim(),
        cnic:               data.cnicNumber,
        vehicleType:        data.vehicleType!,
        vehicleLabel:       `${data.color} ${data.vehicleMake}`.trim(),
        plate:              data.plate.trim().toUpperCase(),
        licenseDocPath:     licenseResult.path,
        licenseDocUrl:      licenseResult.url,
        cnicDocPath:        cnicResult.path,
        cnicDocUrl:         cnicResult.url,
        cnicBackDocPath:    cnicBackResult.path,
        cnicBackDocUrl:     cnicBackResult.url,
        vehicleDocPath:     vehicleDocResult.path,
        vehicleDocUrl:      vehicleDocResult.url,
        photoDocPath:       photoResult.path,
        photoDocUrl:        photoResult.url,
        vehiclePhotoDocPath: vehiclePhotoResult.path,
        vehiclePhotoDocUrl:  vehiclePhotoResult.url,
        extraVehiclePhotoDocPaths: extraResults.length ? extraResults.map((r) => r.path) : undefined,
        extraVehiclePhotoDocUrls:  extraResults.length ? extraResults.map((r) => r.url) : undefined,
        email:              data.email          || undefined,
        dob:                data.dob            || undefined,
        licenseExpiry:      data.licenseExpiry  || undefined,
        cnicExpiry:         data.cnicExpiry     || undefined,
        vehicleDocExpiry:   data.vehicleDocExpiry || undefined,
      });
      await saveWhatsApp();
      await refreshRole();
      return res?.needsFaceScan === false ? 'submitted' : 'face_scan';
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Submission failed.');
      return null;
    } finally {
      setSubmitting(false);
    }
  }

  const value = useMemo<OnboardingState>(
    () => ({
      data,
      set,
      documentChecks,
      prechecksComplete,
      complete,
      documentsComplete,
      allComplete,
      submitting,
      error,
      submit,
      saveWhatsApp,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, submitting, error, profile, documentChecks, prechecksComplete, user?.uid],
  );

  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

export function useOnboarding(): OnboardingState {
  const ctx = useContext(OnboardingContext);
  if (!ctx) throw new Error('useOnboarding must be used within an OnboardingProvider');
  return ctx;
}
