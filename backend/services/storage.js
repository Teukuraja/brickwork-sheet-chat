import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ensureFolder,
  getFileBufferFromDrive,
  getRootFolderId,
  sanitizeDriveName,
  streamFileFromDrive,
  uploadBufferToDrive,
} from "./googleDrive.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LOCAL_STORAGE_ROOT = path.resolve(__dirname, "..", "storage");

export function getLocalStorageRoot() {
  const custom = process.env.LOCAL_STORAGE_DIR?.trim();
  return custom ? path.resolve(custom) : DEFAULT_LOCAL_STORAGE_ROOT;
}

export function isGoogleDriveConfigured() {
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN?.trim();
  const rootFolderId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim();
  return Boolean(refreshToken && rootFolderId);
}

export function formatJakartaDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function sanitizeStorageSegment(name, fallback = "item") {
  const base = sanitizeDriveName(name, fallback)
    .replace(/^\.+/, "")
    .replace(/\.+$/, "")
    .trim();
  if (!base || base === "." || base === "..") {
    return fallback;
  }
  return base;
}

export function sanitizeFileName(name, fallback = "file") {
  const cleaned = sanitizeDriveName(name, fallback).replace(/\.\.+/g, ".").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return fallback;
  }
  return cleaned;
}

export function formatPrAttachmentFileName({
  dateStr = formatJakartaDate(),
  prNumber,
  kind,
  originalName,
}) {
  const safeDate = sanitizeStorageSegment(dateStr, formatJakartaDate());
  const safePr = sanitizeStorageSegment(prNumber, "PR");
  const safeKind = sanitizeStorageSegment(kind, "lampiran");
  const safeOriginal = sanitizeFileName(originalName, "file");
  return `${safeDate}_${safePr}_${safeKind}_${safeOriginal}`;
}

function assertInsideRoot(rootDir, targetPath) {
  const rootResolved = path.resolve(rootDir);
  const targetResolved = path.resolve(targetPath);
  const rootWithSep = rootResolved.endsWith(path.sep) ? rootResolved : `${rootResolved}${path.sep}`;
  if (targetResolved !== rootResolved && !targetResolved.startsWith(rootWithSep)) {
    const err = new Error("Path penyimpanan tidak valid");
    err.status = 400;
    throw err;
  }
  return targetResolved;
}

async function resolveUniqueLocalPath(targetDir, fileName) {
  const parsed = path.parse(fileName);
  let candidateName = fileName;
  let counter = 1;
  while (true) {
    const candidatePath = path.join(targetDir, candidateName);
    try {
      await fs.access(candidatePath);
      candidateName = `${parsed.name}_${Date.now()}_${counter}${parsed.ext}`;
      counter += 1;
    } catch {
      return { finalFileName: candidateName, finalPath: candidatePath };
    }
  }
}

export async function saveBuffer({
  buffer,
  fileName,
  mimeType = "application/octet-stream",
  folderSegments = [],
  uniqueOnCollision = false,
}) {
  const bodyBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const safeSegments = folderSegments.map((seg) => sanitizeStorageSegment(seg));
  const safeFileName = sanitizeFileName(fileName, "file");

  if (isGoogleDriveConfigured()) {
    let parentId = getRootFolderId();
    for (const seg of safeSegments) {
      parentId = await ensureFolder(seg, parentId);
    }
    const uploaded = await uploadBufferToDrive(bodyBuffer, safeFileName, mimeType, parentId);
    return {
      mode: "drive",
      storageId: uploaded.driveFileId,
      driveFileId: uploaded.driveFileId,
      webViewLink: uploaded.webViewLink,
      fileName: safeFileName,
      relativePath: [...safeSegments, safeFileName].join("/"),
    };
  }

  const rootDir = getLocalStorageRoot();
  const targetDir = assertInsideRoot(rootDir, path.join(rootDir, ...safeSegments));
  await fs.mkdir(targetDir, { recursive: true });

  const { finalFileName, finalPath } = uniqueOnCollision
    ? await resolveUniqueLocalPath(targetDir, safeFileName)
    : { finalFileName: safeFileName, finalPath: path.join(targetDir, safeFileName) };

  assertInsideRoot(rootDir, finalPath);
  await fs.writeFile(finalPath, bodyBuffer);

  const relativePath = path.relative(rootDir, finalPath).split(path.sep).join("/");
  const storageId = `local:${relativePath}`;

  return {
    mode: "local",
    storageId,
    driveFileId: storageId,
    webViewLink: "",
    fileName: finalFileName,
    relativePath,
    localPath: finalPath,
  };
}

