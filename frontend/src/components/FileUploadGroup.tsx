"use client";

import { FileText, Upload, X } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { MAX_FILE_BYTES, MAX_FILES_PER_CATEGORY } from "@/lib/server/strategy-request-validation";
import { cn } from "@/lib/utils";

type FileUploadGroupProps = {
  title: string;
  helperText: string;
  files: File[];
  onChange: (files: File[]) => void;
};

export function FileUploadGroup({ title, helperText, files, onChange }: FileUploadGroupProps): React.JSX.Element {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  const [warning, setWarning] = useState("");

  function addFiles(selected: FileList | null) {
    if (!selected?.length) return;
    const next = [...files];
    const rejected = new Set<string>();
    for (const file of Array.from(selected)) {
      if (!/\.(pdf|docx|pptx?)$/i.test(file.name)) {
        rejected.add("Use PDF, DOCX, PPT or PPTX files.");
      } else if (!file.size) {
        rejected.add("Empty files were skipped.");
      } else if (file.size > MAX_FILE_BYTES) {
        rejected.add(`Each file must be at most ${MAX_FILE_BYTES / 1024 ** 2} MB.`);
      } else if (next.some((existing) => existing.name.toLowerCase() === file.name.toLowerCase())) {
        rejected.add("Duplicate names were skipped. Rename files with different content.");
      } else if (next.length >= MAX_FILES_PER_CATEGORY) {
        rejected.add(`You can add up to ${MAX_FILES_PER_CATEGORY} files here.`);
      } else {
        next.push(file);
      }
    }
    setWarning([...rejected].join(" "));
    onChange(next);
  }

  return (
    <div className="space-y-2.5">
      <input
        id={inputId}
        type="file"
        multiple
        aria-label={title}
        aria-describedby={`${inputId}-hint`}
        accept=".pdf,.docx,.ppt,.pptx"
        onChange={(event) => {
          addFiles(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
        className="peer sr-only"
      />
      <label
        htmlFor={inputId}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}
        className={cn(
          "flex cursor-pointer items-center gap-3 rounded-xl border border-dashed px-4 py-5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-orange-400 [&>*]:pointer-events-none",
          dragging ? "border-orange-400 bg-orange-400/10" : "border-white/20 bg-black/20 hover:border-orange-400/60 hover:bg-orange-400/5",
        )}
      >
        <Upload className="size-5 shrink-0 text-orange-400" aria-hidden />
        <span className="text-sm">
          <span className="font-medium text-orange-300">{files.length ? "Add more files" : "Choose files"}</span>
          <span className="hidden text-neutral-300 sm:inline"> or drop them here</span>
          <span className="mt-1 block text-xs text-neutral-400" id={`${inputId}-hint`}>{helperText}</span>
        </span>
      </label>
      {warning && <p role="alert" className="text-sm text-amber-200">{warning}</p>}
      {files.length > 0 && (
        <ul className="divide-y divide-white/10" aria-label={title}>
          {files.map((file) => (
            <li key={file.name} className="flex min-w-0 items-center gap-2 py-1 text-sm">
              <FileText className="size-4 shrink-0 text-neutral-400" aria-hidden />
              <span title={file.name} className="min-w-0 flex-1 truncate">{file.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-neutral-400">
                {file.size < 1024 ** 2 ? `${Math.ceil(file.size / 1024)} KB` : `${(file.size / 1024 ** 2).toFixed(1)} MB`}
              </span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={`Remove ${file.name}`}
                onClick={() => {
                  setWarning("");
                  onChange(files.filter((item) => item !== file));
                }}
                className="text-neutral-400 hover:text-red-300"
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
