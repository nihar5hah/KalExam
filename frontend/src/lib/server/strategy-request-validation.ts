import type { UploadedFile } from "@/lib/ai/types";

const MAX_FILES_PER_CATEGORY = 12;
const MAX_TEXT_INPUT_LENGTH = 60_000;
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
  return typeof value === "object" && value !== null;
}

function isValidUploadedFile(file: unknown): file is UploadedFile {
  if (!isObjectLike(file)) {
    return false;
  }

  return (
    typeof file.name === "string" &&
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
    if (url.protocol !== "https:" || url.hostname !== "firebasestorage.googleapis.com") {
      return false;
    }

    const objectPath = decodeURIComponent(url.pathname.split("/o/")[1]?.split("/")[0] ?? "");
    return objectPath.startsWith(`users/${uid}/`);
  } catch {
    return false;
  }
}

function validateUploadedFiles(files: unknown, uid: string, label: string): string | null {
  if (!Array.isArray(files)) {
    return `${label} files payload is invalid.`;
  }

  if (files.length > MAX_FILES_PER_CATEGORY) {
    return `Too many ${label} files. Upload ${MAX_FILES_PER_CATEGORY} or fewer.`;
  }

  for (const file of files) {
    if (!isValidUploadedFile(file)) {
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

  const syllabusTextInput = typedRequest.syllabusTextInput?.trim() ?? "";
  if (syllabusTextInput.length > MAX_TEXT_INPUT_LENGTH) {
    return "Syllabus text is too long. Please shorten it and retry.";
  }

  if (typedRequest.modelType !== undefined && typeof typedRequest.modelType !== "string") {
    return "Model type payload is invalid.";
  }

  if (typedRequest.modelType && !ALLOWED_MODEL_TYPES.has(typedRequest.modelType)) {
    return "Model type payload is invalid.";
  }

  if (
    typedRequest.modelConfig !== undefined &&
    typedRequest.modelConfig !== null &&
    !isObjectLike(typedRequest.modelConfig)
  ) {
    return "Model configuration payload is invalid.";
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

  if (!syllabusFiles.length && !syllabusTextInput) {
    return "Provide a syllabus file or syllabus text.";
  }
  if (!studyMaterialFiles.length) {
    return "Provide at least one study material file.";
  }

  return (
    validateUploadedFiles(syllabusFiles, uid, "syllabus") ??
    validateUploadedFiles(studyMaterialFiles, uid, "study material") ??
    validateUploadedFiles(previousPaperFiles, uid, "previous paper")
  );
}