export async function savePrAttachment({
  projectCode,
  prNumber,
  kind,
  buffer,
  originalName,
  mimeType,
  dateStr = formatJakartaDate(),
}) {
  const safeProjectCode = sanitizeStorageSegment(projectCode, "PROYEK");
  const fileName = formatPrAttachmentFileName({ dateStr, prNumber, kind, originalName });
  return saveBuffer({
    buffer,
    fileName,
    mimeType,
    folderSegments: ["01_Proyek", safeProjectCode, "02_Bukti_PR"],
    uniqueOnCollision: true,
  });
}

export async function saveMasterBackup({ buffer, fileName, mimeType }) {
  return saveBuffer({
    buffer,
    fileName,
    mimeType,
    folderSegments: ["00_Backup_Master"],
    uniqueOnCollision: false,
  });
}

export async function saveProjectBackup({ projectCode, buffer, fileName, mimeType }) {
  const safeProjectCode = sanitizeStorageSegment(projectCode, "PROYEK");
  return saveBuffer({
    buffer,
    fileName,
    mimeType,
    folderSegments: ["01_Proyek", safeProjectCode, "01_Backup_Excel"],
    uniqueOnCollision: false,
  });
}

export async function streamStoredFile(storageId, res, options = {}) {
  const idStr = String(storageId || "");
  if (!idStr.startsWith("local:")) {
    return streamFileFromDrive(idStr, res, options);
  }

  const rootDir = getLocalStorageRoot();
  const relPath = idStr.slice("local:".length);
  const absPath = assertInsideRoot(rootDir, path.join(rootDir, ...relPath.split("/")));

  try {
    const stat = await fs.stat(absPath);
    if (!stat.isFile()) {
      const err = new Error("File lampiran lokal tidak ditemukan");
      err.status = 404;
      throw err;
    }
  } catch (err) {
    if (err.status === 404 || err.code === "ENOENT") {
      const notFound = new Error("File lampiran lokal tidak ditemukan");
      notFound.status = 404;
      throw notFound;
    }
    throw err;
  }

  const fileName = options.fileName || path.basename(absPath) || "attachment";
  const mimeType = options.mimeType || "application/octet-stream";
  const dispositionType = options.download ? "attachment" : "inline";
  const asciiName = String(fileName).replace(/[^\x20-\x7E]|["\\]/g, "_");
  const encodedName = encodeURIComponent(fileName);

  res.setHeader("Content-Type", mimeType);
  res.setHeader(
    "Content-Disposition",
    `${dispositionType}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
  );

  await new Promise((resolve, reject) => {
    const stream = createReadStream(absPath);
    stream.on("error", reject);
    res.on("close", resolve);
    stream.on("end", resolve);
    stream.pipe(res);
  });

  return undefined;
}

export async function readStoredFileBuffer(storageId) {
  const idStr = String(storageId || "");
  if (!idStr.startsWith("local:")) {
    return getFileBufferFromDrive(idStr);
  }

  const rootDir = getLocalStorageRoot();
  const relPath = idStr.slice("local:".length);
  const absPath = assertInsideRoot(rootDir, path.join(rootDir, ...relPath.split("/")));
  try {
    return await fs.readFile(absPath);
  } catch (err) {
    if (err.code === "ENOENT") {
      const notFound = new Error("File lampiran lokal tidak ditemukan");
      notFound.status = 404;
      throw notFound;
    }
    throw err;
  }
}
