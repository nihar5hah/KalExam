import type { RepeatedTopic, SyllabusChapterHint, UploadedFile } from "@/lib/ai/types";

export type ParsedSourceChunk = {
  sourceId?: string;
  text: string;
  sourceType: "Previous Paper" | "Question Bank" | "Study Material" | "Syllabus Derived";
  sourceName: string;
  sourceYear?: string;
  section: string;
};

export type ParsedFile = {
  file: UploadedFile;
  text: string;
  warning?: string;
};

export type ParsedCorpus = {
  syllabusText: string;
  materialText: string;
  previousPaperText: string;
  repeatedTopics: RepeatedTopic[];
  chapters: SyllabusChapterHint[];
  sourceChunks: ParsedSourceChunk[];
  warnings: string[];
};
