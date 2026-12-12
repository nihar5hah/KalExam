import type { CustomProviderConfig, UploadedFile } from "@/lib/ai/types";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_LINKS = 12;
export const MAX_FILES_PER_CATEGORY = 12;
export const MAX_TEXT_INPUT_LENGTH = 60_000;
const ALLOWED_FILE_EXTENSIONS = new Set(["pdf", "docx", "ppt", "pptx"]);
const ALLOWED_FILE_CATEGORIES = new Set(["syllabus", "studyMaterial", "previousPapers"]);
const ALLOWED_MODEL_TYPES = new Set(["gemini", "custom"]);

type StrategyRequestInput = {
  hoursLeft: number;
  syllabusFiles: UploadedFile[];
  syllabusTextInput?: string;
  studyMaterialFiles: UploadedFile[];
  previousPaperFiles: UploadedFile[];
  modelType?: "gemini" | "custom";
  modelConfig?: {
    baseUrl?: string;
    apiKey?: string;
    modelName?: string;
  } | null;
  clientJobId?: string;
};

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidUploadedFile(file: unknown): file is UploadedFile {
  if (!isObjectLike(file)) {
    return false;
  }

  return (
    typeof file.name === "string" && file.name.trim().length > 0 &&
    typeof file.type === "string" &&
    typeof file.url === "string" &&
    typeof file.extension === "string" &&
    typeof file.category === "string" &&
    ALLOWED_FILE_CATEGORIES.has(file.category)
  );
}

function isValidUploadedFileUrl(rawUrl: string, uid: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" || url.host !== "firebasestorage.googleapis.com" || url.username || url.password) {
      return false;
    }

    const objectPath = decodeURIComponent(url.pathname.match(/^\/v0\/b\/[^/]+\/o\/([^/]+)$/)?.[1] ?? "");
    return objectPath.startsWith(`users/${uid}/`);
  } catch {
    return false;
  }
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const host = url.hostname.replace(/^www\./, "");
    const parts = url.pathname.split("/").filter(Boolean);
    let id: string | null = null;
    if (host === "youtu.be" && parts.length === 1) {
      id = parts[0];
    } else if (host === "youtube.com" || host === "m.youtube.com") {
      if (parts[0] === "watch") id = url.searchParams.get("v");
      if (["embed", "shorts", "live"].includes(parts[0]) && parts.length === 2) id = parts[1];
    }
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function isValidYouTubeUrl(url: string): boolean {
  return Boolean(extractYouTubeVideoId(url));
}

export function isValidModelBaseUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

export function isValidCustomModel(config: unknown): config is CustomProviderConfig {
  return isObjectLike(config)
    && typeof config.apiKey === "string" && Boolean(config.apiKey.trim())
    && typeof config.modelName === "string" && Boolean(config.modelName.trim())
    && typeof config.baseUrl === "string" && isValidModelBaseUrl(config.baseUrl);
}

export function validateUploadedFiles(
  files: unknown,
  uid: string,
  label = "uploaded",
  category?: UploadedFile["category"],
): string | null {
  if (!Array.isArray(files)) {
    return `${label} files payload is invalid.`;
  }

  const maxFiles = category ? MAX_FILES_PER_CATEGORY : MAX_FILES_PER_CATEGORY * ALLOWED_FILE_CATEGORIES.size;
  if (files.length > maxFiles) {
    return `Too many ${label} files. Upload ${maxFiles} or fewer.`;
  }

  for (const file of files) {
    if (!isValidUploadedFile(file) || (category && file.category !== category)) {
      return `${label} files payload is invalid.`;
    }

    const extension = file.extension.toLowerCase().replace(".", "");
    if (!ALLOWED_FILE_EXTENSIONS.has(extension)) {
      return `${file.name || label} has an unsupported file type.`;
    }
    if (!isValidUploadedFileUrl(file.url, uid)) {
      return `${file.name || label} is not a valid uploaded file for this account.`;
    }
  }

  return null;
}

export function validateStudyContext(files: unknown, uid: string, strategyId?: string): string | null {
  if (strategyId != null && (typeof strategyId !== "string" || !strategyId.trim() || strategyId.includes("/"))) {
    return "Invalid session ID.";
  }
  if (!strategyId && Array.isArray(files) && !files.length) {
    return "Choose a saved session or upload study material.";
  }
  return validateUploadedFiles(files, uid);
}

export function validateStrategyRequest(request: unknown, uid: string): string | null {
  if (!isObjectLike(request)) {
    return "Strategy request payload is invalid.";
  }

  const typedRequest = request as StrategyRequestInput;

  if (
    typeof typedRequest.hoursLeft !== "number" ||
    !Number.isFinite(typedRequest.hoursLeft) ||
    typedRequest.hoursLeft <= 0
  ) {
    return "Hours left must be greater than zero.";
  }

  if (typedRequest.syllabusTextInput !== undefined && typeof typedRequest.syllabusTextInput !== "string") {
    return "Syllabus text payload is invalid.";
  }

  const syllabusTextInput = typedRequest.syllabusTextInput ?? "";
  if (syllabusTextInput.length > MAX_TEXT_INPUT_LENGTH) {
    return "Syllabus text is too long. Please shorten it and retry.";
  }

  if (typedRequest.modelType !== undefined && !ALLOWED_MODEL_TYPES.has(typedRequest.modelType)) {
    return "Model type payload is invalid.";
  }

  if (
    typedRequest.modelConfig !== undefined &&
    typedRequest.modelConfig !== null &&
    !isObjectLike(typedRequest.modelConfig)
  ) {
    return "Model configuration payload is invalid.";
  }

  if (typedRequest.modelType === "custom" && !isValidCustomModel(typedRequest.modelConfig)) {
    return "Enter a valid HTTPS provider URL, model name and API key.";
  }

  if (typedRequest.clientJobId !== undefined && typeof typedRequest.clientJobId !== "string") {
    return "Client job id payload is invalid.";
  }

  const syllabusFiles = typedRequest.syllabusFiles;
  const studyMaterialFiles = typedRequest.studyMaterialFiles;
  const previousPaperFiles = typedRequest.previousPaperFiles;

  if (!Array.isArray(syllabusFiles) || !Array.isArray(studyMaterialFiles) || !Array.isArray(previousPaperFiles)) {
    return "Strategy request payload is invalid.";
  }

  if (!syllabusFiles.length && !syllabusTextInput.trim()) {
    return "Provide a syllabus file or syllabus text.";
  }
  if (!studyMaterialFiles.length) {
    return "Provide at least one study material file.";
  }

  return (
    validateUploadedFiles(syllabusFiles, uid, "syllabus", "syllabus") ??
    validateUploadedFiles(studyMaterialFiles, uid, "study material", "studyMaterial") ??
    validateUploadedFiles(previousPaperFiles, uid, "previous paper", "previousPapers")
  );
}
