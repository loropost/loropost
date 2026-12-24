"use client";
import { useRef, useState } from "react";
import { Check, Plus, Tag, X } from "lucide-react";
import { labelColors, type Label, type Post } from "@loro/contracts/index";
import {
  api,
  dateLabel,
  Group,
  Modal,
  requestId,
  useAction,
  useQuery,
  useStudio,
  ZoneSelect,
  type Language,
  type Translator,
} from "./common";
import { LabelChip } from "./label-chip";
import "./planning.css";

export type Queue = {
  id: string;
  name: string;
  timezone: string;
  days: number[];
  times: string[];
  spreadMinutes: number;
  scheduled: number;
  nextSlots: string[];
};
export type LabelRow = Label & { posts: number };
export const weekdays = [1, 2, 3, 4, 5, 6, 7];
// 1 January 2024 was a Monday, so its first week matches ISO weekdays.
const dayName = (day: number, language: Language, weekday: "short" | "long" = "short") =>
  dateLabel(`2024-01-0${day}T12:00Z`, language, "UTC", { weekday });
export function daysLabel(days: number[], language: Language, t: Translator) {
  return days.length === 7
    ? t("everyDay")
    : days.map((day) => dayName(day, language).replace(".", "")).join(", ");
}
export function DayPicker({ value, change }: { value: number[]; change: (days: number[]) => void }) {
  const { language, t } = useStudio();
  return (
    <div className="field">
      <span>{t("weekdays")}</span>
      <div className="day-picker" role="group" aria-label={t("weekdays")}>
        {weekdays.map((day) => (
          <button
            key={day}
            type="button"
            aria-pressed={value.includes(day)}
            aria-label={dayName(day, language, "long")}
            onClick={() =>
              change(
                value.includes(day)
                  ? value.filter((item) => item !== day)
                  : [...value, day].sort((a, b) => a - b),
              )
            }
          >
            {dayName(day, language).replace(".", "")}
          </button>
        ))}
      </div>
    </div>
  );
}
export function TimeList({ value, change }: { value: string[]; change: (times: string[]) => void }) {
  const { t } = useStudio();
  return (
    <div className="field">
      <span>{t("times")}</span>
      <div className="row wrap">
        {value.map((time, index) => (
          <span className="time-chip" key={index}>
            <input
              type="time"
              required
              aria-label={t("time") + " " + (index + 1)}
              value={time}
              onChange={(event) =>
                change(value.map((item, at) => (at === index ? event.target.value : item)))
              }
            />
            {value.length > 1 && (
              <button
                type="button"
                className="icon-btn"
                aria-label={t("remove") + " · " + time}
                onClick={() => change(value.filter((_, at) => at !== index))}
              >
                <X size={14} />
              </button>
            )}
          </span>
        ))}
        {value.length < 24 && (
          <button type="button" className="text-btn" onClick={() => change([...value, "12:00"])}>
            <Plus size={15} />
            {t("addTime")}
          </button>
        )}
      </div>
    </div>
  );
}
export const useQueues = (enabled = true) => {
  const { brand } = useStudio();
  return useQuery<{ items: Queue[] }>("list_queues", { brandId: brand.id }, enabled);
};
export const useLabels = () => {
  const { brand } = useStudio();
  return useQuery<{ items: LabelRow[] }>("list_labels", { brandId: brand.id });
};
export function LabelForm({ label, close }: { label?: LabelRow; close: () => void }) {
  const { brand, t, refresh } = useStudio();
  const { busy, run } = useAction();
  const [color, setColor] = useState(label?.color ?? labelColors[0]);
  return (
    <Modal title={t(label ? "editLabel" : "newLabel")} close={close}>
      <form
        method="post"
        className="modal-body flow"
        onSubmit={(event) => {
          event.preventDefault();
          const name = new FormData(event.currentTarget).get("name");
          void run(async () => {
            await api("save_label", {
              brandId: brand.id,
              requestId: requestId(),
              labelId: label?.id,
              name,
              color,
            });
            refresh();
            close();
          });
        }}
      >
        <Group label={t("name")}>
          <input name="name" required maxLength={40} defaultValue={label?.name} />
        </Group>
        <div className="field">
          <span>{t("color")}</span>
          <div className="row wrap" role="group" aria-label={t("color")}>
            {labelColors.map((item) => (
              <button
                key={item}
                type="button"
                className={"swatch " + item}
                aria-label={t("color_" + item)}
                aria-pressed={color === item}
                onClick={() => setColor(item)}
              >
                {color === item && <Check size={15} />}
              </button>
            ))}
          </div>
        </div>
        <button className="primary" disabled={busy}>
          {t("save")}
        </button>
      </form>
    </Modal>
  );
}
export function PostLabels({ post }: { post: Post }) {
  const { brand, t, refresh } = useStudio();
  const { data, error } = useLabels();
  const { busy, run } = useAction();
  const [editing, setEditing] = useState(false),
    [creating, setCreating] = useState(false),
    // The last saved choice, until the refreshed post arrives. Each change replaces the whole list.
    [chosen, setChosen] = useState<string[]>();
  const used = new Set(chosen ?? post.labels.map((label) => label.id));
  const toggle = (id: string) =>
    run(async () => {
      const labelIds = data!.items
        .map((label) => label.id)
        .filter((item) => used.has(item) !== (item === id));
      await api("set_post_labels", {
        brandId: brand.id,
        postId: post.id,
        requestId: requestId(),
        labelIds,
      });
      setChosen(labelIds);
      refresh();
    });
  return (
    <div className="row wrap">
      {!editing && post.labels.map((label) => <LabelChip key={label.id} label={label} />)}
      {editing &&
        data?.items.map((label) => (
          <button
            key={label.id}
            type="button"
            className="label-toggle"
            aria-pressed={used.has(label.id)}
            disabled={busy}
            onClick={() => toggle(label.id)}
          >
            <LabelChip label={label} />
            {used.has(label.id) && <Check size={14} />}
          </button>
        ))}
      {editing && error && <small className="error">{error}</small>}
      {editing && (
        <button type="button" className="text-btn" onClick={() => setCreating(true)}>
          <Plus size={14} />
          {t("newLabel")}
        </button>
      )}
      <button
        type="button"
        className="text-btn"
        onClick={() => {
          setEditing(!editing);
          setChosen(undefined);
        }}
      >
        <Tag size={14} />
        {t(editing ? "done" : "labels")}
      </button>
      {creating && <LabelForm close={() => setCreating(false)} />}
    </div>
  );
}
export type Recurrence = {
  id: string;
  postId: string;
  revision: number;
  title: string | null;
  text: string | null;
  accountIds: string[];
  timezone: string;
  days: number[];
  time: string;
  everyWeeks: number;
  until: string | null;
  state: string;
  nextAt: string | null;
  lastPostId: string | null;
  lastError: string | null;
};
// Approving a series is a publishing decision, so the exact rule is confirmed here.
export function RepeatForm({ post, close }: { post: Post; close: () => void }) {
  const { brand, t, refresh, notify, language } = useStudio();
  const { busy, run } = useAction();
  const [days, setDays] = useState<number[]>([1]),
    [zone, setZone] = useState(post.timezone || brand.timezone),
    [consent, setConsent] = useState(false),
    [issue, setIssue] = useState("");
  const pending = useRef({ signature: "", id: "" });
  const { data: series } = useQuery<{ items: Recurrence[] }>("list_recurrences", { brandId: brand.id });
  const running = series?.items.filter((item) => item.postId === post.id && item.state === "active");
  const inbox = !brand.simulated && post.targets.some((target) => target.network === "tiktok");
  return (
    <Modal title={t("repeatPost")} close={close}>
      <form
        method="post"
        className="modal-body flow"
        onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          void run(async () => {
            setIssue("");
            try {
              if (!days.length) throw new Error("chooseDays");
              const rule = {
                brandId: brand.id,
                postId: post.id,
                revision: post.revision,
                timezone: zone,
                days,
                time: values.get("time"),
                everyWeeks: Number(values.get("everyWeeks")),
                until: values.get("until") || undefined,
                creatorMode: inbox ? "inbox" : undefined,
              };
              // Sending the same rule again after a lost answer must not start a second series.
              const signature = JSON.stringify(rule);
              if (pending.current.signature !== signature)
                pending.current = { signature, id: requestId() };
              const saved = await api<{ nextAt: string }>("save_recurrence", {
                ...rule,
                requestId: pending.current.id,
              });
              notify(t("repeatSaved") + " " + dateLabel(saved.nextAt, language, zone));
              refresh();
              close();
            } catch (error) {
              setIssue(t((error as Error).message));
              refresh();
            }
          });
        }}
      >
        <p>{t("repeatHelp")}</p>
        {running?.map((item) => (
          <p className="notice" key={item.id}>
            {t("alreadyRepeats")} · {daysLabel(item.days, language, t)} · {item.time} · {item.timezone}
          </p>
        ))}
        <DayPicker value={days} change={setDays} />
        <div className="form-pair">
          <Group label={t("time")}>
            <input type="time" name="time" required defaultValue="10:00" />
          </Group>
          <Group label={t("frequency")}>
            <select name="everyWeeks" defaultValue="1">
              {[1, 2, 3, 4, 8, 12].map((weeks) => (
                <option key={weeks} value={weeks}>
                  {weeks === 1 ? t("everyWeek") : t("everyWeeks").replace("{n}", String(weeks))}
                </option>
              ))}
            </select>
          </Group>
        </div>
        <div className="form-pair">
          <ZoneSelect value={zone} change={setZone} t={t} />
          <Group label={t("repeatUntil")}>
            <input type="date" name="until" />
          </Group>
        </div>
        <p className="notice">{t("repeatWarning")}</p>
        {inbox && (
          <label className="check">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
            />
            {t("inboxConsent")}
          </label>
        )}
        {issue && (
          <p role="alert" className="error">
            {issue}
          </p>
        )}
        <button className="primary" disabled={busy || (inbox && !consent)}>
          {t("repeatApprove")}
        </button>
      </form>
    </Modal>
  );
}
