import { useCallback, useState } from "react";
import type { AuraV2SelectedDocument } from "@/domain/models/auraV2";
import { validateFdcFile } from "@/domain/rules/fdcFileRules";

function extractExtension(filename: string): string {
  const dotIdx = filename.lastIndexOf(".");
  return dotIdx >= 0 ? filename.slice(dotIdx).toLowerCase() : "";
}

export function useAuraV2DocumentSelection(callbacks: {
  onValid: () => void;
  onInvalid: (reason: string) => void;
}) {
  const [selectedDocument, setSelectedDocument] = useState<AuraV2SelectedDocument | null>(null);

  const handleFileChosen = useCallback(
    (file: File) => {
      const error = validateFdcFile(file);
      if (error) {
        setSelectedDocument(null);
        callbacks.onInvalid(error);
        return;
      }
      setSelectedDocument({
        file,
        name: file.name,
        sizeBytes: file.size,
        extension: extractExtension(file.name),
      });
      callbacks.onValid();
    },
    [callbacks],
  );

  const clearSelectedDocument = useCallback(() => {
    setSelectedDocument(null);
  }, []);

  return {
    selectedDocument,
    handleFileChosen,
    clearSelectedDocument,
  };
}
