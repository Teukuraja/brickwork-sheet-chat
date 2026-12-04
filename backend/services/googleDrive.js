import { Readable } from "node:stream";
import { google } from "googleapis";

const FOLDER_MIME = "application/vnd.google-apps.folder";
const pendingFolderLookups = new Map();

function getDriveConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || "http://localhost:4000/oauth2callback";
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;
  const rootFolderId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;

  const missing = [
    ...(!clientId ? ["GOOGLE_CLIENT_ID"] : []),
    ...(!clientSecret ? ["GOOGLE_CLIENT_SECRET"] : []),
    ...(!refreshToken ? ["GOOGLE_REFRESH_TOKEN"] : []),
    ...(!rootFolderId ? ["GOOGLE_DRIVE_ROOT_FOLDER_ID"] : []),
  ];

  if (missing.length > 0) {
    throw new Error(
      `Konfigurasi Google Drive belum lengkap (${missing.join(", ")}). Lengkapi backend/.env terlebih dahulu.`,
    );
  }

  return { clientId, clientSecret, redirectUri, refreshToken, rootFolderId };
}

function createDriveClient() {
  const { clientId, clientSecret, redirectUri, refreshToken } = getDriveConfig();
  const auth = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  auth.setCredentials({ refresh_token: refreshToken });
  return google.drive({ version: "v3", auth });
}

export function getRootFolderId() {
  return getDriveConfig().rootFolderId;
}

export function sanitizeDriveName(name, fallback = "item") {
  const cleaned = String(name || "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim();
  return cleaned || fallback;
}

function escapeQueryValue(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/**
 * Finds or creates a folder with `name` directly inside `parentId` (defaults to GOOGLE_DRIVE_ROOT_FOLDER_ID).
 */
export async function ensureFolder(name, parentId = getRootFolderId()) {
  if (!parentId) {
    throw new Error("Parent folder ID Google Drive tidak tersedia.");
  }
  const folderName = sanitizeDriveName(name);
  const cacheKey = `${parentId}::${folderName}`;

  if (pendingFolderLookups.has(cacheKey)) {
    return pendingFolderLookups.get(cacheKey);
  }

  const lookupPromise = (async () => {
    const drive = createDriveClient();
    const q = [
      `name = '${escapeQueryValue(folderName)}'`,
      `mimeType = '${FOLDER_MIME}'`,
      `'${escapeQueryValue(parentId)}' in parents`,
      "trashed = false",
    ].join(" and ");

    const listRes = await drive.files.list({
      q,
      fields: "files(id, name)",
      pageSize: 1,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });

    const existing = listRes.data.files?.[0];
    if (existing?.id) {
      return existing.id;
    }

    const createRes = await drive.files.create({
      requestBody: {
        name: folderName,
        mimeType: FOLDER_MIME,
        parents: [parentId],
      },
      fields: "id",
      supportsAllDrives: true,
    });

    if (!createRes.data.id) {
      throw new Error(`Gagal membuat folder Google Drive: ${folderName}`);
    }
    return createRes.data.id;
  })();

  pendingFolderLookups.set(cacheKey, lookupPromise);
  try {
    return await lookupPromise;
  } finally {
    pendingFolderLookups.delete(cacheKey);
  }
}

/**
 * Ensures `Root / [Kode Proyek] / [Nomor PR]` exists and returns the PR folder ID.
 */
export async function ensurePrFolder(projectCode, prNumber) {
  const rootId = getRootFolderId();
  const projectFolderId = await ensureFolder(projectCode, rootId);
  return ensureFolder(prNumber, projectFolderId);
}

/**
 * Uploads an in-memory Buffer directly to Google Drive (no temporary disk files).
 */
export async function uploadBufferToDrive(buffer, fileName, mimeType, folderId) {
  const drive = createDriveClient();
  const bodyBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);

  const res = await drive.files.create({
    requestBody: {
      name: sanitizeDriveName(fileName, "file"),
      parents: [folderId],
    },
    media: {
      mimeType: mimeType || "application/octet-stream",
      body: Readable.from(bodyBuffer),
    },
    fields: "id, webViewLink",
    supportsAllDrives: true,
  });

  if (!res.data.id) {
    throw new Error("Upload ke Google Drive gagal tanpa ID file.");
  }

  return {
    driveFileId: res.data.id,
    webViewLink: res.data.webViewLink || `https://drive.google.com/file/d/${res.data.id}/view`,
  };
}

/**
 * Streams a private Google Drive file directly through the Express response without exposing public links.
 */
export async function streamFileFromDrive(driveFileId, res, options = {}) {
  const drive = createDriveClient();

  let fileName = options.fileName;
  let mimeType = options.mimeType;

  if (!fileName || !mimeType) {
    const meta = await drive.files.get({
      fileId: driveFileId,
      fields: "name, mimeType",
      supportsAllDrives: true,
    });
    fileName = fileName || meta.data.name || "attachment";
    mimeType = mimeType || meta.data.mimeType || "application/octet-stream";
  }

  const mediaRes = await drive.files.get(
    {
      fileId: driveFileId,
      alt: "media",
      supportsAllDrives: true,
    },
    { responseType: "stream" },
  );

  const dispositionType = options.download ? "attachment" : "inline";
  const asciiName = String(fileName).replace(/[^\x20-\x7E]|["\\]/g, "_");
  const encodedName = encodeURIComponent(fileName);

  res.setHeader("Content-Type", mimeType);
  res.setHeader(
    "Content-Disposition",
    `${dispositionType}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
  );

  await new Promise((resolve, reject) => {
    mediaRes.data.on("error", reject);
    res.on("close", resolve);
    mediaRes.data.on("end", resolve);
    mediaRes.data.pipe(res);
  });
}

/**
 * Downloads a file from Google Drive directly into an in-memory Buffer.
 */
export async function getFileBufferFromDrive(driveFileId) {
  const drive = createDriveClient();
  const mediaRes = await drive.files.get(
    {
      fileId: driveFileId,
      alt: "media",
      supportsAllDrives: true,
    },
    { responseType: "arraybuffer" },
  );
  return Buffer.from(mediaRes.data);
}
