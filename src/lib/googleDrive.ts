import { FIELD_LIMITS } from '../data/elements.ts';
import type { ReportAttachment } from '../types/smk2.ts';

const GOOGLE_API_SCRIPT_URL = 'https://apis.google.com/js/api.js';
const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';
const SUPPORTED_MIME_TYPES = new Set<string>([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);
const PICKER_MIME_FILTER = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  GOOGLE_DOC_MIME,
].join(',');

interface PickerDoc {
  id: string;
  name?: string;
  mimeType?: string;
  sizeBytes?: number;
}

interface PickerCallbackData {
  action: string;
  docs?: PickerDoc[];
}

interface GooglePickerInstance {
  setVisible: (visible: boolean) => void;
}

interface GoogleDocsViewInstance {
  setIncludeFolders: (include: boolean) => GoogleDocsViewInstance;
  setSelectFolderEnabled: (enabled: boolean) => GoogleDocsViewInstance;
  setEnableDrives: (enabled: boolean) => GoogleDocsViewInstance;
  setMimeTypes: (mimeTypes: string) => GoogleDocsViewInstance;
}

interface GooglePickerBuilderInstance {
  addView: (view: unknown) => GooglePickerBuilderInstance;
  enableFeature: (feature: unknown) => GooglePickerBuilderInstance;
  setOAuthToken: (token: string) => GooglePickerBuilderInstance;
  setOrigin: (origin: string) => GooglePickerBuilderInstance;
  setLocale: (locale: string) => GooglePickerBuilderInstance;
  setTitle: (title: string) => GooglePickerBuilderInstance;
  setCallback: (cb: (data: PickerCallbackData) => void) => GooglePickerBuilderInstance;
  build: () => GooglePickerInstance;
}

declare global {
  interface Window {
    gapi?: {
      load: (api: string, options: { callback: () => void; onerror?: () => void }) => void;
    };
    google?: {
      picker?: {
        Action: {
          PICKED: string;
          CANCEL: string;
        };
        ViewId: {
          DOCS: string;
        };
        Feature: {
          SUPPORT_DRIVES: string;
        };
        DocsView: new (viewId: string) => GoogleDocsViewInstance;
        PickerBuilder: new () => GooglePickerBuilderInstance;
      };
    };
  }
}

export class DriveAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DriveAuthError';
  }
}

let pickerLoadPromise: Promise<void> | null = null;

function loadGooglePickerApi(): Promise<void> {
  if (window.google?.picker) {
    return Promise.resolve();
  }
  if (pickerLoadPromise) {
    return pickerLoadPromise;
  }

  pickerLoadPromise = new Promise<void>((resolve, reject) => {
    const loadPickerModule = () => {
      if (!window.gapi) {
        pickerLoadPromise = null;
        reject(new Error('Gagal memuat antarmuka Google Picker.'));
        return;
      }
      window.gapi.load('picker', {
        callback: () => {
          if (window.google?.picker) {
            resolve();
          } else {
            pickerLoadPromise = null;
            reject(new Error('Google Picker tidak tersedia di browser ini.'));
          }
        },
        onerror: () => {
          pickerLoadPromise = null;
          reject(new Error('Gagal memuat modul Google Picker.'));
        },
      });
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${GOOGLE_API_SCRIPT_URL}"]`
    );
    if (existingScript) {
      if (window.gapi) {
        loadPickerModule();
      } else {
        existingScript.addEventListener('load', loadPickerModule, { once: true });
        existingScript.addEventListener(
          'error',
          () => {
            pickerLoadPromise = null;
            reject(new Error('Gagal memuat skrip Google API.'));
          },
          { once: true }
        );
      }
      return;
    }

    const script = document.createElement('script');
    script.src = GOOGLE_API_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = loadPickerModule;
    script.onerror = () => {
      pickerLoadPromise = null;
      reject(new Error('Gagal memuat skrip Google API. Periksa koneksi internet Anda.'));
    };
    document.head.appendChild(script);
  });

  return pickerLoadPromise;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca isi file dari Google Drive.'));
    reader.readAsDataURL(blob);
  });
}

