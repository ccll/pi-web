"use client";

// The native progress panel's own copy for pi-web's five locales. Kept beside
// the panel like the context panel's table, so upstream's message packs stay
// untouched when the fork syncs.

import { useMemo } from "react";
import { interpolateMessage } from "@/lib/i18n/format";
import type { Locale, TranslationParams } from "@/lib/i18n/types";
import { useI18n } from "@/hooks/useI18n";

const en = {
  title: "Progress",
  count: "{done} of {total}",
  allDone: "All done",
  inProgress: "In progress",
  pending: "Up next",
  completed: "Completed",
  collapse: "Collapse",
  expand: "Expand",
};

export type ProgressCopy = typeof en;

const zhCN: ProgressCopy = {
  title: "进度",
  count: "{done}/{total}",
  allDone: "全部完成",
  inProgress: "正在做",
  pending: "将要做的",
  completed: "已完成",
  collapse: "收起",
  expand: "展开",
};

const zhTW: ProgressCopy = {
  title: "進度",
  count: "{done}/{total}",
  allDone: "全部完成",
  inProgress: "正在做",
  pending: "接下來",
  completed: "已完成",
  collapse: "收合",
  expand: "展開",
};

const ko: ProgressCopy = {
  title: "진행률",
  count: "{done}/{total}",
  allDone: "모두 완료",
  inProgress: "진행 중",
  pending: "예정",
  completed: "완료",
  collapse: "접기",
  expand: "펼치기",
};

const ru: ProgressCopy = {
  title: "Прогресс",
  count: "{done} из {total}",
  allDone: "Готово",
  inProgress: "В работе",
  pending: "Далее",
  completed: "Готово",
  collapse: "Свернуть",
  expand: "Развернуть",
};

const COPY: Record<Locale, ProgressCopy> = {
  en,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  ko,
  ru,
};

export type ProgressText = (key: keyof ProgressCopy, params?: TranslationParams) => string;

export function progressCopy(locale: Locale): ProgressCopy {
  return COPY[locale] ?? COPY.en;
}

export function progressText(table: ProgressCopy): ProgressText {
  return (key, params) => interpolateMessage(table[key] ?? key, params);
}

export function useProgressCopy(): ProgressCopy & { text: ProgressText } {
  const { locale } = useI18n();
  return useMemo(() => {
    const table = progressCopy(locale);
    return { ...table, text: progressText(table) };
  }, [locale]);
}
