"use client";
import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { useStudio } from "./common";

// Delay full-library queries while typing. Filter changes always start on page one.
export function useSearch(filters: unknown[]) {
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const normalized = text.trim();
  useEffect(() => {
    if (!normalized) {
      setTerm("");
      return;
    }
    const timer = setTimeout(() => setTerm(normalized), 250);
    return () => clearTimeout(timer);
  }, [normalized]);
  const key = JSON.stringify([term, ...filters]);
  const [page, setPage] = useState({ key, offset: 0 });
  if (page.key !== key) setPage({ key, offset: 0 });
  return {
    text,
    setText,
    search: normalized ? term || undefined : undefined,
    offset: page.key === key ? page.offset : 0,
    setOffset: (offset: number) => setPage({ key, offset }),
  };
}

export function SearchBox({
  label,
  text,
  setText,
}: {
  label: string;
  text: string;
  setText: (next: string) => void;
}) {
  const { t } = useStudio();
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="filter-search">
      <Search size={16} aria-hidden />
      <input
        type="search"
        autoComplete="off"
        ref={field}
        aria-label={t(label)}
        placeholder={t(label)}
        maxLength={120}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {text && (
        <button
          className="icon-btn"
          type="button"
          aria-label={t("clearSearch")}
          onClick={() => {
            setText("");
            field.current?.focus();
          }}
        >
          <X size={15} />
        </button>
      )}
    </div>
  );
}