function getPickerOrigin(): string {
  if (window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0) {
    return window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1];
  }
  return window.location.origin;
}

function openPickerDialog(accessToken: string): Promise<PickerDoc | null> {
  const pickerApi = window.google?.picker;
  if (!pickerApi) {
    return Promise.reject(new Error('Google Picker belum siap.'));
  }

  return new Promise<PickerDoc | null>((resolve) => {
    let settled = false;
    const finish = (doc: PickerDoc | null) => {
      if (settled) return;
      settled = true;
      resolve(doc);
    };

    const docsView = new pickerApi.DocsView(pickerApi.ViewId.DOCS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false)
      .setEnableDrives(true)
      .setMimeTypes(PICKER_MIME_FILTER);

    const picker = new pickerApi.PickerBuilder()
      .setTitle('Pilih file laporan (PDF, gambar, atau Google Docs)')
      .setLocale('id')
      .enableFeature(pickerApi.Feature.SUPPORT_DRIVES)
      .addView(docsView)
      .setOAuthToken(accessToken)
      .setOrigin(getPickerOrigin())
      .setCallback((data: PickerCallbackData) => {
        if (data.action === pickerApi.Action.PICKED) {
          finish(data.docs?.[0] ?? null);
        } else if (data.action === pickerApi.Action.CANCEL) {
          finish(null);
        }
      })
      .build();

    picker.setVisible(true);
  });
}

async function downloadDriveFile(
  picked: PickerDoc,
  accessToken: string,
  maxBytes: number
): Promise<ReportAttachment> {
  const rawMime = picked.mimeType ?? '';
  const isGoogleDoc = rawMime === GOOGLE_DOC_MIME;

  if (!isGoogleDoc && !SUPPORTED_MIME_TYPES.has(rawMime)) {
    throw new Error(
      'Format file dari Google Drive belum didukung. Pilih file PDF, PNG, JPG, WEBP, atau Google Docs.'
    );
  }

  if (!isGoogleDoc && typeof picked.sizeBytes === 'number' && picked.sizeBytes > maxBytes) {
    throw new Error('Ukuran file dari Google Drive melebihi batas maksimal 10 MB.');
  }

  const fileUrl = isGoogleDoc
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(picked.id)}/export?mimeType=application/pdf`
    : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(picked.id)}?alt=media`;

  const response = await fetch(fileUrl, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (response.status === 401) {
    throw new DriveAuthError('Sesi akses Google Drive telah berakhir. Silakan pilih ulang.');
  }
  if (!response.ok) {
    if (response.status === 403) {
      throw new Error(
        'Tidak memiliki izin untuk mengunduh file tersebut dari Google Drive.'
      );
    }
    throw new Error('Gagal mengunduh file dari Google Drive. Silakan coba lagi.');
  }

  const blob = await response.blob();
  if (blob.size === 0) {
    throw new Error('File yang dipilih dari Google Drive kosong.');
  }
  if (blob.size > maxBytes) {
    throw new Error('Ukuran file dari Google Drive melebihi batas maksimal 10 MB.');
  }

  const finalMime = (isGoogleDoc ? 'application/pdf' : rawMime) as ReportAttachment['mimeType'];
  const rawName = (picked.name || 'laporan-drive').trim();
  const finalName = (
    isGoogleDoc && !rawName.toLowerCase().endsWith('.pdf') ? `${rawName}.pdf` : rawName
  ).slice(0, FIELD_LIMITS.attachmentNameMax);

  const dataBase64 = await blobToBase64(blob);
  return {
    name: finalName,
    mimeType: finalMime,
    sizeBytes: blob.size,
    dataBase64,
  };
}

export async function pickFileFromGoogleDrive(
  accessToken: string,
  maxBytes: number
): Promise<ReportAttachment | null> {
  await loadGooglePickerApi();
  const picked = await openPickerDialog(accessToken);
  if (!picked || !picked.id) {
    return null;
  }
  return downloadDriveFile(picked, accessToken, maxBytes);
}
